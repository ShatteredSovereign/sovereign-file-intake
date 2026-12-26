import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { parseCpaChecklistJson } from "../src/cpaChecklist.js";
import { buildCpaAutoName } from "../src/cpaFileName.js";
import { intakeCpaFile } from "../src/cpaPacket.js";
import { renderCpaGapCsv } from "../src/cpaReports.js";
import { computeCpaGapReport } from "../src/cpaChecklist.js";
import { scanTinInFileName } from "../src/cpaTinHygiene.js";

const tmpDirs: string[] = [];
const RAW_SSN = "123-45-6789";
const RAW_SSN_DIGITS = "123456789";

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-cpa-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

function assertNoRawTin(payload: string): void {
  expect(payload).not.toContain(RAW_SSN);
  expect(payload).not.toContain(RAW_SSN_DIGITS);
  expect(payload).not.toContain("123 45 6789");
}

describe("CPA adversarial and hostile-input hardening", () => {
  it("classifies ReDoS-shaped filenames and snippets in linear time (FM-013)", () => {
    const hostileName = `W-2_${"a".repeat(4000)}(${"(".repeat(200)}).pdf`;
    const hostileSnippet = `${"<".repeat(2000)}${"form 1099-nec ".repeat(200)}${">".repeat(2000)}`;
    const start = performance.now();
    const named = classifyCpaDocument({ fileName: hostileName });
    const snipped = classifyCpaDocument({ fileName: "scan.pdf", textSnippet: hostileSnippet });
    expect(performance.now() - start).toBeLessThan(250);
    expect(named.docType).toBe("W-2");
    expect(snipped.docType).toBe("1099-NEC");
  });

  it("strips invisible Unicode and bidi overrides from classification and auto-names (FM-012)", () => {
    const spoofed = "W-2_\u202eexe.pdf";
    const result = classifyCpaDocument({ fileName: spoofed, declaredExtension: ".pdf" });
    expect(result.docType).toBe("W-2");
    const auto = buildCpaAutoName({ originalName: spoofed, docType: result.docType, taxYear: null, sizeBytes: 4 });
    expect(auto.includes("\u202e")).toBe(false);
    expect(auto.includes("..")).toBe(false);
  });

  it("rejects prototype-pollution checklist keys (FM-014)", () => {
    expect(parseCpaChecklistJson('{"__proto__": {"required": ["W-2"]}}')).toBeNull();
    expect(parseCpaChecklistJson('{"constructor": {"prototype": {}}}')).toBeNull();
    expect(parseCpaChecklistJson('{"prototype": []}')).toBeNull();
    expect(parseCpaChecklistJson('{"required": ["__proto__"]}')).toBeNull();
  });

  it("neutralizes CSV formula prefixes after leading whitespace (FM-016)", () => {
    const report = computeCpaGapReport(
      [{ label: "  +1+1", classification: classifyCpaDocument({ fileName: "x.pdf" }) }],
      { engagementType: "1040_individual" },
    );
    const csv = renderCpaGapCsv(report);
    expect(csv).toContain("'  +1+1");
  });

  it("blocks path traversal and Windows reserved auto-names (FM-008, FM-010)", () => {
    const traversal = buildCpaAutoName({
      originalName: "..\\..\\Windows\\CON.pdf",
      docType: "Unclassified",
      taxYear: null,
      sizeBytes: 1,
    });
    expect(traversal.includes("..")).toBe(false);
    expect(traversal.includes("\\")).toBe(false);
    expect(traversal.includes("/")).toBe(false);
    const reserved = buildCpaAutoName({ originalName: "NUL.xlsx", docType: "Trial Balance", taxYear: 2025, sizeBytes: 1 });
    expect(reserved.toUpperCase().startsWith("NUL.")).toBe(false);
    const con = buildCpaAutoName({ originalName: "CON.pdf", docType: "Unclassified", taxYear: null, sizeBytes: 1 });
    expect(con.toLowerCase().includes("con")).toBe(true);
    expect(con.split(".")[0]?.toUpperCase()).not.toBe("CON");
  });

  it("rejects symlink packets and rival magic without leaking TINs (FM-031, FM-027, FM-003)", async () => {
    const dir = await makeTempDir();
    const target = path.join(dir, "real.pdf");
    await fs.writeFile(target, "%PDF-1.7\n%%EOF");
    const link = path.join(dir, `John_Doe_SSN_${RAW_SSN}.pdf`);
    await fs.symlink(target, link);
    const packet = await intakeCpaFile(link);
    expect(packet.intakeRoute).toBe("reject");
    expect(packet.route.action).toBe("quarantine");
    assertNoRawTin(JSON.stringify(packet));

    const polyPath = path.join(dir, "poly.pdf");
    const pngHead = new Uint8Array(32);
    pngHead.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    await fs.writeFile(polyPath, pngHead);
    const poly = await intakeCpaFile(polyPath);
    expect(poly.detectedType).toBe("png");

    const encrypted = path.join(dir, "locked.pdf");
    await fs.writeFile(encrypted, "%PDF-1.7\n/Encrypt 1 0 R\n%%EOF");
    const locked = await intakeCpaFile(encrypted);
    expect(locked.route.reason).toBe("encrypted_pdf");
    expect(locked.route.action).toBe("quarantine");
  });

  it("redacts TINs from packet JSON, CSV, and auto-names and stays byte-stable (FM-003, FM-018)", async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, `John_Doe_SSN_${RAW_SSN}_W-2.pdf`);
    await fs.writeFile(filePath, "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    const first = await intakeCpaFile(filePath);
    const second = await intakeCpaFile(filePath);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    expect(first.classification.docType).toBe("W-2");
    expect(first.hygiene.detected).toBe(true);
    expect(first.hygiene.reasonCode).toBe("FM-003");
    assertNoRawTin(JSON.stringify(first));
    assertNoRawTin(first.autoName);
    const scan = scanTinInFileName(`John_Doe_SSN_${RAW_SSN}_W-2.pdf`);
    assertNoRawTin(scan.redacted);
  });
});

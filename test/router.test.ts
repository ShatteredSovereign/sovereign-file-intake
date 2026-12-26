import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectBuffer, inspectFile, inspectFiles } from "../src/router.js";

const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-test-"));
  tmpDirs.push(dir);
  return dir;
}

function makeDocxBytes(): Uint8Array {
  const enc = new TextEncoder();
  const makeEntry = (name: string): Uint8Array => {
    const nb = enc.encode(name);
    const h = new Uint8Array(30 + nb.length);
    h.set([0x50, 0x4b, 0x03, 0x04], 0);
    h[26] = nb.length & 0xff;
    h.set(nb, 30);
    return h;
  };
  const a = makeEntry("[Content_Types].xml");
  const b = makeEntry("word/document.xml");
  const eocd = new Uint8Array(22);
  eocd.set([0x50, 0x4b, 0x05, 0x06], 0);
  const out = new Uint8Array(a.length + b.length + eocd.length);
  out.set(a, 0);
  out.set(b, a.length);
  out.set(eocd, a.length + b.length);
  return out;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

describe("router (inspectBuffer & inspectFile)", () => {
  it("routes genuine PDF, OOXML, and legacy Office to their Sovereign suite tools", () => {
    const pdf = inspectBuffer(new TextEncoder().encode("%PDF-1.7\n1 0 obj\n"), "invoice.pdf");
    expect(pdf.route).toBe("pdf");
    expect(pdf.recommendedTool).toBe("sovereign-pdf-extract");
    expect(pdf.mismatch).toBe(false);

    const docx = inspectBuffer(makeDocxBytes(), "contract.docx");
    expect(docx.route).toBe("ooxml");
    expect(docx.recommendedTool).toBe("sovereign-ooxml-text-extract");
    expect(docx.mismatch).toBe(false);

    const ole = new Uint8Array(512);
    ole.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    const xls = inspectBuffer(ole, "ledger.xls");
    expect(xls.route).toBe("legacy-office");
    expect(xls.recommendedTool).toBe("sovereign-legacy-office-extract");
    expect(xls.mismatch).toBe(false);
  });

  it("catches disguised executables, PDF-as-DOCX, DOCX-as-TXT, and HTML-as-CSV", () => {
    const pe = new Uint8Array(128);
    pe.set([0x4d, 0x5a, 0x90, 0x00], 0);
    pe[60] = 64;
    pe.set([0x50, 0x45, 0x00, 0x00], 64);
    const disguisedExe = inspectBuffer(pe, "w9-form.pdf");
    expect(disguisedExe.route).toBe("reject");
    expect(disguisedExe.mismatch).toBe(true);
    expect(disguisedExe.reviewFlags).toContain("executable_disguised");
    expect(disguisedExe.reviewFlags).toContain("extension_mismatch");

    const pdfAsDocx = inspectBuffer(new TextEncoder().encode("%PDF-1.7\n%%EOF"), "report.docx");
    expect(pdfAsDocx.detectedType).toBe("pdf");
    expect(pdfAsDocx.route).toBe("pdf");
    expect(pdfAsDocx.recommendedTool).toBe("sovereign-pdf-extract");
    expect(pdfAsDocx.mismatch).toBe(true);

    const docxAsTxt = inspectBuffer(makeDocxBytes(), "notes.txt");
    expect(docxAsTxt.detectedType).toBe("docx");
    expect(docxAsTxt.route).toBe("ooxml");
    expect(docxAsTxt.mismatch).toBe(true);

    const htmlAsCsv = inspectBuffer(
      new TextEncoder().encode("<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>"),
      "bank-export.csv",
    );
    expect(htmlAsCsv.detectedType).toBe("html");
    expect(htmlAsCsv.mismatch).toBe(true);
    expect(htmlAsCsv.reviewFlags).toContain("extension_mismatch");
  });

  it("enforces maxBytes size cap and skips decoding when exceeded", () => {
    const text = new TextEncoder().encode("a,b\n1,2\n3,4\n5,6\n");
    const capped = inspectBuffer(text, "data.csv", { maxBytes: 8, decode: true });
    expect(capped.reviewFlags).toContain("size_cap_exceeded");
    expect(capped.text).toBeUndefined();

    const ok = inspectBuffer(text, "data.csv", { maxBytes: 1024, decode: true });
    expect(ok.reviewFlags).not.toContain("size_cap_exceeded");
    expect(ok.text).toContain("a,b");
    expect(ok.encoding).toBe("utf-8");

    for (const maxBytes of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      const hostile = inspectBuffer(text, "data.csv", { maxBytes, decode: true });
      expect(hostile.reviewFlags).toContain("size_cap_exceeded");
      expect(hostile.text).toBeUndefined();
    }
  });

  it("rejects directories, symlinks, and missing files safely via lstat", async () => {
    const dir = await makeTempDir();
    const realFile = path.join(dir, "real.txt");
    await fs.writeFile(realFile, "hello world");
    const linkPath = path.join(dir, "link.txt");
    await fs.symlink(realFile, linkPath);

    const [dirRes, linkRes, missingRes, realRes] = await inspectFiles([
      dir,
      linkPath,
      path.join(dir, "does-not-exist.pdf"),
      realFile,
    ]);

    expect(dirRes?.route).toBe("reject");
    expect(dirRes?.reviewFlags).toContain("non_regular_file");
    expect(linkRes?.route).toBe("reject");
    expect(linkRes?.reviewFlags).toContain("non_regular_file");
    expect(missingRes?.route).toBe("reject");
    expect(missingRes?.reviewFlags).toContain("unreadable_file");
    expect(realRes?.route).toBe("text");
    expect(realRes?.mismatch).toBe(false);
  });

  it("reads files with Windows-1252 encoding and flags legacy_encoding_fallback on disk", async () => {
    const dir = await makeTempDir();
    const winFile = path.join(dir, "legacy.csv");
    await fs.writeFile(winFile, Buffer.from([0x69, 0x74, 0x65, 0x6d, 0x2c, 0x70, 0x72, 0x69, 0x63, 0x65, 0x0a, 0x63, 0x61, 0x66, 0xe9, 0x2c, 0x80, 0x35]));
    const res = await inspectFile(winFile, { decode: true });
    expect(res.detectedType).toBe("csv");
    expect(res.encoding).toBe("windows-1252");
    expect(res.reviewFlags).toContain("legacy_encoding_fallback");
    expect(res.text).toBe("item,price\ncafé,€5");
  });

  it("handles ReDoS-shaped hostile text inputs in linear time", () => {
    const hostile = new TextEncoder().encode("<" + "a".repeat(60000) + ">");
    const start = performance.now();
    const res = inspectBuffer(hostile, "hostile.xml");
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(200);
    expect(res.detectedType).toBe("text");
  });
});

describe("failure-mode hardening regressions", () => {
  it("flags Unicode bidi-override (RLO) filename spoofing with suspicious_filename", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "intake-bidi-"));
    try {
      const spoofed = path.join(dir, "invoice_\u202egpj.txt");
      await fs.writeFile(spoofed, "plain text content", "utf8");
      const decision = await inspectFile(spoofed);
      expect(decision.reviewFlags).toContain("suspicious_filename");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

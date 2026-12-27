import { describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { buildCpaAutoName } from "../src/cpaFileName.js";
import { buildCpaRoutingManifest, routeCpaFile } from "../src/cpaRoute.js";
import { scanTinInFileName } from "../src/cpaTinHygiene.js";
import type { CpaRouteEntry } from "../src/cpaTypes.js";

function routeFor(fileName: string, detectedType: string, intakeRoute: string, encryptedPdf = false): CpaRouteEntry {
  const classification = classifyCpaDocument({ fileName, detectedType, declaredExtension: ".pdf" });
  const autoName = buildCpaAutoName({
    originalName: fileName,
    docType: classification.docType,
    taxYear: classification.taxYear,
    sizeBytes: 10,
  });
  return routeCpaFile({
    sourceName: fileName,
    autoName,
    classification,
    detectedType,
    intakeRoute,
    reviewFlags: [],
    encryptedPdf,
  });
}

describe("CPA routing manifest and TIN hygiene", () => {
  it("routes tax-form PDFs, tabular PDFs, OOXML, and legacy Office with argv arrays", () => {
    const w2 = routeFor("W-2.pdf", "pdf", "pdf");
    expect(w2.tool).toBe("sovereign-tax-prep");
    expect(w2.modules).toContain("sovereign-eforms");
    expect(w2.argv).toEqual(["npx", "sovereign-pdf-extract", "extract", w2.autoName]);
    expect(w2.command).toBe(w2.argv.join(" "));
    expect(w2.argv.join(" ")).not.toContain(";");

    const bank = routeFor("Bank_Statement.pdf", "pdf", "pdf");
    expect(bank.tool).toBe("sovereign-accounting");
    expect(bank.argv).toEqual(["npx", "sa", "intake", bank.autoName, "--as", "owner"]);
    expect(Array.isArray(bank.argv)).toBe(true);

    const xlsx = routeFor("Payroll_Register.xlsx", "xlsx", "ooxml");
    expect(xlsx.tool).toBe("sovereign-payroll");

    const xls = routeFor("ledger.xls", "xls", "legacy-office");
    expect(xls.tool).toBe("sovereign-legacy-office-extract");

    const sheet = routeFor("notes.xlsx", "xlsx", "ooxml");
    expect(sheet.tool).toBe("sovereign-ooxml-text-extract");

    const rtf = routeCpaFile({
      sourceName: "notes.rtf",
      autoName: "UNKYEAR_Unclassified_notes_abcd1234.rtf",
      classification: classifyCpaDocument({ fileName: "notes.rtf" }),
      detectedType: "text",
      intakeRoute: "text",
      reviewFlags: [],
      encryptedPdf: false,
    });
    expect(rtf.tool).toBe("sovereign-legacy-office-extract");
  });

  it("quarantines rejected, encrypted, polyglot, and unknown files", () => {
    expect(routeFor("malware.pdf", "pe", "reject").action).toBe("quarantine");
    expect(routeFor("secret.pdf", "pdf", "pdf", true).reason).toBe("encrypted_pdf");
    const unknown = routeFor("scan.pdf", "pdf", "pdf");
    expect(unknown.action).toBe("manual-review");
    const poly = routeCpaFile({
      sourceName: "poly.pdf",
      autoName: "UNKYEAR_Unclassified_poly_abcd1234.pdf",
      classification: classifyCpaDocument({ fileName: "poly.pdf" }),
      detectedType: "pdf",
      intakeRoute: "pdf",
      reviewFlags: ["polyglot_suspected"],
      encryptedPdf: false,
    });
    expect(poly.action).toBe("quarantine");
  });

  it("detects SSN, EIN, and ITIN in filenames and never echoes the raw TIN (FM-003)", () => {
    const ssn = scanTinInFileName("John_Doe_SSN_123-45-6789.pdf");
    expect(ssn.kinds).toContain("ssn");
    expect(ssn.redacted).toContain("REDACTED");
    expect(ssn.redacted).not.toContain("123-45-6789");
    expect(ssn.redacted).not.toContain("123456789");

    const spaced = scanTinInFileName("client_123 45 6789.pdf");
    expect(spaced.kinds).toContain("ssn");
    expect(spaced.redacted).not.toContain("123 45 6789");

    const labeled = scanTinInFileName("SSN_123456789.pdf");
    expect(labeled.kinds).toContain("ssn");
    expect(labeled.redacted).not.toContain("123456789");

    const ein = scanTinInFileName("Acme_EIN_12-3456789.pdf");
    expect(ein.kinds).toContain("ein");
    expect(ein.redacted).not.toContain("12-3456789");

    const itin = scanTinInFileName("ITIN_912-34-5678.pdf");
    expect(itin.kinds).toContain("itin");
    expect(itin.redacted).not.toContain("912-34-5678");

    const unlabeled = scanTinInFileName("continuing_123456789.pdf");
    expect(unlabeled.kinds).toEqual([]);
    expect(unlabeled.redacted).toContain("123456789");
  });

  it("emits a deterministic routing manifest without raw TINs", () => {
    const entry = routeFor("John_Doe_SSN_123-45-6789_W-2.pdf", "pdf", "pdf");
    const manifest = buildCpaRoutingManifest([entry]);
    const json = JSON.stringify(manifest);
    expect(json).not.toContain("123-45-6789");
    expect(json).not.toContain("123456789");
    expect(JSON.stringify(buildCpaRoutingManifest([entry]))).toBe(json);
    expect(entry.sourceName).toContain("REDACTED");
  });
});

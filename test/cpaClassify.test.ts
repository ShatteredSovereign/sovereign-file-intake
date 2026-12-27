import { describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { CPA_DOC_SPECS, isTabularCpaDoc } from "../src/cpaDocCatalog.js";
import { buildCpaAutoName, sanitizeCpaDisplayName } from "../src/cpaFileName.js";
import { renderCpaGapReport } from "../src/cpaReports.js";
import { computeCpaGapReport } from "../src/cpaChecklist.js";

const TYPE_FIXTURES: ReadonlyArray<{ fileName: string; snippet?: string; docType: string }> = [
  { fileName: "2025_W-2_Acme.pdf", docType: "W-2" },
  { fileName: "1099-NEC_Vendor.pdf", docType: "1099-NEC" },
  { fileName: "1099-MISC_rent.pdf", docType: "1099-MISC" },
  { fileName: "1099-INT_Chase.pdf", docType: "1099-INT" },
  { fileName: "1099-DIV_Vanguard.pdf", docType: "1099-DIV" },
  { fileName: "1099-B_Broker.pdf", docType: "1099-B" },
  { fileName: "1099-R_Pension.pdf", docType: "1099-R" },
  { fileName: "1099-K_Stripe.pdf", docType: "1099-K" },
  { fileName: "K-1_1065_Partner.pdf", docType: "Schedule K-1 (1065)" },
  { fileName: "Schedule_K-1_1120-S.pdf", docType: "Schedule K-1 (1120-S)" },
  { fileName: "Form_1098_Mortgage.pdf", docType: "1098" },
  { fileName: "2025_Bank_Statement_Jan.pdf", docType: "Bank Statement" },
  { fileName: "Prior_Year_1040.pdf", docType: "Prior-Year 1040" },
  { fileName: "2024_1120S_Return.pdf", docType: "Prior-Year 1120-S" },
  { fileName: "Form_1065_2024.pdf", docType: "Prior-Year 1065" },
  { fileName: "Payroll_Register_Q4.xlsx", docType: "Payroll Register" },
  { fileName: "Trial_Balance_2025.csv", docType: "Trial Balance" },
  { fileName: "Fixed_Asset_Schedule.pdf", docType: "Fixed Asset Schedule" },
  { fileName: "Prior_Year_1120.pdf", docType: "Prior-Year 1120" },
  { fileName: "Sales_Tax_Report_Q1.pdf", docType: "Sales Tax Report" },
  { fileName: "Exemption_Certificate.pdf", docType: "Exemption Certificate" },
  { fileName: "Form_941_Q1.pdf", docType: "Form 941" },
  { fileName: "Form_940.pdf", docType: "Form 940" },
  { fileName: "Vendor_Invoice_1001.pdf", docType: "Invoice" },
];

describe("CPA deterministic classifier", () => {
  it("classifies every catalog document type from filename cues", () => {
    expect(CPA_DOC_SPECS).toHaveLength(TYPE_FIXTURES.length);
    expect(isTabularCpaDoc("Bank Statement")).toBe(true);
    expect(isTabularCpaDoc("W-2")).toBe(false);
    expect(isTabularCpaDoc("Unclassified")).toBe(false);
    for (const fixture of TYPE_FIXTURES) {
      const result = classifyCpaDocument({ fileName: fixture.fileName, declaredExtension: ".pdf" });
      expect(result.docType, fixture.fileName).toBe(fixture.docType);
      expect(result.confidence).toBeGreaterThanOrEqual(0.5);
      expect(result.confidence).toBeLessThanOrEqual(1);
      expect(Number.isFinite(result.confidence)).toBe(true);
      expect(result.matchedSignals.length).toBeGreaterThan(0);
    }
  });

  it("detects tax year and uses snippet titles when filenames are generic", () => {
    const w2 = classifyCpaDocument({
      fileName: "scan_001.pdf",
      declaredExtension: ".pdf",
      textSnippet: "2025 Form W-2 Wage and Tax Statement",
    });
    expect(w2.docType).toBe("W-2");
    expect(w2.taxYear).toBe(2025);
    expect(w2.matchedSignals.some((signal) => signal.source === "snippet")).toBe(true);
  });

  it("fails closed to Unclassified or Unknown when evidence is insufficient or ambiguous", () => {
    expect(classifyCpaDocument({ fileName: "scan_001.pdf" }).docType).toBe("Unclassified");
    expect(classifyCpaDocument({ fileName: "client_1099.pdf" }).docType).toBe("Unknown");
    expect(classifyCpaDocument({ fileName: "partner_k1.pdf" }).docType).toBe("Unknown");
    expect(classifyCpaDocument({ fileName: "file1098_scan_unknown.pdf" }).docType).toBe("Unclassified");
    expect(classifyCpaDocument({ fileName: "file1040_W-2.pdf", declaredExtension: ".pdf" }).docType).toBe("W-2");
    expect(classifyCpaDocument({ fileName: "file1065_scan.pdf" }).docType).toBe("Unclassified");
    expect(classifyCpaDocument({ fileName: "1098.pdf", declaredExtension: ".pdf" }).docType).toBe("1098");
    expect(classifyCpaDocument({ fileName: "1040.pdf", declaredExtension: ".pdf" }).docType).toBe("Prior-Year 1040");
    expect(classifyCpaDocument({ fileName: "1120-S.pdf", declaredExtension: ".pdf" }).docType).toBe("Prior-Year 1120-S");
  });

  it("returns explainable matchedSignals with bounded finite confidence", () => {
    const result = classifyCpaDocument({ fileName: "2024_W2.pdf", declaredExtension: ".pdf" });
    expect(result.matchedSignals[0]?.rule.startsWith("filename:")).toBe(true);
    expect(result.matchedSignals.every((signal) => Number.isFinite(signal.weight))).toBe(true);
    expect(result.taxYear).toBe(2024);
  });

  it("builds collision-safe auto-names and stays deterministic across two runs", () => {
    const first = classifyCpaDocument({ fileName: "2025_W-2_Acme.pdf" });
    const second = classifyCpaDocument({ fileName: "2025_W-2_Acme.pdf" });
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
    const auto = buildCpaAutoName({
      originalName: "2025_W-2_Acme.pdf",
      docType: first.docType,
      taxYear: first.taxYear,
      sizeBytes: 1200,
    });
    expect(auto).toMatch(/^2025_W-2_2025_w_2_acme_[0-9a-f]{8}\.pdf$/);
    expect(auto).toBe(
      buildCpaAutoName({
        originalName: "2025_W-2_Acme.pdf",
        docType: first.docType,
        taxYear: first.taxYear,
        sizeBytes: 1200,
      }),
    );
    expect(sanitizeCpaDisplayName("..")).toBe("source");
    expect(sanitizeCpaDisplayName("folder/ok.pdf")).toBe("ok.pdf");
    expect(buildCpaAutoName({ originalName: "noext", docType: "Unclassified", taxYear: Number.NaN })).toContain("UNKYEAR");
    expect(renderCpaGapReport(computeCpaGapReport([], { engagementType: "1040_individual" }), "xml")).toBeNull();
  });
});

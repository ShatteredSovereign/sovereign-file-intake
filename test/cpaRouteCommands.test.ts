import { describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { CPA_DOC_SPECS } from "../src/cpaDocCatalog.js";
import { buildCpaAutoName } from "../src/cpaFileName.js";
import { routeCpaFile } from "../src/cpaRoute.js";
import type { CpaDocType, CpaRouteEntry } from "../src/cpaTypes.js";

const DEAD_MARKERS = ["--input", "payroll intake", "sovereign-payroll intake", "spay intake"] as const;

function routeNamed(fileName: string, detectedType: string, intakeRoute: string, snippet?: string): CpaRouteEntry {
  const classification = classifyCpaDocument({
    fileName,
    detectedType,
    declaredExtension: fileName.slice(fileName.lastIndexOf(".")),
    ...(snippet === undefined ? {} : { textSnippet: snippet }),
  });
  const autoName = buildCpaAutoName({
    originalName: fileName,
    docType: classification.docType,
    taxYear: classification.taxYear,
    sizeBytes: 32,
  });
  return routeCpaFile({
    sourceName: fileName,
    autoName,
    classification,
    detectedType,
    intakeRoute,
    reviewFlags: [],
    encryptedPdf: false,
  });
}

function assertLiveCommand(entry: CpaRouteEntry): void {
  const joined = `${entry.command} ${entry.argv.join(" ")}`.toLowerCase();
  for (const marker of DEAD_MARKERS) {
    expect(joined, entry.docType).not.toContain(marker);
  }
  if (entry.action !== "extract") {
    expect(entry.argv).toEqual([]);
    expect(entry.command).toBe("");
    return;
  }
  expect(entry.argv[0]).toBe("npx");
  expect(entry.command.startsWith("npx ")).toBe(true);
}

describe("downstream CLI routing commands", () => {
  it("emits real npx commands for every catalog type and never uses --input or payroll intake", () => {
    const csvSnippets: Partial<Record<CpaDocType, string>> = {
      "Trial Balance": "account_code,account_name,debit,credit\n1000,Chase Business Checking,1,0\n",
      "Bank Statement": "date,description,amount,balance\n2026-01-02,Deposit,10,10\n",
      "Payroll Register": "gross_pay,net_pay,fica\n10,8,1\n",
      "Sales Tax Report": "state,parish,taxable,sales_tax\nLA,Orleans,1,1\n",
      "Fixed Asset Schedule": "asset,cost,placed_in_service\nTruck,1000,2024-01-01\n",
      "1099-NEC": "vendor,ein\nAcme,12-3456789\n",
    };
    for (const spec of CPA_DOC_SPECS) {
      const pdf = routeNamed(`${spec.fileToken}.pdf`, "pdf", "pdf");
      expect(pdf.tool, spec.docType).not.toBeNull();
      assertLiveCommand(pdf);
      const snippet = csvSnippets[spec.docType];
      if (snippet !== undefined) {
        const csv = routeNamed(`${spec.fileToken}.csv`, "csv", "text", snippet);
        expect(csv.docType, spec.docType).toBe(spec.docType);
        expect(csv.tool).not.toBeNull();
        assertLiveCommand(csv);
      }
    }
  });

  it("routes Trial Balance, bank, payroll, sales-tax, 1099, and asset CSVs to live suite CLIs", () => {
    const tb = routeNamed(
      "prior-year-tb-2025.csv",
      "csv",
      "text",
      "account_code,account_name,debit,credit\n1000,Chase Business Checking,78400.00,0.00\n1010,Wells Fargo Savings,22100.00,0.00\n",
    );
    expect(tb.docType).toBe("Trial Balance");
    expect(tb.argv).toEqual(["npx", "sa", "migrate", "import", tb.autoName, "--source", "trial-balance"]);

    const bank = routeNamed("upload_001.csv", "csv", "text", "date,description,amount,balance\n2026-01-02,Chase ACH,10,10\n");
    expect(bank.docType).toBe("Bank Statement");
    expect(bank.argv).toEqual(["npx", "sa", "intake", bank.autoName, "--as", "owner"]);

    const payroll = routeNamed("doc2.csv", "csv", "text", "gross_pay,net_pay,federal_tax\n10,8,1\n");
    expect(payroll.argv.slice(0, 3)).toEqual(["npx", "spay", "ui"]);

    const sales = routeNamed("export.csv", "csv", "text", "state,jurisdiction,gross_sales,tax_collected\nLA,Orleans,1,1\n");
    expect(sales.argv.slice(0, 3)).toEqual(["npx", "sst", "return-prep"]);
    expect(sales.argv).toContain("--sales");

    const vendor = routeNamed("vendors.csv", "csv", "text", "contractor,ssn,1099\nPat,0000,1\n");
    expect(vendor.argv.slice(0, 3)).toEqual(["npx", "sef", "import-csv"]);
    expect(vendor.argv).toContain("--file");

    const assets = routeNamed("assets.csv", "csv", "text", "asset,cost,depreciation\nVan,1,1\n");
    expect(assets.argv).toEqual(["npx", "sfa", "import-csv", "--file", assets.autoName]);
  });

  it("routes OOXML and legacy Office files to extract CLIs that exist", () => {
    const xlsx = routeNamed("Payroll_Register.xlsx", "xlsx", "ooxml");
    expect(xlsx.argv).toEqual(["npx", "sovereign-ooxml-text-extract", "extract", xlsx.autoName]);
    const xls = routeNamed("ledger.xls", "xls", "legacy-office");
    expect(xls.argv).toEqual(["npx", "sovereign-legacy-office-extract", "extract", xls.autoName]);
    assertLiveCommand(xlsx);
    assertLiveCommand(xls);
  });
});

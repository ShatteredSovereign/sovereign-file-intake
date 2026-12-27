import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { computeCpaGapReport } from "../src/cpaChecklist.js";
import { detectCpaContentHits } from "../src/cpaContent.js";
import { resolveEngagementType } from "../src/cpaEngage.js";
import { intakeCpaFile } from "../src/cpaPacket.js";
import { suiteModulesFor } from "../src/cpaRouteMap.js";

const tmpDirs: string[] = [];

const FIXTURES: ReadonlyArray<{ name: string; body: string; docType: string }> = [
  {
    name: "chase-checking-jan-2026.csv",
    body: "Date,Description,Amount,Balance\n2026-01-02,Chase ACH Deposit,1200.00,5400.00\n2026-01-03,Office Depot,-45.12,5354.88\n",
    docType: "Bank Statement",
  },
  {
    name: "prior-year-tb-2025.csv",
    body: "Account,Account_Code,Debit,Credit,Balance\nCash,1000,5000.00,0.00,5000.00\nRevenue,4000,0.00,12000.00,-7000.00\n",
    docType: "Trial Balance",
  },
  {
    name: "payroll-summary-q1.pdf",
    body: "%PDF-1.7\nPayroll Summary Q1 2026\nEmployee Gross Pay Net Pay Federal Withholding\n%%EOF",
    docType: "Payroll Register",
  },
  {
    name: "w2-2025.pdf",
    body: "%PDF-1.7\nForm W-2 Wage and Tax Statement 2025\n%%EOF",
    docType: "W-2",
  },
  {
    name: "1099-nec-vendor.csv",
    body: "Vendor,TIN,EIN,Nonemployee_Compensation\nAcme LLC,12-3456789,12-3456789,15000.00\n",
    docType: "1099-NEC",
  },
  {
    name: "sales-tax-q1-la.csv",
    body: "State,Parish,Taxable_Sales,Sales_Tax\nLA,Orleans,10000.00,500.00\n",
    docType: "Sales Tax Report",
  },
];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-content-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

describe("content-based CPA classification and suite routing", () => {
  it("classifies realistic client packets from filenames and bounded contents", async () => {
    const dir = await makeTempDir();
    const files = [];
    for (const fixture of FIXTURES) {
      const filePath = path.join(dir, fixture.name);
      await fs.writeFile(filePath, fixture.body);
      const packet = await intakeCpaFile(filePath, { decode: true });
      expect(packet.classification.docType, fixture.name).toBe(fixture.docType);
      expect(packet.classification.confidence).toBeGreaterThanOrEqual(0.5);
      expect(packet.route.tool).not.toBeNull();
      expect(packet.route.action).toBe("extract");
      files.push({ label: fixture.name, classification: packet.classification });
    }
    const books = computeCpaGapReport(files, { engagementType: "bookkeeping" });
    expect(books.completionPercent).toBeGreaterThan(0);
    expect(books.received).toEqual(expect.arrayContaining(["Bank Statement", "Trial Balance", "Payroll Register"]));
    const scorp = computeCpaGapReport(files, { engagementType: "1120-S" });
    expect(scorp.engagementType).toBe("1120s_scorp");
    expect(scorp.completionPercent).toBeGreaterThan(0);
  });

  it("classifies generic filenames from CSV, JSON, and PDF content signatures", () => {
    expect(classifyCpaDocument({
      fileName: "export.csv",
      declaredExtension: ".csv",
      textSnippet: "Date,Description,Amount,Balance\n2026-01-02,Deposit,10,10\n",
    }).docType).toBe("Bank Statement");
    expect(classifyCpaDocument({
      fileName: "ledger.csv",
      declaredExtension: ".csv",
      textSnippet: "acct,debit,credit,balance\n1000,5,0,5\n",
    }).docType).toBe("Trial Balance");
    expect(classifyCpaDocument({
      fileName: "q1.json",
      declaredExtension: ".json",
      textSnippet: "{\"employee\":\"A\",\"gross_pay\":10,\"net_pay\":8,\"fica\":1}",
    }).docType).toBe("Payroll Register");
    expect(classifyCpaDocument({
      fileName: "scan.pdf",
      declaredExtension: ".pdf",
      textSnippet: "Form 941 Quarterly Federal Tax Return",
    }).docType).toBe("Form 941");
    expect(classifyCpaDocument({
      fileName: "scan.pdf",
      declaredExtension: ".pdf",
      textSnippet: "Exemption Certificate for resale",
    }).docType).toBe("Exemption Certificate");
    expect(detectCpaContentHits("")).toEqual([]);
    expect(detectCpaContentHits("State,County,Taxable_Sales,Sales_Tax\nLA,Orleans,1,1\n")[0]?.docType).toBe("Sales Tax Report");
  });

  it("keeps Trial Balance CSVs that mention bank names and classifies opaque CSV headers", async () => {
    const tbBody = [
      "account_code,account_name,debit,credit",
      "1000,Chase Business Checking,78400.00,0.00",
      "1010,Wells Fargo Savings,22100.00,0.00",
      "1020,Bank of America Operating,1500.00,0.00",
    ].join("\n");
    const tb = classifyCpaDocument({
      fileName: "prior-year-tb-2025.csv",
      declaredExtension: ".csv",
      textSnippet: tbBody,
    });
    expect(tb.docType).toBe("Trial Balance");
    expect(tb.matchedSignals.some((signal) => signal.rule === "content:tb-headers")).toBe(true);
    const scorp = computeCpaGapReport(
      [{ label: "prior-year-tb-2025.csv", classification: tb }],
      { engagementType: "1120-S" },
    );
    expect(scorp.received).toContain("Trial Balance");
    expect(scorp.missing).not.toContain("Trial Balance");

    const opaque: ReadonlyArray<{ fileName: string; snippet: string; docType: string }> = [
      { fileName: "upload_001.csv", snippet: tbBody, docType: "Trial Balance" },
      { fileName: "doc2.csv", snippet: "gross_pay,net_pay,fica,federal_tax\n5000,3800,380,400\n", docType: "Payroll Register" },
      { fileName: "export.csv", snippet: "date,description,amount,balance\n2026-01-02,Deposit,10,10\n", docType: "Bank Statement" },
      { fileName: "upload_001.csv", snippet: "vendor,ein,tin\nAcme LLC,12-3456789,12-3456789\n", docType: "1099-NEC" },
      { fileName: "doc2.csv", snippet: "state,parish,taxable,sales_tax\nLA,Orleans,100,5\n", docType: "Sales Tax Report" },
    ];
    for (const row of opaque) {
      const classified = classifyCpaDocument({
        fileName: row.fileName,
        declaredExtension: ".csv",
        textSnippet: row.snippet,
      });
      expect(classified.docType, row.fileName).toBe(row.docType);
      expect(classified.docType).not.toBe("Unknown");
      expect(classified.docType).not.toBe("Unclassified");
    }

    const dir = await makeTempDir();
    const tbPath = path.join(dir, "prior-year-tb-2025.csv");
    await fs.writeFile(tbPath, `${tbBody}\n`);
    const packet = await intakeCpaFile(tbPath, { decode: true });
    expect(packet.classification.docType).toBe("Trial Balance");
    expect(packet.route.tool).not.toBeNull();
    expect(packet.route.argv.join(" ")).toContain("migrate import");
    expect(packet.route.command).not.toContain("--input");
  });

  it("resolves entity-type aliases and maps classified docs to suite modules", () => {
    expect(resolveEngagementType("1040")).toBe("1040_individual");
    expect(resolveEngagementType("1120-S")).toBe("1120s_scorp");
    expect(resolveEngagementType("1065")).toBe("1065_partnership");
    expect(resolveEngagementType("1120")).toBe("1120_ccorp");
    expect(resolveEngagementType("bookkeeping")).toBe("small_business_bookkeeping");
    expect(resolveEngagementType("")).toBeNull();
    expect(resolveEngagementType("nope")).toBeNull();
    expect(suiteModulesFor("Trial Balance")).toEqual(["sovereign-workpapers", "sovereign-accounting"]);
    expect(suiteModulesFor("Sales Tax Report")).toEqual(["sovereign-sales-tax"]);
    expect(suiteModulesFor("Fixed Asset Schedule")).toEqual(["sovereign-fixed-assets"]);
    expect(suiteModulesFor("Form 940")).toEqual(["sovereign-payroll"]);
    expect(suiteModulesFor("Unclassified")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { computeCpaGapReport } from "../src/cpaChecklist.js";
import { buildCpaAutoName } from "../src/cpaFileName.js";
import { buildCpaRoutingManifest, routeCpaFile } from "../src/cpaRoute.js";

const PACKET_SIZE = 5000;
const NAMES = [
  "2025_W-2.pdf",
  "1099-NEC.pdf",
  "1099-INT.pdf",
  "Bank_Statement.pdf",
  "Payroll_Register.xlsx",
  "Trial_Balance.csv",
  "scan_unknown.pdf",
] as const;

describe("CPA packet stress", () => {
  it("classifies, gap-checks, and routes a 5,000-file client packet", () => {
    const rssBefore = process.memoryUsage().rss;
    const start = performance.now();
    const files = [];
    const routes = [];
    for (let i = 0; i < PACKET_SIZE; i++) {
      const fileName = `file${i}_${NAMES[i % NAMES.length] ?? "scan.pdf"}`;
      const classification = classifyCpaDocument({ fileName, declaredExtension: ".pdf" });
      const autoName = buildCpaAutoName({
        originalName: fileName,
        docType: classification.docType,
        taxYear: classification.taxYear,
        sizeBytes: 128,
      });
      files.push({ label: fileName, classification });
      routes.push(routeCpaFile({
        sourceName: fileName,
        autoName,
        classification,
        detectedType: fileName.endsWith(".xlsx") ? "xlsx" : fileName.endsWith(".csv") ? "csv" : "pdf",
        intakeRoute: fileName.endsWith(".xlsx") ? "ooxml" : fileName.endsWith(".csv") ? "text" : "pdf",
        reviewFlags: [],
        encryptedPdf: false,
      }));
    }
    const report = computeCpaGapReport(files, { engagementType: "1040_individual", taxYear: 2025 });
    const manifest = buildCpaRoutingManifest(routes);
    const elapsedMs = performance.now() - start;
    const rssAfter = process.memoryUsage().rss;
    const peakRssMiB = Math.max(rssBefore, rssAfter) / (1024 * 1024);
    expect(files).toHaveLength(PACKET_SIZE);
    expect(manifest.files).toHaveLength(PACKET_SIZE);
    expect(report.received).toContain("W-2");
    expect(report.received).not.toContain("1098");
    expect(elapsedMs).toBeLessThan(5000);
    expect(peakRssMiB).toBeLessThan(512);
    expect(JSON.stringify({ elapsedMs, peakRssMiB, count: PACKET_SIZE }).length).toBeGreaterThan(0);
  });
});

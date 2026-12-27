import { describe, expect, it } from "vitest";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { computeCpaGapReport, getEngagementChecklist, parseCpaChecklistJson } from "../src/cpaChecklist.js";
import { neutralizeCsvCell, renderCpaGapCsv, renderCpaGapJson, renderCpaGapMarkdown } from "../src/cpaReports.js";
import type { CpaGapFile } from "../src/cpaChecklist.js";

function gapFile(fileName: string): CpaGapFile {
  return { label: fileName, classification: classifyCpaDocument({ fileName, declaredExtension: ".pdf" }) };
}

describe("CPA engagement checklists and missing-doc gaps", () => {
  it("loads every built-in engagement checklist", () => {
    for (const id of [
      "1040_individual",
      "1120s_scorp",
      "1120_ccorp",
      "1120-S",
      "1040",
      "bookkeeping",
      "1065_partnership",
      "small_business_bookkeeping",
      "audit_review_compilation",
    ]) {
      const list = getEngagementChecklist(id);
      expect(list).not.toBeNull();
      expect((list ?? []).length).toBeGreaterThan(0);
    }
    expect(getEngagementChecklist("constructor")).toBeNull();
    expect(getEngagementChecklist("__proto__")).toBeNull();
  });

  it("computes received, missing, extra, duplicates, and completion for a 1040 packet", () => {
    const files = [
      gapFile("2025_W-2.pdf"),
      gapFile("W-2_copy.pdf"),
      gapFile("1099-INT.pdf"),
      gapFile("notes.pdf"),
    ];
    const report = computeCpaGapReport(files, { engagementType: "1040_individual", taxYear: 2025 });
    expect(report.received).toContain("W-2");
    expect(report.received).toContain("1099-INT");
    expect(report.missing).toContain("Prior-Year 1040");
    expect(report.extraOrUnclassified).toContain("notes.pdf");
    expect(report.duplicateCandidates.length).toBeGreaterThan(0);
    expect(report.completionPercent).toBeGreaterThan(0);
    expect(report.completionPercent).toBeLessThan(100);
  });

  it("supports prior-year carryforward and custom checklist JSON", () => {
    const prior = parseCpaChecklistJson(JSON.stringify({ received: ["W-2", "1099-NEC", "Prior-Year 1040"] }));
    expect(prior).toEqual(["W-2", "1099-NEC", "Prior-Year 1040"]);
    const report = computeCpaGapReport([gapFile("W-2.pdf")], {
      engagementType: "prior_year",
      required: prior ?? [],
    });
    expect(report.missing).toEqual(["1099-NEC", "Prior-Year 1040"]);
    expect(parseCpaChecklistJson("{")).toBeNull();
    expect(parseCpaChecklistJson(JSON.stringify({ required: ["not-a-type"] }))).toBeNull();
    expect(parseCpaChecklistJson(JSON.stringify(["W-2", "Unknown"]))).toEqual(["W-2", "Unknown"]);
    expect(parseCpaChecklistJson("42")).toBeNull();
    expect(computeCpaGapReport([], { engagementType: "missing", required: [] }).completionPercent).toBe(0);
  });

  it("renders Markdown, JSON, and CSV missing-docs requests", () => {
    const report = computeCpaGapReport([gapFile("W-2.pdf")], { engagementType: "1040_individual", taxYear: 2025 });
    const markdown = renderCpaGapMarkdown(report);
    expect(markdown).toContain("Client Missing-Docs Request");
    expect(markdown).toContain("Prior-Year 1040");
    expect(markdown).toContain("Duplicate candidates");
    const json = JSON.parse(renderCpaGapJson(report)) as { missing: string[] };
    expect(json.missing).toContain("1098");
    const csv = renderCpaGapCsv(report);
    expect(csv.split("\n")[0]).toBe("section,value");
    expect(csv).toContain("missing,1099-NEC");
  });

  it("neutralizes CSV formula injection including leading whitespace (FM-016)", () => {
    expect(neutralizeCsvCell("=CMD(...)")).toBe("'=CMD(...)");
    expect(neutralizeCsvCell("  +1+1")).toBe("'  +1+1");
    expect(neutralizeCsvCell("\t@SUM(...)")).toBe("'\t@SUM(...)");
    expect(neutralizeCsvCell("-2+3")).toBe("'-2+3");
    expect(neutralizeCsvCell("plain")).toBe("plain");
    const report = computeCpaGapReport([{ label: "=CMD(calc)", classification: classifyCpaDocument({ fileName: "notes.pdf" }) }], {
      engagementType: "1040_individual",
    });
    expect(renderCpaGapCsv(report)).toContain("'=CMD(calc)");
  });
});

/**
 * Client-ready missing-document request renderers with CSV formula neutralization.
 *
 * @packageDocumentation
 */
import { redactTinText } from "./cpaTinHygiene.js";
import type { CpaGapReport } from "./cpaTypes.js";

const FORMULA_PREFIXES: ReadonlySet<string> = new Set(["=", "+", "-", "@"]);
const CSV_QUOTE = "\"";

function firstNonPadIndex(cell: string): number {
  let i = 0;
  while (i < cell.length && (cell[i] === " " || cell[i] === "\t" || cell[i] === "\r")) i += 1;
  return i;
}

function isFormulaLead(cell: string): boolean {
  if (cell.startsWith("\t") || cell.startsWith("\r")) return true;
  return FORMULA_PREFIXES.has(cell[firstNonPadIndex(cell)] ?? "");
}

/** Prefix spreadsheet formula cells with a neutralizing apostrophe. */
export function neutralizeCsvCell(cell: string): string {
  const redacted = redactTinText(cell);
  return isFormulaLead(redacted) ? `'${redacted}` : redacted;
}

function csvEscape(cell: string): string {
  const safe = neutralizeCsvCell(cell);
  if (!safe.includes(",") && !safe.includes(CSV_QUOTE) && !safe.includes("\n") && !safe.includes("\r")) {
    return safe;
  }
  return `${CSV_QUOTE}${safe.split(CSV_QUOTE).join(`${CSV_QUOTE}${CSV_QUOTE}`)}${CSV_QUOTE}`;
}

function csvRow(cells: readonly string[]): string {
  return cells.map(csvEscape).join(",");
}

/** Render a gap report as deterministic JSON with TIN redaction. */
export function renderCpaGapJson(report: CpaGapReport): string {
  const safe: CpaGapReport = {
    ...report,
    extraOrUnclassified: report.extraOrUnclassified.map(redactTinText),
    duplicateCandidates: report.duplicateCandidates.map(redactTinText),
  };
  return JSON.stringify(safe, null, 2);
}

function appendMarkdownSection(lines: string[], title: string, items: readonly string[]): void {
  lines.push(``, title);
  if (items.length === 0) lines.push(`- None`);
  for (const item of items) lines.push(`- ${item}`);
}

/** Render a client-ready Markdown missing-docs request. */
export function renderCpaGapMarkdown(report: CpaGapReport): string {
  const year = report.taxYear !== null && Number.isFinite(report.taxYear) ? String(report.taxYear) : "unspecified";
  const lines = [
    `# Client Missing-Docs Request`,
    ``,
    `Engagement: ${report.engagementType}`,
    `Tax year: ${year}`,
    `Completion: ${report.completionPercent.toFixed(1)}%`,
  ];
  appendMarkdownSection(lines, `## Missing`, report.missing);
  appendMarkdownSection(lines, `## Received`, report.received);
  appendMarkdownSection(lines, `## Extra or unclassified`, report.extraOrUnclassified.map(redactTinText));
  appendMarkdownSection(lines, `## Duplicate candidates`, report.duplicateCandidates.map(redactTinText));
  return lines.join("\n");
}

/** Render a gap report as CSV with formula-injection neutralization. */
export function renderCpaGapCsv(report: CpaGapReport): string {
  const rows = [csvRow(["section", "value"])];
  rows.push(csvRow(["engagementType", report.engagementType]));
  rows.push(csvRow(["taxYear", report.taxYear === null ? "" : String(report.taxYear)]));
  rows.push(csvRow(["completionPercent", String(report.completionPercent)]));
  for (const item of report.received) rows.push(csvRow(["received", item]));
  for (const item of report.missing) rows.push(csvRow(["missing", item]));
  for (const item of report.extraOrUnclassified) rows.push(csvRow(["extra_or_unclassified", item]));
  for (const item of report.duplicateCandidates) rows.push(csvRow(["duplicate_candidates", item]));
  return rows.join("\n");
}

const RENDERERS: ReadonlyMap<string, (report: CpaGapReport) => string> = new Map([
  ["markdown", renderCpaGapMarkdown],
  ["json", renderCpaGapJson],
  ["csv", renderCpaGapCsv],
]);

/** Render a missing-docs request in Markdown, JSON, or CSV. */
export function renderCpaGapReport(report: CpaGapReport, format: string): string | null {
  const renderer = RENDERERS.get(format);
  return renderer === undefined ? null : renderer(report);
}

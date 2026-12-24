/**
 * Structured text format detection (JSON, XML, HTML, CSV, Markdown, INI, plain text).
 *
 * @packageDocumentation
 */
import type { DetectedType } from "./types.js";

function advanceQuoteState(line: string, i: number, inQuotes: boolean): { nextIndex: number; inQuotes: boolean } {
  if (inQuotes && line[i + 1] === '"') {
    return { nextIndex: i + 1, inQuotes: true };
  }
  return { nextIndex: i, inQuotes: !inQuotes };
}

function countDelimitedColumns(line: string, delimiter: string): number {
  let count = 1;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      const step = advanceQuoteState(line, i, inQuotes);
      i = step.nextIndex;
      inQuotes = step.inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      count++;
    }
  }
  return count;
}

function looksDelimited(lines: readonly string[], delimiter: string): boolean {
  if (lines.length < 2) return false;
  const sample = lines.slice(0, Math.min(lines.length, 10));
  const firstCols = countDelimitedColumns(sample[0] ?? "", delimiter);
  if (firstCols < 2) return false;
  return sample.slice(1).every((line) => countDelimitedColumns(line, delimiter) === firstCols);
}

function looksLikeJson(trimmed: string, fullFile: boolean): boolean {
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  if (fullFile) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === "object" && parsed !== null;
    } catch {
      return false;
    }
  }
  const second = trimmed.slice(1).trimStart();
  if (trimmed.startsWith("{")) {
    return second.startsWith('"') || second.startsWith("}");
  }
  return /^(\{|\[|"|\]|true|false|null|-?\d)/.test(second);
}

function looksLikeHtml(lower: string): boolean {
  return (
    lower.startsWith("<!doctype html") ||
    lower.startsWith("<html") ||
    lower.startsWith("<head") ||
    lower.startsWith("<body") ||
    (lower.startsWith("<!--") && (lower.includes("<html") || lower.includes("<!doctype html")))
  );
}

function extractXmlTagHeader(trimmed: string): string | null {
  if (!trimmed.startsWith("<") || trimmed.startsWith("<!")) return null;
  const closeBracket = trimmed.indexOf(">");
  const MAX_INI_SECTION_CHARS = 120;
  if (closeBracket <= 1 || closeBracket > MAX_INI_SECTION_CHARS) return null;
  return trimmed.slice(1, closeBracket);
}

function looksLikeXml(trimmed: string): boolean {
  if (trimmed.startsWith("<?xml")) return true;
  const tagHeader = extractXmlTagHeader(trimmed);
  if (tagHeader === null) return false;
  const spaceIdx = tagHeader.indexOf(" ");
  const tagName = (spaceIdx === -1 ? tagHeader : tagHeader.slice(0, spaceIdx)).replace(/\/$/, "");
  if (!/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(tagName)) return false;
  return trimmed.includes(`</${tagName}>`) || tagHeader.endsWith("/");
}

function looksLikeMarkdown(lines: readonly string[]): boolean {
  return lines
    .slice(0, 30)
    .some((line) => line.startsWith("# ") || line.startsWith("## ") || line.startsWith("### ") || line.startsWith("```"));
}

/** Classify decoded text into a specific text format using deterministic structural heuristics. */
export function classifyText(text: string, fullFile: boolean): DetectedType {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "text";
  const lower = trimmed.slice(0, 512).toLowerCase();
  if (looksLikeJson(trimmed, fullFile)) return "json";
  if (looksLikeHtml(lower)) return "html";
  if (looksLikeXml(trimmed)) return "xml";

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);

  if (looksDelimited(lines, "\t")) return "tsv";
  if (looksDelimited(lines, ",")) return "csv";
  if (looksLikeMarkdown(lines)) return "markdown";
  return "text";
}

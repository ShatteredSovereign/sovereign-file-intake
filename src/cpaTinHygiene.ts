/**
 * Detect and redact SSN, EIN, and ITIN values embedded in client filenames.
 *
 * @packageDocumentation
 */
import { containsBoundedNeedle, isAsciiAlnum } from "./cpaNormalize.js";

/** Stable hygiene reason code for TIN-bearing filenames. */
export const TIN_HYGIENE_REASON = "FM-003" as const;
const SSN_DIGIT_COUNT = 9;
const EIN_PREFIX_DIGITS = 2;
const EIN_SUFFIX_DIGITS = 7;
const SSN_GROUP_A = 3;
const SSN_GROUP_B = 2;
const SSN_GROUP_C = 4;
const SEPARATOR_COUNT = 2;
const ASCII_DIGIT_MIN = 48;
const ASCII_DIGIT_MAX = 57;
const ITIN_LEADING_DIGIT = 9;
const LABEL_SCAN_CHARS = 8;
const REDACTED_TOKEN = "REDACTED";

/** Result of scanning one filename for taxpayer identification numbers. */
export interface TinScanResult {
  readonly kinds: readonly ("ssn" | "ein" | "itin")[];
  readonly redacted: string;
}

function isDigitCode(code: number): boolean {
  return code >= ASCII_DIGIT_MIN && code <= ASCII_DIGIT_MAX;
}

function digitAt(text: string, index: number): number | null {
  if (index < 0 || index >= text.length) return null;
  const code = text.charCodeAt(index);
  return isDigitCode(code) ? code - ASCII_DIGIT_MIN : null;
}

function collectDigits(text: string, start: number, count: number): string | null {
  let out = "";
  for (let i = 0; i < count; i++) {
    const digit = digitAt(text, start + i);
    if (digit === null) return null;
    out += String(digit);
  }
  return out;
}

function hasLabelBefore(text: string, index: number): boolean {
  const start = Math.max(0, index - LABEL_SCAN_CHARS);
  const window = text.slice(start, index).toLowerCase();
  if (containsBoundedNeedle(window, "ssn") || containsBoundedNeedle(window, "ein")) return true;
  return containsBoundedNeedle(window, "itin") || containsBoundedNeedle(window, "tin");
}

function classifyNineDigits(digits: string): "ssn" | "itin" {
  const leading = digits.charCodeAt(0) - ASCII_DIGIT_MIN;
  return leading === ITIN_LEADING_DIGIT ? "itin" : "ssn";
}

function matchSeparatedSsn(text: string, index: number, sep: string): string | null {
  const a = collectDigits(text, index, SSN_GROUP_A);
  if (a === null || text[index + SSN_GROUP_A] !== sep) return null;
  const bStart = index + SSN_GROUP_A + 1;
  const b = collectDigits(text, bStart, SSN_GROUP_B);
  if (b === null || text[bStart + SSN_GROUP_B] !== sep) return null;
  const c = collectDigits(text, bStart + SSN_GROUP_B + 1, SSN_GROUP_C);
  return c === null ? null : a + b + c;
}

function matchEin(text: string, index: number): boolean {
  const prefix = collectDigits(text, index, EIN_PREFIX_DIGITS);
  if (prefix === null || text[index + EIN_PREFIX_DIGITS] !== "-") return false;
  return collectDigits(text, index + EIN_PREFIX_DIGITS + 1, EIN_SUFFIX_DIGITS) !== null;
}

function addKind(kinds: Array<"ssn" | "ein" | "itin">, kind: "ssn" | "ein" | "itin"): void {
  if (!kinds.includes(kind)) kinds.push(kind);
}

function tryMatchAt(
  text: string,
  index: number,
): { length: number; kind: "ssn" | "ein" | "itin" } | null {
  const dashed = matchSeparatedSsn(text, index, "-");
  if (dashed !== null) {
    return { length: SSN_DIGIT_COUNT + SEPARATOR_COUNT, kind: classifyNineDigits(dashed) };
  }
  const spaced = matchSeparatedSsn(text, index, " ");
  if (spaced !== null) {
    return { length: SSN_DIGIT_COUNT + SEPARATOR_COUNT, kind: classifyNineDigits(spaced) };
  }
  if (matchEin(text, index)) {
    return { length: EIN_PREFIX_DIGITS + EIN_SUFFIX_DIGITS + 1, kind: "ein" };
  }
  const bare = collectDigits(text, index, SSN_DIGIT_COUNT);
  if (bare === null || !hasLabelBefore(text, index)) return null;
  const after = index + SSN_DIGIT_COUNT;
  if (after < text.length && isAsciiAlnum(text.charCodeAt(after))) return null;
  return { length: SSN_DIGIT_COUNT, kind: classifyNineDigits(bare) };
}

/**
 * Scan a filename for SSN, EIN, and ITIN patterns and return a redacted copy.
 * Raw 9-digit identifiers are replaced with `REDACTED`.
 */
export function scanTinInFileName(fileName: string): TinScanResult {
  const kinds: Array<"ssn" | "ein" | "itin"> = [];
  let redacted = "";
  let i = 0;
  while (i < fileName.length) {
    const hit = digitAt(fileName, i) === null ? null : tryMatchAt(fileName, i);
    if (hit === null) {
      redacted += fileName[i] ?? "";
      i += 1;
      continue;
    }
    addKind(kinds, hit.kind);
    redacted += REDACTED_TOKEN;
    i += hit.length;
  }
  return { kinds, redacted };
}

/** Replace every detected TIN in arbitrary text with `REDACTED`. */
export function redactTinText(input: string): string {
  return scanTinInFileName(input).redacted;
}

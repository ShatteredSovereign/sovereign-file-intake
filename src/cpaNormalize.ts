/**
 * Bounded, ReDoS-safe normalization helpers for CPA filenames and snippets.
 *
 * @packageDocumentation
 */

/** Maximum filename characters scanned by the classifier. */
export const MAX_CPA_NAME_CHARS = 512;
/** Maximum text-snippet characters scanned by the classifier. */
export const MAX_CPA_SNIPPET_CHARS = 65_536;
/** Inclusive lower bound for detected tax years. */
export const MIN_TAX_YEAR = 1990;
/** Inclusive upper bound for detected tax years. */
export const MAX_TAX_YEAR = 2100;
const YEAR_DIGIT_COUNT = 4;
const ASCII_DIGIT_MIN = 48;
const ASCII_DIGIT_MAX = 57;
const ASCII_UPPER_A = 65;
const ASCII_UPPER_Z = 90;
const ASCII_CASE_DELTA = 32;
const ASCII_LOWER_A = 97;
const ASCII_LOWER_Z = 122;
const ASCII_CONTROL_MAX = 31;
const ASCII_TAB = 9;
const ASCII_LF = 10;
const ASCII_CR = 13;
const ASCII_DEL = 127;

/** True when a code unit is an ASCII letter or digit. */
export function isAsciiAlnum(code: number): boolean {
  if (code >= ASCII_DIGIT_MIN && code <= ASCII_DIGIT_MAX) return true;
  if (code >= ASCII_UPPER_A && code <= ASCII_UPPER_Z) return true;
  return code >= ASCII_LOWER_A && code <= ASCII_LOWER_Z;
}

function foldAsciiLower(code: number): number {
  if (code >= ASCII_UPPER_A && code <= ASCII_UPPER_Z) return code + ASCII_CASE_DELTA;
  return code;
}

function inRange(code: number, min: number, max: number): boolean {
  return code >= min && code <= max;
}

function isKeptWhitespace(code: number): boolean {
  return code === ASCII_TAB || code === ASCII_LF || code === ASCII_CR;
}

function isInvisibleOrBidi(code: number): boolean {
  if (isKeptWhitespace(code)) return false;
  if (code <= ASCII_CONTROL_MAX || code === ASCII_DEL || code === 0xfeff) return true;
  if (inRange(code, 0x200b, 0x200f) || inRange(code, 0x202a, 0x202e)) return true;
  return inRange(code, 0x2066, 0x2069);
}

/** Bound a string, strip invisible/bidi marks, and lowercase ASCII letters. */
export function normalizeCpaText(input: string, maxChars: number): string {
  const limit = Number.isFinite(maxChars) && maxChars > 0 ? Math.min(input.length, maxChars) : 0;
  let out = "";
  for (let i = 0; i < limit; i++) {
    const code = foldAsciiLower(input.charCodeAt(i));
    if (isInvisibleOrBidi(code)) continue;
    out += String.fromCharCode(code);
  }
  return out;
}

/** Compact a normalized string to ASCII alphanumeric characters only. */
export function compactCpaText(normalized: string): string {
  let out = "";
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    if (isAsciiAlnum(code)) out += normalized[i] ?? "";
  }
  return out;
}

function isDigitCode(code: number): boolean {
  return code >= ASCII_DIGIT_MIN && code <= ASCII_DIGIT_MAX;
}

function parseYearDigits(text: string, index: number): number | null {
  if (index + YEAR_DIGIT_COUNT > text.length) return null;
  let value = 0;
  for (let i = 0; i < YEAR_DIGIT_COUNT; i++) {
    const code = text.charCodeAt(index + i);
    if (!isDigitCode(code)) return null;
    value = value * 10 + (code - ASCII_DIGIT_MIN);
  }
  return value;
}

function yearBoundariesOk(text: string, index: number): boolean {
  const beforeOk = index === 0 || !isDigitCode(text.charCodeAt(index - 1));
  const afterIndex = index + YEAR_DIGIT_COUNT;
  const afterOk = afterIndex >= text.length || !isDigitCode(text.charCodeAt(afterIndex));
  return beforeOk && afterOk;
}

function yearAt(text: string, index: number): number | null {
  const value = parseYearDigits(text, index);
  if (value === null || !yearBoundariesOk(text, index)) return null;
  if (value < MIN_TAX_YEAR || value > MAX_TAX_YEAR) return null;
  return value;
}

/** Return the first bounded tax year found in normalized text, or null. */
export function detectTaxYear(normalized: string): number | null {
  const lastStart = normalized.length - YEAR_DIGIT_COUNT;
  for (let i = 0; i <= lastStart; i++) {
    const year = yearAt(normalized, i);
    if (year !== null) return year;
  }
  return null;
}

/**
 * True when `needle` occurs in `haystack` on ASCII alphanumeric boundaries.
 * Linear scan using `indexOf`; no regular expressions.
 */
export function containsBoundedNeedle(haystack: string, needle: string): boolean {
  if (needle.length === 0 || haystack.length < needle.length) return false;
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) return false;
    if (needleHitBounded(haystack, idx, needle.length)) return true;
    from = idx + 1;
  }
  return false;
}

function needleHitBounded(haystack: string, idx: number, length: number): boolean {
  const beforeOk = idx === 0 || !isAsciiAlnum(haystack.charCodeAt(idx - 1));
  const after = idx + length;
  const afterOk = after >= haystack.length || !isAsciiAlnum(haystack.charCodeAt(after));
  return beforeOk && afterOk;
}

/**
 * Cross-platform, collision-safe CPA auto-naming with Windows reserved-name guards.
 *
 * @packageDocumentation
 */
import { cpaFileToken } from "./cpaDocCatalog.js";
import { isAsciiAlnum, MAX_CPA_NAME_CHARS, normalizeCpaText } from "./cpaNormalize.js";
import { isHostileFileName, MAX_INTAKE_NAME_CHARS } from "./pathGuard.js";
import { redactTinText } from "./cpaTinHygiene.js";
import type { CpaDocType } from "./cpaTypes.js";

const MAX_SOURCE_TOKEN_CHARS = 48;
const MAX_EXTENSION_CHARS = 8;
const MAX_AUTO_NAME_CHARS = 180;
const SHORT_HASH_HEX_CHARS = 8;
const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;
const UNKNOWN_YEAR_TOKEN = "UNKYEAR";
const FALLBACK_SOURCE = "source";
const WINDOWS_RESERVED: ReadonlySet<string> = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

/** Inputs used to build a deterministic auto-name. */
export interface CpaAutoNameInput {
  readonly originalName: string;
  readonly docType: CpaDocType;
  readonly taxYear: number | null;
  readonly sizeBytes?: number;
}

function fnv1aHex(input: string): string {
  let hash = FNV_OFFSET;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return (hash >>> 0).toString(16).padStart(SHORT_HASH_HEX_CHARS, "0").slice(0, SHORT_HASH_HEX_CHARS);
}

function cleanExtensionChars(ext: string): string {
  let clean = ".";
  for (let i = 1; i < ext.length && clean.length < MAX_EXTENSION_CHARS; i++) {
    const ch = ext[i] ?? "";
    if (isAsciiAlnum(ch.charCodeAt(0))) clean += ch;
  }
  return clean === "." ? "" : clean;
}

function extensionOf(fileName: string): string {
  const base = fileName.replace(/\\/g, "/").split("/").pop() ?? fileName;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return cleanExtensionChars(base.slice(dot).toLowerCase());
}

function asciiToken(normalized: string): string {
  let out = "";
  for (let i = 0; i < normalized.length && out.length < MAX_SOURCE_TOKEN_CHARS; i++) {
    const ch = normalized[i] ?? "";
    out += isAsciiAlnum(ch.charCodeAt(0)) ? ch : "_";
  }
  return collapseUnderscores(out);
}

function guardReservedStem(token: string): string {
  if (token.length === 0) return FALLBACK_SOURCE;
  return WINDOWS_RESERVED.has(token.toUpperCase()) ? `file_${token}` : token;
}

function sanitizeSourceToken(originalName: string): string {
  const redacted = redactTinText(originalName);
  const base = redacted.replace(/\\/g, "/").split("/").pop() ?? redacted;
  const withoutExt = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;
  return guardReservedStem(asciiToken(normalizeCpaText(withoutExt, MAX_CPA_NAME_CHARS)));
}

function collapseUnderscores(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i] ?? "";
    if (ch !== "_") out += ch;
    else if (out.length > 0 && !out.endsWith("_")) out += "_";
  }
  return out.endsWith("_") ? out.slice(0, -1) : out;
}

/**
 * Build `<TaxYear>_<DocType>_<SanitizedSource>_<ShortHash>.<ext>`.
 * Strips path traversal, illegal characters, TINs, and Windows reserved stems.
 */
export function buildCpaAutoName(input: CpaAutoNameInput): string {
  const year = input.taxYear !== null && Number.isFinite(input.taxYear) ? String(input.taxYear) : UNKNOWN_YEAR_TOKEN;
  const typeToken = cpaFileToken(input.docType);
  const source = sanitizeSourceToken(input.originalName);
  const sizePart = input.sizeBytes !== undefined && Number.isFinite(input.sizeBytes) ? String(input.sizeBytes) : "0";
  const hash = fnv1aHex(`${input.originalName}|${sizePart}|${input.docType}`);
  const ext = extensionOf(input.originalName);
  const stem = `${year}_${typeToken}_${source}_${hash}`;
  const clipped = stem.length > MAX_AUTO_NAME_CHARS ? stem.slice(0, MAX_AUTO_NAME_CHARS) : stem;
  const safeStem = WINDOWS_RESERVED.has(clipped.toUpperCase()) ? `file_${clipped}` : clipped;
  return `${safeStem}${ext}`;
}

const ASCII_CONTROL_MAX = 31;
const ASCII_DEL = 127;

function stripDisplayControls(input: string): string {
  let out = "";
  for (let i = 0; i < input.length && out.length < MAX_INTAKE_NAME_CHARS; i++) {
    const code = input.charCodeAt(i);
    if (code <= ASCII_CONTROL_MAX || code === ASCII_DEL) continue;
    out += input[i] ?? "";
  }
  return out.replace(/[. ]+$/g, "").replace(/:/g, "_");
}

/** Sanitize a single path segment for logs and manifests after TIN redaction. */
export function sanitizeCpaDisplayName(fileName: string): string {
  const redacted = redactTinText(fileName);
  const base = stripDisplayControls(redacted.replace(/\\/g, "/").split("/").pop() ?? redacted);
  if (base === "." || base === ".." || base.length === 0) return FALLBACK_SOURCE;
  if (!isHostileFileName(base)) return base;
  return guardReservedStem(asciiToken(normalizeCpaText(base, MAX_CPA_NAME_CHARS)));
}

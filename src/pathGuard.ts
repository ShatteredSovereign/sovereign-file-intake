/**
 * Fail-closed path, filename, and intake-root confinement checks.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import { confineToRoot, walkIntakeComponents, type PathGuardResult } from "./pathContain.js";
import type { ReviewFlag } from "./types.js";

export type { PathGuardResult } from "./pathContain.js";

/** Maximum accepted path string length. */
export const MAX_INTAKE_PATH_CHARS = 4096;
/** Maximum accepted filename length. */
export const MAX_INTAKE_NAME_CHARS = 255;
const WINDOWS_RESERVED: ReadonlySet<string> = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);
// eslint-disable-next-line no-control-regex -- hostile filename control and bidi marks
const HOSTILE_NAME_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)|%(?:25)+(?:2e|2f|5c)/i;

function fail(flag: ReviewFlag, sizeBytes = 0): PathGuardResult {
  return { ok: false, flag, sizeBytes };
}

/** Split a path on both POSIX and Windows separators. */
export function splitPathSegments(input: string): string[] {
  return input.replace(/\\/g, "/").split("/").filter((part) => part.length > 0);
}

function decodePercentLayers(input: string): string {
  let current = input;
  for (let i = 0; i < 2; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) return current;
      current = next;
    } catch {
      return current;
    }
  }
  return current;
}

function decodedLooksHostile(original: string, decoded: string): boolean {
  if (decoded === original) return false;
  return decoded.includes("..") || decoded.includes("/") || decoded.includes("\\");
}

/** True when a path contains encoded traversal or mixed encoded separators. */
export function hasEncodedTraversal(input: string): boolean {
  if (ENCODED_TRAVERSAL_RE.test(input)) return true;
  return decodedLooksHostile(input, decodePercentLayers(input));
}

function reservedStem(fileName: string): string {
  const trimmed = fileName.replace(/[. ]+$/g, "");
  const dot = trimmed.lastIndexOf(".");
  const stem = dot <= 0 ? trimmed : trimmed.slice(0, dot);
  return stem.toUpperCase();
}

function hasHostileNameChars(fileName: string): boolean {
  if (HOSTILE_NAME_RE.test(fileName)) return true;
  return fileName.includes(":") || fileName.includes("\0");
}

function hasBadNameShape(fileName: string): boolean {
  if (fileName.length === 0 || fileName.length > MAX_INTAKE_NAME_CHARS) return true;
  if (/[. ]$/.test(fileName)) return true;
  return fileName === "." || fileName === "..";
}

/** True when a filename is reserved, oversized, colon-bearing, or control-laden. */
export function isHostileFileName(fileName: string): boolean {
  if (hasBadNameShape(fileName) || hasHostileNameChars(fileName)) return true;
  return WINDOWS_RESERVED.has(reservedStem(fileName));
}

function lexicalGuard(filePath: string): PathGuardResult | null {
  if (filePath.length === 0 || filePath.length > MAX_INTAKE_PATH_CHARS) return fail("path_escape");
  if (filePath.includes("\0")) return fail("suspicious_filename");
  if (hasEncodedTraversal(filePath)) return fail("path_escape");
  if (isHostileFileName(path.basename(filePath.replace(/\\/g, "/")))) return fail("suspicious_filename");
  return null;
}

/**
 * Validate an intake path before open: hostile names, encoded traversal,
 * intermediate symlink escapes, loops, and optional root confinement.
 */
export async function guardIntakePath(filePath: string, intakeRoot?: string): Promise<PathGuardResult> {
  const lexical = lexicalGuard(filePath);
  if (lexical !== null) return lexical;
  const walked = await walkIntakeComponents(filePath, intakeRoot);
  if (!walked.ok) return walked;
  if (intakeRoot === undefined) return { ok: true };
  return confineToRoot(filePath, intakeRoot);
}

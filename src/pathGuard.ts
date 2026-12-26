/**
 * Fail-closed path, filename, and intake-root confinement checks.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ReviewFlag } from "./types.js";

/** Maximum accepted path string length. */
export const MAX_INTAKE_PATH_CHARS = 4096;
/** Maximum accepted filename length. */
export const MAX_INTAKE_NAME_CHARS = 255;
const MAX_COMPONENT_WALK = 256;
const WINDOWS_RESERVED: ReadonlySet<string> = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);
// eslint-disable-next-line no-control-regex -- hostile filename control and bidi marks
const HOSTILE_NAME_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c)|%(?:25)+(?:2e|2f|5c)/i;

/** Result of a pre-open intake path check. */
export type PathGuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly flag: ReviewFlag; readonly sizeBytes: number };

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

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

async function realPathOrNull(target: string): Promise<string | null> {
  try {
    return await fs.realpath(target);
  } catch {
    return null;
  }
}

async function lstatOrNull(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(target);
  } catch {
    return null;
  }
}

async function rejectEscapingSymlink(current: string, intakeRoot: string | undefined, sawDotDot: boolean): Promise<PathGuardResult | null> {
  if (intakeRoot === undefined) return sawDotDot ? fail("path_escape") : null;
  const real = await realPathOrNull(current);
  const realRoot = await realPathOrNull(intakeRoot);
  if (real === null || realRoot === null || !isInsideRoot(realRoot, real)) return fail("path_escape");
  return null;
}

function unresolvedAbsolute(filePath: string): string {
  const unified = filePath.replace(/\\/g, "/");
  if (unified.startsWith("/")) return unified;
  return `${process.cwd().replace(/\\/g, "/")}/${unified}`;
}

async function walkComponents(filePath: string, intakeRoot: string | undefined): Promise<PathGuardResult> {
  const parts = splitPathSegments(unresolvedAbsolute(filePath));
  if (parts.length > MAX_COMPONENT_WALK) return fail("path_escape");
  let current = "";
  let lastWasSymlink = false;
  for (const part of parts) {
    const stepped = await stepWalk({ current, part, lastWasSymlink, intakeRoot });
    if (!stepped.ok) return stepped.result;
    current = stepped.current;
    lastWasSymlink = stepped.lastWasSymlink;
  }
  return { ok: true };
}

async function stepWalk(req: {
  readonly current: string;
  readonly part: string;
  readonly lastWasSymlink: boolean;
  readonly intakeRoot: string | undefined;
}): Promise<{ ok: true; current: string; lastWasSymlink: boolean } | { ok: false; result: PathGuardResult }> {
  if (req.part === ".") return { ok: true, current: req.current, lastWasSymlink: req.lastWasSymlink };
  if (req.part === "..") {
    if (req.lastWasSymlink) return { ok: false, result: fail("path_escape") };
    return { ok: true, current: parentPath(req.current), lastWasSymlink: false };
  }
  const current = req.current.length === 0 ? `/${req.part}` : path.join(req.current, req.part);
  const checked = await checkWalkComponent(current, req.intakeRoot);
  if (checked.result !== null) return { ok: false, result: checked.result };
  return { ok: true, current, lastWasSymlink: checked.isSymlink };
}

function parentPath(current: string): string {
  if (current.length === 0 || current === "/") return "/";
  return path.dirname(current);
}

async function checkWalkComponent(
  current: string,
  intakeRoot: string | undefined,
): Promise<{ result: PathGuardResult | null; isSymlink: boolean }> {
  const stat = await lstatOrNull(current);
  if (stat === null) return { result: fail("unreadable_file"), isSymlink: false };
  if (!stat.isSymbolicLink()) return { result: null, isSymlink: false };
  const escaped = await rejectEscapingSymlink(current, intakeRoot, false);
  return { result: escaped, isSymlink: true };
}

async function confineToRoot(filePath: string, intakeRoot: string): Promise<PathGuardResult> {
  const realRoot = await realPathOrNull(intakeRoot);
  if (realRoot === null) return fail("unreadable_file");
  const parent = path.dirname(path.resolve(filePath));
  const realParent = await realPathOrNull(parent);
  if (realParent === null) return fail("path_escape");
  const candidate = path.join(realParent, path.basename(filePath));
  if (!isInsideRoot(realRoot, realParent) || !isInsideRoot(realRoot, candidate)) return fail("path_escape");
  return { ok: true };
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
  const walked = await walkComponents(filePath, intakeRoot);
  if (!walked.ok) return walked;
  if (intakeRoot === undefined) return { ok: true };
  return confineToRoot(filePath, intakeRoot);
}

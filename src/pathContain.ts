/**
 * Cross-platform intake-root confinement with realpath canonicalization.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ReviewFlag } from "./types.js";

const MAX_COMPONENT_WALK = 256;

/** Result of a pre-open intake path check. */
export type PathGuardResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly flag: ReviewFlag; readonly sizeBytes: number };

function fail(flag: ReviewFlag, sizeBytes = 0): PathGuardResult {
  return { ok: false, flag, sizeBytes };
}

function pathApi(platform: NodeJS.Platform): path.PlatformPath {
  return platform === "win32" ? path.win32 : path.posix;
}

function comparablePath(input: string, platform: NodeJS.Platform): string {
  const resolved = pathApi(platform).resolve(input);
  return platform === "win32" ? resolved.toLowerCase() : resolved;
}

/** True when `candidate` is the root or a descendant after separator/case normalization. */
export function isInsideRoot(
  root: string,
  candidate: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const api = pathApi(platform);
  const rel = api.relative(comparablePath(root, platform), comparablePath(candidate, platform));
  return rel === "" || (!rel.startsWith("..") && !api.isAbsolute(rel));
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

/** On POSIX, treat `\` as a hostile separator so mixed `..` paths cannot hide. */
export function normalizeIntakePath(filePath: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? filePath : filePath.replace(/\\/g, "/");
}

function absoluteUnresolved(filePath: string): string {
  const normalized = normalizeIntakePath(filePath);
  return path.isAbsolute(normalized) ? normalized : path.join(process.cwd(), normalized);
}

function walkStart(filePath: string): { readonly root: string; readonly parts: string[] } {
  const absolute = absoluteUnresolved(filePath);
  const parsed = path.parse(absolute);
  const parts = absolute.slice(parsed.root.length).split(/[\\/]+/).filter((part) => part.length > 0);
  return { root: parsed.root, parts };
}

async function symlinkEscapesRoot(current: string, intakeRoot: string): Promise<boolean> {
  const realRoot = await realPathOrNull(normalizeIntakePath(intakeRoot));
  if (realRoot === null) return true;
  const parentReal = await realPathOrNull(path.dirname(current));
  if (parentReal === null) return true;
  if (!isInsideRoot(realRoot, parentReal)) return false;
  const realTarget = await realPathOrNull(current);
  return realTarget === null || !isInsideRoot(realRoot, realTarget);
}

async function checkWalkComponent(
  current: string,
  intakeRoot: string | undefined,
): Promise<{ result: PathGuardResult | null; isSymlink: boolean }> {
  const stat = await lstatOrNull(current);
  if (stat === null) return { result: fail("unreadable_file"), isSymlink: false };
  if (!stat.isSymbolicLink()) return { result: null, isSymlink: false };
  if (intakeRoot === undefined) return { result: null, isSymlink: true };
  if (await symlinkEscapesRoot(current, intakeRoot)) return { result: fail("path_escape"), isSymlink: true };
  return { result: null, isSymlink: true };
}

function parentPath(current: string): string {
  const parent = path.dirname(current);
  return parent.length === 0 ? current : parent;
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
  const current = path.join(req.current, req.part);
  const checked = await checkWalkComponent(current, req.intakeRoot);
  if (checked.result !== null) return { ok: false, result: checked.result };
  return { ok: true, current, lastWasSymlink: checked.isSymlink };
}

/** Walk path components without collapsing `..`, allowing ancestor OS symlinks. */
export async function walkIntakeComponents(filePath: string, intakeRoot: string | undefined): Promise<PathGuardResult> {
  const started = walkStart(filePath);
  if (started.parts.length > MAX_COMPONENT_WALK) return fail("path_escape");
  let current = started.root;
  let lastWasSymlink = false;
  for (const part of started.parts) {
    const stepped = await stepWalk({ current, part, lastWasSymlink, intakeRoot });
    if (!stepped.ok) return stepped.result;
    current = stepped.current;
    lastWasSymlink = stepped.lastWasSymlink;
  }
  return { ok: true };
}

async function confinedCandidate(filePath: string): Promise<string | null> {
  const normalized = normalizeIntakePath(filePath);
  const realFile = await realPathOrNull(normalized);
  if (realFile !== null) return realFile;
  const parent = path.dirname(path.resolve(normalized));
  const realParent = await realPathOrNull(parent);
  if (realParent === null) return null;
  return path.join(realParent, path.basename(normalized));
}

/** Confine a path to `intakeRoot` after canonicalizing both sides with realpath. */
export async function confineToRoot(filePath: string, intakeRoot: string): Promise<PathGuardResult> {
  const realRoot = await realPathOrNull(normalizeIntakePath(intakeRoot));
  if (realRoot === null) return fail("unreadable_file");
  const candidate = await confinedCandidate(filePath);
  if (candidate === null) return fail("unreadable_file");
  return isInsideRoot(realRoot, candidate) ? { ok: true } : fail("path_escape");
}

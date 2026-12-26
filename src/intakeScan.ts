/**
 * Bounded directory intake expansion that never follows symlink entries.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isHostileFileName, splitPathSegments } from "./pathGuard.js";

/** Maximum files collected from directory intake walks. */
export const MAX_SCAN_FILES = 10_000;
/** Maximum directory recursion depth during intake walks. */
export const MAX_SCAN_DEPTH = 32;

/** One expanded intake path and the root it must stay inside. */
export interface IntakeScanEntry {
  readonly path: string;
  readonly root?: string;
}

/** Expanded intake paths or a fail-closed scan error. */
export interface IntakeScanResult {
  readonly entries: readonly IntakeScanEntry[];
  readonly error?: string;
}

interface WalkState {
  readonly files: IntakeScanEntry[];
  error?: string;
}

async function lstatOrNull(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(target);
  } catch {
    return null;
  }
}

function rejectName(name: string): boolean {
  return name === "." || name === ".." || splitPathSegments(name).includes("..") || isHostileFileName(name);
}

async function walkDirectory(dirPath: string, root: string, depth: number, state: WalkState): Promise<void> {
  if (state.error !== undefined) return;
  if (depth > MAX_SCAN_DEPTH) {
    state.error = `Directory scan exceeded max depth ${MAX_SCAN_DEPTH}.`;
    return;
  }
  let names: string[];
  try {
    names = await fs.readdir(dirPath);
  } catch {
    state.error = `Unable to read intake directory: ${dirPath}`;
    return;
  }
  names.sort();
  for (const name of names) {
    await visitEntry({ entryPath: path.join(dirPath, name), name, root, depth, state });
    if (state.error !== undefined) return;
  }
}

async function visitEntry(req: {
  readonly entryPath: string;
  readonly name: string;
  readonly root: string;
  readonly depth: number;
  readonly state: WalkState;
}): Promise<void> {
  if (rejectName(req.name)) {
    req.state.files.push({ path: req.entryPath, root: req.root });
    return;
  }
  const stat = await lstatOrNull(req.entryPath);
  if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) {
    pushFile(req.state, req.entryPath, req.root);
    return;
  }
  await walkDirectory(req.entryPath, req.root, req.depth + 1, req.state);
}

function pushFile(state: WalkState, entryPath: string, root: string): void {
  if (state.files.length >= MAX_SCAN_FILES) {
    state.error = `Directory scan exceeded max files ${MAX_SCAN_FILES}.`;
    return;
  }
  state.files.push({ path: entryPath, root });
}

async function expandOne(inputPath: string, intakeRoot: string | undefined, state: WalkState): Promise<void> {
  const stat = await lstatOrNull(inputPath);
  if (stat !== null && stat.isDirectory() && !stat.isSymbolicLink()) {
    await walkDirectory(inputPath, inputPath, 0, state);
    return;
  }
  const entry: IntakeScanEntry = intakeRoot === undefined ? { path: inputPath } : { path: inputPath, root: intakeRoot };
  state.files.push(entry);
}

/**
 * Expand file and directory arguments into a bounded, deterministic path list.
 * Directory symlinks are not walked; they are returned as rejectable entries.
 */
export async function expandIntakePaths(
  inputPaths: readonly string[],
  intakeRoot?: string,
): Promise<IntakeScanResult> {
  const state: WalkState = { files: [] };
  for (const inputPath of inputPaths) {
    await expandOne(inputPath, intakeRoot, state);
    if (state.error !== undefined) return { entries: state.files, error: state.error };
  }
  return { entries: state.files };
}

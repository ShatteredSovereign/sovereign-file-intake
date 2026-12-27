/**
 * Fail-closed directory and output-path checks for UI scan and packet writes.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import { confineToRoot, walkIntakeComponents } from "./pathContain.js";
import { classifyUnsafePath, unsafePathMessage } from "./safePath.js";

/** Result of validating a caller-supplied local directory. */
export type SafeDirResult =
  | { readonly ok: true; readonly realPath: string }
  | { readonly ok: false; readonly error: string };

async function lstatOrNull(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | null> {
  try {
    return await fs.lstat(target);
  } catch (err) {
    void err;
    return null;
  }
}

async function realpathOrNull(target: string): Promise<string | null> {
  try {
    return await fs.realpath(target);
  } catch (err) {
    void err;
    return null;
  }
}

function refuseUnsafe(input: string, label: string): string | null {
  const unsafe = classifyUnsafePath(input);
  return unsafe === null ? null : unsafePathMessage(unsafe, label);
}

function failDir(error: string): SafeDirResult {
  return { ok: false, error };
}

async function inspectDirectory(input: string, label: string): Promise<SafeDirResult> {
  const walked = await walkIntakeComponents(input, undefined);
  if (!walked.ok) return failDir(`Refusing ${label} that failed path confinement.`);
  const stat = await lstatOrNull(input);
  if (stat === null) return failDir(`Could not read ${label}.`);
  if (stat.isSymbolicLink()) return failDir(`Refusing ${label} that is a symbolic link.`);
  if (!stat.isDirectory()) return failDir(`${label} must be a directory.`);
  const realPath = await realpathOrNull(input);
  if (realPath === null) return failDir(`Could not resolve ${label}.`);
  const resolved = refuseUnsafe(realPath, label);
  if (resolved !== null) return failDir(resolved);
  return { ok: true, realPath };
}

/** Validate an existing local directory: no traversal, vault, or symlink escape. */
export async function resolveSafeDirectory(input: string, label: string): Promise<SafeDirResult> {
  if (input.trim() === "") return failDir(`${label} is required.`);
  const lexical = refuseUnsafe(input, label);
  if (lexical !== null) return failDir(lexical);
  return inspectDirectory(input, label);
}

async function ensureOutputDir(outputDir: string): Promise<SafeDirResult> {
  const existing = await lstatOrNull(outputDir);
  if (existing === null) {
    await fs.mkdir(outputDir, { recursive: true });
  }
  return resolveSafeDirectory(outputDir, "output directory");
}

/** Create or reuse a safe output directory and refuse vault/traversal/symlink paths. */
export async function resolveSafeOutputDir(input: string): Promise<SafeDirResult> {
  if (input.trim() === "") return { ok: false, error: "output directory is required." };
  const lexical = refuseUnsafe(input, "output directory");
  if (lexical !== null) return { ok: false, error: lexical };
  try {
    return await ensureOutputDir(input);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not create output directory." };
  }
}

/** Confine a file path to a previously validated directory root. */
export async function confineUiPath(filePath: string, root: string): Promise<boolean> {
  if (filePath.trim() === "" || root.trim() === "") return false;
  const confined = await confineToRoot(filePath, root);
  return confined.ok;
}

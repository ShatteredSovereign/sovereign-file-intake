/**
 * Load a local CHANGELOG.md or user-specified release manifest. Zero network calls.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { classifyUnsafePath, unsafePathMessage } from "./safePath.js";

const MAX_CHANGELOG_BYTES = 1_048_576;
const MAX_ROOT_WALK = 6;

/** Result of reading a local changelog or manifest file. */
export type ChangelogLoadResult =
  | { readonly ok: true; readonly text: string; readonly path: string }
  | { readonly ok: false; readonly error: string };

function readBoundedFile(filePath: string): string | null {
  let fd: number | undefined;
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_CHANGELOG_BYTES) return null;
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(MAX_CHANGELOG_BYTES);
    const bytes = fs.readSync(fd, buf, 0, MAX_CHANGELOG_BYTES, 0);
    return buf.subarray(0, bytes).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function findPackageRoot(scriptPath: string | undefined): string | null {
  if (scriptPath === undefined || scriptPath.trim() === "") return null;
  let dir = path.dirname(path.resolve(scriptPath));
  for (let i = 0; i < MAX_ROOT_WALK; i += 1) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

function candidateRoots(scriptPath: string | undefined, cwd: string): string[] {
  const roots: string[] = [];
  const packageRoot = findPackageRoot(scriptPath);
  if (packageRoot !== null) roots.push(packageRoot);
  if (cwd.trim() !== "" && !roots.includes(path.resolve(cwd))) roots.push(path.resolve(cwd));
  return roots;
}

/** Read CHANGELOG.md from the running package root, then the working directory. */
export function readLocalChangelogMarkdown(scriptPath: string | undefined, cwd: string): string | null {
  for (const root of candidateRoots(scriptPath, cwd)) {
    const text = readBoundedFile(path.join(root, "CHANGELOG.md"));
    if (text !== null) return text;
  }
  return null;
}

function resolvedChangelogUnsafe(filePath: string): ChangelogLoadResult | null {
  try {
    const unsafe = classifyUnsafePath(fs.realpathSync(filePath));
    if (unsafe === null) return null;
    return { ok: false, error: unsafePathMessage(unsafe, "changelog path") };
  } catch {
    return { ok: false, error: `Could not read changelog or manifest: ${filePath}` };
  }
}

/** Read a user-specified changelog or manifest path after vault/traversal checks. */
export function readUserChangelogFile(filePath: string): ChangelogLoadResult {
  const unsafe = classifyUnsafePath(filePath);
  if (unsafe !== null) return { ok: false, error: unsafePathMessage(unsafe, "changelog path") };
  const escaped = resolvedChangelogUnsafe(filePath);
  if (escaped !== null) return escaped;
  const text = readBoundedFile(filePath);
  if (text === null) return { ok: false, error: `Could not read changelog or manifest: ${filePath}` };
  return { ok: true, text, path: filePath };
}

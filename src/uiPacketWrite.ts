/**
 * Atomic file writes used by the client intake packet builder.
 *
 * @packageDocumentation
 */
import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomBytes } from "node:crypto";

async function writeAtomic(target: string, contents: string | Uint8Array): Promise<void> {
  const tmp = `${target}.${randomBytes(8).toString("hex")}.tmp`;
  await fs.writeFile(tmp, contents, { flag: "wx" });
  await fs.rename(tmp, target);
}

/** Write UTF-8 text to `target` via a same-directory temp file and rename. */
export async function writeAtomicText(target: string, contents: string): Promise<void> {
  if (target.trim() === "") throw new Error("Packet write target is required.");
  await writeAtomic(target, contents);
}

async function readRegularFile(source: string): Promise<Buffer> {
  const handle = await fs.open(source, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** Copy a regular non-symlink file into `destDir` under `destName`. */
export async function copyPacketFile(source: string, destDir: string, destName: string): Promise<void> {
  const stat = await fs.lstat(source);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Refusing to copy a non-regular packet source file.");
  }
  const dest = path.join(destDir, destName);
  const bytes = await readRegularFile(source);
  await writeAtomic(dest, bytes);
}

/** Create a files subdirectory inside a validated packet output directory. */
export async function ensurePacketFilesDir(outputDir: string): Promise<string> {
  const filesDir = path.join(outputDir, "files");
  await fs.mkdir(filesDir, { recursive: true });
  return filesDir;
}

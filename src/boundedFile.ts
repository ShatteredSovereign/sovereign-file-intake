/**
 * Bounded synchronous reads for license keys, public-key files, and activation records.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs";

function closeQuietly(fd: number | undefined): void {
  if (fd !== undefined) fs.closeSync(fd);
}

function readCapped(fd: number, maxBytes: number): string | null {
  const buf = Buffer.alloc(maxBytes + 1);
  const n = fs.readSync(fd, buf, 0, maxBytes + 1, 0);
  if (n > maxBytes) return null;
  return buf.subarray(0, n).toString("utf8");
}

/** Read a regular file up to `maxBytes`, or null when the path is unsafe or oversized. */
export function readBoundedUtf8Sync(filePath: string, maxBytes: number): string | null {
  let fd: number | undefined;
  try {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxBytes) return null;
    fd = fs.openSync(filePath, "r");
    return readCapped(fd, maxBytes);
  } catch (err) {
    void err;
    return null;
  } finally {
    closeQuietly(fd);
  }
}

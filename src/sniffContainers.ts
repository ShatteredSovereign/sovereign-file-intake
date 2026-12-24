/**
 * ZIP, OOXML, ODF, EPUB, OLE2, and polyglot container inspection helpers.
 *
 * @packageDocumentation
 */
import type { DetectedType } from "./types.js";

const MAX_ZIP_ENTRIES_SCANNED = 512;
const ZIP_FAMILY_TYPES: ReadonlySet<DetectedType> = new Set(["zip", "docx", "xlsx", "pptx", "epub", "jar"]);
const IMAGE_TYPES: ReadonlySet<DetectedType> = new Set(["png", "jpeg", "gif", "webp", "bmp", "tiff"]);
const EPUB_MARKER: readonly number[] = [
  0x61, 0x70, 0x70, 0x6c, 0x69, 0x63, 0x61, 0x74, 0x69, 0x6f, 0x6e, 0x2f, 0x65, 0x70, 0x75, 0x62,
];

const HIGH_BYTE_SHIFT = 24;
const ZIP_LOCAL_HEADER_BYTES = 30;
const EPUB_SCAN_WINDOW_BYTES = 256;
const OLE2_DIR_ENTRY_BYTES = 128;
const OLE2_NAME_MAX_BYTES = 64;
const OLE2_MIN_HEADER_BYTES = 512;

/** Return true when `buf` starts with `pattern` at `offset`. */
export function startsWithBytes(buf: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (buf.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

/** Find the first offset of `needle` inside `haystack` between `start` and `maxEnd`, or -1. */
export function indexOfBytes(buf: Uint8Array, sig: readonly number[], start = 0, limit = buf.length): number {
  const end = Math.min(buf.length, limit) - sig.length;
  for (let i = start; i <= end; i++) {
    if (startsWithBytes(buf, sig, i)) return i;
  }
  return -1;
}

/** Read an unsigned 16-bit little-endian integer from `buf` at `offset`. */
export function readUInt16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

/** Read an unsigned 32-bit little-endian integer from `buf` at `offset`. */
export function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) |
      ((buf[offset + 1] ?? 0) << 8) |
      ((buf[offset + 2] ?? 0) << 16) |
      ((buf[offset + 3] ?? 0) << HIGH_BYTE_SHIFT)) >>>
    0
  );
}

/** Read an unsigned 32-bit big-endian integer from `buf` at `offset`. */
export function readUInt32BE(buf: Uint8Array, offset: number): number {
  return (
    (((buf[offset] ?? 0) << HIGH_BYTE_SHIFT) |
      ((buf[offset + 1] ?? 0) << 16) |
      ((buf[offset + 2] ?? 0) << 8) |
      (buf[offset + 3] ?? 0)) >>>
    0
  );
}

/** Return true when the first `limit` bytes contain NUL or non-text control bytes. */
export function hasBinaryBytesInPrefix(buf: Uint8Array, maxLen: number): boolean {
  const end = Math.min(buf.length, maxLen);
  for (let i = 0; i < end; i++) {
    const b = buf[i] ?? 0;
    if (b === 0 || b < 0x09 || (b > 0x0d && b < 0x20)) return true;
  }
  return false;
}

function readZipEntryAt(
  buf: Uint8Array,
  idx: number,
  isCentralDir: boolean,
  decoder: InstanceType<typeof TextDecoder>,
): { name: string | null; nextPos: number } {
  const headerSize = isCentralDir ? 46 : 30;
  if (idx + headerSize > buf.length) {
    return { name: null, nextPos: buf.length };
  }
  const nameLen = readUInt16LE(buf, idx + (isCentralDir ? 28 : 26));
  const extraLen = readUInt16LE(buf, idx + (isCentralDir ? 30 : 28));
  const commentLen = isCentralDir ? readUInt16LE(buf, idx + 32) : 0;
  const nameEnd = idx + headerSize + nameLen;
  const name =
    nameEnd <= buf.length && nameLen > 0 && nameLen <= 512
      ? decoder.decode(buf.subarray(idx + headerSize, nameEnd))
      : null;
  return { name, nextPos: nameEnd + extraLen + commentLen };
}

function findNextZipHeader(buf: Uint8Array, pos: number): { idx: number; isCentralDir: boolean } | null {
  const localIdx = indexOfBytes(buf, [0x50, 0x4b, 0x03, 0x04], pos);
  const cdIdx = indexOfBytes(buf, [0x50, 0x4b, 0x01, 0x02], pos);
  const isCentralDir = cdIdx !== -1 && (localIdx === -1 || cdIdx < localIdx);
  const idx = isCentralDir ? cdIdx : localIdx;
  return idx === -1 ? null : { idx, isCentralDir };
}

function extractZipEntryNames(buf: Uint8Array): string[] {
  const names: string[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let pos = 0;

  while (pos + ZIP_LOCAL_HEADER_BYTES <= buf.length && names.length < MAX_ZIP_ENTRIES_SCANNED) {
    const header = findNextZipHeader(buf, pos);
    if (header === null) break;
    const entry = readZipEntryAt(buf, header.idx, header.isCentralDir, decoder);
    if (entry.name !== null) names.push(entry.name);
    pos = Math.max(entry.nextPos, header.idx + 4);
  }
  return names;
}

function classifyOoxmlEntries(names: readonly string[]): DetectedType | null {
  if (!names.includes("[Content_Types].xml")) return null;
  if (names.some((n) => n.startsWith("word/"))) return "docx";
  if (names.some((n) => n.startsWith("xl/"))) return "xlsx";
  if (names.some((n) => n.startsWith("ppt/"))) return "pptx";
  return null;
}

function isEpubEntries(names: readonly string[], head: Uint8Array): boolean {
  if (!names.includes("mimetype")) return false;
  return indexOfBytes(head, EPUB_MARKER, 0, EPUB_SCAN_WINDOW_BYTES) !== -1 || names.includes("META-INF/container.xml");
}

/** Classify a ZIP container (OOXML, ODF, EPUB, or generic ZIP) from its entry names. */
export function classifyZipEntries(head: Uint8Array, tail?: Uint8Array): DetectedType {
  const names = extractZipEntryNames(head);
  if (tail && tail !== head) {
    names.push(...extractZipEntryNames(tail));
  }
  const ooxml = classifyOoxmlEntries(names);
  if (ooxml !== null) return ooxml;
  if (isEpubEntries(names, head)) return "epub";
  if (names.includes("META-INF/MANIFEST.MF")) return "jar";
  return "zip";
}

function extractOle2EntryNames(slice: Uint8Array): string[] {
  const names: string[] = [];
  const decoder = new TextDecoder("utf-16le", { fatal: false });
  for (let offset = 0; offset + OLE2_DIR_ENTRY_BYTES <= slice.length; offset += OLE2_DIR_ENTRY_BYTES) {
    const nameByteLen = readUInt16LE(slice, offset + 64);
    const objType = slice[offset + 66] ?? 0;
    if (objType === 0 || nameByteLen < 2 || nameByteLen > OLE2_NAME_MAX_BYTES || nameByteLen % 2 !== 0) continue;
    const decoded = decoder.decode(slice.subarray(offset, offset + nameByteLen - 2));
    if (decoded.length > 0) names.push(decoded);
  }
  return names;
}

/**
 * Computes the file byte offset of the first OLE2 directory sector, if valid.
 */
export function getOle2DirectoryOffset(head: Uint8Array): number | null {
  if (head.length < OLE2_MIN_HEADER_BYTES || !startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return null;
  }
  const sectorShift = readUInt16LE(head, 30);
  if (sectorShift !== 9 && sectorShift !== 12) return null;
  const firstDirSector = readUInt32LE(head, 48);
  if (firstDirSector >= 0xfffffffa) return null;
  return (firstDirSector + 1) * (1 << sectorShift);
}

function resolveOle2DirSlice(head: Uint8Array, ole2DirSlice?: Uint8Array): Uint8Array | null {
  if (ole2DirSlice && ole2DirSlice.length >= OLE2_DIR_ENTRY_BYTES) return ole2DirSlice;
  const dirOffset = getOle2DirectoryOffset(head);
  if (dirOffset !== null && dirOffset + OLE2_DIR_ENTRY_BYTES <= head.length) return head.subarray(dirOffset);
  return null;
}

/** Classify an OLE2 compound document (DOC, XLS, PPT, or generic OLE2) from directory entries. */
export function classifyOle2(head: Uint8Array, ole2DirSlice?: Uint8Array): DetectedType {
  const slice = resolveOle2DirSlice(head, ole2DirSlice);
  if (slice === null) return "ole2";
  const names = extractOle2EntryNames(slice);
  if (names.includes("WordDocument")) return "doc";
  if (names.includes("Workbook") || names.includes("Book")) return "xls";
  if (names.includes("PowerPoint Document")) return "ppt";
  return "ole2";
}

function hasSignatureInSlices(sig: readonly number[], head: Uint8Array, tail?: Uint8Array): boolean {
  return indexOfBytes(head, sig) !== -1 || (tail !== undefined && indexOfBytes(tail, sig) !== -1);
}

/** Detect polyglot headers (e.g. ZIP or PDF appended after an image or script prefix). */
export function detectPolyglot(primary: DetectedType, head: Uint8Array, tail?: Uint8Array): DetectedType[] {
  const hasZip =
    hasSignatureInSlices([0x50, 0x4b, 0x03, 0x04], head, tail) &&
    hasSignatureInSlices([0x50, 0x4b, 0x05, 0x06], head, tail);
  const hasPdf = hasSignatureInSlices([0x25, 0x50, 0x44, 0x46, 0x2d], head, tail);

  if ((primary === "pdf" || IMAGE_TYPES.has(primary)) && hasZip) return ["zip"];
  if ((IMAGE_TYPES.has(primary) || ZIP_FAMILY_TYPES.has(primary)) && hasPdf) return ["pdf"];
  return [];
}

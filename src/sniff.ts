import { decodeText } from "./decode.js";
import type { DetectedType, ReviewFlag, SniffInput, SniffResult } from "./types.js";

const MIME_BY_TYPE: Record<DetectedType, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  epub: "application/epub+zip",
  jar: "application/java-archive",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
  ole2: "application/x-ole-storage",
  png: "image/png",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  tiff: "image/tiff",
  gzip: "application/gzip",
  tar: "application/x-tar",
  "7z": "application/x-7z-compressed",
  rar: "application/vnd.rar",
  bzip2: "application/x-bzip2",
  xz: "application/x-xz",
  pe: "application/vnd.microsoft.portable-executable",
  elf: "application/x-elf",
  macho: "application/x-mach-binary",
  sqlite: "application/vnd.sqlite3",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  markdown: "text/markdown",
  text: "text/plain",
  empty: "application/x-empty",
  unknown: "application/octet-stream",
};

const MAX_ZIP_ENTRIES_SCANNED = 512;
const PDF_HEADER_SEARCH_WINDOW = 1024;
const MACHO_MAGICS: readonly (readonly number[])[] = [
  [0xfe, 0xed, 0xfa, 0xce],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
];
const ZIP_FAMILY_TYPES: ReadonlySet<DetectedType> = new Set(["zip", "docx", "xlsx", "pptx", "epub", "jar"]);
const IMAGE_TYPES: ReadonlySet<DetectedType> = new Set(["png", "jpeg", "gif", "webp", "bmp", "tiff"]);

export function getMimeType(type: DetectedType): string {
  return MIME_BY_TYPE[type];
}

function startsWithBytes(buf: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (buf.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

function indexOfBytes(buf: Uint8Array, sig: readonly number[], start = 0, limit = buf.length): number {
  const end = Math.min(buf.length, limit) - sig.length;
  for (let i = start; i <= end; i++) {
    let matched = true;
    for (let j = 0; j < sig.length; j++) {
      if (buf[i + j] !== sig[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function readUInt16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] ?? 0) | ((buf[offset + 1] ?? 0) << 8);
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) |
      ((buf[offset + 1] ?? 0) << 8) |
      ((buf[offset + 2] ?? 0) << 16) |
      ((buf[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function readUInt32BE(buf: Uint8Array, offset: number): number {
  return (
    (((buf[offset] ?? 0) << 24) |
      ((buf[offset + 1] ?? 0) << 16) |
      ((buf[offset + 2] ?? 0) << 8) |
      (buf[offset + 3] ?? 0)) >>>
    0
  );
}

function hasBinaryBytesInPrefix(buf: Uint8Array, maxLen: number): boolean {
  const end = Math.min(buf.length, maxLen);
  for (let i = 0; i < end; i++) {
    const b = buf[i] ?? 0;
    if (b === 0 || b < 0x09 || (b > 0x0d && b < 0x20)) return true;
  }
  return false;
}

function isPeExecutable(head: Uint8Array): boolean {
  if (!startsWithBytes(head, [0x4d, 0x5a])) return false;
  if (head.length >= 64) {
    const peOffset = readUInt32LE(head, 60);
    if (peOffset >= 64 && peOffset + 4 <= head.length && startsWithBytes(head, [0x50, 0x45, 0x00, 0x00], peOffset)) {
      return true;
    }
  }
  return hasBinaryBytesInPrefix(head, 64);
}

function detectExecutable(head: Uint8Array): DetectedType | null {
  if (startsWithBytes(head, [0x7f, 0x45, 0x4c, 0x46])) return "elf";
  if (MACHO_MAGICS.some((m) => startsWithBytes(head, m))) return "macho";
  if (startsWithBytes(head, [0xca, 0xfe, 0xba, 0xbe]) && head.length >= 8) {
    const nfatArch = readUInt32BE(head, 4);
    if (nfatArch >= 1 && nfatArch <= 20) return "macho";
  }
  return isPeExecutable(head) ? "pe" : null;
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
  const name = nameEnd <= buf.length && nameLen > 0 && nameLen <= 512
    ? decoder.decode(buf.subarray(idx + headerSize, nameEnd))
    : null;
  return { name, nextPos: nameEnd + extraLen + commentLen };
}

function extractZipEntryNames(buf: Uint8Array): string[] {
  const names: string[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let pos = 0;

  while (pos + 30 <= buf.length && names.length < MAX_ZIP_ENTRIES_SCANNED) {
    const localIdx = indexOfBytes(buf, [0x50, 0x4b, 0x03, 0x04], pos);
    const cdIdx = indexOfBytes(buf, [0x50, 0x4b, 0x01, 0x02], pos);
    const useCd = cdIdx !== -1 && (localIdx === -1 || cdIdx < localIdx);
    const idx = useCd ? cdIdx : localIdx;
    if (idx === -1) break;

    const entry = readZipEntryAt(buf, idx, useCd, decoder);
    if (entry.name !== null) names.push(entry.name);
    pos = Math.max(entry.nextPos, idx + 4);
  }
  return names;
}

function classifyZipEntries(head: Uint8Array, tail?: Uint8Array): DetectedType {
  const names = extractZipEntryNames(head);
  if (tail && tail !== head) {
    for (const n of extractZipEntryNames(tail)) names.push(n);
  }
  if (names.some((n) => n === "[Content_Types].xml")) {
    if (names.some((n) => n.startsWith("word/"))) return "docx";
    if (names.some((n) => n.startsWith("xl/"))) return "xlsx";
    if (names.some((n) => n.startsWith("ppt/"))) return "pptx";
  }
  if (names.some((n) => n === "mimetype")) {
    const epubMarker = [0x61, 0x70, 0x70, 0x6c, 0x69, 0x63, 0x61, 0x74, 0x69, 0x6f, 0x6e, 0x2f, 0x65, 0x70, 0x75, 0x62];
    if (indexOfBytes(head, epubMarker, 0, 256) !== -1 || names.some((n) => n === "META-INF/container.xml")) {
      return "epub";
    }
  }
  if (names.some((n) => n === "META-INF/MANIFEST.MF")) return "jar";
  return "zip";
}

function extractOle2EntryNames(slice: Uint8Array): string[] {
  const names: string[] = [];
  const decoder = new TextDecoder("utf-16le", { fatal: false });
  for (let offset = 0; offset + 128 <= slice.length; offset += 128) {
    const nameByteLen = readUInt16LE(slice, offset + 64);
    const objType = slice[offset + 66] ?? 0;
    if (objType === 0 || nameByteLen < 2 || nameByteLen > 64 || nameByteLen % 2 !== 0) continue;
    const decoded = decoder.decode(slice.subarray(offset, offset + nameByteLen - 2));
    if (decoded.length > 0) names.push(decoded);
  }
  return names;
}

/**
 * Computes the file byte offset of the first OLE2 directory sector, if valid.
 */
export function getOle2DirectoryOffset(head: Uint8Array): number | null {
  if (head.length < 512 || !startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return null;
  }
  const sectorShift = readUInt16LE(head, 30);
  if (sectorShift !== 9 && sectorShift !== 12) return null;
  const firstDirSector = readUInt32LE(head, 48);
  if (firstDirSector >= 0xfffffffa) return null;
  return (firstDirSector + 1) * (1 << sectorShift);
}

function classifyOle2(head: Uint8Array, ole2DirSlice?: Uint8Array): DetectedType {
  const dirOffset = getOle2DirectoryOffset(head);
  const slice =
    ole2DirSlice && ole2DirSlice.length >= 128
      ? ole2DirSlice
      : dirOffset !== null && dirOffset + 128 <= head.length
        ? head.subarray(dirOffset)
        : null;
  if (slice === null) return "ole2";
  const names = extractOle2EntryNames(slice);
  if (names.includes("WordDocument")) return "doc";
  if (names.includes("Workbook") || names.includes("Book")) return "xls";
  if (names.includes("PowerPoint Document")) return "ppt";
  return "ole2";
}

function detectImageOrArchive(head: Uint8Array, totalSize: number): { type: DetectedType; truncated: boolean } | null {
  if (startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { type: "png", truncated: totalSize < 24 };
  }
  if (startsWithBytes(head, [0xff, 0xd8, 0xff])) return { type: "jpeg", truncated: totalSize < 4 };
  if (startsWithBytes(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWithBytes(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) {
    return { type: "gif", truncated: totalSize < 13 };
  }
  if (startsWithBytes(head, [0x52, 0x49, 0x46, 0x46]) && head.length >= 12 && startsWithBytes(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { type: "webp", truncated: totalSize < 12 };
  }
  if (startsWithBytes(head, [0x42, 0x4d]) && head.length >= 14 && readUInt32LE(head, 6) === 0 && hasBinaryBytesInPrefix(head, 14)) {
    return { type: "bmp", truncated: totalSize < 26 };
  }
  if (startsWithBytes(head, [0x49, 0x49, 0x2a, 0x00]) || startsWithBytes(head, [0x4d, 0x4d, 0x00, 0x2a])) {
    return { type: "tiff", truncated: totalSize < 8 };
  }
  return detectArchiveOrDb(head, totalSize);
}

function detectArchiveOrDb(head: Uint8Array, totalSize: number): { type: DetectedType; truncated: boolean } | null {
  if (startsWithBytes(head, [0x1f, 0x8b])) return { type: "gzip", truncated: totalSize < 10 };
  if (startsWithBytes(head, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return { type: "7z", truncated: totalSize < 32 };
  if (startsWithBytes(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return { type: "rar", truncated: totalSize < 14 };
  if (startsWithBytes(head, [0x42, 0x5a, 0x68]) && head.length >= 4 && (head[3] ?? 0) >= 0x31 && (head[3] ?? 0) <= 0x39) {
    return { type: "bzip2", truncated: totalSize < 10 };
  }
  if (startsWithBytes(head, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return { type: "xz", truncated: totalSize < 12 };
  if (head.length >= 263 && startsWithBytes(head, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) {
    return { type: "tar", truncated: totalSize < 512 };
  }
  if (startsWithBytes(head, [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00])) {
    return { type: "sqlite", truncated: totalSize < 100 };
  }
  return null;
}

function detectTruncatedMagic(head: Uint8Array, totalSize: number): DetectedType | null {
  if (totalSize < 8 && startsWithBytes(head, [0x25, 0x50, 0x44, 0x46])) return "pdf";
  if (totalSize < 8 && startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0])) return "ole2";
  if (totalSize < 8 && startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47])) return "png";
  return null;
}

function hasSignatureInSlices(sig: readonly number[], head: Uint8Array, tail?: Uint8Array): boolean {
  return indexOfBytes(head, sig) !== -1 || (tail !== undefined && indexOfBytes(tail, sig) !== -1);
}

function detectPolyglot(primary: DetectedType, head: Uint8Array, tail?: Uint8Array): DetectedType[] {
  const hasZip =
    hasSignatureInSlices([0x50, 0x4b, 0x03, 0x04], head, tail) &&
    hasSignatureInSlices([0x50, 0x4b, 0x05, 0x06], head, tail);
  const hasPdf = hasSignatureInSlices([0x25, 0x50, 0x44, 0x46, 0x2d], head, tail);

  if ((primary === "pdf" || IMAGE_TYPES.has(primary)) && hasZip) return ["zip"];
  if ((IMAGE_TYPES.has(primary) || ZIP_FAMILY_TYPES.has(primary)) && hasPdf) return ["pdf"];
  return [];
}

function countDelimitedColumns(line: string, delimiter: string): number {
  let count = 1;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\"") {
      if (inQuotes && line[i + 1] === "\"") i++;
      else inQuotes = !inQuotes;
    } else if (ch === delimiter && !inQuotes) {
      count++;
    }
  }
  return count;
}

function looksDelimited(lines: readonly string[], delimiter: string): boolean {
  if (lines.length < 2) return false;
  const sample = lines.slice(0, Math.min(lines.length, 10));
  const firstCols = countDelimitedColumns(sample[0] ?? "", delimiter);
  if (firstCols < 2) return false;
  for (let i = 1; i < sample.length; i++) {
    if (countDelimitedColumns(sample[i] ?? "", delimiter) !== firstCols) return false;
  }
  return true;
}

function looksLikeJson(trimmed: string, fullFile: boolean): boolean {
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  if (fullFile) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return typeof parsed === "object" && parsed !== null;
    } catch {
      return false;
    }
  }
  const second = trimmed.slice(1).trimStart();
  if (trimmed.startsWith("{")) {
    return second.startsWith("\"") || second.startsWith("}");
  }
  return /^(\{|\[|"|\]|true|false|null|-?\d)/.test(second);
}

function looksLikeHtml(lower: string): boolean {
  return (
    lower.startsWith("<!doctype html") ||
    lower.startsWith("<html") ||
    lower.startsWith("<head") ||
    lower.startsWith("<body") ||
    (lower.startsWith("<!--") && (lower.includes("<html") || lower.includes("<!doctype html")))
  );
}

function looksLikeXml(trimmed: string): boolean {
  if (trimmed.startsWith("<?xml")) return true;
  if (!trimmed.startsWith("<") || trimmed.startsWith("<!")) return false;
  const closeBracket = trimmed.indexOf(">");
  if (closeBracket <= 1 || closeBracket > 120) return false;
  const tagHeader = trimmed.slice(1, closeBracket);
  const spaceIdx = tagHeader.indexOf(" ");
  const tagName = (spaceIdx === -1 ? tagHeader : tagHeader.slice(0, spaceIdx)).replace(/\/$/, "");
  if (tagName.length === 0 || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(tagName)) return false;
  return trimmed.includes(`</${tagName}>`) || tagHeader.endsWith("/");
}

function looksLikeMarkdown(lines: readonly string[]): boolean {
  for (const line of lines.slice(0, 30)) {
    if (line.startsWith("# ") || line.startsWith("## ") || line.startsWith("### ") || line.startsWith("```")) {
      return true;
    }
  }
  return false;
}

function classifyText(text: string, fullFile: boolean): DetectedType {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "text";
  const lower = trimmed.slice(0, 512).toLowerCase();
  if (looksLikeJson(trimmed, fullFile)) return "json";
  if (looksLikeHtml(lower)) return "html";
  if (looksLikeXml(trimmed)) return "xml";

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);

  if (looksDelimited(lines, "\t")) return "tsv";
  if (looksDelimited(lines, ",")) return "csv";
  if (looksLikeMarkdown(lines)) return "markdown";
  return "text";
}

function withPolyglotResult(
  detectedType: DetectedType,
  truncated: boolean,
  head: Uint8Array,
  tail?: Uint8Array,
): SniffResult {
  const flags: ReviewFlag[] = truncated ? ["truncated_header"] : [];
  const poly = detectPolyglot(detectedType, head, tail);
  if (poly.length > 0) flags.push("polyglot_suspected");
  return {
    detectedType,
    mimeType: getMimeType(detectedType),
    reviewFlags: flags,
    ...(poly.length > 0 ? { polyglotTypes: poly } : {}),
  };
}

function isZipSignature(head: Uint8Array): boolean {
  return (
    startsWithBytes(head, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(head, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(head, [0x50, 0x4b, 0x07, 0x08])
  );
}

function sniffBinaryContainer(input: SniffInput, totalSize: number): SniffResult | null {
  const { head, tail, ole2DirSlice } = input;
  const execType = detectExecutable(head);
  if (execType !== null) {
    return { detectedType: execType, mimeType: getMimeType(execType), reviewFlags: [] };
  }
  if (indexOfBytes(head, [0x25, 0x50, 0x44, 0x46, 0x2d], 0, PDF_HEADER_SEARCH_WINDOW) !== -1) {
    return withPolyglotResult("pdf", totalSize < 8, head, tail);
  }
  if (isZipSignature(head)) {
    const zipType = classifyZipEntries(head, tail);
    const minLen = startsWithBytes(head, [0x50, 0x4b, 0x05, 0x06]) ? 22 : 30;
    return withPolyglotResult(zipType, totalSize < minLen, head, tail);
  }
  if (startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const oleType = classifyOle2(head, ole2DirSlice);
    return { detectedType: oleType, mimeType: getMimeType(oleType), reviewFlags: totalSize < 512 ? ["truncated_header"] : [] };
  }
  const imgOrArc = detectImageOrArchive(head, totalSize);
  if (imgOrArc !== null) {
    return withPolyglotResult(imgOrArc.type, imgOrArc.truncated, head, tail);
  }
  const truncated = detectTruncatedMagic(head, totalSize);
  return truncated !== null
    ? { detectedType: truncated, mimeType: getMimeType(truncated), reviewFlags: ["truncated_header"] }
    : null;
}

/**
 * Sniffs file type from bounded head/tail byte slices without loading entire files.
 */
export function sniffBuffer(input: SniffInput): SniffResult {
  const totalSize = input.totalSize ?? input.head.length;
  if (totalSize === 0 || input.head.length === 0) {
    return { detectedType: "empty", mimeType: getMimeType("empty"), reviewFlags: ["empty_file"] };
  }

  const binary = sniffBinaryContainer(input, totalSize);
  if (binary !== null) return binary;

  const decoded = decodeText(input.head);
  const isUnicodeBom = decoded.encoding !== "utf-8" && decoded.encoding !== "windows-1252";

  if ((decoded.hasNullBytes || decoded.controlCharRatio > 0.05) && !isUnicodeBom) {
    return { detectedType: "unknown", mimeType: getMimeType("unknown"), reviewFlags: [] };
  }

  const textType = classifyText(decoded.text, totalSize <= input.head.length);
  return {
    detectedType: textType,
    mimeType: getMimeType(textType),
    reviewFlags: decoded.reviewFlags,
    encoding: decoded.encoding,
  };
}

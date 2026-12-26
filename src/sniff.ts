/**
 * Magic-byte, container, and text-format file sniffing.
 *
 * @packageDocumentation
 */
import { decodeText } from "./decode.js";
import {
  classifyOle2,
  classifyZipEntries,
  detectPolyglot,
  getOle2DirectoryOffset,
  hasBinaryBytesInPrefix,
  indexOfBytes,
  readUInt32BE,
  readUInt32LE,
  startsWithBytes,
} from "./sniffContainers.js";
import { classifyText } from "./sniffText.js";
import type { DetectedType, ReviewFlag, SniffInput, SniffResult } from "./types.js";

export { getOle2DirectoryOffset };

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

const PDF_HEADER_SEARCH_WINDOW = 1024;
const MACHO_MAGICS: readonly (readonly number[])[] = [
  [0xfe, 0xed, 0xfa, 0xce],
  [0xfe, 0xed, 0xfa, 0xcf],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xcf, 0xfa, 0xed, 0xfe],
];

const PE_HEADER_MIN_BYTES = 64;
const MACHO_MAX_FAT_ARCHES = 20;
const PNG_HEADER_MIN_BYTES = 24;
const BMP_HEADER_MIN_BYTES = 26;
const SEVEN_Z_HEADER_MIN_BYTES = 32;
const TAR_MAGIC_OFFSET = 257;
const TAR_MAGIC_END = 263;
const TAR_HEADER_BYTES = 512;
const OLE2_HEADER_BYTES = 512;
const BINARY_CONTROL_RATIO = 0.05;

/** Return the canonical MIME type string for a detected {@link FileType}. */
export function getMimeType(type: DetectedType): string {
  return (Object.hasOwn(MIME_BY_TYPE, type) ? MIME_BY_TYPE[type] : undefined) ?? MIME_BY_TYPE.unknown;
}

function isPeExecutable(head: Uint8Array): boolean {
  if (!startsWithBytes(head, [0x4d, 0x5a])) return false;
  if (head.length >= PE_HEADER_MIN_BYTES) {
    const peOffset = readUInt32LE(head, 60);
    if (peOffset >= PE_HEADER_MIN_BYTES && peOffset + 4 <= head.length && startsWithBytes(head, [0x50, 0x45, 0x00, 0x00], peOffset)) {
      return true;
    }
  }
  return hasBinaryBytesInPrefix(head, PE_HEADER_MIN_BYTES);
}

function detectExecutable(head: Uint8Array): DetectedType | null {
  if (startsWithBytes(head, [0x7f, 0x45, 0x4c, 0x46])) return "elf";
  if (MACHO_MAGICS.some((m) => startsWithBytes(head, m))) return "macho";
  if (startsWithBytes(head, [0xca, 0xfe, 0xba, 0xbe]) && head.length >= 8) {
    const nfatArch = readUInt32BE(head, 4);
    if (nfatArch >= 1 && nfatArch <= MACHO_MAX_FAT_ARCHES) return "macho";
  }
  return isPeExecutable(head) ? "pe" : null;
}

function detectImageOrArchive(head: Uint8Array, totalSize: number): { type: DetectedType; truncated: boolean } | null {
  if (startsWithBytes(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { type: "png", truncated: totalSize < PNG_HEADER_MIN_BYTES };
  }
  if (startsWithBytes(head, [0xff, 0xd8, 0xff])) return { type: "jpeg", truncated: totalSize < 4 };
  if (startsWithBytes(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWithBytes(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) {
    return { type: "gif", truncated: totalSize < 13 };
  }
  if (startsWithBytes(head, [0x52, 0x49, 0x46, 0x46]) && head.length >= 12 && startsWithBytes(head, [0x57, 0x45, 0x42, 0x50], 8)) {
    return { type: "webp", truncated: totalSize < 12 };
  }
  if (startsWithBytes(head, [0x42, 0x4d]) && head.length >= 14 && readUInt32LE(head, 6) === 0 && hasBinaryBytesInPrefix(head, 14)) {
    return { type: "bmp", truncated: totalSize < BMP_HEADER_MIN_BYTES };
  }
  if (startsWithBytes(head, [0x49, 0x49, 0x2a, 0x00]) || startsWithBytes(head, [0x4d, 0x4d, 0x00, 0x2a])) {
    return { type: "tiff", truncated: totalSize < 8 };
  }
  return detectArchiveOrDb(head, totalSize);
}

function detectArchiveOrDb(head: Uint8Array, totalSize: number): { type: DetectedType; truncated: boolean } | null {
  if (startsWithBytes(head, [0x1f, 0x8b])) return { type: "gzip", truncated: totalSize < 10 };
  if (startsWithBytes(head, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return { type: "7z", truncated: totalSize < SEVEN_Z_HEADER_MIN_BYTES };
  if (startsWithBytes(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return { type: "rar", truncated: totalSize < 14 };
  if (startsWithBytes(head, [0x42, 0x5a, 0x68]) && head.length >= 4 && (head[3] ?? 0) >= 0x31 && (head[3] ?? 0) <= 0x39) {
    return { type: "bzip2", truncated: totalSize < 10 };
  }
  if (startsWithBytes(head, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return { type: "xz", truncated: totalSize < 12 };
  if (head.length >= TAR_MAGIC_END && startsWithBytes(head, [0x75, 0x73, 0x74, 0x61, 0x72], TAR_MAGIC_OFFSET)) {
    return { type: "tar", truncated: totalSize < TAR_HEADER_BYTES };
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

function sniffOffset0Document(input: SniffInput, totalSize: number): SniffResult | null {
  const { head, tail, ole2DirSlice } = input;
  if (isZipSignature(head)) {
    const zipType = classifyZipEntries(head, tail);
    const minLen = startsWithBytes(head, [0x50, 0x4b, 0x05, 0x06]) ? 22 : 30;
    return withPolyglotResult(zipType, totalSize < minLen, head, tail);
  }
  if (startsWithBytes(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const oleType = classifyOle2(head, ole2DirSlice);
    return { detectedType: oleType, mimeType: getMimeType(oleType), reviewFlags: totalSize < OLE2_HEADER_BYTES ? ["truncated_header"] : [] };
  }
  return null;
}

function sniffBinaryContainer(input: SniffInput, totalSize: number): SniffResult | null {
  const { head, tail } = input;
  const execType = detectExecutable(head);
  if (execType !== null) {
    return { detectedType: execType, mimeType: getMimeType(execType), reviewFlags: [] };
  }
  const offset0Doc = sniffOffset0Document(input, totalSize);
  if (offset0Doc !== null) return offset0Doc;

  const imgOrArc = detectImageOrArchive(head, totalSize);
  if (imgOrArc !== null) {
    return withPolyglotResult(imgOrArc.type, imgOrArc.truncated, head, tail);
  }
  if (indexOfBytes(head, [0x25, 0x50, 0x44, 0x46, 0x2d], 0, PDF_HEADER_SEARCH_WINDOW) !== -1) {
    return withPolyglotResult("pdf", totalSize < 8, head, tail);
  }
  const truncated = detectTruncatedMagic(head, totalSize);
  return truncated !== null
    ? { detectedType: truncated, mimeType: getMimeType(truncated), reviewFlags: ["truncated_header"] }
    : null;
}

/**
 * Sniffs file type from bounded head/tail byte slices without loading entire files.
 */
function isUnstructuredBinary(decoded: ReturnType<typeof decodeText>): boolean {
  const isUnicodeBom = decoded.encoding !== "utf-8" && decoded.encoding !== "windows-1252";
  return !isUnicodeBom && (decoded.hasNullBytes || decoded.controlCharRatio > BINARY_CONTROL_RATIO);
}

/** Detect file type, MIME type, and container anomalies from a raw byte buffer. */
export function sniffBuffer(input: SniffInput): SniffResult {
  const totalSize = input.totalSize ?? input.head.length;
  if (totalSize === 0 || input.head.length === 0) {
    return { detectedType: "empty", mimeType: getMimeType("empty"), reviewFlags: ["empty_file"] };
  }

  const binary = sniffBinaryContainer(input, totalSize);
  if (binary !== null) return binary;

  const decoded = decodeText(input.head);
  if (isUnstructuredBinary(decoded)) {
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

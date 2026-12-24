import * as fs from "node:fs/promises";
import * as path from "node:path";
import { decodeText } from "./decode.js";
import { getMimeType, getOle2DirectoryOffset, sniffBuffer } from "./sniff.js";
import type {
  DetectedType,
  InspectOptions,
  IntakeDecision,
  IntakeRoute,
  RecommendedTool,
  ReviewFlag,
  SniffResult,
  TextEncoding,
} from "./types.js";

export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
export const DEFAULT_MAX_DECODE_BYTES = 5 * 1024 * 1024;
const HEADER_SLICE_BYTES = 65536;
const TAIL_SLICE_BYTES = 65536;
const OLE2_DIR_SLICE_BYTES = 65536;

const EXECUTABLE_TYPES: ReadonlySet<DetectedType> = new Set(["pe", "elf", "macho"]);
const EXECUTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".exe", ".dll", ".sys", ".com", ".scr", ".elf", ".so", ".dylib", ".macho", ".bin", ".o",
]);
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".txt", ".text", ".log", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl",
  ".xml", ".html", ".htm", ".xhtml", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
  ".env", ".sql", ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".py", ".sh", ".css",
]);
const TEXT_DETECTED_TYPES: ReadonlySet<DetectedType> = new Set([
  "text", "markdown", "csv", "tsv", "json", "xml", "html",
]);

const ROUTE_BY_TYPE: Readonly<Record<DetectedType, IntakeRoute>> = {
  pdf: "pdf",
  docx: "ooxml",
  xlsx: "ooxml",
  pptx: "ooxml",
  doc: "legacy-office",
  xls: "legacy-office",
  ppt: "legacy-office",
  ole2: "legacy-office",
  text: "text",
  markdown: "text",
  csv: "text",
  tsv: "text",
  json: "text",
  xml: "text",
  html: "text",
  png: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  tiff: "image",
  zip: "archive",
  epub: "archive",
  jar: "archive",
  gzip: "archive",
  tar: "archive",
  "7z": "archive",
  rar: "archive",
  bzip2: "archive",
  xz: "archive",
  pe: "reject",
  elf: "reject",
  macho: "reject",
  sqlite: "unknown",
  empty: "unknown",
  unknown: "unknown",
};

const EXPECTED_TYPES_BY_EXTENSION: Readonly<Record<string, readonly DetectedType[]>> = {
  ".pdf": ["pdf"],
  ".docx": ["docx"],
  ".xlsx": ["xlsx"],
  ".pptx": ["pptx"],
  ".zip": ["zip", "docx", "xlsx", "pptx", "epub", "jar"],
  ".epub": ["epub"],
  ".jar": ["jar"],
  ".doc": ["doc", "ole2"],
  ".xls": ["xls", "ole2"],
  ".ppt": ["ppt", "ole2"],
  ".png": ["png"],
  ".jpg": ["jpeg"],
  ".jpeg": ["jpeg"],
  ".gif": ["gif"],
  ".webp": ["webp"],
  ".bmp": ["bmp"],
  ".tif": ["tiff"],
  ".tiff": ["tiff"],
  ".gz": ["gzip"],
  ".tgz": ["gzip"],
  ".tar": ["tar"],
  ".7z": ["7z"],
  ".rar": ["rar"],
  ".bz2": ["bzip2"],
  ".xz": ["xz"],
  ".sqlite": ["sqlite"],
  ".sqlite3": ["sqlite"],
  ".db": ["sqlite"],
  ".json": ["json"],
  ".xml": ["xml"],
  ".html": ["html", "xml"],
  ".htm": ["html", "xml"],
  ".csv": ["csv", "text"],
  ".tsv": ["tsv", "text"],
  ".md": ["markdown", "text"],
  ".markdown": ["markdown", "text"],
  ".txt": ["text", "markdown", "csv", "tsv", "json", "xml", "html"],
};

function normalizeExtension(fileName: string): string {
  return path.extname(fileName).toLowerCase();
}

function recommendedToolForRoute(route: IntakeRoute): RecommendedTool {
  if (route === "pdf") return "sovereign-pdf-extract";
  if (route === "ooxml") return "sovereign-ooxml-text-extract";
  if (route === "legacy-office") return "sovereign-legacy-office-extract";
  return null;
}

function isExtensionMismatch(declaredExt: string, detectedType: DetectedType): boolean {
  if (declaredExt === "" || detectedType === "empty") {
    return false;
  }
  if (EXECUTABLE_TYPES.has(detectedType)) {
    return !EXECUTABLE_EXTENSIONS.has(declaredExt);
  }
  if (detectedType === "unknown") {
    return TEXT_EXTENSIONS.has(declaredExt) || declaredExt in EXPECTED_TYPES_BY_EXTENSION;
  }
  const expected = EXPECTED_TYPES_BY_EXTENSION[declaredExt];
  if (expected !== undefined) {
    return !expected.includes(detectedType);
  }
  if (TEXT_EXTENSIONS.has(declaredExt)) {
    return !TEXT_DETECTED_TYPES.has(detectedType);
  }
  return false;
}

function addUniqueFlag(flags: ReviewFlag[], flag: ReviewFlag): void {
  if (!flags.includes(flag)) {
    flags.push(flag);
  }
}

interface DecodedPayload {
  readonly text?: string;
  readonly encoding?: TextEncoding;
  readonly extraFlags: readonly ReviewFlag[];
}

function maybeDecodeBytes(
  bytes: Uint8Array,
  detectedType: DetectedType,
  options: InspectOptions,
): DecodedPayload {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDecodeBytes = options.maxDecodeBytes ?? DEFAULT_MAX_DECODE_BYTES;
  if (
    options.decode !== true ||
    !TEXT_DETECTED_TYPES.has(detectedType) ||
    bytes.length > maxBytes ||
    bytes.length > maxDecodeBytes
  ) {
    return { extraFlags: [] };
  }
  const decoded = decodeText(bytes);
  return {
    text: decoded.text,
    encoding: decoded.encoding,
    extraFlags: decoded.reviewFlags,
  };
}

function buildDecision(params: {
  readonly filePath: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly sniff: SniffResult;
  readonly maxBytes: number;
  readonly decoded: DecodedPayload;
}): IntakeDecision {
  const declaredExtension = normalizeExtension(params.name);
  const flags: ReviewFlag[] = [...params.sniff.reviewFlags];

  for (const f of params.decoded.extraFlags) {
    addUniqueFlag(flags, f);
  }
  if (params.sizeBytes > params.maxBytes) {
    addUniqueFlag(flags, "size_cap_exceeded");
  }

  const mismatch = isExtensionMismatch(declaredExtension, params.sniff.detectedType);
  if (mismatch) {
    addUniqueFlag(flags, "extension_mismatch");
  }
  if (EXECUTABLE_TYPES.has(params.sniff.detectedType) && !EXECUTABLE_EXTENSIONS.has(declaredExtension)) {
    addUniqueFlag(flags, "executable_disguised");
  }
  if (TEXT_EXTENSIONS.has(declaredExtension) && params.sniff.detectedType === "unknown") {
    addUniqueFlag(flags, "binary_as_text");
  }

  const route = ROUTE_BY_TYPE[params.sniff.detectedType];
  const recommendedTool = recommendedToolForRoute(route);
  const encoding = params.decoded.encoding ?? params.sniff.encoding;

  return {
    path: params.filePath,
    name: params.name,
    sizeBytes: params.sizeBytes,
    declaredExtension,
    detectedType: params.sniff.detectedType,
    mimeType: params.sniff.mimeType,
    route,
    recommendedTool,
    mismatch,
    reviewFlags: flags,
    ...(encoding !== undefined ? { encoding } : {}),
    ...(params.decoded.text !== undefined ? { text: params.decoded.text } : {}),
  };
}

/**
 * Inspects an in-memory buffer without touching the filesystem.
 */
export function inspectBuffer(
  bytes: Uint8Array,
  name: string,
  options: InspectOptions = {},
): IntakeDecision {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const head = bytes.subarray(0, Math.min(bytes.length, HEADER_SLICE_BYTES));
  const tail = bytes.length > HEADER_SLICE_BYTES
    ? bytes.subarray(Math.max(0, bytes.length - TAIL_SLICE_BYTES))
    : head;

  const dirOffset = getOle2DirectoryOffset(head);
  const ole2DirSlice =
    dirOffset !== null && dirOffset < bytes.length
      ? bytes.subarray(dirOffset, Math.min(bytes.length, dirOffset + OLE2_DIR_SLICE_BYTES))
      : undefined;

  const sniff = sniffBuffer({
    head,
    tail,
    totalSize: bytes.length,
    ...(ole2DirSlice !== undefined ? { ole2DirSlice } : {}),
  });

  const decoded = maybeDecodeBytes(bytes, sniff.detectedType, options);
  return buildDecision({
    filePath: name,
    name: path.basename(name),
    sizeBytes: bytes.length,
    sniff,
    maxBytes,
    decoded,
  });
}

async function readSlice(handle: fs.FileHandle, offset: number, length: number): Promise<Uint8Array> {
  if (length <= 0) return new Uint8Array(0);
  const buf = new Uint8Array(length);
  const { bytesRead } = await handle.read(buf, 0, length, offset);
  return buf.subarray(0, bytesRead);
}

function rejectNonRegular(filePath: string, sizeBytes: number, flag: ReviewFlag): IntakeDecision {
  const name = path.basename(filePath);
  return {
    path: filePath,
    name,
    sizeBytes,
    declaredExtension: normalizeExtension(name),
    detectedType: "unknown",
    mimeType: getMimeType("unknown"),
    route: "reject",
    recommendedTool: null,
    mismatch: false,
    reviewFlags: [flag],
  };
}

async function inspectOpenFile(
  handle: fs.FileHandle,
  filePath: string,
  sizeBytes: number,
  options: InspectOptions,
): Promise<IntakeDecision> {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDecodeBytes = options.maxDecodeBytes ?? DEFAULT_MAX_DECODE_BYTES;
  const head = await readSlice(handle, 0, Math.min(sizeBytes, HEADER_SLICE_BYTES));
  const tail =
    sizeBytes > HEADER_SLICE_BYTES
      ? await readSlice(handle, Math.max(0, sizeBytes - TAIL_SLICE_BYTES), Math.min(sizeBytes, TAIL_SLICE_BYTES))
      : head;

  const dirOffset = getOle2DirectoryOffset(head);
  const ole2DirSlice =
    dirOffset !== null && dirOffset >= head.length && dirOffset < sizeBytes
      ? await readSlice(handle, dirOffset, Math.min(OLE2_DIR_SLICE_BYTES, sizeBytes - dirOffset))
      : undefined;

  const sniff = sniffBuffer({
    head,
    tail,
    totalSize: sizeBytes,
    ...(ole2DirSlice !== undefined ? { ole2DirSlice } : {}),
  });

  const shouldReadFull =
    options.decode === true &&
    TEXT_DETECTED_TYPES.has(sniff.detectedType) &&
    sizeBytes <= maxBytes &&
    sizeBytes <= maxDecodeBytes;

  const decoded: DecodedPayload = shouldReadFull
    ? maybeDecodeBytes(
        sizeBytes <= head.length ? head : await readSlice(handle, 0, sizeBytes),
        sniff.detectedType,
        options,
      )
    : { extraFlags: [] };

  return buildDecision({
    filePath,
    name: path.basename(filePath),
    sizeBytes,
    sniff,
    maxBytes,
    decoded,
  });
}

/**
 * Inspects a file on disk using bounded slice reads so multi-GB files never OOM.
 * Rejects symlinks, directories, FIFOs, and non-regular files via lstat.
 */
export async function inspectFile(
  filePath: string,
  options: InspectOptions = {},
): Promise<IntakeDecision> {
  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    stat = await fs.lstat(filePath);
  } catch {
    return rejectNonRegular(filePath, 0, "unreadable_file");
  }

  if (!stat.isFile() || stat.isSymbolicLink()) {
    return rejectNonRegular(filePath, stat.size, "non_regular_file");
  }

  let handle: fs.FileHandle;
  try {
    handle = await fs.open(filePath, "r");
  } catch {
    return rejectNonRegular(filePath, stat.size, "unreadable_file");
  }

  try {
    return await inspectOpenFile(handle, filePath, stat.size, options);
  } finally {
    await handle.close();
  }
}

/**
 * Inspects multiple files sequentially (bounded memory, deterministic order).
 */
export async function inspectFiles(
  filePaths: readonly string[],
  options: InspectOptions = {},
): Promise<IntakeDecision[]> {
  const results: IntakeDecision[] = [];
  for (const fp of filePaths) {
    results.push(await inspectFile(fp, options));
  }
  return results;
}

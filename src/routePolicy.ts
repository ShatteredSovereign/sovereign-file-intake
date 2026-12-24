/**
 * Routing policy mapping detected file types and review flags to intake actions.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import type {
  DetectedType,
  IntakeDecision,
  IntakeRoute,
  RecommendedTool,
  ReviewFlag,
  SniffResult,
  TextEncoding,
} from "./types.js";

const EXECUTABLE_TYPES: ReadonlySet<DetectedType> = new Set(["pe", "elf", "macho"]);
const EXECUTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".exe", ".dll", ".sys", ".com", ".scr", ".elf", ".so", ".dylib", ".macho", ".bin", ".o",
]);
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  ".txt", ".text", ".log", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl",
  ".xml", ".html", ".htm", ".xhtml", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf",
  ".env", ".sql", ".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".py", ".sh", ".css",
]);
export const TEXT_DETECTED_TYPES: ReadonlySet<DetectedType> = new Set([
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

/** Decoded UTF-8/UTF-16 text sample and binary-heuristic metrics for a file. */
export interface DecodedPayload {
  readonly text?: string;
  readonly encoding?: TextEncoding;
  readonly extraFlags: readonly ReviewFlag[];
}

/** Normalize a filename extension to lowercase with a leading dot, or empty string. */
export function normalizeExtension(fileName: string): string {
  return path.extname(fileName).toLowerCase();
}

function recommendedToolForRoute(route: IntakeRoute): RecommendedTool {
  if (route === "pdf") return "sovereign-pdf-extract";
  if (route === "ooxml") return "sovereign-ooxml-text-extract";
  if (route === "legacy-office") return "sovereign-legacy-office-extract";
  return null;
}

function isExtensionMismatch(declaredExt: string, detectedType: DetectedType): boolean {
  if (declaredExt === "" || detectedType === "empty") return false;
  if (EXECUTABLE_TYPES.has(detectedType)) return !EXECUTABLE_EXTENSIONS.has(declaredExt);
  if (detectedType === "unknown") {
    return TEXT_EXTENSIONS.has(declaredExt) || declaredExt in EXPECTED_TYPES_BY_EXTENSION;
  }
  const expected = EXPECTED_TYPES_BY_EXTENSION[declaredExt];
  if (expected !== undefined) return !expected.includes(detectedType);
  if (TEXT_EXTENSIONS.has(declaredExt)) return !TEXT_DETECTED_TYPES.has(detectedType);
  return false;
}

function addUniqueFlag(flags: ReviewFlag[], flag: ReviewFlag): void {
  if (!flags.includes(flag)) {
    flags.push(flag);
  }
}

function collectDecisionFlags(params: {
  readonly baseFlags: readonly ReviewFlag[];
  readonly extraFlags: readonly ReviewFlag[];
  readonly sizeBytes: number;
  readonly maxBytes: number;
  readonly declaredExtension: string;
  readonly detectedType: DetectedType;
  readonly mismatch: boolean;
}): ReviewFlag[] {
  const flags: ReviewFlag[] = [...params.baseFlags];
  for (const f of params.extraFlags) addUniqueFlag(flags, f);
  if (params.sizeBytes > params.maxBytes) addUniqueFlag(flags, "size_cap_exceeded");
  if (params.mismatch) addUniqueFlag(flags, "extension_mismatch");
  if (EXECUTABLE_TYPES.has(params.detectedType) && !EXECUTABLE_EXTENSIONS.has(params.declaredExtension)) {
    addUniqueFlag(flags, "executable_disguised");
  }
  if (TEXT_EXTENSIONS.has(params.declaredExtension) && params.detectedType === "unknown") {
    addUniqueFlag(flags, "binary_as_text");
  }
  return flags;
}

/** Combine sniffed container metadata, extension checks, and policy rules into an {@link IntakeDecision}. */
export function buildDecision(params: {
  readonly filePath: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly sniff: SniffResult;
  readonly maxBytes: number;
  readonly decoded: DecodedPayload;
}): IntakeDecision {
  const declaredExtension = normalizeExtension(params.name);
  const mismatch = isExtensionMismatch(declaredExtension, params.sniff.detectedType);
  const flags = collectDecisionFlags({
    baseFlags: params.sniff.reviewFlags,
    extraFlags: params.decoded.extraFlags,
    sizeBytes: params.sizeBytes,
    maxBytes: params.maxBytes,
    declaredExtension,
    detectedType: params.sniff.detectedType,
    mismatch,
  });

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

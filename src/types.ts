/**
 * Public TypeScript types and result schemas for sovereign-file-intake.
 *
 * @packageDocumentation
 */
export type IntakeRoute =
  | "pdf"
  | "ooxml"
  | "legacy-office"
  | "text"
  | "image"
  | "archive"
  | "reject"
  | "unknown";

export type DetectedType =
  | "pdf"
  | "docx"
  | "xlsx"
  | "pptx"
  | "zip"
  | "epub"
  | "jar"
  | "doc"
  | "xls"
  | "ppt"
  | "ole2"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "bmp"
  | "tiff"
  | "gzip"
  | "tar"
  | "7z"
  | "rar"
  | "bzip2"
  | "xz"
  | "pe"
  | "elf"
  | "macho"
  | "sqlite"
  | "json"
  | "xml"
  | "html"
  | "csv"
  | "tsv"
  | "markdown"
  | "text"
  | "empty"
  | "unknown";

export type ReviewFlag =
  | "extension_mismatch"
  | "executable_disguised"
  | "polyglot_suspected"
  | "size_cap_exceeded"
  | "empty_file"
  | "truncated_header"
  | "legacy_encoding_fallback"
  | "null_bytes_in_text"
  | "binary_as_text"
  | "non_regular_file"
  | "unreadable_file"
  | "suspicious_filename"
  | "path_escape";

export type RecommendedTool =
  | "sovereign-pdf-extract"
  | "sovereign-ooxml-text-extract"
  | "sovereign-legacy-office-extract"
  | null;

export type TextEncoding =
  | "utf-8"
  | "utf-8-bom"
  | "utf-16le"
  | "utf-16be"
  | "utf-32le"
  | "utf-32be"
  | "windows-1252";

/** Output of bounded text decoding, including BOM and control-character statistics. */
export interface DecodeResult {
  readonly text: string;
  readonly encoding: TextEncoding;
  readonly reviewFlags: readonly ReviewFlag[];
  readonly controlCharRatio: number;
  readonly hasNullBytes: boolean;
}

/** Byte prefix and optional container slices supplied to {@link sniffBuffer}. */
export interface SniffInput {
  readonly head: Uint8Array;
  readonly tail?: Uint8Array;
  readonly totalSize?: number;
  readonly ole2DirSlice?: Uint8Array;
}

/** Detected file type, MIME type, and container/polyglot review flags. */
export interface SniffResult {
  readonly detectedType: DetectedType;
  readonly mimeType: string;
  readonly reviewFlags: readonly ReviewFlag[];
  readonly encoding?: TextEncoding;
  readonly polyglotTypes?: readonly DetectedType[];
}

/** Deterministic routing decision and safety verdict for one inspected file. */
export interface IntakeDecision {
  readonly path: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly declaredExtension: string;
  readonly detectedType: DetectedType;
  readonly mimeType: string;
  readonly route: IntakeRoute;
  readonly recommendedTool: RecommendedTool;
  readonly mismatch: boolean;
  readonly reviewFlags: readonly ReviewFlag[];
  readonly encoding?: TextEncoding;
  readonly text?: string;
}

/** Optional byte-budget and traversal limits for intake inspection. */
export interface InspectOptions {
  readonly maxBytes?: number;
  readonly decode?: boolean;
  readonly maxDecodeBytes?: number;
  readonly intakeRoot?: string;
}

/** Structured result returned by {@link checkForUpdate}. */
export interface CheckUpdateResult {
  readonly packageName: string;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly status: "up-to-date" | "update-available" | "not-published" | "error";
  readonly message: string;
}

/** Fields used to construct a pre-filled GitHub feedback URL. */
export interface FeedbackOptions {
  readonly type: "bug" | "feature";
  readonly title?: string;
  readonly summary?: string;
  readonly logs?: string;
  readonly packageVersion?: string;
  readonly nodeVersion?: string;
  readonly platform?: string;
}

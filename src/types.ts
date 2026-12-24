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
  | "unreadable_file";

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

export interface DecodeResult {
  readonly text: string;
  readonly encoding: TextEncoding;
  readonly reviewFlags: readonly ReviewFlag[];
  readonly controlCharRatio: number;
  readonly hasNullBytes: boolean;
}

export interface SniffInput {
  readonly head: Uint8Array;
  readonly tail?: Uint8Array;
  readonly totalSize?: number;
  readonly ole2DirSlice?: Uint8Array;
}

export interface SniffResult {
  readonly detectedType: DetectedType;
  readonly mimeType: string;
  readonly reviewFlags: readonly ReviewFlag[];
  readonly encoding?: TextEncoding;
  readonly polyglotTypes?: readonly DetectedType[];
}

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

export interface InspectOptions {
  readonly maxBytes?: number;
  readonly decode?: boolean;
  readonly maxDecodeBytes?: number;
}

export interface CheckUpdateResult {
  readonly packageName: string;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly status: "up-to-date" | "update-available" | "not-published" | "error";
  readonly message: string;
}

export interface FeedbackOptions {
  readonly type: "bug" | "feature";
  readonly title?: string;
  readonly summary?: string;
  readonly logs?: string;
  readonly packageVersion?: string;
  readonly nodeVersion?: string;
  readonly platform?: string;
}

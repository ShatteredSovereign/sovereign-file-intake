/**
 * Public library API for sovereign-file-intake: magic-byte sniffing and safe document routing.
 *
 * @packageDocumentation
 */
export { checkUpdate, isNewerVersion } from "./checkUpdate.js";
export type { CheckUpdateOptions } from "./checkUpdate.js";
export { getDiagnosticCrossHint } from "./crossHints.js";
export { decodeText } from "./decode.js";
export { buildFeedbackUrl, PACKAGE_VERSION, redactText, REPO_SLUG, REPO_URL } from "./feedback.js";
export { formatDecisionText, formatDecisionsJson, formatDecisionsText, formatUpdateResult } from "./format.js";
export { DEFAULT_MAX_BYTES, DEFAULT_MAX_DECODE_BYTES, inspectBuffer, inspectFile, inspectFiles } from "./router.js";
export { getMimeType, getOle2DirectoryOffset, sniffBuffer } from "./sniff.js";
export type {
  CheckUpdateResult,
  DecodeResult,
  DetectedType,
  FeedbackOptions,
  InspectOptions,
  IntakeDecision,
  IntakeRoute,
  RecommendedTool,
  ReviewFlag,
  SniffInput,
  SniffResult,
  TextEncoding,
} from "./types.js";

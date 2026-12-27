/**
 * Public library API for sovereign-file-intake: magic-byte sniffing and safe document routing.
 *
 * @packageDocumentation
 */
export { checkUpdate, isNewerVersion } from "./checkUpdate.js";
export type { CheckUpdateOptions } from "./checkUpdate.js";
export { computeChangelogDelta, formatChangelogDelta } from "./changelogDelta.js";
export type { ChangelogDelta, ChangelogDeltaFormat } from "./changelogDelta.js";
export { parseChangelogMarkdown, parseReleaseManifest } from "./changelogParse.js";
export type { ChangelogRelease } from "./changelogParse.js";
export {
  ENTITY_PROFILE_SCHEMA,
  EntityProfileError,
  parseEntityProfile,
  readEntityProfile,
} from "./entityProfile.js";
export { serializeEntityProfile, writeEntityProfile } from "./entityProfileWrite.js";
export { EMBEDDED_LICENSE_PUBLIC_KEY, resolveLicensePublicKey } from "./licensePublicKey.js";
export { verifyLicenseEntitlement } from "./licenseVerify.js";
export {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  resolveLicenseDataDir,
} from "./licenseStore.js";
export type { ActiveLicenseStatus } from "./licenseStore.js";
export type {
  EntityAccountingMethod,
  EntityProfile,
  EntityProfileAddress,
  EntityProfileType,
  EntityStateRegistration,
} from "./entityProfile.js";
export type { EntityProfileWritePatch } from "./entityProfileWrite.js";
export { maskEntityProfile } from "./entityProfileMask.js";
export type { MaskedEntityProfile, MaskedStateRegistration } from "./entityProfileMask.js";
export { getDiagnosticCrossHint } from "./crossHints.js";
export {
  buildCpaAutoName,
  buildCpaRoutingManifest,
  classifyCpaDocument,
  computeCpaGapReport,
  getEngagementChecklist,
  intakeCpaFile,
  intakeCpaFiles,
  manifestFromPacket,
  neutralizeCsvCell,
  parseCpaChecklistJson,
  redactTinText,
  renderCpaGapCsv,
  renderCpaGapJson,
  renderCpaGapMarkdown,
  renderCpaGapReport,
  routeCpaFile,
  sanitizeCpaDisplayName,
  scanTinInFileName,
  TIN_HYGIENE_REASON,
} from "./cpaIndex.js";
export type {
  CpaClassification,
  CpaClassifyInput,
  CpaDocType,
  CpaEngagementType,
  CpaGapReport,
  CpaMatchedSignal,
  CpaPacketFile,
  CpaReportFormat,
  CpaRouteAction,
  CpaRouteEntry,
  CpaRouteTool,
  CpaRoutingManifest,
  CpaTinHygiene,
} from "./cpaIndex.js";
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

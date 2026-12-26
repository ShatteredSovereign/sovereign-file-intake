/**
 * Public CPA engagement intake exports re-exported by the library entry point.
 *
 * @packageDocumentation
 */
export { classifyCpaDocument } from "./cpaClassify.js";
export { computeCpaGapReport, getEngagementChecklist, parseCpaChecklistJson } from "./cpaChecklist.js";
export { buildCpaAutoName, sanitizeCpaDisplayName } from "./cpaFileName.js";
export { intakeCpaFile, intakeCpaFiles, manifestFromPacket } from "./cpaPacket.js";
export { neutralizeCsvCell, renderCpaGapCsv, renderCpaGapJson, renderCpaGapMarkdown, renderCpaGapReport } from "./cpaReports.js";
export { buildCpaRoutingManifest, routeCpaFile } from "./cpaRoute.js";
export { redactTinText, scanTinInFileName, TIN_HYGIENE_REASON } from "./cpaTinHygiene.js";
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
} from "./cpaTypes.js";

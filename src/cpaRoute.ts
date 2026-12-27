/**
 * Deterministic CPA routing manifest with structured argv arrays.
 *
 * @packageDocumentation
 */
import { sanitizeCpaDisplayName } from "./cpaFileName.js";
import { argvForCpaRoute, commandFromArgv } from "./cpaRouteArgv.js";
import { primarySuiteModule, suiteModulesFor } from "./cpaRouteMap.js";
import type { CpaClassification, CpaRouteAction, CpaRouteEntry, CpaRouteTool, CpaRoutingManifest } from "./cpaTypes.js";

const OOXML_TYPES: ReadonlySet<string> = new Set(["docx", "xlsx", "pptx"]);
const LEGACY_TYPES: ReadonlySet<string> = new Set(["doc", "xls", "ppt", "ole2"]);
const REJECT_ROUTES: ReadonlySet<string> = new Set(["reject"]);
const QUARANTINE_FLAGS: ReadonlySet<string> = new Set([
  "polyglot_suspected", "size_cap_exceeded", "suspicious_filename", "path_escape", "truncated_header",
]);

/** Intake facts required to choose a downstream Sovereign tool. */
export interface CpaRouteInput {
  readonly sourceName: string;
  readonly autoName: string;
  readonly classification: CpaClassification;
  readonly detectedType: string;
  readonly intakeRoute: string;
  readonly reviewFlags: readonly string[];
  readonly encryptedPdf: boolean;
}

function baseEntry(input: CpaRouteInput): Pick<CpaRouteEntry, "sourceName" | "autoName" | "docType" | "taxYear"> {
  return {
    sourceName: sanitizeCpaDisplayName(input.sourceName),
    autoName: input.autoName,
    docType: input.classification.docType,
    taxYear: input.classification.taxYear,
  };
}

function withArgv(input: CpaRouteInput, route: {
  readonly action: CpaRouteAction;
  readonly tool: CpaRouteTool | null;
  readonly modules: readonly CpaRouteTool[];
  readonly argv: readonly string[];
  readonly reason: string;
}): CpaRouteEntry {
  return {
    ...baseEntry(input),
    action: route.action,
    tool: route.tool,
    modules: route.modules,
    argv: route.argv,
    command: commandFromArgv(route.argv),
    reason: route.reason,
  };
}

function quarantine(input: CpaRouteInput, reason: string, action: CpaRouteAction): CpaRouteEntry {
  return withArgv(input, { action, tool: null, modules: [], argv: [], reason });
}

function extract(input: CpaRouteInput, tool: CpaRouteTool, reason: string, suite: boolean): CpaRouteEntry {
  const modules = suite ? suiteModulesFor(input.classification.docType) : [tool];
  const argv = argvForCpaRoute({
    tool, docType: input.classification.docType, autoName: input.autoName, detectedType: input.detectedType, suite,
  });
  return withArgv(input, { action: "extract", tool, modules, argv, reason });
}

function isLegacyRtf(input: CpaRouteInput): boolean {
  return input.detectedType === "text" && input.sourceName.toLowerCase().endsWith(".rtf");
}

function routeSuite(input: CpaRouteInput): CpaRouteEntry | null {
  const tool = primarySuiteModule(input.classification.docType);
  if (tool === null) return null;
  return extract(input, tool, "suite_module", true);
}

function routeOffice(input: CpaRouteInput): CpaRouteEntry | null {
  if (OOXML_TYPES.has(input.detectedType)) {
    return extract(input, "sovereign-ooxml-text-extract", "ooxml", false);
  }
  if (LEGACY_TYPES.has(input.detectedType) || isLegacyRtf(input)) {
    return extract(input, "sovereign-legacy-office-extract", "legacy_office", false);
  }
  return null;
}

function shouldQuarantine(input: CpaRouteInput): boolean {
  if (REJECT_ROUTES.has(input.intakeRoute)) return true;
  return input.reviewFlags.some((flag) => QUARANTINE_FLAGS.has(flag));
}

/** Route one accepted or rejected file to a Sovereign tool or manual review. */
export function routeCpaFile(input: CpaRouteInput): CpaRouteEntry {
  if (shouldQuarantine(input)) return quarantine(input, "rejected_or_polyglot", "quarantine");
  if (input.encryptedPdf) return quarantine(input, "encrypted_pdf", "quarantine");
  const suite = routeSuite(input);
  if (suite !== null) return suite;
  if (input.detectedType === "pdf") return quarantine(input, "unknown_pdf", "manual-review");
  return routeOffice(input) ?? quarantine(input, "unsupported_or_unknown", "manual-review");
}

/** Build a deterministic routing manifest for a packet of files. */
export function buildCpaRoutingManifest(entries: readonly CpaRouteEntry[]): CpaRoutingManifest {
  return { schemaVersion: 1, files: entries };
}

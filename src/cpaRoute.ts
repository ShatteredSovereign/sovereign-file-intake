/**
 * Deterministic CPA routing manifest with structured argv arrays.
 *
 * @packageDocumentation
 */
import { isTabularCpaDoc } from "./cpaDocCatalog.js";
import { sanitizeCpaDisplayName } from "./cpaFileName.js";
import type { CpaClassification, CpaRouteAction, CpaRouteEntry, CpaRouteTool, CpaRoutingManifest } from "./cpaTypes.js";

const INPUT_FLAG = "--input";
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

function argvFor(tool: CpaRouteTool, autoName: string): readonly string[] {
  return [tool, INPUT_FLAG, autoName];
}

function quarantine(input: CpaRouteInput, reason: string, action: CpaRouteAction): CpaRouteEntry {
  return {
    sourceName: sanitizeCpaDisplayName(input.sourceName),
    autoName: input.autoName,
    docType: input.classification.docType,
    taxYear: input.classification.taxYear,
    action,
    tool: null,
    argv: [],
    reason,
  };
}

function extract(input: CpaRouteInput, tool: CpaRouteTool, reason: string): CpaRouteEntry {
  return {
    sourceName: sanitizeCpaDisplayName(input.sourceName),
    autoName: input.autoName,
    docType: input.classification.docType,
    taxYear: input.classification.taxYear,
    action: "extract",
    tool,
    argv: argvFor(tool, input.autoName),
    reason,
  };
}

function pdfTool(docType: CpaClassification["docType"]): CpaRouteTool | null {
  if (docType === "Unknown" || docType === "Unclassified") return null;
  return isTabularCpaDoc(docType) ? "sovereign-pdf-to-xlsx" : "sovereign-pdf-extract";
}

function isLegacyRtf(input: CpaRouteInput): boolean {
  return input.detectedType === "text" && input.sourceName.toLowerCase().endsWith(".rtf");
}

function routePdf(input: CpaRouteInput): CpaRouteEntry {
  const tool = pdfTool(input.classification.docType);
  if (tool === null) return quarantine(input, "unknown_pdf", "manual-review");
  return extract(input, tool, "pdf_classified");
}

function routeOffice(input: CpaRouteInput): CpaRouteEntry | null {
  if (OOXML_TYPES.has(input.detectedType)) {
    return extract(input, "sovereign-ooxml-text-extract", "ooxml");
  }
  if (LEGACY_TYPES.has(input.detectedType) || isLegacyRtf(input)) {
    return extract(input, "sovereign-legacy-office-extract", "legacy_office");
  }
  return null;
}

/** Route one accepted or rejected file to a Sovereign tool or manual review. */
export function routeCpaFile(input: CpaRouteInput): CpaRouteEntry {
  if (REJECT_ROUTES.has(input.intakeRoute) || input.reviewFlags.some((flag) => QUARANTINE_FLAGS.has(flag))) {
    return quarantine(input, "rejected_or_polyglot", "quarantine");
  }
  if (input.encryptedPdf) return quarantine(input, "encrypted_pdf", "quarantine");
  if (input.detectedType === "pdf") return routePdf(input);
  return routeOffice(input) ?? quarantine(input, "unsupported_or_unknown", "manual-review");
}

/** Build a deterministic routing manifest for a packet of files. */
export function buildCpaRoutingManifest(entries: readonly CpaRouteEntry[]): CpaRoutingManifest {
  return { schemaVersion: 1, files: entries };
}

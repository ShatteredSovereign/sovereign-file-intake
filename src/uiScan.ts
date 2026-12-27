/**
 * Safe folder scan, CPA classification, checklist gaps, and TIN hygiene for the UI.
 *
 * @packageDocumentation
 */
import { computeCpaGapReport, getEngagementChecklist } from "./cpaChecklist.js";
import { resolveEngagementType } from "./cpaEngage.js";
import { intakeCpaFiles } from "./cpaPacket.js";
import { expandIntakePaths } from "./intakeScan.js";
import type { CpaGapReport, CpaPacketFile } from "./cpaTypes.js";
import { maskTinInText } from "./tinMask.js";
import { resolveSafeDirectory } from "./uiSafeDir.js";

const DEFAULT_ENGAGEMENT = "1040_individual";

/** One classified file prepared for UI display. */
export interface UiScanFile {
  readonly sourceName: string;
  readonly autoName: string;
  readonly docType: string;
  readonly taxYear: number | null;
  readonly confidence: number;
  readonly hygieneDetected: boolean;
  readonly hygieneReason: string | null;
  readonly redactedFileName: string;
  readonly intakeRoute: string;
  readonly reviewFlags: readonly string[];
  readonly routeAction: string;
  readonly routeTool: string | null;
  readonly routeModules: readonly string[];
}

/** Folder scan result for CPA review. */
export interface UiScanResult {
  readonly folder: string;
  readonly engagementType: string;
  readonly files: readonly UiScanFile[];
  readonly gaps: CpaGapReport;
  readonly hygieneWarnings: readonly string[];
}

/** Scan success or fail-closed error. */
export type UiScanOutcome =
  | { readonly ok: true; readonly result: UiScanResult }
  | { readonly ok: false; readonly error: string };

function toUiFile(file: CpaPacketFile): UiScanFile {
  return {
    sourceName: maskTinInText(file.sourceName),
    autoName: maskTinInText(file.autoName),
    docType: file.classification.docType,
    taxYear: file.classification.taxYear,
    confidence: file.classification.confidence,
    hygieneDetected: file.hygiene.detected,
    hygieneReason: file.hygiene.reasonCode,
    redactedFileName: file.hygiene.redactedFileName,
    intakeRoute: file.intakeRoute,
    reviewFlags: file.reviewFlags,
    routeAction: file.route.action,
    routeTool: file.route.tool,
    routeModules: file.route.modules,
  };
}

function hygieneWarnings(files: readonly CpaPacketFile[]): string[] {
  const warnings: string[] = [];
  for (const file of files) {
    if (!file.hygiene.detected) continue;
    warnings.push(`${file.hygiene.reasonCode ?? "FM-003"}: ${file.hygiene.redactedFileName}`);
  }
  return warnings;
}

function resolveEngagement(raw: string): string {
  if (raw.trim() === "") return DEFAULT_ENGAGEMENT;
  return resolveEngagementType(raw) ?? raw.trim();
}

async function classifyFolder(realPath: string): Promise<CpaPacketFile[]> {
  const expanded = await expandIntakePaths([realPath], realPath);
  if (expanded.error !== undefined) throw new Error(expanded.error);
  return intakeCpaFiles(expanded.entries.map((entry) => entry.path), { intakeRoot: realPath, decode: true });
}

function gapReport(files: readonly CpaPacketFile[], engagementType: string): CpaGapReport {
  const required = getEngagementChecklist(engagementType) ?? [];
  return computeCpaGapReport(
    files.map((file) => ({ label: file.sourceName, classification: file.classification })),
    { engagementType, required },
  );
}

/** Scan a local client folder with path confinement and return CPA review data. */
export async function scanClientFolder(folder: string, engagement: string): Promise<UiScanOutcome> {
  const resolved = await resolveSafeDirectory(folder, "client folder");
  if (!resolved.ok) return resolved;
  const engagementType = resolveEngagement(engagement);
  if (getEngagementChecklist(engagementType) === null) {
    return { ok: false, error: `Unknown engagement type: ${engagementType}` };
  }
  try {
    const packet = await classifyFolder(resolved.realPath);
    return {
      ok: true,
      result: {
        folder: resolved.realPath,
        engagementType,
        files: packet.map(toUiFile),
        gaps: gapReport(packet, engagementType),
        hygieneWarnings: hygieneWarnings(packet),
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Folder scan failed.";
    return { ok: false, error: maskTinInText(message) };
  }
}

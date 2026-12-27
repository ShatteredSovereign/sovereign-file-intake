/**
 * Built-in and prior-year CPA engagement checklists plus gap detection.
 *
 * @packageDocumentation
 */
import { catalogDocType } from "./cpaDocCatalog.js";
import { resolveEngagementType } from "./cpaEngage.js";
import type { CpaClassification, CpaDocType, CpaGapReport } from "./cpaTypes.js";

const PERCENT_SCALE = 100;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

const CHECKLISTS: ReadonlyMap<string, readonly CpaDocType[]> = new Map([
  ["1040_individual", ["W-2", "1099-NEC", "1099-INT", "1099-DIV", "1099-B", "1099-R", "1099-MISC", "1098", "Prior-Year 1040"]],
  ["1120s_scorp", ["Prior-Year 1120-S", "Schedule K-1 (1120-S)", "Bank Statement", "Payroll Register", "Trial Balance", "Fixed Asset Schedule"]],
  ["1120_ccorp", ["Prior-Year 1120", "Bank Statement", "Payroll Register", "Trial Balance", "Fixed Asset Schedule"]],
  ["1065_partnership", ["Prior-Year 1065", "Schedule K-1 (1065)", "Bank Statement", "Payroll Register", "Trial Balance", "Fixed Asset Schedule"]],
  ["small_business_bookkeeping", ["Bank Statement", "Payroll Register", "Trial Balance", "Fixed Asset Schedule"]],
  ["audit_review_compilation", ["Trial Balance", "Bank Statement", "Fixed Asset Schedule", "Payroll Register", "Prior-Year 1040"]],
]);

/** One classified file considered by the gap detector. */
export interface CpaGapFile {
  readonly label: string;
  readonly classification: CpaClassification;
}

/** Optional prior-year or custom checklist override. */
export interface CpaGapOptions {
  readonly engagementType: string;
  readonly required?: readonly CpaDocType[];
  readonly taxYear?: number | null;
}

/** Return the built-in required document types for an engagement, or null. */
export function getEngagementChecklist(engagementType: string): readonly CpaDocType[] | null {
  const resolved = resolveEngagementType(engagementType) ?? engagementType;
  return CHECKLISTS.get(resolved) ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asChecklistDocType(item: string): CpaDocType | null {
  if (item === "Unknown" || item === "Unclassified") return item;
  return catalogDocType(item);
}

function readDocTypeList(value: unknown): CpaDocType[] | null {
  if (!Array.isArray(value)) return null;
  const out: CpaDocType[] = [];
  for (const item of value) {
    if (typeof item !== "string" || FORBIDDEN_KEYS.has(item)) return null;
    const docType = asChecklistDocType(item);
    if (docType === null) return null;
    out.push(docType);
  }
  return out;
}

/**
 * Parse a custom checklist or prior-year received-document JSON payload.
 * Rejects prototype-pollution keys and non-array document lists.
 */
export function parseCpaChecklistJson(raw: string): readonly CpaDocType[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (Array.isArray(parsed)) return readDocTypeList(parsed);
  if (!isRecord(parsed)) return null;
  if (Object.hasOwn(parsed, "__proto__") || Object.hasOwn(parsed, "constructor") || Object.hasOwn(parsed, "prototype")) {
    return null;
  }
  const required = Object.hasOwn(parsed, "required") ? parsed.required : parsed.received;
  return readDocTypeList(required);
}

function countByType(files: readonly CpaGapFile[]): Map<CpaDocType, number> {
  const counts = new Map<CpaDocType, number>();
  for (const file of files) {
    const docType = file.classification.docType;
    counts.set(docType, (counts.get(docType) ?? 0) + 1);
  }
  return counts;
}

function completionPercent(requiredCount: number, missingCount: number): number {
  if (!Number.isFinite(requiredCount) || requiredCount <= 0) return 0;
  const receivedRequired = requiredCount - missingCount;
  const pct = (receivedRequired / requiredCount) * PERCENT_SCALE;
  return Number.isFinite(pct) ? Math.max(0, Math.min(PERCENT_SCALE, pct)) : 0;
}

/**
 * Compare classified files against a built-in, custom, or prior-year checklist.
 */
export function computeCpaGapReport(files: readonly CpaGapFile[], options: CpaGapOptions): CpaGapReport {
  const engagementType = resolveEngagementType(options.engagementType) ?? options.engagementType;
  const required = options.required ?? getEngagementChecklist(engagementType) ?? [];
  const counts = countByType(files);
  const received: CpaDocType[] = [];
  const missing: CpaDocType[] = [];
  for (const docType of required) {
    if ((counts.get(docType) ?? 0) > 0) received.push(docType);
    else missing.push(docType);
  }
  const extras = collectExtrasAndDuplicates(files, required, counts);
  return {
    engagementType,
    taxYear: options.taxYear ?? null,
    received,
    missing,
    extraOrUnclassified: extras.extraOrUnclassified,
    duplicateCandidates: extras.duplicateCandidates,
    completionPercent: completionPercent(required.length, missing.length),
  };
}

function collectExtrasAndDuplicates(
  files: readonly CpaGapFile[],
  required: readonly CpaDocType[],
  counts: ReadonlyMap<CpaDocType, number>,
): { extraOrUnclassified: string[]; duplicateCandidates: string[] } {
  const extraOrUnclassified: string[] = [];
  const duplicateCandidates: string[] = [];
  const requiredSet = new Set(required);
  for (const file of files) {
    const docType = file.classification.docType;
    if (docType === "Unknown" || docType === "Unclassified" || !requiredSet.has(docType)) {
      extraOrUnclassified.push(file.label);
    }
    const duplicate = (counts.get(docType) ?? 0) > 1 && docType !== "Unknown" && docType !== "Unclassified";
    if (duplicate && !duplicateCandidates.includes(file.label)) duplicateCandidates.push(file.label);
  }
  return { extraOrUnclassified, duplicateCandidates };
}

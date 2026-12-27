/**
 * Deterministic CPA engagement document classifier.
 *
 * @packageDocumentation
 */
import { detectCpaContentHits } from "./cpaContent.js";
import type { CpaContentHit } from "./cpaContent.js";
import { CPA_DOC_SPECS } from "./cpaDocCatalog.js";
import type { CpaDocSpec } from "./cpaDocCatalog.js";
import {
  compactCpaText,
  containsBoundedNeedle,
  detectTaxYear,
  MAX_CPA_NAME_CHARS,
  MAX_CPA_SNIPPET_CHARS,
  normalizeCpaText,
} from "./cpaNormalize.js";
import type { CpaClassification, CpaClassifyInput, CpaDocType, CpaMatchedSignal } from "./cpaTypes.js";

const FILENAME_WEIGHT = 0.55;
const SNIPPET_WEIGHT = 0.5;
const EXTENSION_WEIGHT = 0.1;
const MAX_CONFIDENCE = 1;
const MIN_ACCEPT_CONFIDENCE = 0.5;
const TIE_MARGIN = 0.08;
const AMBIGUOUS_1099 = "1099";
const AMBIGUOUS_K1 = "k1";

interface PreparedInput {
  readonly compactName: string;
  readonly spacedName: string;
  readonly snippet: string;
  readonly extension: string;
  readonly taxYear: number | null;
  readonly contentHits: readonly CpaContentHit[];
}

interface ScoredType {
  readonly docType: CpaDocType;
  readonly score: number;
  readonly signals: readonly CpaMatchedSignal[];
}

function boundConfidence(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value > MAX_CONFIDENCE ? MAX_CONFIDENCE : value;
}

function prepareInput(input: CpaClassifyInput): PreparedInput {
  const spacedName = normalizeCpaText(input.fileName, MAX_CPA_NAME_CHARS);
  const snippet = normalizeCpaText(input.textSnippet ?? "", MAX_CPA_SNIPPET_CHARS);
  const year = detectTaxYear(spacedName) ?? detectTaxYear(snippet);
  const extension = (input.declaredExtension ?? "").toLowerCase();
  return {
    compactName: compactCpaText(spacedName),
    spacedName,
    snippet,
    extension,
    taxYear: year,
    contentHits: detectCpaContentHits(snippet),
  };
}

function pushSignal(signals: CpaMatchedSignal[], signal: CpaMatchedSignal): number {
  signals.push(signal);
  return signal.weight;
}

function hasK1Cue(prepared: PreparedInput): boolean {
  return prepared.compactName.includes(AMBIGUOUS_K1) || prepared.snippet.includes("k-1") || prepared.snippet.includes("schedule k-1");
}

function hasSCorpCue(prepared: PreparedInput): boolean {
  return prepared.compactName.includes("1120s") || prepared.snippet.includes("1120-s") || prepared.snippet.includes("1120s");
}

function blockedReturnType(spec: CpaDocSpec, prepared: PreparedInput): boolean {
  if (hasK1Cue(prepared) && (spec.docType === "Prior-Year 1065" || spec.docType === "Prior-Year 1120-S")) return true;
  return hasSCorpCue(prepared) && spec.docType === "Prior-Year 1120";
}

function filenameNeedleHit(spec: CpaDocSpec, prepared: PreparedInput): string | null {
  for (const needle of spec.compactNeedles) {
    if (prepared.compactName.includes(needle)) return needle;
  }
  for (const needle of spec.spacedNeedles) {
    if (containsBoundedNeedle(prepared.spacedName, needle)) return needle;
  }
  return null;
}

function scoreFilename(spec: CpaDocSpec, prepared: PreparedInput, signals: CpaMatchedSignal[]): number {
  if (blockedReturnType(spec, prepared)) return 0;
  const needle = filenameNeedleHit(spec, prepared);
  if (needle === null) return 0;
  return pushSignal(signals, { rule: `filename:${needle}`, weight: FILENAME_WEIGHT, source: "filename" });
}

function structuralNonBankHit(prepared: PreparedInput): boolean {
  return prepared.contentHits.some((row) => row.docType !== "Bank Statement");
}

function scoreSnippet(spec: CpaDocSpec, prepared: PreparedInput, signals: CpaMatchedSignal[]): number {
  if (blockedReturnType(spec, prepared)) return 0;
  if (spec.docType === "Bank Statement" && structuralNonBankHit(prepared)) return 0;
  for (const needle of spec.snippetNeedles) {
    if (containsBoundedNeedle(prepared.snippet, needle) || prepared.snippet.includes(needle)) {
      return pushSignal(signals, { rule: `snippet:${needle}`, weight: SNIPPET_WEIGHT, source: "snippet" });
    }
  }
  return 0;
}

function scoreContent(spec: CpaDocSpec, prepared: PreparedInput, signals: CpaMatchedSignal[]): number {
  const hit = prepared.contentHits.find((row) => row.docType === spec.docType);
  if (hit === undefined) return 0;
  return pushSignal(signals, { rule: hit.rule, weight: hit.weight, source: "content" });
}

function scoreExtension(spec: CpaDocSpec, prepared: PreparedInput, signals: CpaMatchedSignal[]): number {
  const tabularExt = prepared.extension === ".pdf" || prepared.extension === ".xlsx" || prepared.extension === ".csv" || prepared.extension === ".json";
  if (spec.routeKind === "tabular" && tabularExt) {
    return pushSignal(signals, { rule: `extension:${prepared.extension}`, weight: EXTENSION_WEIGHT, source: "extension" });
  }
  if (spec.routeKind === "form" && prepared.extension === ".pdf") {
    return pushSignal(signals, { rule: "extension:.pdf", weight: EXTENSION_WEIGHT, source: "extension" });
  }
  return 0;
}

function scoreSpec(spec: CpaDocSpec, prepared: PreparedInput): ScoredType {
  const signals: CpaMatchedSignal[] = [];
  let score = scoreFilename(spec, prepared, signals);
  score += scoreSnippet(spec, prepared, signals);
  score += scoreContent(spec, prepared, signals);
  if (score > 0) score += scoreExtension(spec, prepared, signals);
  return { docType: spec.docType, score: boundConfidence(score), signals };
}

function isAmbiguousFamily(prepared: PreparedInput): boolean {
  const has1099 = prepared.compactName.includes(AMBIGUOUS_1099) || prepared.snippet.includes(AMBIGUOUS_1099);
  const hasK1 = prepared.compactName.includes(AMBIGUOUS_K1) || prepared.snippet.includes("k-1");
  return has1099 || hasK1;
}

function fallbackType(prepared: PreparedInput, best: ScoredType | null): CpaDocType {
  if (best !== null && best.score > 0) return "Unknown";
  return isAmbiguousFamily(prepared) ? "Unknown" : "Unclassified";
}

function rankScores(scored: readonly ScoredType[]): { best: ScoredType | null; second: number } {
  let best: ScoredType | null = null;
  let second = 0;
  for (const row of scored) {
    if (best === null || row.score > best.score) {
      second = best === null ? 0 : best.score;
      best = row;
    } else if (row.score > second) {
      second = row.score;
    }
  }
  return { best, second };
}

function pickWinner(scored: readonly ScoredType[]): ScoredType | null {
  const ranked = rankScores(scored);
  if (ranked.best === null || ranked.best.score < MIN_ACCEPT_CONFIDENCE) return null;
  const tied = ranked.second > 0 && ranked.best.score - ranked.second < TIE_MARGIN;
  return tied ? null : ranked.best;
}

/**
 * Classify one engagement file from filename, extension, and optional snippet.
 * Fail-closed: weak or tied evidence returns `Unknown` or `Unclassified`.
 */
export function classifyCpaDocument(input: CpaClassifyInput): CpaClassification {
  const prepared = prepareInput(input);
  const scored = CPA_DOC_SPECS.map((spec) => scoreSpec(spec, prepared));
  const winner = pickWinner(scored);
  if (winner !== null) {
    return classificationFrom(winner, prepared.taxYear);
  }
  return fallbackClassification(prepared, scored);
}

function classificationFrom(row: ScoredType, taxYear: number | null): CpaClassification {
  return {
    docType: row.docType,
    taxYear,
    confidence: boundConfidence(row.score),
    matchedSignals: row.signals,
  };
}

function fallbackClassification(prepared: PreparedInput, scored: readonly ScoredType[]): CpaClassification {
  const best = scored.reduce<ScoredType | null>((acc, row) => (acc === null || row.score > acc.score ? row : acc), null);
  const evidenced = best !== null && best.score > 0 ? best : null;
  return {
    docType: fallbackType(prepared, evidenced),
    taxYear: prepared.taxYear,
    confidence: boundConfidence(best?.score ?? 0),
    matchedSignals: best?.signals ?? [],
  };
}

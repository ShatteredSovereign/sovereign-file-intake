/**
 * Neutral stderr diagnostic cross-hints pointing to sibling Sovereign extractors.
 *
 * @packageDocumentation
 */
import type { IntakeDecision, RecommendedTool } from "./types.js";

const REPO_URLS: Readonly<Record<Exclude<RecommendedTool, null>, string>> = {
  "sovereign-pdf-extract": "https://github.com/ShatteredSovereign/sovereign-pdf-extract",
  "sovereign-ooxml-text-extract": "https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract",
  "sovereign-legacy-office-extract": "https://github.com/ShatteredSovereign/sovereign-legacy-office-extract",
};

/**
 * Returns a single neutral, factual stderr diagnostic hint ONLY when a file
 * has a real mismatch or rejection AND a sibling Sovereign repo handles its
 * actual detected format. Never emits hints on happy paths.
 */
export function getDiagnosticCrossHint(decision: IntakeDecision): string | null {
  if (!decision.mismatch || decision.recommendedTool === null) {
    return null;
  }
  const url = REPO_URLS[decision.recommendedTool];
  const extLabel = decision.declaredExtension || "(no extension)";
  return (
    `Hint: ${decision.name} has extension ${extLabel} but magic bytes match ${decision.detectedType}. ` +
    `To extract ${decision.detectedType} content, see ${decision.recommendedTool} (${url}).`
  );
}

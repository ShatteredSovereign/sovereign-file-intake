/**
 * Human-readable text and JSON formatters for intake decisions and update checks.
 *
 * @packageDocumentation
 */
import type { CheckUpdateResult, IntakeDecision } from "./types.js";

const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;

function formatBytes(bytes: number): string {
  if (bytes < BYTES_PER_KIB) return `${bytes} B`;
  if (bytes < BYTES_PER_MIB) return `${(bytes / BYTES_PER_KIB).toFixed(1)} KiB`;
  return `${(bytes / BYTES_PER_MIB).toFixed(2)} MiB`;
}

/** Format one intake routing decision as a multi-line human-readable summary. */
export function formatDecisionText(decision: IntakeDecision): string {
  const lines: string[] = [];
  const ext = decision.declaredExtension || "(none)";
  const flags = decision.reviewFlags.length > 0 ? decision.reviewFlags.join(", ") : "none";
  lines.push(`${decision.name} (${formatBytes(decision.sizeBytes)})`);
  lines.push(`  declared: ${ext} | detected: ${decision.detectedType} (${decision.mimeType})`);
  lines.push(`  route: ${decision.route}${decision.recommendedTool ? ` -> ${decision.recommendedTool}` : ""}`);
  if (decision.encoding) {
    lines.push(`  encoding: ${decision.encoding}`);
  }
  lines.push(`  mismatch: ${decision.mismatch ? "yes" : "no"} | flags: ${flags}`);
  return lines.join("\n");
}

/** Format a batch of intake decisions separated by blank lines. */
export function formatDecisionsText(decisions: readonly IntakeDecision[]): string {
  return decisions.map(formatDecisionText).join("\n\n");
}

/** Serialize intake decisions as deterministic pretty-printed JSON. */
export function formatDecisionsJson(decisions: readonly IntakeDecision[]): string {
  return JSON.stringify(decisions.length === 1 ? decisions[0] : decisions, null, 2);
}

/** Format a manual registry update-check outcome for terminal display. */
export function formatUpdateResult(result: CheckUpdateResult, asJson: boolean): string {
  if (asJson) {
    return JSON.stringify(result, null, 2);
  }
  return result.message;
}

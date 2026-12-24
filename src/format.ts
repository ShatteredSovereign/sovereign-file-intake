import type { CheckUpdateResult, IntakeDecision } from "./types.js";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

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

export function formatDecisionsText(decisions: readonly IntakeDecision[]): string {
  return decisions.map(formatDecisionText).join("\n\n");
}

export function formatDecisionsJson(decisions: readonly IntakeDecision[]): string {
  return JSON.stringify(decisions.length === 1 ? decisions[0] : decisions, null, 2);
}

export function formatUpdateResult(result: CheckUpdateResult, asJson: boolean): string {
  if (asJson) {
    return JSON.stringify(result, null, 2);
  }
  return result.message;
}

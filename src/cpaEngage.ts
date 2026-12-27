/**
 * Engagement and entity-type aliases for built-in CPA checklists.
 *
 * @packageDocumentation
 */
import type { CpaEngagementType } from "./cpaTypes.js";

const ALIASES: ReadonlyMap<string, CpaEngagementType> = new Map([
  ["1040", "1040_individual"],
  ["1040individual", "1040_individual"],
  ["1040_individual", "1040_individual"],
  ["1120s", "1120s_scorp"],
  ["1120-s", "1120s_scorp"],
  ["1120sscorp", "1120s_scorp"],
  ["1120s_scorp", "1120s_scorp"],
  ["1120", "1120_ccorp"],
  ["1120c", "1120_ccorp"],
  ["1120-c", "1120_ccorp"],
  ["1120ccorp", "1120_ccorp"],
  ["1120_ccorp", "1120_ccorp"],
  ["1065", "1065_partnership"],
  ["1065partnership", "1065_partnership"],
  ["1065_partnership", "1065_partnership"],
  ["bookkeeping", "small_business_bookkeeping"],
  ["smallbusinessbookkeeping", "small_business_bookkeeping"],
  ["small_business_bookkeeping", "small_business_bookkeeping"],
  ["audit", "audit_review_compilation"],
  ["audit_review_compilation", "audit_review_compilation"],
]);

function aliasKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_]+/g, "");
}

/** Resolve a CLI, UI, or profile entity token to a built-in engagement id. */
export function resolveEngagementType(raw: string): CpaEngagementType | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  return ALIASES.get(trimmed.toLowerCase()) ?? ALIASES.get(aliasKey(trimmed)) ?? null;
}

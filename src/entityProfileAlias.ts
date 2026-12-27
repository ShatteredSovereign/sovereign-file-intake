/**
 * Canonical field lookup with fail-closed alias conflict checks.
 *
 * @packageDocumentation
 */
import { EntityProfileError } from "./entityProfileTypes.js";

function comparable(value: unknown): unknown {
  return typeof value === "string" ? value.trim() : value;
}

function aliasesConflict(left: unknown, right: unknown): boolean {
  return comparable(left) !== comparable(right);
}

function nextAliasValue(
  current: unknown,
  incoming: unknown,
  label: string,
): unknown {
  if (current === undefined) return incoming;
  if (aliasesConflict(current, incoming)) {
    throw new EntityProfileError("invalid_field", `entity-profile.${label} aliases conflict.`);
  }
  return current;
}

/** Read the first present alias; fail closed when two aliases disagree. */
export function pickAlias(record: object, keys: readonly string[], label: string): unknown {
  if (typeof record !== "object" || record === null || Array.isArray(record)) return undefined;
  const bag = record as Record<string, unknown>;
  let found: unknown;
  for (const key of keys) {
    if (!(key in bag) || bag[key] === undefined) continue;
    found = nextAliasValue(found, bag[key], label);
  }
  return found;
}

/** True when a field is absent, null, or an empty string. */
export function isOmitted(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

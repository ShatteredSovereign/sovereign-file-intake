/**
 * Prototype-pollution guards and JSON cloning for entity-profile documents.
 *
 * @packageDocumentation
 */
import { EntityProfileError } from "./entityProfileTypes.js";

const MAX_TREE_DEPTH = 32;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** True when `value` is a non-array object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectForbiddenKey(key: string): void {
  if (FORBIDDEN_KEYS.has(key)) {
    throw new EntityProfileError("invalid_field", "entity-profile contains a forbidden key.");
  }
}

/** Write `value` onto `target` after rejecting prototype-pollution keys. */
export function assignSafeProperty(target: object, key: string, value: unknown): void {
  rejectForbiddenKey(key);
  (target as Record<string, unknown>)[key] = value;
}

function walkArray(value: readonly unknown[], depth: number): void {
  for (const item of value) assertSafeTree(item, depth + 1);
}

function walkRecord(value: Record<string, unknown>, depth: number): void {
  for (const [key, item] of Object.entries(value)) {
    rejectForbiddenKey(key);
    assertSafeTree(item, depth + 1);
  }
}

/** Fail closed on prototype-pollution keys at any depth. */
export function assertSafeTree(value: unknown, depth = 0): void {
  if (depth > MAX_TREE_DEPTH) {
    throw new EntityProfileError("invalid_field", "entity-profile exceeds the nested depth cap.");
  }
  if (Array.isArray(value)) {
    walkArray(value, depth);
    return;
  }
  if (isRecord(value)) walkRecord(value, depth);
}

function cloneArray(value: readonly unknown[]): unknown[] {
  return value.map((item) => cloneJson(item));
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) assignSafeProperty(out, key, cloneJson(item));
  return out;
}

/** Deep-clone a JSON-safe value after pollution keys have been rejected. */
export function cloneJson(value: unknown): unknown {
  if (Array.isArray(value)) return cloneArray(value);
  if (isRecord(value)) return cloneRecord(value);
  return value;
}

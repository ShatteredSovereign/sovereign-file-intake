/**
 * Field validators for `sovereign.entity-profile.v1`.
 *
 * @packageDocumentation
 */
import {
  EntityProfileError,
  type EntityAccountingMethod,
  type EntityProfileType,
} from "./entityProfileTypes.js";

const MAX_NAME_CHARS = 200;
const EIN_PATTERN = /^(?:\d{2}-\d{7}|\d{9})$/;
const TAX_YEAR_MIN = 1900;
const TAX_YEAR_MAX = 2100;
const FISCAL_MD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const ENTITY_TYPES: ReadonlySet<string> = new Set([
  "individual", "sole-prop", "partnership", "llc-partnership", "c-corp", "s-corp", "trust", "estate",
]);
const ACCOUNTING_METHODS: ReadonlySet<string> = new Set(["cash", "accrual", "hybrid"]);
const US_STATES: ReadonlySet<string> = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL",
  "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH",
  "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI",
  "WY",
]);

/** True when `value` is a non-array object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read a required non-empty string field. */
export function requireString(record: object, key: string): string {
  if (!isRecord(record)) throw new EntityProfileError("invalid_json", "entity-profile must be a JSON object.");
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new EntityProfileError("missing_field", `entity-profile.${key} is required.`);
  }
  return value.trim();
}

/** Validate entityName length. */
export function parseEntityName(raw: string): string {
  if (raw.length > MAX_NAME_CHARS) {
    throw new EntityProfileError("invalid_field", "entity-profile.entityName exceeds 200 characters.");
  }
  return raw;
}

/** Validate a closed entityType token. */
export function parseEntityType(raw: string): EntityProfileType {
  const cleaned = raw.toLowerCase();
  if (!ENTITY_TYPES.has(cleaned)) {
    throw new EntityProfileError("invalid_field", `entity-profile.entityType is unsupported: ${raw}`);
  }
  return cleaned as EntityProfileType;
}

/** Validate a closed accountingMethod token. */
export function parseAccountingMethod(raw: string): EntityAccountingMethod {
  const cleaned = raw.toLowerCase();
  if (!ACCOUNTING_METHODS.has(cleaned)) {
    throw new EntityProfileError("invalid_field", `entity-profile.accountingMethod is unsupported: ${raw}`);
  }
  return cleaned as EntityAccountingMethod;
}

/** Validate taxYear as an integer in range. */
export function parseTaxYear(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < TAX_YEAR_MIN || value > TAX_YEAR_MAX) {
    throw new EntityProfileError("invalid_field", "entity-profile.taxYear must be an integer year.");
  }
  return value;
}

/** Validate a 2-letter US state or DC filingState. */
export function parseFilingState(raw: string): string {
  const state = raw.toUpperCase();
  if (!US_STATES.has(state)) {
    throw new EntityProfileError("invalid_field", `entity-profile.filingState must be a US state or DC code: ${raw}`);
  }
  return state;
}

/** Validate fiscalYearEnd as MM-DD or YYYY-MM-DD. */
export function parseFiscalYearEnd(raw: string): string {
  if (FISCAL_MD.test(raw) || ISO_DATE.test(raw)) return raw;
  throw new EntityProfileError("invalid_field", "entity-profile.fiscalYearEnd must be MM-DD or YYYY-MM-DD.");
}

/** Validate EIN; individuals may omit it. */
export function parseEin(record: object, entityType: EntityProfileType): string | null {
  const value = isRecord(record) ? record["ein"] : undefined;
  if (value === undefined || value === null || value === "") {
    if (entityType === "individual") return null;
    throw new EntityProfileError("missing_field", "entity-profile.ein is required for non-individual entities.");
  }
  if (typeof value !== "string" || !EIN_PATTERN.test(value.trim())) {
    throw new EntityProfileError("invalid_field", "entity-profile.ein must be 9 digits or XX-XXXXXXX.");
  }
  return value.trim();
}

function isScalar(item: unknown): item is string | number | boolean | null {
  return item === null || typeof item === "string" || typeof item === "number" || typeof item === "boolean";
}

/** Validate optional metadata as a scalar map without prototype keys. */
export function parseMetadata(value: unknown): Readonly<Record<string, string | number | boolean | null>> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new EntityProfileError("invalid_field", "entity-profile.metadata must be an object.");
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new EntityProfileError("invalid_field", "entity-profile.metadata contains a forbidden key.");
    }
    if (!isScalar(item)) throw new EntityProfileError("invalid_field", `entity-profile.metadata.${key} must be a scalar.`);
    out[key] = item;
  }
  return out;
}

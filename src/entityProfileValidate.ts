/**
 * Field validators for canonical `sovereign.entity-profile.v1`.
 *
 * @packageDocumentation
 */
import { isOmitted, pickAlias } from "./entityProfileAlias.js";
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
const DEFAULT_FISCAL_YEAR_END = "12-31";
const DEFAULT_ACCOUNTING_METHOD: EntityAccountingMethod = "accrual";

const ENTITY_TYPES: ReadonlySet<string> = new Set([
  "sole_prop", "smllc", "partnership", "s_corp", "c_corp", "llc_multi",
  "nonprofit", "trust", "individual", "estate",
]);
const ENTITY_ALIASES: Readonly<Record<string, EntityProfileType>> = {
  llc: "smllc",
  llc_single: "smllc",
  single_member_llc: "smllc",
  single_member: "smllc",
  disregarded_entity: "smllc",
  multi_member_llc: "llc_multi",
  llc_partnership: "llc_multi",
  scorp: "s_corp",
  s_corporation: "s_corp",
  ccorp: "c_corp",
  c_corporation: "c_corp",
  corporation: "c_corp",
  sole_proprietor: "sole_prop",
  sole_proprietorship: "sole_prop",
};
const ACCOUNTING_METHODS: ReadonlySet<string> = new Set(["cash", "accrual", "hybrid"]);

/** Normalize an entity-type token: trim, lowercase, hyphen/space to underscore. */
export function normalizeEntityToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/[-\s]+/g, "_");
}

function requireTrimmedName(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new EntityProfileError("missing_field", `entity-profile.${label} is required.`);
  }
  const name = value.trim();
  if (name.length > MAX_NAME_CHARS) {
    throw new EntityProfileError("invalid_field", `entity-profile.${label} exceeds 200 characters.`);
  }
  return name;
}

/** Read required `legalName`, accepting `entityName` as a read alias. */
export function parseLegalName(record: object): string {
  return requireTrimmedName(pickAlias(record, ["legalName", "entityName"], "legalName"), "legalName");
}

/** Read optional `dbaName`, accepting `dba` as a read alias. */
export function parseDbaName(record: object): string | undefined {
  const value = pickAlias(record, ["dbaName", "dba"], "dbaName");
  if (isOmitted(value)) return undefined;
  return requireTrimmedName(value, "dbaName");
}

/** Read an optional identifier string such as `companyId` or `clientId`. */
export function parseOptionalId(record: object, key: string): string | undefined {
  const value = (record as Record<string, unknown>)[key];
  if (isOmitted(value)) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new EntityProfileError("invalid_field", `entity-profile.${key} must be a string.`);
  }
  return value.trim();
}

function normalizeEin(raw: string): string {
  const trimmed = raw.trim();
  if (!EIN_PATTERN.test(trimmed)) {
    throw new EntityProfileError("invalid_field", "entity-profile.ein must be 9 digits or XX-XXXXXXX.");
  }
  if (trimmed.includes("-")) return trimmed;
  return `${trimmed.slice(0, 2)}-${trimmed.slice(2)}`;
}

/** Read optional EIN; `tin` is a read alias. Empty or absent values are omitted. */
export function parseOptionalEin(record: object): string | null {
  const value = pickAlias(record, ["ein", "tin"], "ein");
  if (isOmitted(value)) return null;
  if (typeof value !== "string") {
    throw new EntityProfileError("invalid_field", "entity-profile.ein must be 9 digits or XX-XXXXXXX.");
  }
  return normalizeEin(value);
}

function canonicalEntityType(token: string, raw: string): EntityProfileType {
  const aliased = ENTITY_ALIASES[token];
  if (aliased !== undefined) return aliased;
  if (ENTITY_TYPES.has(token)) return token as EntityProfileType;
  throw new EntityProfileError("invalid_field", `entity-profile.entityType is unsupported: ${raw}`);
}

/** Read optional entityType and normalize aliases onto the canonical enum. */
export function parseOptionalEntityType(record: object): EntityProfileType | null {
  const value = (record as Record<string, unknown>)["entityType"];
  if (isOmitted(value)) return null;
  if (typeof value !== "string") {
    throw new EntityProfileError("invalid_field", `entity-profile.entityType is unsupported: ${String(value)}`);
  }
  return canonicalEntityType(normalizeEntityToken(value), value);
}

/** Read optional accountingMethod; default `accrual`. Alias `accountingBasis`. */
export function parseAccountingMethod(record: object): EntityAccountingMethod {
  const value = pickAlias(record, ["accountingMethod", "accountingBasis"], "accountingMethod");
  if (isOmitted(value)) return DEFAULT_ACCOUNTING_METHOD;
  if (typeof value !== "string") {
    throw new EntityProfileError("invalid_field", "entity-profile.accountingMethod is unsupported.");
  }
  const cleaned = value.trim().toLowerCase();
  if (!ACCOUNTING_METHODS.has(cleaned)) {
    throw new EntityProfileError("invalid_field", `entity-profile.accountingMethod is unsupported: ${value}`);
  }
  return cleaned as EntityAccountingMethod;
}

/** Read optional taxYear as an integer in range. */
export function parseOptionalTaxYear(record: object): number | null {
  const value = (record as Record<string, unknown>)["taxYear"];
  if (isOmitted(value)) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < TAX_YEAR_MIN || value > TAX_YEAR_MAX) {
    throw new EntityProfileError("invalid_field", "entity-profile.taxYear must be an integer year.");
  }
  return value;
}

/** Read optional state; `filingState` is a read alias. */
export function parseOptionalState(record: object): string | null {
  const value = pickAlias(record, ["state", "filingState"], "state");
  if (isOmitted(value)) return null;
  if (typeof value !== "string" || value.trim() === "") {
    throw new EntityProfileError("invalid_field", "entity-profile.state must be a string.");
  }
  return value.trim().toUpperCase();
}

function normalizeFiscalYearEnd(raw: string): string {
  const trimmed = raw.trim();
  if (FISCAL_MD.test(trimmed)) return trimmed;
  const iso = ISO_DATE.exec(trimmed);
  if (iso !== null) return `${iso[2]}-${iso[3]}`;
  throw new EntityProfileError("invalid_field", "entity-profile.fiscalYearEnd must be MM-DD or YYYY-MM-DD.");
}

/** Read fiscalYearEnd; default `12-31`. Alias `fiscalYearStart`. */
export function parseFiscalYearEnd(record: object): string {
  const value = pickAlias(record, ["fiscalYearEnd", "fiscalYearStart"], "fiscalYearEnd");
  if (isOmitted(value)) return DEFAULT_FISCAL_YEAR_END;
  if (typeof value !== "string") {
    throw new EntityProfileError("invalid_field", "entity-profile.fiscalYearEnd must be MM-DD or YYYY-MM-DD.");
  }
  return normalizeFiscalYearEnd(value);
}

/**
 * Fail-closed PII masking for parsed entity-profile documents.
 *
 * @packageDocumentation
 */
import type { EntityProfile, EntityProfileAddress, EntityStateRegistration } from "./entityProfileTypes.js";
import { assignSafeProperty, isRecord } from "./entityProfileSafe.js";
import { maskAccountNumber, maskEin, maskTinInText } from "./tinMask.js";

const EIN_KEYS: ReadonlySet<string> = new Set(["ein", "tin", "ssn"]);
const ACCOUNT_KEYS: ReadonlySet<string> = new Set(["accountNumber", "registrationId"]);
const ACCOUNT_MAP_KEYS: ReadonlySet<string> = new Set(["stateTaxIds", "payrollAccountIds"]);

/** Masked registration row safe for logs, JSON, UI, and exports. */
export interface MaskedStateRegistration {
  readonly state: string;
  readonly accountType: string;
  readonly accountNumber: string;
  readonly effectiveDate?: string;
}

/** Masked entity-profile payload safe for logs, API, UI, and packet exports. */
export interface MaskedEntityProfile {
  readonly schemaVersion: EntityProfile["schemaVersion"];
  readonly legalName: string;
  readonly dbaName?: string;
  readonly companyId?: string;
  readonly clientId?: string;
  readonly einMasked: string | null;
  readonly entityType: EntityProfile["entityType"];
  readonly taxYear: number | null;
  readonly state: string | null;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: EntityProfile["accountingMethod"];
  readonly address: EntityProfileAddress | null;
  readonly stateRegistrations: readonly MaskedStateRegistration[];
  readonly extras: Readonly<Record<string, unknown>>;
}

function maskAccountValue(value: unknown): unknown {
  if (typeof value === "string") return maskAccountNumber(value);
  if (isRecord(value)) return maskSensitiveTree(value);
  return value;
}

function maskMapValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => maskAccountValue(item));
  if (!isRecord(value)) return maskSensitiveTree(value);
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) assignSafeProperty(out, key, maskAccountValue(item));
  return out;
}

function maskSensitiveLeaf(key: string, value: unknown): unknown {
  if (ACCOUNT_MAP_KEYS.has(key)) return maskMapValues(value);
  if (typeof value !== "string") return maskSensitiveTree(value);
  if (EIN_KEYS.has(key)) return maskEin(value);
  if (ACCOUNT_KEYS.has(key)) return maskAccountNumber(value);
  return maskTinInText(value);
}

function maskSensitiveTree(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => maskSensitiveTree(item));
  if (!isRecord(value)) return typeof value === "string" ? maskTinInText(value) : value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) assignSafeProperty(out, key, maskSensitiveLeaf(key, item));
  return out;
}

function maskRegistration(row: EntityStateRegistration): MaskedStateRegistration {
  const masked: { -readonly [K in keyof MaskedStateRegistration]?: MaskedStateRegistration[K] } = {
    state: row.state,
    accountType: row.accountType,
    accountNumber: maskAccountNumber(row.accountNumber),
  };
  if (row.effectiveDate !== undefined) masked.effectiveDate = row.effectiveDate;
  return masked as MaskedStateRegistration;
}

function copyOptionalMasked(
  profile: EntityProfile,
): Pick<MaskedEntityProfile, "dbaName" | "companyId" | "clientId"> {
  const out: { dbaName?: string; companyId?: string; clientId?: string } = {};
  if (profile.dbaName !== undefined) out.dbaName = maskTinInText(profile.dbaName);
  if (profile.companyId !== undefined) out.companyId = profile.companyId;
  if (profile.clientId !== undefined) out.clientId = profile.clientId;
  return out;
}

/** Convert a validated profile into a last-4 masked view. */
export function maskEntityProfile(profile: EntityProfile): MaskedEntityProfile {
  const extras = maskSensitiveTree(profile.extras) as Record<string, unknown>;
  return Object.assign({
    schemaVersion: profile.schemaVersion,
    legalName: maskTinInText(profile.legalName),
    ...copyOptionalMasked(profile),
    einMasked: maskEin(profile.ein),
    entityType: profile.entityType,
    taxYear: profile.taxYear,
    state: profile.state,
    fiscalYearEnd: profile.fiscalYearEnd,
    accountingMethod: profile.accountingMethod,
    address: profile.address,
    stateRegistrations: profile.stateRegistrations.map(maskRegistration),
    extras,
  }, extras);
}

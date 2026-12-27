/**
 * Public types for shared `entity-profile.json` (`sovereign.entity-profile.v1`).
 *
 * @packageDocumentation
 */

/** Supported entity-profile schema identifier. */
export const ENTITY_PROFILE_SCHEMA = "sovereign.entity-profile.v1" as const;

/** Canonical entity-type tokens, plus `estate` as a preserved passthrough. */
export type EntityProfileType =
  | "sole_prop"
  | "smllc"
  | "partnership"
  | "s_corp"
  | "c_corp"
  | "llc_multi"
  | "nonprofit"
  | "trust"
  | "individual"
  | "estate";

/** Closed accounting-method tokens accepted by v1 profiles. */
export type EntityAccountingMethod = "cash" | "accrual" | "hybrid";

/** Canonical postal address, or a string fallback exposed as `line1`. */
export interface EntityProfileAddress {
  readonly line1: string;
  readonly line2?: string;
  readonly city?: string;
  readonly state?: string;
  readonly postalCode?: string;
  readonly country?: string;
}

/** One state registration row with a raw account number in memory. */
export interface EntityStateRegistration {
  readonly state: string;
  readonly accountType: string;
  readonly accountNumber: string;
  readonly effectiveDate?: string;
}

/** Strongly typed `sovereign.entity-profile.v1` document with additive extras. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly legalName: string;
  readonly dbaName?: string;
  readonly companyId?: string;
  readonly clientId?: string;
  readonly ein: string | null;
  readonly entityType: EntityProfileType | null;
  readonly taxYear: number | null;
  readonly state: string | null;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: EntityAccountingMethod;
  readonly address: EntityProfileAddress | null;
  readonly stateRegistrations: readonly EntityStateRegistration[];
  readonly extras: Readonly<Record<string, unknown>>;
  readonly entityTypeRaw: string | null;
}

/** Fail-closed entity-profile parse or read error. */
export class EntityProfileError extends Error {
  readonly code: "invalid_json" | "unsupported_schema" | "missing_field" | "invalid_field" | "unsafe_path";

  constructor(code: EntityProfileError["code"], message: string) {
    super(message);
    this.name = "EntityProfileError";
    this.code = code;
  }
}

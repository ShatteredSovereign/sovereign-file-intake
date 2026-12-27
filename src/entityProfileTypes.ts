/**
 * Public types for shared `entity-profile.json` (`sovereign.entity-profile.v1`).
 *
 * @packageDocumentation
 */

/** Supported entity-profile schema identifier. */
export const ENTITY_PROFILE_SCHEMA = "sovereign.entity-profile.v1" as const;

/** Closed entity-type tokens accepted by v1 profiles. */
export type EntityProfileType =
  | "individual"
  | "sole-prop"
  | "partnership"
  | "llc-partnership"
  | "c-corp"
  | "s-corp"
  | "trust"
  | "estate";

/** Closed accounting-method tokens accepted by v1 profiles. */
export type EntityAccountingMethod = "cash" | "accrual" | "hybrid";

/** Strongly typed `sovereign.entity-profile.v1` document. */
export interface EntityProfile {
  readonly schemaVersion: typeof ENTITY_PROFILE_SCHEMA;
  readonly entityName: string;
  readonly ein: string | null;
  readonly entityType: EntityProfileType;
  readonly taxYear: number;
  readonly filingState: string;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: EntityAccountingMethod;
  readonly metadata: Readonly<Record<string, string | number | boolean | null>>;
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

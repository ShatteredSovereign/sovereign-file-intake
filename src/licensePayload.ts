/**
 * Maps a signature-verified license payload to a PII-free entitlement.
 * Account email is never copied into the returned entitlement.
 *
 * @packageDocumentation
 */
import { isIsoDate, parseSemver } from "./licenseDates.js";

const MAX_TEXT_FIELD = 254;
const SNAPSHOT_BRANCH = /^\d{1,6}\.\d{1,6}$/;
const MS_PER_SECOND = 1000;
const MAX_CRITICAL_PATCHES = 256;

export type PaidLicenseType = "perpetual_snapshot" | "subscription";
export type LicenseType = "community" | PaidLicenseType;
export type EntitlementTier = "free" | "core" | "standard" | "complex" | "full_practice";

/** Verified, PII-free view of a license key. */
export interface LicenseEntitlement {
  readonly license_type: PaidLicenseType;
  readonly entitled_through: string | null;
  readonly snapshot_branch: string | null;
  readonly critical_patches?: readonly string[];
  readonly tier: EntitlementTier;
}

const TIER_ALIASES: ReadonlyMap<string, EntitlementTier> = new Map([
  ["free", "free"], ["core", "core"], ["standard", "standard"], ["complex", "complex"],
  ["full_practice", "full_practice"], ["full-practice", "full_practice"],
  ["personal", "core"], ["solo", "standard"], ["small-firm", "complex"], ["multi-preparer", "full_practice"],
]);

type Payload = Record<string, unknown>;

function field(record: Payload, name: string): unknown {
  return Object.hasOwn(record, name) ? record[name] : undefined;
}

function isBoundedText(value: unknown): boolean {
  return typeof value === "string" && value.length <= MAX_TEXT_FIELD;
}

function isSeconds(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function secondsToIsoDate(seconds: number): string | null {
  const dt = new Date(seconds * MS_PER_SECOND);
  return Number.isFinite(dt.getTime()) ? dt.toISOString().slice(0, 10) : null;
}

function legacyShapeValid(payload: Payload): boolean {
  const expires = field(payload, "expiresAt");
  return isBoundedText(field(payload, "licenseId"))
    && isBoundedText(field(payload, "productSku"))
    && isBoundedText(field(payload, "tier"))
    && isSeconds(field(payload, "issuedAt"))
    && (expires === null || isSeconds(expires));
}

function readLicenseType(payload: Payload): PaidLicenseType | null {
  const declared = field(payload, "license_type");
  if (declared === "perpetual_snapshot" || declared === "subscription") return declared;
  if (declared !== undefined) return null;
  return field(payload, "expiresAt") === null ? "perpetual_snapshot" : "subscription";
}

function readEntitledThrough(payload: Payload): string | null | undefined {
  const declared = field(payload, "entitled_through");
  if (declared !== undefined) return isIsoDate(declared) ? declared : undefined;
  const expires = field(payload, "expiresAt");
  if (!isSeconds(expires)) return null;
  return secondsToIsoDate(expires) ?? undefined;
}

function readSnapshotBranch(payload: Payload): string | null | undefined {
  const declared = field(payload, "snapshot_branch");
  if (declared === undefined || declared === null) return null;
  return typeof declared === "string" && SNAPSHOT_BRANCH.test(declared) ? declared : undefined;
}

function readCriticalPatches(payload: Payload): readonly string[] | undefined {
  const declared = field(payload, "critical_patches");
  if (!Array.isArray(declared)) return undefined;
  return declared.filter((value): value is string => typeof value === "string" && parseSemver(value) !== null)
    .slice(0, MAX_CRITICAL_PATCHES);
}

function readTier(payload: Payload): EntitlementTier {
  const tier = field(payload, "tier");
  if (typeof tier !== "string") return "core";
  return TIER_ALIASES.get(tier.trim().toLowerCase()) ?? "core";
}

/** Builds the entitlement from a verified payload, or null when fields are invalid. */
export function toEntitlement(payload: Payload): LicenseEntitlement | null {
  if (!legacyShapeValid(payload)) return null;
  const licenseType = readLicenseType(payload);
  const through = readEntitledThrough(payload);
  const branch = readSnapshotBranch(payload);
  if (licenseType === null || through === undefined || branch === undefined) return null;
  const critical = readCriticalPatches(payload);
  const base = { license_type: licenseType, entitled_through: through, snapshot_branch: branch, tier: readTier(payload) };
  return critical === undefined ? base : { ...base, critical_patches: critical };
}

/**
 * PII-free license status records for CLI, UI, and the activation store.
 *
 * @packageDocumentation
 */
import { createHash } from "node:crypto";
import { isIsoDate } from "./licenseDates.js";
import type { EntitlementTier, LicenseEntitlement, LicenseType } from "./licensePayload.js";
import { issuedAtIsoDate, updateWindowThrough, type VerifiedLicenseMeta } from "./licenseProduct.js";

/** Shown whenever a paid license remains usable offline after updates end. */
export const LICENSE_PERPETUAL_NOTICE =
  "This app never phones home. After the update window, the perpetual offline fallback stays active.";

const FINGERPRINT_HEX_LEN = 16;

/** PII-free license status returned to the CLI and local UI. */
export interface ActiveLicenseStatus {
  readonly status: "community" | "active" | "perpetual-fallback" | "tampered";
  readonly tier: EntitlementTier;
  readonly seats: number | null;
  readonly modules: readonly string[];
  readonly licenseType: LicenseType;
  readonly entitledThrough: string | null;
  readonly updatesUntil: string | null;
  readonly snapshotBranch: string | null;
  readonly productSku: string | null;
  readonly issuedAt: string | null;
  readonly keyFingerprint: string | null;
  readonly activatedAt: string | null;
  readonly perpetualFallbackGuaranteed: true;
  readonly notice: string;
}

/** Fields recovered from a stored activation record. */
export interface StoredLicenseFields {
  readonly licenseKey: string;
  readonly activatedAt: string | null;
  readonly keyFingerprint: string | null;
  readonly tier: string | null;
  readonly licenseType: string | null;
  readonly updatesUntil: string | null | undefined;
  readonly snapshotBranch: string | null | undefined;
}

/** SHA-256 fingerprint of a license key, truncated for display. */
export function licenseKeyFingerprint(licenseKey: string): string {
  return createHash("sha256").update(licenseKey.trim(), "utf8").digest("hex").slice(0, FINGERPRINT_HEX_LEN);
}

/** Community / Free status with the given notice. */
export function communityStatus(notice: string): ActiveLicenseStatus {
  return {
    status: "community", tier: "free", seats: null, modules: [], licenseType: "community",
    entitledThrough: null, updatesUntil: null, snapshotBranch: null, productSku: null,
    issuedAt: null, keyFingerprint: null, activatedAt: null,
    perpetualFallbackGuaranteed: true, notice,
  };
}

/** Tampered activation status. The install stays usable on Community / Free. */
export function tamperedStatus(reason: string): ActiveLicenseStatus {
  return { ...communityStatus(reason), status: "tampered" };
}

/** Uses `today` when it is an ISO date; otherwise the current UTC calendar day. */
export function todayIso(today: string | undefined): string {
  if (today !== undefined && isIsoDate(today)) return today;
  return new Date().toISOString().slice(0, 10);
}

function lapseNotice(window: string | null, today: string): { readonly lapsed: boolean; readonly notice: string } {
  if (window === null || today <= window) return { lapsed: false, notice: LICENSE_PERPETUAL_NOTICE };
  return {
    lapsed: true,
    notice: `Update window ended (${window}). Perpetual offline fallback remains active forever.`,
  };
}

/** Builds an active or perpetual-fallback status from a verified key. */
export function licensedStatus(
  fields: StoredLicenseFields,
  entitlement: LicenseEntitlement,
  meta: VerifiedLicenseMeta,
  today: string,
): ActiveLicenseStatus {
  const window = updateWindowThrough(entitlement, meta);
  const lapse = lapseNotice(window, today);
  return {
    status: lapse.lapsed ? "perpetual-fallback" : "active",
    tier: entitlement.tier,
    seats: meta.seats,
    modules: meta.modules,
    licenseType: entitlement.license_type,
    entitledThrough: window,
    updatesUntil: window,
    snapshotBranch: entitlement.snapshot_branch,
    productSku: meta.productSku,
    issuedAt: issuedAtIsoDate(meta.issuedAt),
    keyFingerprint: licenseKeyFingerprint(fields.licenseKey),
    activatedAt: fields.activatedAt,
    perpetualFallbackGuaranteed: true,
    notice: lapse.notice,
  };
}

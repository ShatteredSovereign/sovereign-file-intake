/**
 * Offline Ed25519 license activation store. Re-verifies on every read, never
 * returns the raw key or email, and keeps perpetual fallback after updates end.
 *
 * @packageDocumentation
 */
import type { KeyObject } from "node:crypto";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { EntitlementTier, LicenseEntitlement, LicenseType } from "./licensePayload.js";
import {
  fileIntakeGateFailure,
  issuedAtIsoDate,
  readVerifiedLicenseMeta,
  updateWindowThrough,
  type VerifiedLicenseMeta,
} from "./licenseProduct.js";
import {
  LICENSE_PERPETUAL_NOTICE,
  communityStatus,
  licenseKeyFingerprint,
  tamperedStatus,
  type ActiveLicenseStatus,
} from "./licenseStatus.js";
import { activationPath, readActivation, storedFieldsOf, verifiedStoredStatus } from "./licenseStoreRead.js";
import { verifyLicenseEntitlement } from "./licenseVerify.js";
import { classifyUnsafePath } from "./safePath.js";

export { LICENSE_PERPETUAL_NOTICE, licenseKeyFingerprint, type ActiveLicenseStatus } from "./licenseStatus.js";

/** Fail-closed license activation or verification error. */
export class LicenseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LicenseError";
  }
}

interface StoredActivation {
  readonly schemaVersion: "1.0.0";
  readonly licenseKey: string;
  readonly keyFingerprint: string;
  readonly tier: EntitlementTier;
  readonly seats: number | null;
  readonly modules: readonly string[];
  readonly licenseType: LicenseType;
  readonly updatesUntil: string | null;
  readonly issuedAt: string | null;
  readonly snapshotBranch: string | null;
  readonly productSku: string;
  readonly activatedAt: string;
  readonly perpetualFallbackGuaranteed: true;
}

function assertSafeDataDir(dataDir: string): void {
  if (classifyUnsafePath(dataDir) !== null) throw new LicenseError("Refusing license directory that is a vault or traversal path.");
}

function gateOrFail(key: string, entitlement: LicenseEntitlement): VerifiedLicenseMeta {
  const meta = readVerifiedLicenseMeta(key);
  if (meta === null) throw new LicenseError("Offline Ed25519 license verification failed: invalid_payload");
  const gate = fileIntakeGateFailure(meta, entitlement);
  if (gate !== null) throw new LicenseError(`License key is not entitled for Sovereign File Intake (${gate}).`);
  return meta;
}

function verifiedKey(licenseKey: string, publicKey: string | KeyObject): {
  readonly entitlement: LicenseEntitlement;
  readonly meta: VerifiedLicenseMeta;
} {
  const trimmed = licenseKey.trim();
  if (trimmed === "") throw new LicenseError("License key must be a non-empty SOV1 string.");
  const verified = verifyLicenseEntitlement(trimmed, publicKey);
  if (!verified.ok) throw new LicenseError(`Offline Ed25519 license verification failed: ${verified.reason}`);
  return { entitlement: verified.entitlement, meta: gateOrFail(trimmed, verified.entitlement) };
}

function storedRecord(trimmed: string, entitlement: LicenseEntitlement, meta: VerifiedLicenseMeta): StoredActivation {
  return {
    schemaVersion: "1.0.0",
    licenseKey: trimmed,
    keyFingerprint: licenseKeyFingerprint(trimmed),
    tier: entitlement.tier,
    seats: meta.seats,
    modules: meta.modules,
    licenseType: entitlement.license_type,
    updatesUntil: updateWindowThrough(entitlement, meta),
    issuedAt: issuedAtIsoDate(meta.issuedAt),
    snapshotBranch: entitlement.snapshot_branch,
    productSku: meta.productSku,
    activatedAt: new Date().toISOString(),
    perpetualFallbackGuaranteed: true,
  };
}

function writeActivationAtomic(filePath: string, record: StoredActivation): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomBytes(8).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  fs.renameSync(tmp, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch (err) {
    void err;
  }
}

/** Verifies a signed key offline and writes the PII-free activation record. */
export function activateLicenseKey(
  dataDir: string,
  licenseKey: string,
  publicKey: string | KeyObject,
): ActiveLicenseStatus {
  assertSafeDataDir(dataDir);
  const trimmed = licenseKey.trim();
  const verified = verifiedKey(trimmed, publicKey);
  writeActivationAtomic(activationPath(dataDir), storedRecord(trimmed, verified.entitlement, verified.meta));
  return getActiveLicenseStatus(dataDir, publicKey);
}

/** Removes the local activation record and returns community status. */
export function deactivateLicenseKey(dataDir: string): ActiveLicenseStatus {
  assertSafeDataDir(dataDir);
  const filePath = activationPath(dataDir);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  return communityStatus(LICENSE_PERPETUAL_NOTICE);
}

/** Loads and cryptographically re-verifies the locally activated license. */
export function getActiveLicenseStatus(
  dataDir: string,
  publicKey: string | KeyObject | null,
  today?: string,
): ActiveLicenseStatus {
  assertSafeDataDir(dataDir);
  const raw = readActivation(dataDir);
  if (raw === null) return communityStatus(LICENSE_PERPETUAL_NOTICE);
  try {
    const fields = storedFieldsOf(raw);
    if (fields === null) return tamperedStatus("Stored license activation record is malformed; re-activate with a valid SOV1 key.");
    return verifiedStoredStatus(fields, publicKey, today);
  } catch (err) {
    void err;
    return tamperedStatus("Stored license activation record is malformed; re-activate with a valid SOV1 key.");
  }
}

/** Default license directory: `SOVEREIGN_LICENSE_DIR` or the current working directory. */
export function resolveLicenseDataDir(
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
): string {
  const override = env["SOVEREIGN_LICENSE_DIR"]?.trim();
  return override !== undefined && override !== "" ? override : cwd;
}

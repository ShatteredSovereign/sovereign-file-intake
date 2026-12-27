/**
 * Reads and re-verifies a stored PII-free license activation record.
 *
 * @packageDocumentation
 */
import type { KeyObject } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { readBoundedUtf8Sync } from "./boundedFile.js";
import { fileIntakeGateFailure, readVerifiedLicenseMeta, updateWindowThrough } from "./licenseProduct.js";
import {
  licensedStatus,
  licenseKeyFingerprint,
  tamperedStatus,
  todayIso,
  type ActiveLicenseStatus,
  type StoredLicenseFields,
} from "./licenseStatus.js";
import { verifyLicenseEntitlement } from "./licenseVerify.js";
import type { LicenseEntitlement } from "./licensePayload.js";

const ACTIVATION_FILE = "license-activation.json";
const MAX_ACTIVATION_BYTES = 16 * 1024;

/** Absolute path of the local activation record. */
export function activationPath(dataDir: string): string {
  return path.join(dataDir, ACTIVATION_FILE);
}

function ownString(obj: object, name: string): string | null {
  if (!Object.hasOwn(obj, name)) return null;
  const value = (obj as { readonly [key: string]: unknown })[name];
  return typeof value === "string" ? value : null;
}

function ownNullableString(obj: object, name: string): string | null | undefined {
  if (!Object.hasOwn(obj, name)) return undefined;
  const value = (obj as { readonly [key: string]: unknown })[name];
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

/** Parses stored JSON into fields, or null when the record is malformed. */
export function storedFieldsOf(raw: unknown): StoredLicenseFields | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const key = ownString(raw, "licenseKey")?.trim() ?? "";
  if (key === "") return null;
  return {
    licenseKey: key,
    activatedAt: ownString(raw, "activatedAt"),
    keyFingerprint: ownString(raw, "keyFingerprint"),
    tier: ownString(raw, "tier"),
    licenseType: ownString(raw, "licenseType"),
    updatesUntil: ownNullableString(raw, "updatesUntil"),
    snapshotBranch: ownNullableString(raw, "snapshotBranch"),
  };
}

function metadataMismatch(fields: StoredLicenseFields, entitlement: LicenseEntitlement, window: string | null): boolean {
  if (fields.tier !== null && fields.tier !== entitlement.tier) return true;
  if (fields.licenseType !== null && fields.licenseType !== entitlement.license_type) return true;
  if (fields.updatesUntil !== undefined && fields.updatesUntil !== window) return true;
  return fields.snapshotBranch !== undefined && fields.snapshotBranch !== entitlement.snapshot_branch;
}

function parseSafeJson(text: string): unknown {
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("invalid");
  return parsed;
}

/** Loads the activation JSON, or a tamper marker when the file is unreadable. */
export function readActivation(dataDir: string): unknown {
  const filePath = activationPath(dataDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const text = readBoundedUtf8Sync(filePath, MAX_ACTIVATION_BYTES);
    if (text === null) return { tampered: true };
    return parseSafeJson(text);
  } catch (err) {
    void err;
    return { tampered: true };
  }
}

function fingerprintMismatch(fields: StoredLicenseFields): boolean {
  return fields.keyFingerprint !== null && fields.keyFingerprint !== licenseKeyFingerprint(fields.licenseKey);
}

function verifiedMeta(fields: StoredLicenseFields, entitlement: LicenseEntitlement): ReturnType<typeof readVerifiedLicenseMeta> {
  const meta = readVerifiedLicenseMeta(fields.licenseKey);
  if (meta === null || fileIntakeGateFailure(meta, entitlement) !== null) return null;
  return meta;
}

/** Re-verifies stored fields against the public key and returns a PII-free status. */
export function verifiedStoredStatus(
  fields: StoredLicenseFields,
  publicKey: string | KeyObject | null,
  today?: string,
): ActiveLicenseStatus {
  if (fingerprintMismatch(fields)) {
    return tamperedStatus("Stored license activation fingerprint does not match the signed key.");
  }
  if (publicKey === null) return tamperedStatus("Ed25519 license public key is not configured.");
  const verified = verifyLicenseEntitlement(fields.licenseKey, publicKey);
  if (!verified.ok) return tamperedStatus(`Stored license key failed offline Ed25519 verification (${verified.reason}).`);
  const meta = verifiedMeta(fields, verified.entitlement);
  if (meta === null) return tamperedStatus("Stored license key is not entitled for Sovereign File Intake.");
  const window = updateWindowThrough(verified.entitlement, meta);
  if (metadataMismatch(fields, verified.entitlement, window)) {
    return tamperedStatus("Stored license activation metadata does not match the signed key.");
  }
  return licensedStatus(fields, verified.entitlement, meta, todayIso(today));
}

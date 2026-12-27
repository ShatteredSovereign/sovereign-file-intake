/**
 * Offline Ed25519 license key verification (zero network, zero telemetry).
 * Keys use `SOV1.<payload>.<signature>` with Ed25519 over `SOV1.<payload>`.
 *
 * @packageDocumentation
 */
import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { toEntitlement, type LicenseEntitlement } from "./licensePayload.js";
import { rawEd25519PublicKeyToSpki } from "./licensePublicKey.js";

export const LICENSE_PREFIX = "SOV1";
const MAX_KEY_LENGTH = 4096;
const SIGNATURE_BYTES = 64;
const RAW_PUBLIC_KEY_BYTES = 32;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/** Why a license key failed offline verification. */
export type LicenseVerifyFailure = "malformed" | "bad_signature" | "invalid_payload" | "bad_public_key";

/** Result of offline license verification. */
export type LicenseVerifyResult =
  | { readonly ok: true; readonly entitlement: LicenseEntitlement }
  | { readonly ok: false; readonly reason: LicenseVerifyFailure };

function ed25519OrNull(key: KeyObject): KeyObject | null {
  return key.type === "public" && key.asymmetricKeyType === "ed25519" ? key : null;
}

function publicKeyFromText(text: string): KeyObject {
  if (text.includes("-----BEGIN")) return createPublicKey(text);
  const bytes = Buffer.from(text, "base64");
  if (bytes.length === RAW_PUBLIC_KEY_BYTES) {
    return createPublicKey({ key: rawEd25519PublicKeyToSpki(bytes), format: "der", type: "spki" });
  }
  return createPublicKey({ key: bytes, format: "der", type: "spki" });
}

/** Loads an Ed25519 public key from PEM, base64 SPKI DER, raw 32 bytes, or a KeyObject. */
export function loadLicensePublicKey(value: string | KeyObject): KeyObject | null {
  try {
    if (typeof value !== "string") return ed25519OrNull(value);
    return ed25519OrNull(publicKeyFromText(value.trim().replace(/\\n/g, "\n")));
  } catch (err) {
    void err;
    return null;
  }
}

interface KeyParts {
  readonly payloadPart: string;
  readonly signature: Buffer;
}

function decodeSignature(signaturePart: string): Buffer | null {
  if (!BASE64URL.test(signaturePart)) return null;
  const signature = Buffer.from(signaturePart, "base64url");
  const canonical = signature.length === SIGNATURE_BYTES && signature.toString("base64url") === signaturePart;
  return canonical ? signature : null;
}

function tokenParts(trimmed: string): readonly string[] | null {
  if (trimmed.length > MAX_KEY_LENGTH) return null;
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== LICENSE_PREFIX) return null;
  return parts;
}

function payloadPartOf(parts: readonly string[]): string | null {
  const payloadPart = parts[1] ?? "";
  if (payloadPart === "" || !BASE64URL.test(payloadPart)) return null;
  return payloadPart;
}

function splitKey(key: string): KeyParts | null {
  const parts = tokenParts(key.trim());
  if (parts === null) return null;
  const payloadPart = payloadPartOf(parts);
  const signature = decodeSignature(parts[2] ?? "");
  if (payloadPart === null || signature === null) return null;
  return { payloadPart, signature };
}

function signatureValid(parts: KeyParts, publicKey: KeyObject): boolean {
  try {
    const signed = Buffer.from(`${LICENSE_PREFIX}.${parts.payloadPart}`, "ascii");
    return verify(null, signed, publicKey, parts.signature);
  } catch (err) {
    void err;
    return false;
  }
}

function parsePayload(payloadPart: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch (err) {
    void err;
    return null;
  }
}

/** Verifies a signed license key offline and returns its PII-free entitlement. */
export function verifyLicenseEntitlement(key: string, publicKey: string | KeyObject): LicenseVerifyResult {
  const loaded = loadLicensePublicKey(publicKey);
  if (loaded === null) return { ok: false, reason: "bad_public_key" };
  const parts = splitKey(key);
  if (parts === null) return { ok: false, reason: "malformed" };
  if (!signatureValid(parts, loaded)) return { ok: false, reason: "bad_signature" };
  const payload = parsePayload(parts.payloadPart);
  const entitlement = payload === null ? null : toEntitlement(payload);
  if (entitlement === null) return { ok: false, reason: "invalid_payload" };
  return { ok: true, entitlement };
}

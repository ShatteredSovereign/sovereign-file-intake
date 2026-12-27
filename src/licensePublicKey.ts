/**
 * Resolves the Ed25519 license verification public key. The public key is not
 * a secret. Resolution never contacts a server.
 *
 * @packageDocumentation
 */
import { createHash } from "node:crypto";
import { readBoundedUtf8Sync } from "./boundedFile.js";

/**
 * Production Ed25519 public key (raw 32-byte base64url) for Infinite Systems LLC
 * SOV1 licenses. Tests and operators override it with `--public-key-file` or
 * `SOVEREIGN_LICENSE_PUBLIC_KEY`.
 */
export const EMBEDDED_LICENSE_PUBLIC_KEY = "_iYZmfKxGXABBr_iJ0CnDiTjaQaJOW7SZn9J50yg6LQ";

const MAX_PUBLIC_KEY_BYTES = 8 * 1024;
const RAW_PUBLIC_KEY_BYTES = 32;
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function readSmallFile(filePath: string): string | undefined {
  const text = readBoundedUtf8Sync(filePath, MAX_PUBLIC_KEY_BYTES);
  return text === null ? undefined : nonEmpty(text);
}

function fromFile(filePath: string | undefined): string | undefined {
  if (filePath === undefined) return undefined;
  return readSmallFile(filePath);
}

/** Decodes the embedded production key to its raw 32-byte Ed25519 form. */
export function embeddedLicensePublicKeyBytes(): Buffer {
  const raw = Buffer.from(EMBEDDED_LICENSE_PUBLIC_KEY, "base64url");
  if (raw.length !== RAW_PUBLIC_KEY_BYTES || raw.toString("base64url") !== EMBEDDED_LICENSE_PUBLIC_KEY) {
    throw new Error("Embedded license public key is not a canonical 32-byte Ed25519 value");
  }
  return raw;
}

/** Wraps a raw 32-byte Ed25519 public key in SPKI DER for `node:crypto`. */
export function rawEd25519PublicKeyToSpki(raw: Buffer): Buffer {
  if (raw.length !== RAW_PUBLIC_KEY_BYTES) {
    throw new Error("Ed25519 public key must be exactly 32 bytes");
  }
  return Buffer.concat([ED25519_SPKI_PREFIX, raw]);
}

/** SHA-256 hex digest of the raw 32-byte embedded production public key. */
export function embeddedLicensePublicKeySha256(): string {
  return createHash("sha256").update(embeddedLicensePublicKeyBytes()).digest("hex");
}

/**
 * Loads the verification public key. `--public-key-file` wins, then the
 * caller-supplied environment value, then the embedded production key.
 */
export function resolveLicensePublicKey(publicKeyFile?: string, envValue?: string): string | null {
  return fromFile(publicKeyFile) ?? nonEmpty(envValue) ?? nonEmpty(EMBEDDED_LICENSE_PUBLIC_KEY) ?? null;
}

/**
 * `license status|activate|deactivate`: offline Ed25519, zero phone-home.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs";
import { readBoundedUtf8Sync } from "./boundedFile.js";
import type { CliIo } from "./cliIo.js";
import { emitUsageError, isMissingFlagValue, isOptionToken } from "./cliIo.js";
import { resolveLicensePublicKey } from "./licensePublicKey.js";
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  LicenseError,
  resolveLicenseDataDir,
  type ActiveLicenseStatus,
} from "./licenseStore.js";

const LICENSE_ACTIONS: ReadonlySet<string> = new Set(["status", "activate", "deactivate"]);
const MAX_LICENSE_KEY_BYTES = 8192;
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--dir", "--key", "--file", "--license-file", "--public-key-file", "--as-of",
]);
interface LicenseFlags {
  action: string;
  positional?: string;
  dir?: string;
  key?: string;
  file?: string;
  licenseFile?: string;
  publicKeyFile?: string;
  asOf?: string;
  json: boolean;
  stdin: boolean;
  error?: string;
}

function emptyFlags(): LicenseFlags {
  return { action: "status", json: false, stdin: false };
}

function assignValue(flags: LicenseFlags, flag: string, value: string): void {
  if (flag === "--dir") flags.dir = value;
  else if (flag === "--key") flags.key = value;
  else if (flag === "--file") flags.file = value;
  else if (flag === "--license-file") flags.licenseFile = value;
  else if (flag === "--public-key-file") flags.publicKeyFile = value;
  else flags.asOf = value;
}

function applyToken(args: readonly string[], index: number, flags: LicenseFlags): { nextIndex: number; error?: string } {
  const arg = args[index] ?? "";
  if (arg === "--json") { flags.json = true; return { nextIndex: index }; }
  if (arg === "--stdin") { flags.stdin = true; return { nextIndex: index }; }
  if (VALUE_FLAGS.has(arg)) {
    const value = args[index + 1];
    if (isMissingFlagValue(value) || value === undefined) return { nextIndex: index, error: `${arg} requires a value.` };
    assignValue(flags, arg, value);
    return { nextIndex: index + 1 };
  }
  if (isOptionToken(arg)) return { nextIndex: index, error: `Unknown option for license: ${arg}` };
  if (flags.action === "status" && LICENSE_ACTIONS.has(arg) && flags.positional === undefined && index === 0) {
    flags.action = arg;
    return { nextIndex: index };
  }
  if (flags.positional === undefined) { flags.positional = arg; return { nextIndex: index }; }
  return { nextIndex: index, error: `Unexpected argument for license: ${arg}` };
}

/** Parse `license` argv for tests without running activation. */
export function parseLicenseCliArgs(args: readonly string[]): LicenseFlags {
  const flags = emptyFlags();
  for (let i = 0; i < args.length; i++) {
    const step = applyToken(args, i, flags);
    if (step.error !== undefined) return { ...flags, error: step.error };
    i = step.nextIndex;
  }
  if (!LICENSE_ACTIONS.has(flags.action)) return { ...flags, error: "Usage: license status | license activate <key-or-file> | license deactivate" };
  if (flags.action !== "activate" && flags.positional !== undefined) {
    return { ...flags, error: `Unexpected argument for license: ${flags.positional}` };
  }
  return flags;
}

function readKeyFile(filePath: string): string {
  const text = readBoundedUtf8Sync(filePath, MAX_LICENSE_KEY_BYTES);
  if (text === null) throw new LicenseError("License key file is missing or unreadable.");
  return text.trim();
}

function looksLikeKeyPath(value: string): boolean {
  return !value.startsWith("SOV1.") && fs.existsSync(value);
}

function keyFromNamed(raw: string | undefined): string | undefined {
  const value = raw?.trim() ?? "";
  if (value === "") return undefined;
  return looksLikeKeyPath(value) ? readKeyFile(value) : value;
}

async function readStdinKey(io: CliIo): Promise<string | undefined> {
  if (io.readStdin !== undefined) {
    const text = (await io.readStdin()).trim();
    return text === "" ? undefined : text;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  const text = Buffer.concat(chunks).toString("utf8").trim();
  return text === "" ? undefined : text;
}

function namedLicenseKey(flags: LicenseFlags): string | undefined {
  return keyFromNamed(flags.key) ?? keyFromNamed(flags.positional);
}

function fileLicenseKey(flags: LicenseFlags): string | undefined {
  if (flags.file !== undefined) return readKeyFile(flags.file);
  if (flags.licenseFile !== undefined) return readKeyFile(flags.licenseFile);
  return undefined;
}

async function licenseKeyFromFlags(flags: LicenseFlags, io: CliIo): Promise<string> {
  const named = namedLicenseKey(flags);
  if (named !== undefined) return named;
  const fromFile = fileLicenseKey(flags);
  if (fromFile !== undefined && fromFile !== "") return fromFile;
  if (flags.stdin) {
    const stdinKey = await readStdinKey(io);
    if (stdinKey !== undefined) return stdinKey;
  }
  throw new LicenseError("Usage: license activate <key-or-file> [--key <key>] [--file <path>] [--license-file <path>] [--stdin]");
}

function publicKeyOf(flags: LicenseFlags, io: CliIo): string | null {
  return resolveLicensePublicKey(flags.publicKeyFile, io.env?.["SOVEREIGN_LICENSE_PUBLIC_KEY"]);
}

function statusText(status: ActiveLicenseStatus): string {
  return [
    `status: ${status.status}`,
    `tier: ${status.tier}`,
    `seats: ${status.seats ?? "null"}`,
    `modules: ${status.modules.join(",") || "null"}`,
    `licenseType: ${status.licenseType}`,
    `updatesUntil: ${status.updatesUntil ?? "null"}`,
    `issuedAt: ${status.issuedAt ?? "null"}`,
    `productSku: ${status.productSku ?? "null"}`,
    `keyFingerprint: ${status.keyFingerprint ?? "null"}`,
    `activatedAt: ${status.activatedAt ?? "null"}`,
    `perpetualFallbackGuaranteed: ${String(status.perpetualFallbackGuaranteed)}`,
    `notice: ${status.notice}`,
  ].join("\n");
}

function printStatus(io: CliIo, flags: LicenseFlags, status: ActiveLicenseStatus): number {
  io.stdout(flags.json ? JSON.stringify(status) : statusText(status));
  return status.status === "tampered" ? 1 : 0;
}

function licenseDir(flags: LicenseFlags, io: CliIo): string {
  return flags.dir ?? resolveLicenseDataDir(io.env ?? {}, process.cwd());
}

async function runActivate(flags: LicenseFlags, io: CliIo): Promise<number> {
  const publicKey = publicKeyOf(flags, io);
  if (publicKey === null) throw new LicenseError("Ed25519 license public key is required.");
  return printStatus(io, flags, activateLicenseKey(licenseDir(flags, io), await licenseKeyFromFlags(flags, io), publicKey));
}

/** CLI handler for `sfi license`. */
export async function runLicense(args: readonly string[], io: CliIo): Promise<number> {
  const flags = parseLicenseCliArgs(args);
  if (flags.error !== undefined) return emitUsageError(io, flags.error);
  try {
    if (flags.action === "status") {
      return printStatus(io, flags, getActiveLicenseStatus(licenseDir(flags, io), publicKeyOf(flags, io), flags.asOf));
    }
    if (flags.action === "deactivate") return printStatus(io, flags, deactivateLicenseKey(licenseDir(flags, io)));
    return await runActivate(flags, io);
  } catch (err) {
    const message = err instanceof Error ? err.message : "License command failed.";
    io.stderr(`Error: ${message}`);
    return 1;
  }
}

/**
 * Additive writer for `sovereign.entity-profile.v1`. Preserves unknown keys and
 * original disk spellings unless the caller patches a field.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { entityProfileSource, parseEntityProfile } from "./entityProfile.js";
import { assignSafeProperty, cloneJson } from "./entityProfileSafe.js";
import { ENTITY_PROFILE_SCHEMA, EntityProfileError, type EntityProfile } from "./entityProfileTypes.js";
import { classifyUnsafePath, unsafePathMessage } from "./safePath.js";

const MAX_PROFILE_BYTES = 65_536;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

/** Optional field edits applied on write. Omitted keys keep the original disk spelling. */
export interface EntityProfileWritePatch {
  readonly legalName?: string;
  readonly entityType?: string;
  readonly dbaName?: string;
  readonly ein?: string;
  readonly companyId?: string;
  readonly clientId?: string;
}

function assertSafeWritePath(filePath: string): void {
  const unsafe = classifyUnsafePath(filePath);
  if (unsafe !== null) throw new EntityProfileError("unsafe_path", unsafePathMessage(unsafe, "entity-profile path"));
}

function errnoCode(err: unknown): string | undefined {
  if (!(err instanceof Error) || !("code" in err)) return undefined;
  return (err as NodeJS.ErrnoException).code;
}

function assertWritableStat(stat: { isSymbolicLink(): boolean; isFile(): boolean }): void {
  if (stat.isSymbolicLink()) {
    throw new EntityProfileError("unsafe_path", "Refusing entity-profile path that is a symbolic link.");
  }
  if (!stat.isFile()) {
    throw new EntityProfileError("invalid_json", "entity-profile must be a regular JSON file within the size cap.");
  }
}

function rethrowWriteStatError(err: unknown, filePath: string): void {
  if (err instanceof EntityProfileError) throw err;
  if (errnoCode(err) !== "ENOENT") {
    throw new EntityProfileError("unsafe_path", `Could not write entity-profile: ${filePath}`);
  }
}

async function refuseSymlinkTarget(filePath: string): Promise<void> {
  try {
    assertWritableStat(await fs.lstat(filePath));
  } catch (err) {
    rethrowWriteStatError(err, filePath);
  }
}

function copySource(source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === "schema" || FORBIDDEN_KEYS.has(key)) continue;
    assignSafeProperty(out, key, cloneJson(value));
  }
  return out;
}

function putDefined(out: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined && value !== null) out[key] = value;
}

function putIdentity(out: Record<string, unknown>, profile: EntityProfile): void {
  putDefined(out, "dbaName", profile.dbaName);
  putDefined(out, "companyId", profile.companyId);
  putDefined(out, "clientId", profile.clientId);
  putDefined(out, "ein", profile.ein);
}

function putClassification(out: Record<string, unknown>, profile: EntityProfile): void {
  putDefined(out, "entityType", profile.entityTypeRaw ?? profile.entityType);
  putDefined(out, "taxYear", profile.taxYear);
  putDefined(out, "state", profile.state);
  out["fiscalYearEnd"] = profile.fiscalYearEnd;
  out["accountingMethod"] = profile.accountingMethod;
}

function putCollections(out: Record<string, unknown>, profile: EntityProfile): void {
  if (profile.address !== null) out["address"] = cloneJson(profile.address);
  if (profile.stateRegistrations.length > 0) out["stateRegistrations"] = cloneJson(profile.stateRegistrations);
  for (const [key, value] of Object.entries(profile.extras)) assignSafeProperty(out, key, cloneJson(value));
}

function fromProfile(profile: EntityProfile): Record<string, unknown> {
  const out: Record<string, unknown> = { schemaVersion: ENTITY_PROFILE_SCHEMA, legalName: profile.legalName };
  putIdentity(out, profile);
  putClassification(out, profile);
  putCollections(out, profile);
  return out;
}

function applyPatch(doc: Record<string, unknown>, patch: EntityProfileWritePatch): void {
  if (patch.legalName !== undefined) doc["legalName"] = patch.legalName;
  if (patch.entityType !== undefined) doc["entityType"] = patch.entityType;
  if (patch.dbaName !== undefined) doc["dbaName"] = patch.dbaName;
  if (patch.ein !== undefined) doc["ein"] = patch.ein;
  if (patch.companyId !== undefined) doc["companyId"] = patch.companyId;
  if (patch.clientId !== undefined) doc["clientId"] = patch.clientId;
}

/** Serialize a parsed profile, preserving original spellings and unknown keys. */
export function serializeEntityProfile(
  profile: EntityProfile,
  patch: EntityProfileWritePatch = {},
): Record<string, unknown> {
  const source = entityProfileSource(profile);
  const doc = source === undefined ? fromProfile(profile) : copySource(source);
  doc["schemaVersion"] = ENTITY_PROFILE_SCHEMA;
  if (typeof doc["legalName"] !== "string") doc["legalName"] = profile.legalName;
  applyPatch(doc, patch);
  parseEntityProfile(doc);
  return doc;
}

function writeFailed(filePath: string): EntityProfileError {
  return new EntityProfileError("unsafe_path", `Could not write entity-profile: ${filePath}`);
}

async function assertParentDirectory(filePath: string): Promise<void> {
  try {
    const stat = await fs.lstat(path.dirname(filePath));
    if (!stat.isDirectory()) throw writeFailed(filePath);
  } catch (err) {
    if (err instanceof EntityProfileError) throw err;
    throw writeFailed(filePath);
  }
}

async function writeAtomicJson(filePath: string, doc: Record<string, unknown>): Promise<void> {
  const encoded = `${JSON.stringify(doc, null, 2)}\n`;
  if (Buffer.byteLength(encoded, "utf8") > MAX_PROFILE_BYTES) {
    throw new EntityProfileError("invalid_json", "entity-profile must be a regular JSON file within the size cap.");
  }
  const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomBytes(8).toString("hex")}.tmp`);
  try {
    await fs.writeFile(tmp, encoded, { flag: "wx", mode: 0o600 });
    await fs.rename(tmp, filePath);
  } catch (err) {
    if (err instanceof EntityProfileError) throw err;
    throw writeFailed(filePath);
  }
}

/** Atomically write a validated entity-profile document. */
export async function writeEntityProfile(
  filePath: string,
  profile: EntityProfile,
  patch: EntityProfileWritePatch = {},
): Promise<Record<string, unknown>> {
  assertSafeWritePath(filePath);
  await refuseSymlinkTarget(filePath);
  await assertParentDirectory(filePath);
  const doc = serializeEntityProfile(profile, patch);
  await writeAtomicJson(filePath, doc);
  return doc;
}

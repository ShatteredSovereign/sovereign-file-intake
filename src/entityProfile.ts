/**
 * Schema-validated reader for shared `entity-profile.json` (`sovereign.entity-profile.v1`).
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import { pickAlias } from "./entityProfileAlias.js";
import { assertSafeTree, assignSafeProperty, cloneJson, isRecord } from "./entityProfileSafe.js";
import { parseOptionalAddress, parseStateRegistrations } from "./entityProfileShape.js";
import {
  parseAccountingMethod,
  parseDbaName,
  parseFiscalYearEnd,
  parseLegalName,
  parseOptionalEin,
  parseOptionalEntityType,
  parseOptionalId,
  parseOptionalState,
  parseOptionalTaxYear,
} from "./entityProfileValidate.js";
import { ENTITY_PROFILE_SCHEMA, EntityProfileError, type EntityProfile } from "./entityProfileTypes.js";
import { classifyUnsafePath, unsafePathMessage } from "./safePath.js";

export { ENTITY_PROFILE_SCHEMA, EntityProfileError } from "./entityProfileTypes.js";
export type {
  EntityAccountingMethod,
  EntityProfile,
  EntityProfileAddress,
  EntityProfileType,
  EntityStateRegistration,
} from "./entityProfileTypes.js";

const MAX_PROFILE_BYTES = 65_536;
const CANONICAL_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion", "legalName", "dbaName", "companyId", "clientId", "ein", "entityType",
  "taxYear", "state", "fiscalYearEnd", "accountingMethod", "address", "stateRegistrations",
]);

function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EntityProfileError("invalid_json", "entity-profile is not valid JSON.");
  }
}

function shownSchema(value: unknown): string {
  return typeof value === "string" ? value : "missing";
}

function assertSchemaVersion(record: Record<string, unknown>): void {
  const version = pickAlias(record, ["schemaVersion", "schema"], "schemaVersion");
  if (version !== ENTITY_PROFILE_SCHEMA) {
    throw new EntityProfileError("unsupported_schema", `Unsupported entity-profile schemaVersion: ${shownSchema(version)}.`);
  }
}

function collectExtras(record: Record<string, unknown>): Record<string, unknown> {
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!CANONICAL_KEYS.has(key)) assignSafeProperty(extras, key, cloneJson(value));
  }
  return extras;
}

function optionalIdentity(record: Record<string, unknown>): Pick<EntityProfile, "dbaName" | "companyId" | "clientId"> {
  const out: { dbaName?: string; companyId?: string; clientId?: string } = {};
  const dbaName = parseDbaName(record);
  const companyId = parseOptionalId(record, "companyId");
  const clientId = parseOptionalId(record, "clientId");
  if (dbaName !== undefined) out.dbaName = dbaName;
  if (companyId !== undefined) out.companyId = companyId;
  if (clientId !== undefined) out.clientId = clientId;
  return out;
}

const SOURCE_DOCS = new WeakMap<object, Record<string, unknown>>();

function entityTypeRawOf(record: Record<string, unknown>): string | null {
  const value = record["entityType"];
  return typeof value === "string" ? value : null;
}

/** Original on-disk document remembered for additive writes. */
export function entityProfileSource(profile: EntityProfile): Record<string, unknown> | undefined {
  const source = SOURCE_DOCS.get(profile);
  return source === undefined ? undefined : cloneJson(source) as Record<string, unknown>;
}

function rememberSource(profile: EntityProfile, source: Record<string, unknown>): EntityProfile {
  SOURCE_DOCS.set(profile, cloneJson(source) as Record<string, unknown>);
  return profile;
}

function profileFromRecord(value: Record<string, unknown>): EntityProfile {
  assertSafeTree(value);
  assertSchemaVersion(value);
  const extras = collectExtras(value);
  const profile = Object.assign({
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName: parseLegalName(value),
    ...optionalIdentity(value),
    ein: parseOptionalEin(value),
    entityType: parseOptionalEntityType(value),
    entityTypeRaw: entityTypeRawOf(value),
    taxYear: parseOptionalTaxYear(value),
    state: parseOptionalState(value),
    fiscalYearEnd: parseFiscalYearEnd(value),
    accountingMethod: parseAccountingMethod(value),
    address: parseOptionalAddress(value["address"]),
    stateRegistrations: parseStateRegistrations(value),
    extras,
  }, extras);
  return rememberSource(profile, value);
}

/** Parse and strictly validate a `sovereign.entity-profile.v1` JSON value or string. */
export function parseEntityProfile(input: unknown): EntityProfile {
  const value = typeof input === "string" ? parseJsonText(input) : input;
  if (!isRecord(value)) throw new EntityProfileError("invalid_json", "entity-profile must be a JSON object.");
  return profileFromRecord(value);
}

function assertSafeProfilePath(filePath: string): void {
  const unsafe = classifyUnsafePath(filePath);
  if (unsafe !== null) throw new EntityProfileError("unsafe_path", unsafePathMessage(unsafe, "entity-profile path"));
}

async function refuseResolvedEscape(filePath: string): Promise<void> {
  let resolved: string;
  try {
    resolved = await fs.realpath(filePath);
  } catch {
    throw new EntityProfileError("unsafe_path", `Could not read entity-profile: ${filePath}`);
  }
  const unsafe = classifyUnsafePath(resolved);
  if (unsafe !== null) {
    throw new EntityProfileError("unsafe_path", unsafePathMessage(unsafe, "entity-profile path"));
  }
}

async function readProfileText(filePath: string): Promise<string> {
  assertSafeProfilePath(filePath);
  let stat;
  try {
    stat = await fs.lstat(filePath);
  } catch {
    throw new EntityProfileError("unsafe_path", `Could not read entity-profile: ${filePath}`);
  }
  if (stat.isSymbolicLink()) {
    throw new EntityProfileError("unsafe_path", "Refusing entity-profile path that is a symbolic link.");
  }
  if (!stat.isFile() || stat.size > MAX_PROFILE_BYTES) {
    throw new EntityProfileError("invalid_json", "entity-profile must be a regular JSON file within the size cap.");
  }
  await refuseResolvedEscape(filePath);
  return fs.readFile(filePath, "utf8");
}

/** Read, contain, and validate a shared `entity-profile.json` file. */
export async function readEntityProfile(filePath: string): Promise<EntityProfile> {
  return parseEntityProfile(await readProfileText(filePath));
}

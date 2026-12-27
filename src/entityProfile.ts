/**
 * Schema-validated reader for shared `entity-profile.json` (`sovereign.entity-profile.v1`).
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import {
  isRecord,
  parseAccountingMethod,
  parseEin,
  parseEntityName,
  parseEntityType,
  parseFilingState,
  parseFiscalYearEnd,
  parseMetadata,
  parseTaxYear,
  requireString,
} from "./entityProfileValidate.js";
import { ENTITY_PROFILE_SCHEMA, EntityProfileError, type EntityProfile } from "./entityProfileTypes.js";
import { classifyUnsafePath, unsafePathMessage } from "./safePath.js";

export { ENTITY_PROFILE_SCHEMA, EntityProfileError } from "./entityProfileTypes.js";
export type { EntityAccountingMethod, EntityProfile, EntityProfileType } from "./entityProfileTypes.js";

const MAX_PROFILE_BYTES = 65_536;
const REQUIRED_KEYS = [
  "schemaVersion", "entityName", "entityType", "taxYear", "filingState", "fiscalYearEnd", "accountingMethod",
] as const;

function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new EntityProfileError("invalid_json", "entity-profile is not valid JSON.");
  }
}

function assertSchemaVersion(record: Record<string, unknown>): void {
  const version = record["schemaVersion"];
  if (version !== ENTITY_PROFILE_SCHEMA) {
    const shown = typeof version === "string" ? version : "missing";
    throw new EntityProfileError("unsupported_schema", `Unsupported entity-profile schemaVersion: ${shown}.`);
  }
}

function assertRequiredKeys(record: Record<string, unknown>): void {
  for (const key of REQUIRED_KEYS) {
    if (!(key in record)) throw new EntityProfileError("missing_field", `entity-profile.${key} is required.`);
  }
}

function profileFromRecord(value: Record<string, unknown>): EntityProfile {
  assertSchemaVersion(value);
  assertRequiredKeys(value);
  const entityType = parseEntityType(requireString(value, "entityType"));
  return {
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    entityName: parseEntityName(requireString(value, "entityName")),
    ein: parseEin(value, entityType),
    entityType,
    taxYear: parseTaxYear(value["taxYear"]),
    filingState: parseFilingState(requireString(value, "filingState")),
    fiscalYearEnd: parseFiscalYearEnd(requireString(value, "fiscalYearEnd")),
    accountingMethod: parseAccountingMethod(requireString(value, "accountingMethod")),
    metadata: parseMetadata(value["metadata"]),
  };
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

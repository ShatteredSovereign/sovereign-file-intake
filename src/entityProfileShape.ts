/**
 * Address and state-registration parsers for `sovereign.entity-profile.v1`.
 *
 * @packageDocumentation
 */
import { isOmitted, pickAlias } from "./entityProfileAlias.js";
import { isRecord } from "./entityProfileSafe.js";
import {
  EntityProfileError,
  type EntityProfileAddress,
  type EntityStateRegistration,
} from "./entityProfileTypes.js";

const MAX_REGISTRATIONS = 64;

function optionalText(value: unknown, label: string): string | undefined {
  if (isOmitted(value)) return undefined;
  if (typeof value !== "string") {
    throw new EntityProfileError("invalid_field", `entity-profile.${label} must be a string.`);
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function addressFromString(value: string): EntityProfileAddress {
  return { line1: value.trim() };
}

function putAddressField(
  target: { -readonly [K in keyof EntityProfileAddress]?: EntityProfileAddress[K] },
  key: keyof EntityProfileAddress,
  value: string | undefined,
): void {
  if (value !== undefined) target[key] = value;
}

function requireAddressText(value: string | undefined, label: string): string {
  if (value === undefined) {
    throw new EntityProfileError("invalid_field", `entity-profile.${label} is required.`);
  }
  return value;
}

function addressFromRecord(record: object): EntityProfileAddress {
  const bag = record as Record<string, unknown>;
  const line1 = requireAddressText(optionalText(pickAlias(bag, ["line1", "street"], "address.line1"), "address.line1"), "address.line1");
  const address: { -readonly [K in keyof EntityProfileAddress]?: EntityProfileAddress[K] } = { line1 };
  putAddressField(address, "line2", optionalText(bag["line2"], "address.line2"));
  putAddressField(address, "city", requireAddressText(optionalText(bag["city"], "address.city"), "address.city"));
  putAddressField(address, "state", requireAddressText(optionalText(bag["state"], "address.state"), "address.state"));
  putAddressField(address, "postalCode", requireAddressText(
    optionalText(pickAlias(bag, ["postalCode", "zip"], "address.postalCode"), "address.postalCode"),
    "address.postalCode",
  ));
  putAddressField(address, "country", optionalText(bag["country"], "address.country"));
  return address as EntityProfileAddress;
}

/** Parse optional address object or string fallback. Never rejects a string. */
export function parseOptionalAddress(value: unknown): EntityProfileAddress | null {
  if (isOmitted(value)) return null;
  if (typeof value === "string") return addressFromString(value);
  if (!isRecord(value)) {
    throw new EntityProfileError("invalid_field", "entity-profile.address must be an object or string.");
  }
  return addressFromRecord(value);
}

function requireRegString(record: Record<string, unknown>, key: string, label: string): string {
  const value = record[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new EntityProfileError("invalid_field", `entity-profile.${label} is required.`);
  }
  return value.trim();
}

function registrationAccount(record: Record<string, unknown>, index: number): string {
  const value = pickAlias(record, ["accountNumber", "registrationId"], `stateRegistrations[${String(index)}].accountNumber`);
  if (typeof value !== "string" || value.trim() === "") {
    throw new EntityProfileError("invalid_field", `entity-profile.stateRegistrations[${String(index)}].accountNumber is required.`);
  }
  return value.trim();
}

function parseRegistrationRow(value: unknown, index: number): EntityStateRegistration {
  if (!isRecord(value)) {
    throw new EntityProfileError("invalid_field", `entity-profile.stateRegistrations[${String(index)}] must be an object.`);
  }
  const row: { -readonly [K in keyof EntityStateRegistration]?: EntityStateRegistration[K] } = {
    state: requireRegString(value, "state", `stateRegistrations[${String(index)}].state`).toUpperCase(),
    accountType: optionalText(value["accountType"], `stateRegistrations[${String(index)}].accountType`) ?? "",
    accountNumber: registrationAccount(value, index),
  };
  const effectiveDate = optionalText(value["effectiveDate"], `stateRegistrations[${String(index)}].effectiveDate`);
  if (effectiveDate !== undefined) row.effectiveDate = effectiveDate;
  return row as EntityStateRegistration;
}

function parseRegistrationArray(value: readonly unknown[]): EntityStateRegistration[] {
  if (value.length > MAX_REGISTRATIONS) {
    throw new EntityProfileError("invalid_field", "entity-profile.stateRegistrations exceeds the entry cap.");
  }
  return value.map((item, index) => parseRegistrationRow(item, index));
}

function mapAccountNumber(value: unknown, state: string): string {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (isRecord(value)) return registrationAccount(value, 0);
  throw new EntityProfileError("invalid_field", `entity-profile registration for ${state} must be a string or object.`);
}

function parseRegistrationMap(value: Record<string, unknown>, accountType: string): EntityStateRegistration[] {
  const rows: EntityStateRegistration[] = [];
  for (const [state, account] of Object.entries(value)) {
    rows.push({
      state: state.trim().toUpperCase(),
      accountType,
      accountNumber: mapAccountNumber(account, state),
    });
  }
  if (rows.length > MAX_REGISTRATIONS) {
    throw new EntityProfileError("invalid_field", "entity-profile.stateRegistrations exceeds the entry cap.");
  }
  return rows;
}

function parseRegistrationValue(value: unknown, accountType: string): EntityStateRegistration[] {
  if (Array.isArray(value)) return parseRegistrationArray(value);
  if (isRecord(value)) return parseRegistrationMap(value, accountType);
  throw new EntityProfileError("invalid_field", "entity-profile.stateRegistrations must be an array or object.");
}

/** Parse stateRegistrations, falling back to stateTaxIds or payrollAccountIds. */
export function parseStateRegistrations(record: object): readonly EntityStateRegistration[] {
  const bag = record as Record<string, unknown>;
  if (!isOmitted(bag["stateRegistrations"])) {
    return parseRegistrationValue(bag["stateRegistrations"], "");
  }
  if (!isOmitted(bag["stateTaxIds"])) return parseRegistrationValue(bag["stateTaxIds"], "state_tax");
  if (!isOmitted(bag["payrollAccountIds"])) {
    return parseRegistrationValue(bag["payrollAccountIds"], "payroll");
  }
  return [];
}

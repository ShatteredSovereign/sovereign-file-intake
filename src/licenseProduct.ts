/**
 * File-intake SKU gating and the 2-year update window for a verified license.
 *
 * @packageDocumentation
 */
import { isIsoDate } from "./licenseDates.js";
import type { EntitlementTier, LicenseEntitlement } from "./licensePayload.js";

const FILE_INTAKE_SKU = "sovereign-file-intake";
const EARLY_ADOPTER_MONTHS = 24;
const MS_PER_SECOND = 1000;
const MONTHS_PER_YEAR = 12;
const MAX_MODULES = 32;
const MAX_MODULE_LEN = 64;

const BUNDLE_SKUS: ReadonlySet<string> = new Set([
  "sovereign-suite",
  "sovereign-suite-standard",
  "sovereign-suite-complex",
  "sovereign-suite-practice",
  "sovereign-suite-firm",
]);

const PAID_TIERS: ReadonlySet<EntitlementTier> = new Set(["core", "standard", "complex", "full_practice"]);

/** Non-PII fields read from a key whose signature has already been checked. */
export interface VerifiedLicenseMeta {
  readonly productSku: string;
  readonly issuedAt: number;
  readonly updatesThrough: string | null;
  readonly seats: number | null;
  readonly modules: readonly string[];
}

/** Why a verified key does not entitle Sovereign File Intake. */
export type ProductGateFailure = "sku_not_entitled" | "tier_not_entitled";

function payloadOf(key: string): Record<string, unknown> | null {
  const payloadPart = key.trim().split(".")[1] ?? "";
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch (err) {
    void err;
    return null;
  }
}

function skuOf(payload: Record<string, unknown>): string {
  const sku = payload["productSku"];
  return typeof sku === "string" ? sku.trim().toLowerCase() : "";
}

function issuedAtOf(payload: Record<string, unknown>): number {
  const issued = payload["issuedAt"];
  return typeof issued === "number" && Number.isSafeInteger(issued) && issued >= 0 ? issued : 0;
}

function updatesThroughOf(payload: Record<string, unknown>): string | null {
  const value = payload["updatesThrough"];
  return typeof value === "string" && isIsoDate(value) ? value : null;
}

function seatsOf(payload: Record<string, unknown>): number | null {
  const seats = payload["seats"];
  return typeof seats === "number" && Number.isSafeInteger(seats) && seats > 0 ? seats : null;
}

function modulesOf(payload: Record<string, unknown>, productSku: string): readonly string[] {
  const declared = payload["modules"];
  if (!Array.isArray(declared)) return [productSku];
  const modules = declared
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0 && value.trim().length <= MAX_MODULE_LEN)
    .map((value) => value.trim().toLowerCase())
    .slice(0, MAX_MODULES);
  return modules.length > 0 ? modules : [productSku];
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function addCalendarMonths(day: string, months: number): string {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const date = Number(day.slice(8, 10));
  const idx = year * MONTHS_PER_YEAR + (month - 1) + months;
  const nextYear = Math.floor(idx / MONTHS_PER_YEAR);
  const nextMonth = (idx % MONTHS_PER_YEAR) + 1;
  const nextDay = Math.min(date, new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate());
  return `${String(nextYear)}-${pad2(nextMonth)}-${pad2(nextDay)}`;
}

/** ISO calendar day for a unix-seconds issue timestamp. */
export function issuedAtIsoDate(issuedAt: number): string {
  return new Date(issuedAt * MS_PER_SECOND).toISOString().slice(0, 10);
}

/** Reads SKU, issue time, seats, modules, and optional updates window from a verified key. */
export function readVerifiedLicenseMeta(key: string): VerifiedLicenseMeta | null {
  const payload = payloadOf(key);
  if (payload === null) return null;
  const productSku = skuOf(payload);
  if (productSku === "") return null;
  return {
    productSku,
    issuedAt: issuedAtOf(payload),
    updatesThrough: updatesThroughOf(payload),
    seats: seatsOf(payload),
    modules: modulesOf(payload, productSku),
  };
}

/** True when the SKU is the File Intake standalone edition or a Full Scale Bundle. */
export function skuCoversFileIntake(productSku: string): boolean {
  const sku = productSku.trim().toLowerCase();
  return sku === FILE_INTAKE_SKU || BUNDLE_SKUS.has(sku);
}

function modulesCoverFileIntake(modules: readonly string[]): boolean {
  return modules.some((module) => skuCoversFileIntake(module) || module === FILE_INTAKE_SKU);
}

/** Returns a gate failure, or null when the verified key entitles this module. */
export function fileIntakeGateFailure(meta: VerifiedLicenseMeta, entitlement: LicenseEntitlement): ProductGateFailure | null {
  if (!skuCoversFileIntake(meta.productSku) && !modulesCoverFileIntake(meta.modules)) return "sku_not_entitled";
  if (!PAID_TIERS.has(entitlement.tier)) return "tier_not_entitled";
  return null;
}

function laterDay(left: string | null, right: string | null): string | null {
  if (left === null) return right;
  if (right === null) return left;
  return right > left ? right : left;
}

/** Last calendar day of included updates, including the early-adopter window. */
export function updateWindowThrough(entitlement: LicenseEntitlement, meta: VerifiedLicenseMeta): string | null {
  const window = laterDay(entitlement.entitled_through, meta.updatesThrough);
  if (entitlement.license_type !== "perpetual_snapshot") return window;
  if (entitlement.entitled_through === null && meta.updatesThrough === null) return null;
  return laterDay(window, addCalendarMonths(issuedAtIsoDate(meta.issuedAt), EARLY_ADOPTER_MONTHS));
}

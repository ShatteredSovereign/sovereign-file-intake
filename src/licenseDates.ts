/**
 * Strict date and semver parsing shared by license entitlement checks.
 *
 * @packageDocumentation
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SEMVER = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:[-+][0-9A-Za-z.-]{0,64})?$/;

/** Parsed `major.minor` branch and patch number of a semantic version. */
export interface SemverParts {
  readonly branch: string;
  readonly patch: number;
}

function sameUtcDay(dt: Date, year: number, month: number, day: number): boolean {
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/** True for a real calendar date written as YYYY-MM-DD. */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_DATE.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return sameUtcDay(new Date(Date.UTC(year, month - 1, day)), year, month, day);
}

/** Parses a semantic version, or returns null when malformed. */
export function parseSemver(value: unknown): SemverParts | null {
  if (typeof value !== "string") return null;
  const match = SEMVER.exec(value.trim());
  if (match === null) return null;
  return { branch: `${String(Number(match[1]))}.${String(Number(match[2]))}`, patch: Number(match[3]) };
}

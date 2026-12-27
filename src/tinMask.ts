/**
 * Last-4 EIN/TIN masking for logs, API responses, and UI displays.
 *
 * @packageDocumentation
 */

const LAST4 = 4;
const EIN_MASK_PREFIX = "**-***";
const SSN_MASK_PREFIX = "***-**-";
const EIN_DASHED = /^\d{2}-\d{7}$/;
const NINE_DIGITS = /^\d{9}$/;
const SSN_DASHED = /^\d{3}-\d{2}-\d{4}$/;

function digitsOf(value: string): string {
  return value.replace(/\D/g, "");
}

function last4(digits: string): string {
  return digits.length >= LAST4 ? digits.slice(-LAST4) : "****";
}

/** Mask an EIN as `**-***1234`. Never returns the raw identifier. */
export function maskEin(ein: string | null): string | null {
  if (ein === null || ein.trim() === "") return null;
  return `${EIN_MASK_PREFIX}${last4(digitsOf(ein))}`;
}

/** Mask a state account number as `****` plus the last 4 characters or digits. */
export function maskAccountNumber(value: string): string {
  const trimmed = value.trim();
  const digits = digitsOf(trimmed);
  if (digits.length >= LAST4) return `****${digits.slice(-LAST4)}`;
  if (trimmed.length >= LAST4) return `****${trimmed.slice(-LAST4)}`;
  return "****";
}

/** Mask an SSN/ITIN as `***-**-1234`. Never returns the raw identifier. */
export function maskSsn(value: string): string {
  return `${SSN_MASK_PREFIX}${last4(digitsOf(value))}`;
}

function looksLikeEin(raw: string, digits: string): boolean {
  return EIN_DASHED.test(raw) || (NINE_DIGITS.test(digits) && raw.includes("-") && raw.indexOf("-") === 2);
}

/** Mask a TIN-shaped value using EIN or SSN last-4 form. */
export function maskTinValue(value: string): string {
  const trimmed = value.trim();
  const digits = digitsOf(trimmed);
  if (looksLikeEin(trimmed, digits)) return maskEin(trimmed) ?? `${EIN_MASK_PREFIX}****`;
  if (SSN_DASHED.test(trimmed) || NINE_DIGITS.test(digits)) return maskSsn(trimmed);
  return maskEin(trimmed) ?? `${EIN_MASK_PREFIX}****`;
}

/** Replace EIN, SSN, and 9-digit TIN patterns in free text with last-4 masks. */
export function maskTinInText(input: string): string {
  return input
    .replace(/\b\d{2}-\d{7}\b/g, maskTinValue)
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, maskTinValue)
    .replace(/\b\d{9}\b/g, maskTinValue);
}

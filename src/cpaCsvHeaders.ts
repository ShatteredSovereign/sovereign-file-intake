/**
 * CSV header-row signatures with precedence over body bank-name tokens.
 *
 * @packageDocumentation
 */
import { compactCpaText, normalizeCpaText } from "./cpaNormalize.js";
import type { CpaDocType } from "./cpaTypes.js";

const MAX_HEADER_CHARS = 4_096;
const CONTENT_WEIGHT = 0.7;

/** One content-signature hit produced from a CSV header row. */
export interface CpaHeaderHit {
  readonly docType: CpaDocType;
  readonly rule: string;
  readonly weight: number;
}

function headerHit(docType: CpaDocType, rule: string): CpaHeaderHit {
  return { docType, rule, weight: CONTENT_WEIGHT };
}

function hasAny(tokens: ReadonlySet<string>, names: readonly string[]): boolean {
  return names.some((name) => tokens.has(name));
}

function firstLine(snippet: string): string {
  const text = normalizeCpaText(snippet, MAX_HEADER_CHARS);
  const lf = text.indexOf("\n");
  const cr = text.indexOf("\r");
  if (lf < 0 && cr < 0) return text;
  if (lf < 0) return text.slice(0, cr);
  if (cr < 0) return text.slice(0, lf);
  return text.slice(0, Math.min(lf, cr));
}

function splitCells(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] ?? "";
    if (ch === "," || ch === "\t" || ch === ";" || ch === "|") {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

function looksDelimited(line: string): boolean {
  return line.includes(",") || line.includes("\t") || line.includes(";") || line.includes("|");
}

/** Compact tokens from the first CSV/TSV header row, or null when the snippet is not tabular. */
export function csvHeaderTokens(snippet: string): ReadonlySet<string> | null {
  const line = firstLine(snippet).trim();
  if (line.length === 0 || line.startsWith("{") || line.startsWith("[") || !looksDelimited(line)) return null;
  const tokens = new Set<string>();
  for (const cell of splitCells(line)) {
    const compact = compactCpaText(normalizeCpaText(cell, MAX_HEADER_CHARS));
    if (compact.length > 0) tokens.add(compact);
  }
  return tokens.size === 0 ? null : tokens;
}

function trialBalanceHeaders(tokens: ReadonlySet<string>): boolean {
  const account = hasAny(tokens, ["account", "accountcode", "accountname", "code", "acct", "accountnumber"]);
  const debitCredit = tokens.has("debit") && tokens.has("credit");
  const coaBalance = tokens.has("balance") && hasAny(tokens, ["accountcode", "code", "acct", "accountnumber"]);
  return account && (debitCredit || coaBalance);
}

function payrollHeaders(tokens: ReadonlySet<string>): boolean {
  const gross = hasAny(tokens, ["gross", "grosspay"]);
  return gross && hasAny(tokens, ["net", "netpay", "withholding", "federalwithholding", "fica", "federaltax"]);
}

function vendorHeaders(tokens: ReadonlySet<string>): boolean {
  const party = hasAny(tokens, ["vendor", "payee", "contractor"]);
  return party && hasAny(tokens, ["ein", "tin", "ssn", "1099", "taxid"]);
}

function salesTaxHeaders(tokens: ReadonlySet<string>): boolean {
  const place = hasAny(tokens, ["state", "parish", "jurisdiction", "domicile", "county"]);
  return place && hasAny(tokens, ["taxable", "taxablesales", "salestax", "grosssales", "taxcollected", "taxdue"]);
}

function bankHeaders(tokens: ReadonlySet<string>): boolean {
  if (tokens.has("debit") && tokens.has("credit")) return false;
  const when = hasAny(tokens, ["date", "postingdate", "posted", "transactiondate"]);
  const memo = hasAny(tokens, ["description", "memo", "merchant", "payee", "narrative"]);
  const money = hasAny(tokens, ["amount", "withdrawal", "deposit", "balance"]);
  return when && memo && money;
}

function assetHeaders(tokens: ReadonlySet<string>): boolean {
  const life = hasAny(tokens, ["placedinservice", "depreciation", "accumdepr"]);
  return tokens.has("asset") && tokens.has("cost") && life;
}

const HEADER_DETECTORS: ReadonlyArray<readonly [CpaDocType, string, (tokens: ReadonlySet<string>) => boolean]> = [
  ["Trial Balance", "content:tb-headers", trialBalanceHeaders],
  ["Payroll Register", "content:payroll-headers", payrollHeaders],
  ["1099-NEC", "content:vendor-headers", vendorHeaders],
  ["Sales Tax Report", "content:sales-tax-headers", salesTaxHeaders],
  ["Fixed Asset Schedule", "content:asset-headers", assetHeaders],
  ["Bank Statement", "content:bank-headers", bankHeaders],
];

/** Match CSV header tokens to a document type, or null when no structural rule fires. */
export function matchCsvHeaderHit(tokens: ReadonlySet<string>): CpaHeaderHit | null {
  for (const [docType, rule, detect] of HEADER_DETECTORS) {
    if (detect(tokens)) return headerHit(docType, rule);
  }
  return null;
}

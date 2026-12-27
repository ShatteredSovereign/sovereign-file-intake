/**
 * Bounded content signatures for CSV, JSON, Excel, and PDF text snippets.
 *
 * @packageDocumentation
 */
import { compactCpaText, isAsciiAlnum, normalizeCpaText } from "./cpaNormalize.js";
import type { CpaDocType } from "./cpaTypes.js";

const MAX_CONTENT_CHARS = 65_536;
const HEADER_LINE_LIMIT = 4;
const CONTENT_WEIGHT = 0.7;

/** One content-signature hit with an explainable rule name. */
export interface CpaContentHit {
  readonly docType: CpaDocType;
  readonly rule: string;
  readonly weight: number;
}

interface TokenBag {
  readonly tokens: ReadonlySet<string>;
  readonly text: string;
}

function addCompact(tokens: Set<string>, raw: string): void {
  const compact = compactCpaText(normalizeCpaText(raw, MAX_CONTENT_CHARS));
  if (compact.length > 0) tokens.add(compact);
}

function splitHeaderCells(line: string): string[] {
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

function collectHeaderTokens(snippet: string, tokens: Set<string>): void {
  const lines = snippet.split(/\r?\n/);
  const limit = Math.min(lines.length, HEADER_LINE_LIMIT);
  for (let i = 0; i < limit; i++) {
    for (const cell of splitHeaderCells(lines[i] ?? "")) addCompact(tokens, cell);
  }
}

function collectWordTokens(text: string, tokens: Set<string>): void {
  let current = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? "";
    if (isAsciiAlnum(ch.charCodeAt(0))) current += ch;
    else {
      addCompact(tokens, current);
      current = "";
    }
  }
  addCompact(tokens, current);
}

function bagFromSnippet(snippet: string): TokenBag {
  const text = normalizeCpaText(snippet, MAX_CONTENT_CHARS);
  const tokens = new Set<string>();
  collectHeaderTokens(text, tokens);
  collectWordTokens(text, tokens);
  addCompact(tokens, text);
  return { tokens, text };
}

function hasAny(tokens: ReadonlySet<string>, names: readonly string[]): boolean {
  return names.some((name) => tokens.has(name));
}

function hit(docType: CpaDocType, rule: string): CpaContentHit {
  return { docType, rule, weight: CONTENT_WEIGHT };
}

function hasBankName(bag: TokenBag): boolean {
  if (bag.tokens.has("bofa") || bag.tokens.has("chase")) return true;
  return bag.text.includes("wells fargo") || bag.text.includes("bank of america");
}

function bankHit(bag: TokenBag): CpaContentHit | null {
  const money = hasAny(bag.tokens, ["amount", "debit", "credit", "balance"]);
  const headers = hasAny(bag.tokens, ["date", "posted", "transactiondate"]) && hasAny(bag.tokens, ["description", "memo", "payee", "narrative"]);
  if (headers && money) return hit("Bank Statement", "content:bank-headers");
  if (hasBankName(bag) && money) return hit("Bank Statement", "content:bank-name");
  return null;
}

function trialBalanceHit(bag: TokenBag): CpaContentHit | null {
  const account = hasAny(bag.tokens, ["account", "accountcode", "acct", "accountnumber"]);
  if (account && bag.tokens.has("debit") && bag.tokens.has("credit")) return hit("Trial Balance", "content:tb-headers");
  return null;
}

function payrollHit(bag: TokenBag): CpaContentHit | null {
  const employee = hasAny(bag.tokens, ["employee", "employeename", "emp"]);
  const pay = hasAny(bag.tokens, ["grosspay", "netpay", "federalwithholding", "fica"]);
  if (employee && pay) return hit("Payroll Register", "content:payroll-headers");
  return null;
}

function salesTaxHit(bag: TokenBag): CpaContentHit | null {
  const locality = hasAny(bag.tokens, ["parish", "county"]);
  const tax = hasAny(bag.tokens, ["taxablesales", "salestax", "taxdue"]);
  if (bag.tokens.has("state") && locality && tax) return hit("Sales Tax Report", "content:sales-tax-headers");
  return null;
}

function assetHit(bag: TokenBag): CpaContentHit | null {
  const life = hasAny(bag.tokens, ["placedinservice", "depreciation", "accumdepr"]);
  if (bag.tokens.has("asset") && bag.tokens.has("cost") && life) return hit("Fixed Asset Schedule", "content:asset-headers");
  return null;
}

function vendorHit(bag: TokenBag): CpaContentHit | null {
  const tin = hasAny(bag.tokens, ["tin", "ein", "taxid"]);
  if (tin && hasAny(bag.tokens, ["nonemployeecompensation", "nec"])) return hit("1099-NEC", "content:vendor-headers");
  return null;
}

const CONTENT_DETECTORS: ReadonlyArray<(bag: TokenBag) => CpaContentHit | null> = [
  trialBalanceHit, payrollHit, salesTaxHit, assetHit, vendorHit, bankHit,
];

/**
 * Detect a document type from bounded CSV headers, JSON keys, or PDF/Excel text.
 * Returns every matching signature so the classifier can fail closed on ties.
 */
export function detectCpaContentHits(snippet: string): readonly CpaContentHit[] {
  if (snippet.trim() === "") return [];
  const bag = bagFromSnippet(snippet);
  const hits: CpaContentHit[] = [];
  for (const detect of CONTENT_DETECTORS) {
    const found = detect(bag);
    if (found !== null) hits.push(found);
  }
  return hits;
}

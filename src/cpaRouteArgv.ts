/**
 * Real downstream CLI argv for classified engagement files.
 *
 * @packageDocumentation
 */
import type { CpaDocType, CpaRouteTool } from "./cpaTypes.js";

const NPX = "npx";
const EXTRACT = "extract";

function fileExt(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx < 0 ? "" : name.slice(idx).toLowerCase();
}

function npx(bin: string, ...rest: readonly string[]): readonly string[] {
  return [NPX, bin, ...rest];
}

function extractArgv(tool: CpaRouteTool, path: string): readonly string[] {
  return npx(tool, EXTRACT, path);
}

function isPdf(detectedType: string, path: string): boolean {
  return detectedType === "pdf" || fileExt(path) === ".pdf";
}

const OOXML_TYPES: ReadonlySet<string> = new Set(["xlsx", "docx", "pptx"]);
const OOXML_EXTS: ReadonlySet<string> = new Set([".xlsx", ".docx", ".pptx"]);
const LEGACY_TYPES: ReadonlySet<string> = new Set(["xls", "doc", "ppt", "ole2"]);
const LEGACY_EXTS: ReadonlySet<string> = new Set([".xls", ".doc", ".ppt", ".rtf"]);
const PAYROLL_TYPES: ReadonlySet<CpaDocType> = new Set(["Payroll Register", "Form 941", "Form 940"]);
const SALES_TYPES: ReadonlySet<CpaDocType> = new Set(["Sales Tax Report", "Exemption Certificate"]);
const EFORMS_TYPES: ReadonlySet<CpaDocType> = new Set(["W-2", "1098"]);

function isOoxml(detectedType: string, path: string): boolean {
  return OOXML_TYPES.has(detectedType) || OOXML_EXTS.has(fileExt(path));
}

function isLegacy(detectedType: string, path: string): boolean {
  return LEGACY_TYPES.has(detectedType) || LEGACY_EXTS.has(fileExt(path));
}

function jsonTaxArgv(path: string): readonly string[] {
  return npx("stax", "import-handoff", path);
}

function accountingArgv(docType: CpaDocType, path: string): readonly string[] | null {
  if (docType === "Trial Balance") return npx("sa", "migrate", "import", path, "--source", "trial-balance");
  if (docType === "Bank Statement" || docType === "Invoice") return npx("sa", "intake", path, "--as", "owner");
  return null;
}

function suiteCsvArgv(docType: CpaDocType, path: string): readonly string[] | null {
  if (PAYROLL_TYPES.has(docType)) return npx("spay", "ui", "--dir", ".");
  if (SALES_TYPES.has(docType)) return npx("sst", "return-prep", "--dir", ".", "--client-id", "client", "--sales", path);
  if (docType === "Fixed Asset Schedule") return npx("sfa", "import-csv", "--file", path);
  if (docType.startsWith("1099") || EFORMS_TYPES.has(docType)) {
    return npx("sef", "import-csv", "--data-dir", ".", "--payer", "payer", "--file", path);
  }
  return null;
}

function tabularArgv(docType: CpaDocType, path: string): readonly string[] {
  return accountingArgv(docType, path) ?? suiteCsvArgv(docType, path) ?? jsonTaxArgv(path);
}

function pdfArgv(docType: CpaDocType, path: string): readonly string[] {
  if (docType === "Bank Statement" || docType === "Invoice") return npx("sa", "intake", path, "--as", "owner");
  return extractArgv("sovereign-pdf-extract", path);
}

/** Build a runnable npx argv for one classified or extract-only file. */
export function argvForCpaRoute(req: {
  readonly tool: CpaRouteTool;
  readonly docType: CpaDocType;
  readonly autoName: string;
  readonly detectedType: string;
  readonly suite: boolean;
}): readonly string[] {
  if (!req.suite) return extractArgv(req.tool, req.autoName);
  if (isPdf(req.detectedType, req.autoName)) return pdfArgv(req.docType, req.autoName);
  if (isOoxml(req.detectedType, req.autoName)) return extractArgv("sovereign-ooxml-text-extract", req.autoName);
  if (isLegacy(req.detectedType, req.autoName)) return extractArgv("sovereign-legacy-office-extract", req.autoName);
  return tabularArgv(req.docType, req.autoName);
}

/** Join argv into a copy-pasteable command string. */
export function commandFromArgv(argv: readonly string[]): string {
  return argv.join(" ");
}

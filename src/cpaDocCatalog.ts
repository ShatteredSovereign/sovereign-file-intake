/**
 * Single source of truth for CPA document types, match needles, and routing class.
 *
 * @packageDocumentation
 */
import type { CpaDocType } from "./cpaTypes.js";

/** Routing class used to choose pdf-extract vs pdf-to-xlsx. */
export type CpaRouteKind = "form" | "tabular";

/** One classified document type and its deterministic match needles. */
export interface CpaDocSpec {
  readonly docType: Exclude<CpaDocType, "Unknown" | "Unclassified">;
  readonly fileToken: string;
  readonly compactNeedles: readonly string[];
  readonly spacedNeedles: readonly string[];
  readonly snippetNeedles: readonly string[];
  readonly routeKind: CpaRouteKind;
}

/** Catalog of classified CPA engagement document types. */
export const CPA_DOC_SPECS: readonly CpaDocSpec[] = [
  { docType: "W-2", fileToken: "W-2", compactNeedles: ["w2", "formw2"], spacedNeedles: [], snippetNeedles: ["wage and tax statement", "form w-2", "form w2"], routeKind: "form" },
  { docType: "1099-NEC", fileToken: "1099-NEC", compactNeedles: ["1099nec"], spacedNeedles: [], snippetNeedles: ["form 1099-nec", "1099-nec", "nonemployee compensation"], routeKind: "form" },
  { docType: "1099-MISC", fileToken: "1099-MISC", compactNeedles: ["1099misc"], spacedNeedles: [], snippetNeedles: ["form 1099-misc", "1099-misc"], routeKind: "form" },
  { docType: "1099-INT", fileToken: "1099-INT", compactNeedles: ["1099int"], spacedNeedles: [], snippetNeedles: ["form 1099-int", "1099-int"], routeKind: "form" },
  { docType: "1099-DIV", fileToken: "1099-DIV", compactNeedles: ["1099div"], spacedNeedles: [], snippetNeedles: ["form 1099-div", "1099-div"], routeKind: "form" },
  { docType: "1099-B", fileToken: "1099-B", compactNeedles: ["1099b"], spacedNeedles: [], snippetNeedles: ["form 1099-b", "1099-b"], routeKind: "form" },
  { docType: "1099-R", fileToken: "1099-R", compactNeedles: ["1099r"], spacedNeedles: [], snippetNeedles: ["form 1099-r", "1099-r"], routeKind: "form" },
  { docType: "1099-K", fileToken: "1099-K", compactNeedles: ["1099k"], spacedNeedles: [], snippetNeedles: ["form 1099-k", "1099-k"], routeKind: "form" },
  { docType: "Schedule K-1 (1065)", fileToken: "Schedule-K-1-1065", compactNeedles: ["k11065", "schedulek11065", "k1form1065", "schedulek1form1065"], spacedNeedles: [], snippetNeedles: ["schedule k-1 (form 1065)", "k-1 (1065)"], routeKind: "form" },
  { docType: "Schedule K-1 (1120-S)", fileToken: "Schedule-K-1-1120-S", compactNeedles: ["k11120s", "schedulek11120s", "k1form1120s", "schedulek1form1120s"], spacedNeedles: [], snippetNeedles: ["schedule k-1 (form 1120-s)", "k-1 (1120-s)"], routeKind: "form" },
  { docType: "1098", fileToken: "1098", compactNeedles: ["form1098"], spacedNeedles: ["1098"], snippetNeedles: ["form 1098", "mortgage interest statement"], routeKind: "form" },
  { docType: "Bank Statement", fileToken: "Bank-Statement", compactNeedles: ["bankstatement", "checkingstatement", "checking", "bankstmt"], spacedNeedles: [], snippetNeedles: ["bank statement", "account statement", "wells fargo", "bank of america"], routeKind: "tabular" },
  { docType: "Prior-Year 1040", fileToken: "Prior-Year-1040", compactNeedles: ["prioryear1040", "py1040", "form1040"], spacedNeedles: ["1040"], snippetNeedles: ["form 1040", "u.s. individual income tax return"], routeKind: "form" },
  { docType: "Prior-Year 1120-S", fileToken: "Prior-Year-1120-S", compactNeedles: ["prioryear1120s", "form1120s"], spacedNeedles: ["1120-s", "1120s"], snippetNeedles: ["form 1120-s", "u.s. income tax return for an s corporation"], routeKind: "form" },
  { docType: "Prior-Year 1120", fileToken: "Prior-Year-1120", compactNeedles: ["prioryear1120", "form1120c"], spacedNeedles: ["1120"], snippetNeedles: ["form 1120", "u.s. corporation income tax return"], routeKind: "form" },
  { docType: "Prior-Year 1065", fileToken: "Prior-Year-1065", compactNeedles: ["prioryear1065", "form1065"], spacedNeedles: ["1065"], snippetNeedles: ["form 1065", "u.s. return of partnership income"], routeKind: "form" },
  { docType: "Payroll Register", fileToken: "Payroll-Register", compactNeedles: ["payrollregister", "payrollsummary", "payroll"], spacedNeedles: [], snippetNeedles: ["payroll register", "payroll summary", "gross pay", "net pay"], routeKind: "tabular" },
  { docType: "Trial Balance", fileToken: "Trial-Balance", compactNeedles: ["trialbalance", "trialbal"], spacedNeedles: ["tb"], snippetNeedles: ["trial balance"], routeKind: "tabular" },
  { docType: "Fixed Asset Schedule", fileToken: "Fixed-Asset-Schedule", compactNeedles: ["fixedassetschedule", "fixedasset", "depreciationschedule"], spacedNeedles: [], snippetNeedles: ["fixed asset schedule", "depreciation schedule", "placed in service"], routeKind: "tabular" },
  { docType: "Sales Tax Report", fileToken: "Sales-Tax-Report", compactNeedles: ["salestaxreport", "salestax"], spacedNeedles: [], snippetNeedles: ["sales tax report", "sales and use tax", "taxable sales"], routeKind: "tabular" },
  { docType: "Exemption Certificate", fileToken: "Exemption-Certificate", compactNeedles: ["exemptioncertificate", "exemptioncert", "resalecertificate"], spacedNeedles: [], snippetNeedles: ["exemption certificate", "resale certificate"], routeKind: "form" },
  { docType: "Form 941", fileToken: "Form-941", compactNeedles: ["form941"], spacedNeedles: ["941"], snippetNeedles: ["form 941", "quarterly federal tax return"], routeKind: "form" },
  { docType: "Form 940", fileToken: "Form-940", compactNeedles: ["form940"], spacedNeedles: ["940"], snippetNeedles: ["form 940", "futa"], routeKind: "form" },
  { docType: "Invoice", fileToken: "Invoice", compactNeedles: ["invoice"], spacedNeedles: ["receipt"], snippetNeedles: ["invoice", "sales receipt"], routeKind: "form" },
];

const SPEC_BY_TYPE: ReadonlyMap<string, CpaDocSpec> = new Map(CPA_DOC_SPECS.map((spec) => [spec.docType, spec]));

/** Return the classified catalog type for a token, or null when unknown. */
export function catalogDocType(token: string): CpaDocSpec["docType"] | null {
  if (token.length === 0 || token === "Unknown" || token === "Unclassified") return null;
  return SPEC_BY_TYPE.get(token)?.docType ?? null;
}

/** Filesystem token for a classified type, or `Unknown` / `Unclassified`. */
export function cpaFileToken(docType: CpaDocType): string {
  return SPEC_BY_TYPE.get(docType)?.fileToken ?? docType;
}

/** True when a PDF of this type should route to tabular extraction. */
export function isTabularCpaDoc(docType: CpaDocType): boolean {
  return SPEC_BY_TYPE.get(docType)?.routeKind === "tabular";
}

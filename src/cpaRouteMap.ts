/**
 * Maps classified CPA document types to Sovereign Suite modules.
 *
 * @packageDocumentation
 */
import type { CpaDocType, CpaRouteTool } from "./cpaTypes.js";

const TAX_PREP: readonly CpaRouteTool[] = ["sovereign-tax-prep"];
const TAX_AND_EFORMS: readonly CpaRouteTool[] = ["sovereign-tax-prep", "sovereign-eforms"];
const PAYROLL: readonly CpaRouteTool[] = ["sovereign-payroll"];
const ACCOUNTING: readonly CpaRouteTool[] = ["sovereign-accounting"];
const WORKPAPERS: readonly CpaRouteTool[] = ["sovereign-workpapers", "sovereign-accounting"];
const SALES_TAX: readonly CpaRouteTool[] = ["sovereign-sales-tax"];
const ASSETS: readonly CpaRouteTool[] = ["sovereign-fixed-assets"];

const MODULES_BY_TYPE: ReadonlyMap<CpaDocType, readonly CpaRouteTool[]> = new Map([
  ["W-2", TAX_AND_EFORMS],
  ["1099-NEC", TAX_AND_EFORMS],
  ["1099-MISC", TAX_AND_EFORMS],
  ["1099-INT", TAX_AND_EFORMS],
  ["1099-DIV", TAX_AND_EFORMS],
  ["1099-B", TAX_AND_EFORMS],
  ["1099-R", TAX_AND_EFORMS],
  ["1099-K", TAX_AND_EFORMS],
  ["Schedule K-1 (1065)", TAX_PREP],
  ["Schedule K-1 (1120-S)", TAX_PREP],
  ["1098", TAX_PREP],
  ["Bank Statement", ACCOUNTING],
  ["Prior-Year 1040", TAX_PREP],
  ["Prior-Year 1120-S", TAX_PREP],
  ["Prior-Year 1120", TAX_PREP],
  ["Prior-Year 1065", TAX_PREP],
  ["Payroll Register", PAYROLL],
  ["Trial Balance", WORKPAPERS],
  ["Fixed Asset Schedule", ASSETS],
  ["Sales Tax Report", SALES_TAX],
  ["Exemption Certificate", SALES_TAX],
  ["Form 941", PAYROLL],
  ["Form 940", PAYROLL],
  ["Invoice", ACCOUNTING],
]);

/** Suite modules for a classified type, or an empty list when unrecognized. */
export function suiteModulesFor(docType: CpaDocType): readonly CpaRouteTool[] {
  return MODULES_BY_TYPE.get(docType) ?? [];
}

/** Primary suite module for a classified type, or null when unrecognized. */
export function primarySuiteModule(docType: CpaDocType): CpaRouteTool | null {
  return suiteModulesFor(docType)[0] ?? null;
}

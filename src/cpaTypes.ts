/**
 * Public contracts for deterministic CPA engagement document intake.
 *
 * @packageDocumentation
 */

/** Classified CPA engagement document types plus fail-closed fallbacks. */
export type CpaDocType =
  | "W-2"
  | "1099-NEC"
  | "1099-MISC"
  | "1099-INT"
  | "1099-DIV"
  | "1099-B"
  | "1099-R"
  | "1099-K"
  | "Schedule K-1 (1065)"
  | "Schedule K-1 (1120-S)"
  | "1098"
  | "Bank Statement"
  | "Prior-Year 1040"
  | "Prior-Year 1120-S"
  | "Prior-Year 1120"
  | "Prior-Year 1065"
  | "Payroll Register"
  | "Trial Balance"
  | "Fixed Asset Schedule"
  | "Sales Tax Report"
  | "Exemption Certificate"
  | "Form 941"
  | "Form 940"
  | "Invoice"
  | "Unknown"
  | "Unclassified";

/** Built-in engagement checklist identifiers. */
export type CpaEngagementType =
  | "1040_individual"
  | "1120s_scorp"
  | "1120_ccorp"
  | "1065_partnership"
  | "small_business_bookkeeping"
  | "audit_review_compilation";

/** Downstream Sovereign Suite tools used by the CPA routing manifest. */
export type CpaRouteTool =
  | "sovereign-pdf-extract"
  | "sovereign-pdf-to-xlsx"
  | "sovereign-ooxml-text-extract"
  | "sovereign-legacy-office-extract"
  | "sovereign-accounting"
  | "sovereign-workpapers"
  | "sovereign-payroll"
  | "sovereign-tax-prep"
  | "sovereign-eforms"
  | "sovereign-sales-tax"
  | "sovereign-fixed-assets";

/** Routing disposition for one engagement file. */
export type CpaRouteAction = "extract" | "quarantine" | "manual-review";

/** Client-ready missing-document request output formats. */
export type CpaReportFormat = "markdown" | "json" | "csv";

/** One explainable classifier hit a CPA can audit. */
export interface CpaMatchedSignal {
  readonly rule: string;
  readonly weight: number;
  readonly source: "filename" | "extension" | "snippet" | "content";
}

/** Inputs accepted by the deterministic CPA document classifier. */
export interface CpaClassifyInput {
  readonly fileName: string;
  readonly detectedType?: string;
  readonly declaredExtension?: string;
  readonly textSnippet?: string;
}

/** Deterministic classification result with bounded confidence. */
export interface CpaClassification {
  readonly docType: CpaDocType;
  readonly taxYear: number | null;
  readonly confidence: number;
  readonly matchedSignals: readonly CpaMatchedSignal[];
}

/** TIN / SSN / EIN / ITIN filename hygiene verdict. */
export interface CpaTinHygiene {
  readonly detected: boolean;
  readonly reasonCode: "FM-003" | null;
  readonly kinds: readonly ("ssn" | "ein" | "itin")[];
  readonly redactedFileName: string;
}

/** Structured missing-document gap analysis. */
export interface CpaGapReport {
  readonly engagementType: string;
  readonly taxYear: number | null;
  readonly received: readonly CpaDocType[];
  readonly missing: readonly CpaDocType[];
  readonly extraOrUnclassified: readonly string[];
  readonly duplicateCandidates: readonly string[];
  readonly completionPercent: number;
}

/** One routing-manifest row with a structured argv array. */
export interface CpaRouteEntry {
  readonly sourceName: string;
  readonly autoName: string;
  readonly docType: CpaDocType;
  readonly taxYear: number | null;
  readonly action: CpaRouteAction;
  readonly tool: CpaRouteTool | null;
  readonly modules: readonly CpaRouteTool[];
  readonly argv: readonly string[];
  readonly command: string;
  readonly reason: string;
}

/** Deterministic routing manifest for an engagement packet. */
export interface CpaRoutingManifest {
  readonly schemaVersion: 1;
  readonly files: readonly CpaRouteEntry[];
}

/** One fully processed engagement file after intake, classification, and hygiene. */
export interface CpaPacketFile {
  readonly sourceName: string;
  readonly autoName: string;
  readonly classification: CpaClassification;
  readonly hygiene: CpaTinHygiene;
  readonly route: CpaRouteEntry;
  readonly intakeRoute: string;
  readonly detectedType: string;
  readonly reviewFlags: readonly string[];
}

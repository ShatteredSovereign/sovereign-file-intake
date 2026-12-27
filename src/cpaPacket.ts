/**
 * Engagement-packet orchestration: inspect, classify, sanitize, and route files.
 *
 * @packageDocumentation
 */
import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import { classifyCpaDocument } from "./cpaClassify.js";
import { buildCpaAutoName, sanitizeCpaDisplayName } from "./cpaFileName.js";
import { scanTinInFileName, TIN_HYGIENE_REASON } from "./cpaTinHygiene.js";
import { expandIntakePaths } from "./intakeScan.js";
import { inspectFile } from "./router.js";
import { buildCpaRoutingManifest, routeCpaFile } from "./cpaRoute.js";
import type { CpaPacketFile, CpaRoutingManifest, CpaTinHygiene } from "./cpaTypes.js";
import type { InspectOptions, IntakeDecision } from "./types.js";

const HEADER_CUE_BYTES = 65_536;
const ENCRYPT_MARKER = "/Encrypt";

/** Options for CPA packet intake. */
export interface CpaPacketOptions extends InspectOptions {
  readonly textSnippet?: string;
}

function hygieneFor(fileName: string): CpaTinHygiene {
  const scan = scanTinInFileName(fileName);
  return {
    detected: scan.kinds.length > 0,
    reasonCode: scan.kinds.length > 0 ? TIN_HYGIENE_REASON : null,
    kinds: scan.kinds,
    redactedFileName: scan.redacted,
  };
}

function latin1Slice(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

async function readHeaderCue(filePath: string): Promise<string> {
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch {
    return "";
  }
  try {
    const buf = new Uint8Array(HEADER_CUE_BYTES);
    const { bytesRead } = await handle.read(buf, 0, HEADER_CUE_BYTES, 0);
    return latin1Slice(buf.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

function snippetFor(decision: IntakeDecision, headerCue: string, override: string | undefined): string {
  if (override !== undefined && override.length > 0) return override;
  if (decision.text !== undefined) return decision.text;
  return headerCue;
}

function classifyDecision(decision: IntakeDecision, snippet: string): CpaPacketFile["classification"] {
  return classifyCpaDocument({
    fileName: decision.name,
    detectedType: decision.detectedType,
    declaredExtension: decision.declaredExtension,
    textSnippet: snippet,
  });
}

function toPacketFile(decision: IntakeDecision, snippet: string, encryptedPdf: boolean): CpaPacketFile {
  const classification = classifyDecision(decision, snippet);
  const autoName = buildCpaAutoName({
    originalName: decision.name,
    docType: classification.docType,
    taxYear: classification.taxYear,
    sizeBytes: decision.sizeBytes,
  });
  const route = routeCpaFile({
    sourceName: decision.name,
    autoName,
    classification,
    detectedType: decision.detectedType,
    intakeRoute: decision.route,
    reviewFlags: decision.reviewFlags,
    encryptedPdf,
  });
  return {
    sourceName: sanitizeCpaDisplayName(decision.name),
    autoName,
    classification,
    hygiene: hygieneFor(decision.name),
    route,
    intakeRoute: decision.route,
    detectedType: decision.detectedType,
    reviewFlags: decision.reviewFlags,
  };
}

/** Inspect, classify, sanitize, and route one engagement file. */
export async function intakeCpaFile(filePath: string, options: CpaPacketOptions = {}): Promise<CpaPacketFile> {
  const decision = await inspectFile(filePath, options);
  const headerCue = decision.route === "reject" ? "" : await readHeaderCue(filePath);
  const encryptedPdf = decision.detectedType === "pdf" && headerCue.includes(ENCRYPT_MARKER);
  return toPacketFile(decision, snippetFor(decision, headerCue, options.textSnippet), encryptedPdf);
}

/** Inspect, classify, sanitize, and route a packet of engagement files in order. */
export async function intakeCpaFiles(
  filePaths: readonly string[],
  options: CpaPacketOptions = {},
): Promise<CpaPacketFile[]> {
  const expanded = await expandIntakePaths(filePaths, options.intakeRoot);
  const results: CpaPacketFile[] = [];
  for (const entry of expanded.entries) {
    const next = entry.root === undefined ? options : { ...options, intakeRoot: entry.root };
    results.push(await intakeCpaFile(entry.path, next));
  }
  return results;
}

/** Build a routing manifest from already processed packet files. */
export function manifestFromPacket(files: readonly CpaPacketFile[]): CpaRoutingManifest {
  return buildCpaRoutingManifest(files.map((file) => file.route));
}

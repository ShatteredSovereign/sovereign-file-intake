/**
 * CLI handlers for CPA classify, missing-docs gaps, and routing manifests.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import type { CliIo } from "./cliIo.js";
import { computeCpaGapReport, getEngagementChecklist, parseCpaChecklistJson } from "./cpaChecklist.js";
import { intakeCpaFiles, manifestFromPacket } from "./cpaPacket.js";
import { renderCpaGapReport } from "./cpaReports.js";
import type { CpaDocType, CpaPacketFile } from "./cpaTypes.js";

interface ParsedCpaArgs {
  paths: string[];
  json: boolean;
  decode: boolean;
  engagement: string;
  format: string;
  priorPath: string;
  checklistPath: string;
  error?: string;
}

const VALUE_FLAGS: ReadonlyMap<string, "engagement" | "format" | "priorPath" | "checklistPath"> = new Map([
  ["--engagement", "engagement"],
  ["--format", "format"],
  ["--prior", "priorPath"],
  ["--checklist", "checklistPath"],
]);

function emptyCpaArgs(): ParsedCpaArgs {
  return { paths: [], json: false, decode: false, engagement: "", format: "markdown", priorPath: "", checklistPath: "" };
}

function applyCpaToken(args: readonly string[], index: number, state: ParsedCpaArgs): { nextIndex: number; error?: string } {
  const arg = args[index] ?? "";
  if (arg === "--json") {
    state.json = true;
    return { nextIndex: index };
  }
  if (arg === "--decode") {
    state.decode = true;
    return { nextIndex: index };
  }
  const valueKey = VALUE_FLAGS.get(arg);
  if (valueKey !== undefined) {
    const value = args[index + 1];
    if (value === undefined) return { nextIndex: index, error: `${arg} requires a value.` };
    state[valueKey] = value;
    return { nextIndex: index + 1 };
  }
  if (arg.startsWith("-")) return { nextIndex: index, error: `Unknown option: ${arg}` };
  state.paths.push(arg);
  return { nextIndex: index };
}

function parseCpaArgs(args: readonly string[], requirePaths: boolean): ParsedCpaArgs {
  const state = emptyCpaArgs();
  for (let i = 0; i < args.length; i++) {
    const step = applyCpaToken(args, i, state);
    if (step.error !== undefined) return { ...state, error: step.error };
    i = step.nextIndex;
  }
  if (requirePaths && state.paths.length === 0) return { ...state, error: "at least one file path is required." };
  return state;
}

function formatClassifyText(files: readonly CpaPacketFile[]): string {
  return files.map((file) => {
    const year = file.classification.taxYear === null ? "unknown-year" : String(file.classification.taxYear);
    const hygiene = file.hygiene.detected ? ` hygiene:${file.hygiene.reasonCode}` : "";
    return `${file.sourceName} -> ${file.classification.docType} (${year}) conf=${file.classification.confidence.toFixed(2)} auto=${file.autoName}${hygiene}`;
  }).join("\n");
}

async function readOptionalChecklist(filePath: string): Promise<readonly CpaDocType[] | null> {
  if (filePath.length === 0) return [];
  try {
    return parseCpaChecklistJson(await fs.readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

/** Classify engagement files and emit explainable CPA document types. */
export async function runClassify(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCpaArgs(args, true);
  if (parsed.error !== undefined) {
    io.stderr(`Error: ${parsed.error}`);
    return 1;
  }
  const files = await intakeCpaFiles(parsed.paths, { decode: parsed.decode });
  io.stdout(parsed.json ? JSON.stringify(files, null, 2) : formatClassifyText(files));
  return 0;
}

async function resolveRequired(parsed: ParsedCpaArgs): Promise<readonly CpaDocType[] | null> {
  if (parsed.checklistPath.length > 0) return readOptionalChecklist(parsed.checklistPath);
  if (parsed.priorPath.length > 0) return readOptionalChecklist(parsed.priorPath);
  return getEngagementChecklist(parsed.engagement);
}

/** Compute missing-document gaps and render a client-ready request. */
export async function runGaps(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCpaArgs(args, true);
  if (parsed.error !== undefined) {
    io.stderr(`Error: ${parsed.error}`);
    return 1;
  }
  const required = await resolveRequired(parsed);
  if (required === null) {
    io.stderr("Error: unknown engagement type or invalid checklist JSON.");
    return 1;
  }
  const files = await intakeCpaFiles(parsed.paths, { decode: parsed.decode });
  const report = computeCpaGapReport(
    files.map((file) => ({ label: file.sourceName, classification: file.classification })),
    { engagementType: parsed.engagement || "custom", required },
  );
  const rendered = renderCpaGapReport(report, parsed.json ? "json" : parsed.format);
  if (rendered === null) {
    io.stderr("Error: --format must be markdown, json, or csv.");
    return 1;
  }
  io.stdout(rendered);
  return 0;
}

/** Emit a deterministic routing manifest with structured argv arrays. */
export async function runRoute(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCpaArgs(args, true);
  if (parsed.error !== undefined) {
    io.stderr(`Error: ${parsed.error}`);
    return 1;
  }
  const files = await intakeCpaFiles(parsed.paths, { decode: parsed.decode });
  const manifest = manifestFromPacket(files);
  io.stdout(parsed.json ? JSON.stringify(manifest, null, 2) : JSON.stringify(manifest, null, 2));
  return 0;
}

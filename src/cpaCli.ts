/**
 * CLI handlers for CPA classify, missing-docs gaps, and routing manifests.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import type { CliIo } from "./cliIo.js";
import { emitUsageError, isMissingFlagValue, isOptionToken } from "./cliIo.js";
import { computeCpaGapReport, getEngagementChecklist, parseCpaChecklistJson } from "./cpaChecklist.js";
import { intakeCpaFiles, manifestFromPacket } from "./cpaPacket.js";
import { expandIntakePaths } from "./intakeScan.js";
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
  root: string;
  error?: string;
}

const VALUE_FLAGS: ReadonlyMap<string, "engagement" | "format" | "priorPath" | "checklistPath" | "root"> = new Map([
  ["--engagement", "engagement"],
  ["--entity-type", "engagement"],
  ["--format", "format"],
  ["--prior", "priorPath"],
  ["--checklist", "checklistPath"],
  ["--root", "root"],
]);

function emptyCpaArgs(): ParsedCpaArgs {
  return {
    paths: [], json: false, decode: false, engagement: "", format: "markdown",
    priorPath: "", checklistPath: "", root: "",
  };
}

function applyCpaToken(args: readonly string[], index: number, state: ParsedCpaArgs): { nextIndex: number; error?: string } {
  const arg = args[index] ?? "";
  if (arg === "--") return takeLiteralCpaPaths(args, index, state);
  if (arg === "--json") {
    state.json = true;
    return { nextIndex: index };
  }
  if (arg === "--decode") {
    state.decode = true;
    return { nextIndex: index };
  }
  const valueKey = VALUE_FLAGS.get(arg);
  if (valueKey !== undefined) return applyCpaValueFlag({ args, index, state, arg, valueKey });
  if (isOptionToken(arg)) return { nextIndex: index, error: `Unknown option: ${arg}` };
  state.paths.push(arg);
  return { nextIndex: index };
}

function takeLiteralCpaPaths(args: readonly string[], index: number, state: ParsedCpaArgs): { nextIndex: number } {
  for (let i = index + 1; i < args.length; i++) state.paths.push(args[i] ?? "");
  return { nextIndex: args.length };
}

function applyCpaValueFlag(req: {
  readonly args: readonly string[];
  readonly index: number;
  readonly state: ParsedCpaArgs;
  readonly arg: string;
  readonly valueKey: "engagement" | "format" | "priorPath" | "checklistPath" | "root";
}): { nextIndex: number; error?: string } {
  const value = req.args[req.index + 1];
  if (isMissingFlagValue(value) || value === undefined) return { nextIndex: req.index, error: `${req.arg} requires a value.` };
  req.state[req.valueKey] = value;
  return { nextIndex: req.index + 1 };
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

function packetOptions(parsed: ParsedCpaArgs): { decode: boolean; intakeRoot?: string } {
  return parsed.root.length > 0 ? { decode: parsed.decode, intakeRoot: parsed.root } : { decode: parsed.decode };
}

async function loadPacket(parsed: ParsedCpaArgs): Promise<{ files?: CpaPacketFile[]; error?: string }> {
  const root = parsed.root.length > 0 ? parsed.root : undefined;
  const expanded = await expandIntakePaths(parsed.paths, root);
  if (expanded.error !== undefined) return { error: expanded.error };
  return { files: await intakeCpaFiles(expanded.entries.map((entry) => entry.path), packetOptions(parsed)) };
}

/** Classify engagement files and emit explainable CPA document types. */
export async function runClassify(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCpaArgs(args, true);
  if (parsed.error !== undefined) return emitUsageError(io, parsed.error);
  const loaded = await loadPacket(parsed);
  if (loaded.error !== undefined || loaded.files === undefined) return emitUsageError(io, loaded.error ?? "Intake scan failed.");
  io.stdout(parsed.json ? JSON.stringify(loaded.files, null, 2) : formatClassifyText(loaded.files));
  return 0;
}

async function resolveRequired(parsed: ParsedCpaArgs): Promise<readonly CpaDocType[] | null> {
  if (parsed.checklistPath.length > 0) return readOptionalChecklist(parsed.checklistPath);
  if (parsed.priorPath.length > 0) return readOptionalChecklist(parsed.priorPath);
  if (parsed.engagement.length === 0) return null;
  return getEngagementChecklist(parsed.engagement);
}

function emitGapReport(parsed: ParsedCpaArgs, files: readonly CpaPacketFile[], required: readonly CpaDocType[], io: CliIo): number {
  const report = computeCpaGapReport(
    files.map((file) => ({ label: file.sourceName, classification: file.classification })),
    { engagementType: parsed.engagement || "custom", required },
  );
  const rendered = renderCpaGapReport(report, parsed.json ? "json" : parsed.format);
  if (rendered === null) return emitUsageError(io, "--format must be markdown, json, or csv.");
  io.stdout(rendered);
  return 0;
}

/** Compute missing-document gaps and render a client-ready request. */
export async function runGaps(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCpaArgs(args, true);
  if (parsed.error !== undefined) return emitUsageError(io, parsed.error);
  const required = await resolveRequired(parsed);
  if (required === null) {
    io.stderr("Error: unknown engagement type or invalid checklist JSON.");
    return 1;
  }
  const loaded = await loadPacket(parsed);
  if (loaded.files === undefined) return emitUsageError(io, loaded.error ?? "Intake scan failed.");
  return emitGapReport(parsed, loaded.files, required, io);
}

/** Emit a deterministic routing manifest with structured argv arrays. */
export async function runRoute(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCpaArgs(args, true);
  if (parsed.error !== undefined) return emitUsageError(io, parsed.error);
  const loaded = await loadPacket(parsed);
  if (loaded.error !== undefined || loaded.files === undefined) return emitUsageError(io, loaded.error ?? "Intake scan failed.");
  const manifest = manifestFromPacket(loaded.files);
  io.stdout(parsed.json ? JSON.stringify(manifest, null, 2) : JSON.stringify(manifest, null, 2));
  return 0;
}

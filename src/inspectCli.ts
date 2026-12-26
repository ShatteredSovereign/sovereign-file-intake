/**
 * CLI handler for the existing magic-byte `inspect` command.
 *
 * @packageDocumentation
 */
import type { CliIo } from "./cliIo.js";
import { emitUsageError, isMissingFlagValue, isOptionToken, USAGE_EXIT_CODE } from "./cliIo.js";
import { getDiagnosticCrossHint } from "./crossHints.js";
import { formatDecisionsJson, formatDecisionsText } from "./format.js";
import { expandIntakePaths } from "./intakeScan.js";
import { DEFAULT_MAX_BYTES, inspectFile } from "./router.js";
import type { InspectOptions, IntakeDecision } from "./types.js";

interface ParsedInspectArgs {
  paths: string[];
  json: boolean;
  decode: boolean;
  failOnMismatch: boolean;
  maxBytes: number;
  root: string;
  error?: string;
}

const INSPECT_BOOL_FLAGS: ReadonlyMap<string, "json" | "decode" | "failOnMismatch"> = new Map([
  ["--json", "json"], ["--decode", "decode"], ["--fail-on-mismatch", "failOnMismatch"],
]);

function parseMaxBytesFlag(raw: string | undefined): { value: number; error?: string } {
  if (isMissingFlagValue(raw)) return { value: DEFAULT_MAX_BYTES, error: "--max-bytes requires a value." };
  const value = raw !== undefined && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isSafeInteger(value) ? { value } : { value: DEFAULT_MAX_BYTES, error: "--max-bytes requires a non-negative integer." };
}

function applyInspectToken(
  args: readonly string[],
  index: number,
  state: ParsedInspectArgs,
): { nextIndex: number; error?: string } {
  const arg = args[index] ?? "";
  if (arg === "--") return takeLiteralPaths(args, index, state);
  const boolKey = INSPECT_BOOL_FLAGS.get(arg);
  if (boolKey !== undefined) {
    state[boolKey] = true;
    return { nextIndex: index };
  }
  if (arg === "--max-bytes" || arg === "--root") return applyInspectValueFlag(args, index, state, arg);
  if (isOptionToken(arg)) return { nextIndex: index, error: `Unknown option: ${arg}` };
  state.paths.push(arg);
  return { nextIndex: index };
}

function takeLiteralPaths(args: readonly string[], index: number, state: ParsedInspectArgs): { nextIndex: number } {
  for (let i = index + 1; i < args.length; i++) state.paths.push(args[i] ?? "");
  return { nextIndex: args.length };
}

function applyInspectValueFlag(
  args: readonly string[],
  index: number,
  state: ParsedInspectArgs,
  flag: string,
): { nextIndex: number; error?: string } {
  const raw = args[index + 1];
  if (flag === "--root") {
    if (isMissingFlagValue(raw) || raw === undefined) return { nextIndex: index, error: "--root requires a value." };
    state.root = raw;
    return { nextIndex: index + 1 };
  }
  const parsedBytes = parseMaxBytesFlag(raw);
  if (parsedBytes.error !== undefined) return { nextIndex: index, error: parsedBytes.error };
  state.maxBytes = parsedBytes.value;
  return { nextIndex: index + 1 };
}

function parseInspectArgs(args: readonly string[]): ParsedInspectArgs {
  const state: ParsedInspectArgs = {
    paths: [], json: false, decode: false, failOnMismatch: false, maxBytes: DEFAULT_MAX_BYTES, root: "",
  };
  for (let i = 0; i < args.length; i++) {
    const step = applyInspectToken(args, i, state);
    if (step.error !== undefined) return { ...state, error: step.error };
    i = step.nextIndex;
  }
  if (state.paths.length === 0) return { ...state, error: "inspect requires at least one file path." };
  return state;
}

function emitDiagnosticHints(decisions: readonly IntakeDecision[], io: CliIo): void {
  for (const decision of decisions) {
    const hint = getDiagnosticCrossHint(decision);
    if (hint !== null) io.stderr(hint);
  }
}

const FAILURE_FLAGS = new Set<IntakeDecision["reviewFlags"][number]>([
  "polyglot_suspected", "size_cap_exceeded", "suspicious_filename", "path_escape",
]);

function isFailureDecision(decision: IntakeDecision): boolean {
  return (
    decision.mismatch ||
    decision.route === "reject" ||
    decision.reviewFlags.some((flag) => FAILURE_FLAGS.has(flag))
  );
}

async function inspectExpanded(parsed: ParsedInspectArgs): Promise<{ decisions?: IntakeDecision[]; error?: string }> {
  const expanded = await expandIntakePaths(parsed.paths, parsed.root.length > 0 ? parsed.root : undefined);
  if (expanded.error !== undefined) return { error: expanded.error };
  const decisions: IntakeDecision[] = [];
  for (const entry of expanded.entries) {
    const options: InspectOptions = {
      maxBytes: parsed.maxBytes,
      decode: parsed.decode,
      ...(entry.root !== undefined ? { intakeRoot: entry.root } : {}),
    };
    decisions.push(await inspectFile(entry.path, options));
  }
  return { decisions };
}

function emitInspectOutput(parsed: ParsedInspectArgs, decisions: readonly IntakeDecision[], io: CliIo): number {
  io.stdout(parsed.json ? formatDecisionsJson(decisions) : formatDecisionsText(decisions));
  if (!parsed.json) emitDiagnosticHints(decisions, io);
  if (!parsed.failOnMismatch) return 0;
  return decisions.some(isFailureDecision) ? USAGE_EXIT_CODE : 0;
}

/** Run the inspect command and return a process exit code. */
export async function runInspect(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseInspectArgs(args);
  if (parsed.error !== undefined) return emitUsageError(io, parsed.error);
  const inspected = await inspectExpanded(parsed);
  if (inspected.decisions === undefined) return emitUsageError(io, inspected.error ?? "Intake scan failed.");
  return emitInspectOutput(parsed, inspected.decisions, io);
}

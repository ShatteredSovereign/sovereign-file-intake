/**
 * CLI handler for the existing magic-byte `inspect` command.
 *
 * @packageDocumentation
 */
import type { CliIo } from "./cliIo.js";
import { getDiagnosticCrossHint } from "./crossHints.js";
import { formatDecisionsJson, formatDecisionsText } from "./format.js";
import { DEFAULT_MAX_BYTES, inspectFiles } from "./router.js";
import type { InspectOptions, IntakeDecision } from "./types.js";

interface ParsedInspectArgs {
  paths: string[];
  json: boolean;
  decode: boolean;
  failOnMismatch: boolean;
  maxBytes: number;
  error?: string;
}

const INSPECT_BOOL_FLAGS: ReadonlyMap<string, "json" | "decode" | "failOnMismatch"> = new Map([
  ["--json", "json"], ["--decode", "decode"], ["--fail-on-mismatch", "failOnMismatch"],
]);

function parseMaxBytesFlag(raw: string | undefined): { value: number; error?: string } {
  const value = raw !== undefined && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
  return Number.isSafeInteger(value) ? { value } : { value: DEFAULT_MAX_BYTES, error: "--max-bytes requires a non-negative integer." };
}

function applyInspectToken(
  args: readonly string[],
  index: number,
  state: ParsedInspectArgs,
): { nextIndex: number; error?: string } {
  const arg = args[index] ?? "";
  const boolKey = INSPECT_BOOL_FLAGS.get(arg);
  if (boolKey !== undefined) {
    state[boolKey] = true;
    return { nextIndex: index };
  }
  if (arg === "--max-bytes") {
    const parsedBytes = parseMaxBytesFlag(args[index + 1]);
    if (parsedBytes.error !== undefined) {
      return { nextIndex: index, error: parsedBytes.error };
    }
    state.maxBytes = parsedBytes.value;
    return { nextIndex: index + 1 };
  }
  if (arg.startsWith("-")) {
    return { nextIndex: index, error: `Unknown option: ${arg}` };
  }
  state.paths.push(arg);
  return { nextIndex: index };
}

function parseInspectArgs(args: readonly string[]): ParsedInspectArgs {
  const state: ParsedInspectArgs = {
    paths: [],
    json: false,
    decode: false,
    failOnMismatch: false,
    maxBytes: DEFAULT_MAX_BYTES,
  };
  for (let i = 0; i < args.length; i++) {
    const step = applyInspectToken(args, i, state);
    if (step.error !== undefined) return { ...state, error: step.error };
    i = step.nextIndex;
  }
  if (state.paths.length === 0) {
    return { ...state, error: "inspect requires at least one file path." };
  }
  return state;
}

function emitDiagnosticHints(decisions: readonly IntakeDecision[], io: CliIo): void {
  for (const decision of decisions) {
    const hint = getDiagnosticCrossHint(decision);
    if (hint !== null) io.stderr(hint);
  }
}

const FAILURE_FLAGS = new Set<IntakeDecision["reviewFlags"][number]>(["polyglot_suspected", "size_cap_exceeded", "suspicious_filename"]);

function isFailureDecision(decision: IntakeDecision): boolean {
  return (
    decision.mismatch ||
    decision.route === "reject" ||
    decision.reviewFlags.some((flag) => FAILURE_FLAGS.has(flag))
  );
}

/** Run the inspect command and return a process exit code. */
export async function runInspect(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseInspectArgs(args);
  if (parsed.error !== undefined) {
    io.stderr(`Error: ${parsed.error}`);
    return 1;
  }

  const options: InspectOptions = { maxBytes: parsed.maxBytes, decode: parsed.decode };
  const decisions = await inspectFiles(parsed.paths, options);
  io.stdout(parsed.json ? formatDecisionsJson(decisions) : formatDecisionsText(decisions));

  if (!parsed.json) {
    emitDiagnosticHints(decisions, io);
  }

  const hasFailure = decisions.some(isFailureDecision);
  return parsed.failOnMismatch && hasFailure ? 2 : 0;
}

/**
 * Programmatic CLI command dispatcher for sovereign-file-intake.
 *
 * @packageDocumentation
 */
import { handleUpdateCommand } from "./updateCommand.js";
import type { CommandRunner } from "./updateCommand.js";
import { getDiagnosticCrossHint } from "./crossHints.js";
import { buildFeedbackUrl, PACKAGE_VERSION, REPO_URL } from "./feedback.js";
import { formatDecisionsJson, formatDecisionsText } from "./format.js";
import { DEFAULT_MAX_BYTES, inspectFiles } from "./router.js";
import type { FeedbackOptions, InspectOptions, IntakeDecision } from "./types.js";

/** Injectable standard streams and terminal flags for CLI execution. */
export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly isTTY: boolean;
  readonly isCI: boolean;
  readonly fetchImpl?: typeof fetch;
  readonly scriptPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly commandRunner?: CommandRunner;
}

function defaultIo(): CliIo {
  return {
    stdout: (text: string) => {
      process.stdout.write(text + "\n");
    },
    stderr: (text: string) => {
      process.stderr.write(text + "\n");
    },
    isTTY: Boolean(process.stdout.isTTY),
    isCI: process.env.CI === "true" || process.env.CI === "1",
  };
}

/** Render usage text, appending interactive star/feedback links only on a TTY outside CI. */
export function renderHelp(interactive: boolean): string {
  const lines = [
    `sovereign-file-intake v${PACKAGE_VERSION}`,
    "",
    "Usage:",
    "  sovereign-file-intake inspect <path...> [--json] [--max-bytes <n>] [--decode] [--fail-on-mismatch]",
    "  sovereign-file-intake check-update [--apply] [--dry-run] [--json]",
    "  sovereign-file-intake update [--dry-run] [--json]",
    "  sovereign-file-intake feedback [--bug | --feature] [--title <text>] [--summary <text>] [--logs <text>]",
    "",
    "Options:",
    "  --json              Emit machine-readable JSON to stdout",
    `  --max-bytes <n>     Maximum file size cap in bytes (default: ${DEFAULT_MAX_BYTES})`,
    "  --decode            Decode safe text files and include text in JSON output",
    "  --fail-on-mismatch  Exit with code 2 if any file has a mismatch, rejection, or polyglot flag",
    "  -h, --help          Show this help message",
    "  -v, --version       Show package version",
  ];
  if (interactive) {
    lines.push(
      "",
      `Star on GitHub: ${REPO_URL}`,
      `Send feedback:  ${REPO_URL}/issues/new/choose`,
    );
  }
  return lines.join("\n");
}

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

async function runInspect(args: readonly string[], io: CliIo): Promise<number> {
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

async function runCheckUpdate(args: readonly string[], io: CliIo): Promise<number> {
  return handleUpdateCommand("check-update", args, io);
}

async function runUpdate(args: readonly string[], io: CliIo): Promise<number> {
  return handleUpdateCommand("update", args, io);
}

function parseFeedbackArgs(args: readonly string[]): { options?: FeedbackOptions; error?: string } {
  let type: "bug" | "feature" = "bug";
  const fields: Record<string, string> = {};
  const valueFlags = new Set(["--title", "--summary", "--logs"]);

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--bug") {
      type = "bug";
    } else if (arg === "--feature") {
      type = "feature";
    } else if (valueFlags.has(arg)) {
      const value = args[i + 1];
      if (value === undefined) return { error: `${arg} requires a value.` };
      fields[arg.slice(2)] = value;
      i++;
    } else if (arg.startsWith("-")) {
      return { error: `Unknown option for feedback: ${arg}` };
    }
  }

  const options: FeedbackOptions = {
    type,
    ...(fields.title !== undefined ? { title: fields.title } : {}),
    ...(fields.summary !== undefined ? { summary: fields.summary } : {}),
    ...(fields.logs !== undefined ? { logs: fields.logs } : {}),
  };
  return { options };
}

function runFeedback(args: readonly string[], io: CliIo): number {
  const parsed = parseFeedbackArgs(args);
  if (parsed.error !== undefined || parsed.options === undefined) {
    io.stderr(`Error: ${parsed.error ?? "Invalid feedback arguments."}`);
    return 1;
  }

  const url = buildFeedbackUrl(parsed.options);
  io.stdout(`Feedback URL (redacted):\n${url}`);
  if (io.isTTY && !io.isCI) {
    io.stdout(`\nStar on GitHub: ${REPO_URL}`);
  }
  return 0;
}

const HELP_COMMANDS = new Set(["-h", "--help", "help"]);
const VERSION_COMMANDS = new Set(["-v", "--version"]);
type CommandHandler = (args: readonly string[], io: CliIo) => Promise<number> | number;
const COMMAND_HANDLERS: ReadonlyMap<string, CommandHandler> = new Map<string, CommandHandler>([
  ["inspect", runInspect], ["check-update", runCheckUpdate], ["update", runUpdate], ["feedback", runFeedback],
]);

/** Parse CLI arguments and execute the requested intake subcommand. */
export async function runCli(argv: readonly string[], io: CliIo = defaultIo()): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || HELP_COMMANDS.has(command)) {
    io.stdout(renderHelp(io.isTTY && !io.isCI));
    return 0;
  }
  if (VERSION_COMMANDS.has(command)) {
    io.stdout(PACKAGE_VERSION);
    return 0;
  }
  const handler = COMMAND_HANDLERS.get(command);
  if (handler !== undefined) return handler(rest, io);

  io.stderr(`Error: Unknown command "${command}". Run with --help for usage.`);
  return 1;
}

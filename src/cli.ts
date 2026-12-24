import { checkUpdate } from "./checkUpdate.js";
import { getDiagnosticCrossHint } from "./crossHints.js";
import { buildFeedbackUrl, PACKAGE_VERSION, REPO_URL } from "./feedback.js";
import { formatDecisionsJson, formatDecisionsText, formatUpdateResult } from "./format.js";
import { DEFAULT_MAX_BYTES, inspectFiles } from "./router.js";
import type { FeedbackOptions, InspectOptions } from "./types.js";

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly isTTY: boolean;
  readonly isCI: boolean;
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

export function renderHelp(interactive: boolean): string {
  const lines = [
    `sovereign-file-intake v${PACKAGE_VERSION}`,
    "",
    "Usage:",
    "  sovereign-file-intake inspect <path...> [--json] [--max-bytes <n>] [--decode] [--fail-on-mismatch]",
    "  sovereign-file-intake check-update [--json]",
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
  readonly paths: string[];
  readonly json: boolean;
  readonly decode: boolean;
  readonly failOnMismatch: boolean;
  readonly maxBytes: number;
  readonly error?: string;
}

function parseInspectArgs(args: readonly string[]): ParsedInspectArgs {
  const paths: string[] = [];
  let json = false;
  let decode = false;
  let failOnMismatch = false;
  let maxBytes = DEFAULT_MAX_BYTES;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "--json") {
      json = true;
    } else if (arg === "--decode") {
      decode = true;
    } else if (arg === "--fail-on-mismatch") {
      failOnMismatch = true;
    } else if (arg === "--max-bytes") {
      const next = args[i + 1];
      if (next === undefined || !/^\d+$/.test(next)) {
        return { paths, json, decode, failOnMismatch, maxBytes, error: "--max-bytes requires a non-negative integer." };
      }
      maxBytes = Number.parseInt(next, 10);
      i++;
    } else if (arg.startsWith("-")) {
      return { paths, json, decode, failOnMismatch, maxBytes, error: `Unknown option: ${arg}` };
    } else {
      paths.push(arg);
    }
  }

  if (paths.length === 0) {
    return { paths, json, decode, failOnMismatch, maxBytes, error: "inspect requires at least one file path." };
  }
  return { paths, json, decode, failOnMismatch, maxBytes };
}

async function runInspect(args: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseInspectArgs(args);
  if (parsed.error !== undefined) {
    io.stderr(`Error: ${parsed.error}`);
    return 1;
  }

  const options: InspectOptions = {
    maxBytes: parsed.maxBytes,
    decode: parsed.decode,
  };
  const decisions = await inspectFiles(parsed.paths, options);

  io.stdout(parsed.json ? formatDecisionsJson(decisions) : formatDecisionsText(decisions));

  let hasFailure = false;
  for (const decision of decisions) {
    const hint = getDiagnosticCrossHint(decision);
    if (hint !== null && !parsed.json) {
      io.stderr(hint);
    }
    if (
      decision.mismatch ||
      decision.route === "reject" ||
      decision.reviewFlags.includes("polyglot_suspected") ||
      decision.reviewFlags.includes("size_cap_exceeded")
    ) {
      hasFailure = true;
    }
  }

  return parsed.failOnMismatch && hasFailure ? 2 : 0;
}

async function runCheckUpdate(args: readonly string[], io: CliIo): Promise<number> {
  const asJson = args.includes("--json");
  const result = await checkUpdate();
  io.stdout(formatUpdateResult(result, asJson));
  return result.status === "error" ? 1 : 0;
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
      if (value === undefined) {
        return { error: `${arg} requires a value.` };
      }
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

export async function runCli(argv: readonly string[], io: CliIo = defaultIo()): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "-h" || command === "--help" || command === "help") {
    io.stdout(renderHelp(io.isTTY && !io.isCI));
    return 0;
  }
  if (command === "-v" || command === "--version") {
    io.stdout(PACKAGE_VERSION);
    return 0;
  }
  if (command === "inspect") {
    return runInspect(rest, io);
  }
  if (command === "check-update") {
    return runCheckUpdate(rest, io);
  }
  if (command === "feedback") {
    return runFeedback(rest, io);
  }

  io.stderr(`Error: Unknown command "${command}". Run with --help for usage.`);
  return 1;
}

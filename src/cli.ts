/**
 * Programmatic CLI command dispatcher for sovereign-file-intake.
 *
 * @packageDocumentation
 */
import { handleUpdateCommand } from "./updateCommand.js";
import type { CliIo } from "./cliIo.js";
import { emitUsageError, isMissingFlagValue, isOptionToken, rejectTrailingMetaArgs } from "./cliIo.js";
import { runClassify, runGaps, runRoute } from "./cpaCli.js";
import { buildFeedbackUrl, PACKAGE_VERSION, REPO_URL } from "./feedback.js";
import { runInspect } from "./inspectCli.js";
import { runLicense } from "./licenseCli.js";
import { DEFAULT_MAX_BYTES } from "./router.js";
import type { FeedbackOptions } from "./types.js";
import { runUi } from "./uiCli.js";
import { runWhatsNew } from "./whatsNewCli.js";

export type { CliIo } from "./cliIo.js";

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
    "  sovereign-file-intake inspect <path...> [--json] [--max-bytes <n>] [--decode] [--fail-on-mismatch] [--root <dir>]",
    "  sovereign-file-intake classify <path...> [--json] [--decode] [--root <dir>]",
    "  sovereign-file-intake gaps --engagement <type> <path...> [--entity-type <type>] [--format markdown|json|csv] [--prior <json>] [--checklist <json>] [--root <dir>]",
    "  sovereign-file-intake route <path...> [--json] [--root <dir>]",
    "  sovereign-file-intake ui [--port <n>] [--no-open]",
    "  sovereign-file-intake license status|activate|deactivate [--json] [--dir <path>] [--key <SOV1>] [--file <path>] [--license-file <path>] [--stdin] [--public-key-file <path>]",
    "  sovereign-file-intake check-update [--apply] [--dry-run] [--json] [--offline] [--changelog <path>] [--manifest <path>] [--from <version>]",
    "  sovereign-file-intake whats-new [--dismiss] [--state <path>] [--changelog <path>] [--json] [--all] [--peek]",
    "  sovereign-file-intake update [--dry-run] [--json]",
    "  sovereign-file-intake feedback [--bug | --feature] [--title <text>] [--summary <text>] [--logs <text>]",
    "",
    "Options:",
    "  --json              Emit machine-readable JSON to stdout",
    `  --max-bytes <n>     Maximum file size cap in bytes (default: ${DEFAULT_MAX_BYTES})`,
    "  --decode            Decode safe text files and include text in JSON output",
    "  --fail-on-mismatch  Exit with code 2 if any file has a mismatch, rejection, or polyglot flag",
    "  --root <dir>        Confine intake paths to this directory root",
    "  -h, --help          Show this help message",
    "  -v, --version       Show package version",
  ];
  if (interactive) {
    lines.push("", `Star on GitHub: ${REPO_URL}`, `Send feedback:  ${REPO_URL}/issues/new/choose`);
  }
  return lines.join("\n");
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
      if (isMissingFlagValue(value) || value === undefined) return { error: `${arg} requires a value.` };
      fields[arg.slice(2)] = value;
      i++;
    } else if (isOptionToken(arg)) {
      return { error: `Unknown option for feedback: ${arg}` };
    } else {
      return { error: `Unexpected argument for feedback: ${arg}` };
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
    return emitUsageError(io, parsed.error ?? "Invalid feedback arguments.");
  }

  const url = buildFeedbackUrl(parsed.options);
  io.stdout(`Feedback URL (redacted):\n${url}`);
  if (io.isTTY && !io.isCI) {
    io.stdout(`\nStar on GitHub: ${REPO_URL}`);
  }
  return 0;
}

type CommandHandler = (args: readonly string[], io: CliIo) => Promise<number> | number;
const COMMAND_HANDLERS: ReadonlyMap<string, CommandHandler> = new Map<string, CommandHandler>([
  ["inspect", runInspect],
  ["classify", runClassify],
  ["gaps", runGaps],
  ["route", runRoute],
  ["ui", runUi],
  ["license", runLicense],
  ["check-update", runCheckUpdate],
  ["whats-new", runWhatsNew],
  ["update", runUpdate],
  ["feedback", runFeedback],
]);

function emitHelp(io: CliIo): number {
  io.stdout(renderHelp(io.isTTY && !io.isCI));
  return 0;
}

const HELP_TOKENS: ReadonlySet<string> = new Set(["-h", "--help", "help"]);
const VERSION_TOKENS: ReadonlySet<string> = new Set(["-v", "--version"]);

function runMetaCommand(command: string, rest: readonly string[], io: CliIo): number | null {
  if (HELP_TOKENS.has(command)) {
    const trailing = rejectTrailingMetaArgs(command, rest, io);
    if (trailing !== null) return trailing;
    return emitHelp(io);
  }
  if (!VERSION_TOKENS.has(command)) return null;
  const trailing = rejectTrailingMetaArgs(command, rest, io);
  if (trailing !== null) return trailing;
  io.stdout(PACKAGE_VERSION);
  return 0;
}

function unknownCommandExit(command: string, io: CliIo): number {
  if (isOptionToken(command)) return emitUsageError(io, `Unknown option: ${command}`);
  return emitUsageError(io, `Unknown command "${command}". Run with --help for usage.`);
}

/** Parse CLI arguments and execute the requested intake subcommand. */
export async function runCli(argv: readonly string[], io: CliIo = defaultIo()): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined) return emitHelp(io);
  const meta = runMetaCommand(command, rest, io);
  if (meta !== null) return meta;
  const handler = COMMAND_HANDLERS.get(command);
  if (handler !== undefined) return handler(rest, io);
  return unknownCommandExit(command, io);
}

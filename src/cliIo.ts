/**
 * Shared CLI stream and terminal contract for command handlers.
 *
 * @packageDocumentation
 */
import type { CommandRunner } from "./updateCommand.js";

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
  readonly readStdin?: () => Promise<string>;
}

/** POSIX-style usage failure for unknown flags, missing values, and extra args. */
export const USAGE_EXIT_CODE = 2;

/** Emit a clean stderr usage error and return exit code 2. */
export function emitUsageError(io: CliIo, message: string): number {
  io.stderr(`Error: ${message}`);
  return USAGE_EXIT_CODE;
}

/** Reject leftover tokens after `--help` / `--version` / `help`. */
export function rejectTrailingMetaArgs(command: string, rest: readonly string[], io: CliIo): number | null {
  if (rest.length === 0) return null;
  const extra = rest[0];
  if (extra === undefined) return emitUsageError(io, `Unexpected argument after ${command}.`);
  return emitUsageError(io, `Unexpected argument after ${command}: ${extra}`);
}

/** True when a value token is missing or looks like another flag. */
export function isMissingFlagValue(value: string | undefined): boolean {
  if (value === undefined || value === "-") return true;
  return value.startsWith("-") && !/^-\d/.test(value);
}

/** True when a token is an option rather than a positional path. */
export function isOptionToken(token: string): boolean {
  return token.startsWith("-") && token !== "-";
}

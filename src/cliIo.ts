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
}

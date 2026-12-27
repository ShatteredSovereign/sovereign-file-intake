/**
 * CLI handler for `sfi ui` / `sovereign-file-intake ui`.
 *
 * @packageDocumentation
 */
import type { CliIo } from "./cliIo.js";
import { emitUsageError, isMissingFlagValue, isOptionToken } from "./cliIo.js";
import { parseUiPort, UI_DEFAULT_PORT } from "./uiLoopback.js";
import { openUiBrowser } from "./uiOpen.js";
import { startUiServer, type UiServerHandle } from "./uiServer.js";

interface UiFlags {
  port: number;
  noOpen: boolean;
  error?: string;
}

let activeServer: UiServerHandle | null = null;

function applyPortFlag(args: readonly string[], index: number, flags: UiFlags): { nextIndex: number; error?: string } {
  const value = args[index + 1];
  if (isMissingFlagValue(value) || value === undefined) return { nextIndex: index, error: "--port requires a value." };
  try {
    flags.port = parseUiPort(value);
  } catch (err) {
    const message = err instanceof Error ? err.message : "--port must be an integer 0-65535.";
    return { nextIndex: index, error: message };
  }
  return { nextIndex: index + 1 };
}

function applyUiToken(args: readonly string[], index: number, flags: UiFlags): { nextIndex: number; error?: string } {
  const arg = args[index] ?? "";
  if (arg === "--no-open") {
    flags.noOpen = true;
    return { nextIndex: index };
  }
  if (arg === "--port") return applyPortFlag(args, index, flags);
  if (isOptionToken(arg)) return { nextIndex: index, error: `Unknown option: ${arg}` };
  return { nextIndex: index, error: `Unexpected argument for ui: ${arg}` };
}

/** Parse UI flags for tests without starting a server. */
export function parseUiCliArgs(args: readonly string[]): UiFlags {
  const flags: UiFlags = { port: UI_DEFAULT_PORT, noOpen: false };
  for (let i = 0; i < args.length; i++) {
    const step = applyUiToken(args, i, flags);
    if (step.error !== undefined) return { ...flags, error: step.error };
    i = step.nextIndex;
  }
  return flags;
}

function runningInCi(): boolean {
  return process.env.CI === "true" || process.env.CI === "1";
}

function shouldOpenBrowser(flags: UiFlags, io: CliIo): boolean {
  if (flags.noOpen || io.isCI || !io.isTTY || runningInCi()) return false;
  return true;
}

function sessionUrl(handle: UiServerHandle): string {
  return `${handle.url}?token=${handle.sessionToken}`;
}

/** Close a UI server started by `runUi`, if one is active. */
export async function closeActiveUiServer(): Promise<void> {
  if (activeServer === null) return;
  const current = activeServer;
  activeServer = null;
  await current.close();
}

function emitStarted(io: CliIo, handle: UiServerHandle): void {
  io.stdout(`Sovereign File Intake UI`);
  io.stdout(`Loopback: ${handle.url}`);
  io.stdout(`Open: ${sessionUrl(handle)}`);
  io.stdout(`Session token required. POST /api/shutdown to stop.`);
}

/** Start the hardened loopback UI and wait until shutdown. */
export async function runUi(args: readonly string[], io: CliIo): Promise<number> {
  const flags = parseUiCliArgs(args);
  if (flags.error !== undefined) return emitUsageError(io, flags.error);
  try {
    const handle = await startUiServer({
      port: flags.port,
      env: io.env ?? process.env,
      cwd: process.cwd(),
    });
    activeServer = handle;
    emitStarted(io, handle);
    if (shouldOpenBrowser(flags, io)) await openUiBrowser(sessionUrl(handle));
    await handle.closed;
    activeServer = null;
    return 0;
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : "Could not start UI server."}`);
    return 1;
  }
}

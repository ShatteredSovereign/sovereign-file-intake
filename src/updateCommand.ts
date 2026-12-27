/**
 * CLI handlers for `check-update`, `check-update --apply`, and `update`.
 *
 * @packageDocumentation
 */

import { checkUpdate } from "./checkUpdate.js";
import { compareLocalChangelog, isLocalOnlyUpdateCheck, type ChangelogCheckOptions } from "./changelogCheck.js";
import { PACKAGE_VERSION } from "./feedback.js";
import { applyUpdate, detectInstallMode, detectLocalPackageManager, isGlobalInstall } from "./selfUpdate.js";
import type { CommandRunner, InstallMode, UpdateOutcome } from "./selfUpdate.js";
import type { CheckUpdateResult } from "./types.js";

export type { CommandRunner } from "./selfUpdate.js";

/** Process I/O subset needed by the update commands. */
export interface UpdateIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly fetchImpl?: typeof fetch;
  readonly scriptPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly commandRunner?: CommandRunner;
}

const PACKAGE_NAME = "sovereign-file-intake";

function isMissingFlagValue(value: string | undefined): boolean {
  if (value === undefined || value === "-") return true;
  return value.startsWith("-") && !/^-\d/.test(value);
}

const BOOL_FLAGS: ReadonlySet<string> = new Set(["--json", "--apply", "--dry-run", "--quiet", "--offline"]);
const VALUE_FLAGS: ReadonlySet<string> = new Set(["--changelog", "--manifest", "--from"]);

interface UpdateFlags extends ChangelogCheckOptions {
  readonly json: boolean;
  readonly apply: boolean;
  readonly dryRun: boolean;
  readonly error?: string;
}

function emptyUpdateFlags(): UpdateFlags {
  return {
    json: false, apply: false, dryRun: false, offline: false,
    changelogPath: "", manifestPath: "", fromVersion: "",
  };
}

function assignValueFlag(state: UpdateFlags, flag: string, value: string): UpdateFlags {
  if (flag === "--changelog") return { ...state, changelogPath: value };
  if (flag === "--manifest") return { ...state, manifestPath: value };
  return { ...state, fromVersion: value };
}

function applyBoolFlag(state: UpdateFlags, arg: string): UpdateFlags {
  if (arg === "--json") return { ...state, json: true };
  if (arg === "--dry-run") return { ...state, dryRun: true };
  if (arg === "--offline") return { ...state, offline: true };
  if (arg === "--apply") return { ...state, apply: true };
  return state;
}

function applyOneArg(
  command: string,
  args: readonly string[],
  index: number,
  state: UpdateFlags,
): { state: UpdateFlags; nextIndex: number } {
  const arg = args[index] ?? "";
  if (BOOL_FLAGS.has(arg)) return { state: applyBoolFlag(state, arg), nextIndex: index };
  if (!VALUE_FLAGS.has(arg)) return { state: { ...state, error: `Unknown option for ${command}: ${arg}` }, nextIndex: index };
  const value = args[index + 1];
  if (isMissingFlagValue(value) || value === undefined) {
    return { state: { ...state, error: `${arg} requires a value.` }, nextIndex: index };
  }
  return { state: assignValueFlag(state, arg, value), nextIndex: index + 1 };
}

function parseUpdateFlags(command: string, args: readonly string[]): UpdateFlags {
  let state = emptyUpdateFlags();
  for (let i = 0; i < args.length; i++) {
    const step = applyOneArg(command, args, i, state);
    if (step.state.error !== undefined) return step.state;
    state = step.state;
    i = step.nextIndex;
  }
  return finalizeUpdateFlags(command, state);
}

function hasCheckUpdateOnlyFlags(state: UpdateFlags): boolean {
  return state.changelogPath !== "" || state.manifestPath !== "" || state.offline || state.fromVersion !== "";
}

function finalizeUpdateFlags(command: string, state: UpdateFlags): UpdateFlags {
  if (command === "check-update" && state.dryRun && !state.apply) {
    return { ...state, error: "--dry-run requires --apply (or use the update command)" };
  }
  if (command === "update" && hasCheckUpdateOnlyFlags(state)) {
    return { ...state, error: "Unknown option for update: changelog flags are check-update only." };
  }
  return { ...state, apply: command === "update" || state.apply };
}

function detectMode(io: UpdateIo): { readonly mode: InstallMode; readonly scriptPath: string | undefined } {
  const scriptPath = io.scriptPath ?? process.argv[1];
  return { mode: detectInstallMode({ scriptPath, env: io.env ?? {} }), scriptPath };
}

function describeOutcome(result: CheckUpdateResult, outcome: UpdateOutcome): string {
  const head = `Update available: ${result.currentVersion} -> ${result.latestVersion ?? ""} (install: ${outcome.installMode})`;
  if (outcome.applied) return `${head}\nUpdated with: ${outcome.upgradeCommand}`;
  if (outcome.dryRun) return `${head}\nDry run: would run: ${outcome.upgradeCommand}`;
  if (isGlobalInstall(outcome.installMode)) return `${head}\nRun: ${outcome.upgradeCommand}`;
  return `${head}\nThis install is not modified automatically. To upgrade, run:\n  ${outcome.upgradeCommand}`;
}

function finishApply(result: CheckUpdateResult, flags: UpdateFlags, io: UpdateIo): number {
  const { mode, scriptPath } = detectMode(io);
  const outcome = applyUpdate({
    packageName: PACKAGE_NAME,
    installMode: mode,
    localManager: detectLocalPackageManager(scriptPath),
    dryRun: flags.dryRun,
    ...(io.commandRunner !== undefined ? { runner: io.commandRunner } : {}),
  });
  if (flags.json) {
    io.stdout(JSON.stringify({ ...result, update: outcome }, null, 2) + "");
    return outcome.error === undefined ? 0 : 1;
  }
  if (outcome.error !== undefined) {
    io.stderr(`Update failed: ${outcome.error}\nRun manually: ${outcome.upgradeCommand}`);
    return 1;
  }
  io.stdout(describeOutcome(result, outcome));
  return 0;
}

function changelogContext(io: UpdateIo): { scriptPath?: string; env?: Readonly<Record<string, string | undefined>> } {
  return {
    ...(io.scriptPath !== undefined ? { scriptPath: io.scriptPath } : {}),
    ...(io.env !== undefined ? { env: io.env } : {}),
  };
}

function notesForCheck(flags: UpdateFlags, io: UpdateIo): { delta: unknown; text: string } | null {
  if (flags.apply) return null;
  const compared = compareLocalChangelog(flags, changelogContext(io));
  return compared.ok ? { delta: compared.delta, text: compared.text } : null;
}

function reportNoChange(result: CheckUpdateResult, flags: UpdateFlags, io: UpdateIo): number {
  const notes = notesForCheck(flags, io);
  if (flags.json) {
    const payload = notes === null ? result : { ...result, changelogDelta: notes.delta, whatsNew: notes.text };
    io.stdout(JSON.stringify(payload, null, 2) + "");
    return result.status === "error" ? 1 : 0;
  }
  if (result.status === "error") {
    io.stderr(`${result.message}`);
    return 1;
  }
  io.stdout(notes === null ? `${result.message}` : `${result.message}\n\n${notes.text}`);
  return 0;
}

function localCheckResult(flags: UpdateFlags, io: UpdateIo, version: string): number {
  const compared = compareLocalChangelog(flags, changelogContext(io));
  if (!compared.ok) {
    io.stderr(`Error: ${compared.error}`);
    return 2;
  }
  const result: CheckUpdateResult = {
    packageName: PACKAGE_NAME,
    currentVersion: version,
    latestVersion: version,
    updateAvailable: false,
    status: "up-to-date",
    message: `${PACKAGE_NAME} local changelog check (${version}).`,
  };
  if (flags.json) {
    io.stdout(JSON.stringify({ ...result, changelogDelta: compared.delta, whatsNew: compared.text }, null, 2));
    return 0;
  }
  io.stdout(`${result.message}\n\n${compared.text}`);
  return 0;
}

function shouldRunLocalCheck(command: "check-update" | "update", flags: UpdateFlags): boolean {
  return command === "check-update" && isLocalOnlyUpdateCheck(flags) && !flags.apply;
}

async function runRegistryUpdate(flags: UpdateFlags, io: UpdateIo, version: string): Promise<number> {
  const result = await checkUpdate({
    currentVersion: version,
    ...(io.fetchImpl !== undefined ? { fetchImpl: io.fetchImpl } : {}),
  });
  const canApply = flags.apply && result.status !== "error" && result.updateAvailable;
  return canApply ? finishApply(result, flags, io) : reportNoChange(result, flags, io);
}

/**
 * Handle `check-update [--apply] [--dry-run] [--json]` and `update [--dry-run] [--json]`.
 * Queries npm only because the user explicitly ran one of these commands.
 * `--changelog`, `--manifest`, and `--offline` stay local and never phone home.
 */
export async function handleUpdateCommand(
  command: "check-update" | "update",
  args: readonly string[],
  io: UpdateIo,
  version: string = PACKAGE_VERSION,
): Promise<number> {
  const flags = parseUpdateFlags(command, args);
  if (flags.error !== undefined) {
    io.stderr(`Error: ${flags.error}`);
    return 2;
  }
  if (shouldRunLocalCheck(command, flags)) return localCheckResult(flags, io, version);
  return runRegistryUpdate(flags, io, version);
}

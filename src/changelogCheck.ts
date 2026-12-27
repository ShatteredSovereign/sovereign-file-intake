/**
 * Local changelog/manifest comparison for user-initiated `check-update`.
 *
 * @packageDocumentation
 */
import { computeChangelogDelta, formatChangelogDelta, type ChangelogDelta } from "./changelogDelta.js";
import { readLocalChangelogMarkdown, readUserChangelogFile } from "./changelogLoad.js";
import { PACKAGE_VERSION } from "./feedback.js";
import { readLastSeenVersion, resolveWhatsNewStatePath } from "./whatsNewState.js";

/** Optional changelog comparison inputs for `check-update`. */
export interface ChangelogCheckOptions {
  readonly changelogPath: string;
  readonly manifestPath: string;
  readonly fromVersion: string;
  readonly offline: boolean;
}

/** Inputs needed to locate the local changelog and last-seen state. */
export interface ChangelogCheckContext {
  readonly scriptPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Successful local changelog comparison. */
export interface ChangelogCheckResult {
  readonly ok: true;
  readonly delta: ChangelogDelta;
  readonly text: string;
}

function loadComparisonSource(
  options: ChangelogCheckOptions,
  context: ChangelogCheckContext,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly error: string } {
  const specified = options.changelogPath.length > 0 ? options.changelogPath : options.manifestPath;
  if (specified.length > 0) {
    const loaded = readUserChangelogFile(specified);
    return loaded.ok ? { ok: true, text: loaded.text } : { ok: false, error: loaded.error };
  }
  return { ok: true, text: readLocalChangelogMarkdown(context.scriptPath, process.cwd()) ?? "" };
}

function resolveFromVersion(options: ChangelogCheckOptions, context: ChangelogCheckContext): string {
  if (options.fromVersion.length > 0) return options.fromVersion;
  return readLastSeenVersion(resolveWhatsNewStatePath(context.env ?? {})) ?? "0.0.0";
}

/** Load the local or user-specified changelog and compute a multi-version delta. */
export function compareLocalChangelog(
  options: ChangelogCheckOptions,
  context: ChangelogCheckContext,
): ChangelogCheckResult | { readonly ok: false; readonly error: string } {
  const loaded = loadComparisonSource(options, context);
  if (!loaded.ok) return loaded;
  const delta = computeChangelogDelta(loaded.text, resolveFromVersion(options, context), PACKAGE_VERSION);
  return { ok: true, delta, text: formatChangelogDelta(delta, "text").trimEnd() };
}

/** True when check-update should skip the npm registry and stay local-only. */
export function isLocalOnlyUpdateCheck(options: ChangelogCheckOptions): boolean {
  return options.offline || options.changelogPath.length > 0 || options.manifestPath.length > 0;
}

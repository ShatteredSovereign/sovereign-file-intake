/**
 * Load shared entity-profile.json and return a last-4 masked view for the UI.
 *
 * @packageDocumentation
 */
import { readEntityProfile, type EntityProfile } from "./entityProfile.js";
import { maskEin, maskTinInText } from "./tinMask.js";
import { resolveSafeDirectory } from "./uiSafeDir.js";
import * as path from "node:path";

/** Masked entity-profile payload safe for logs, API, and UI. */
export interface MaskedEntityProfile {
  readonly schemaVersion: EntityProfile["schemaVersion"];
  readonly entityName: string;
  readonly einMasked: string | null;
  readonly entityType: EntityProfile["entityType"];
  readonly taxYear: number;
  readonly filingState: string;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: EntityProfile["accountingMethod"];
}

/** Successful profile load. */
export type ProfileLoadResult =
  | { readonly ok: true; readonly profile: MaskedEntityProfile }
  | { readonly ok: false; readonly error: string };

/** Convert a validated profile into a last-4 masked view. */
export function maskEntityProfile(profile: EntityProfile): MaskedEntityProfile {
  return {
    schemaVersion: profile.schemaVersion,
    entityName: maskTinInText(profile.entityName),
    einMasked: maskEin(profile.ein),
    entityType: profile.entityType,
    taxYear: profile.taxYear,
    filingState: profile.filingState,
    fiscalYearEnd: profile.fiscalYearEnd,
    accountingMethod: profile.accountingMethod,
  };
}

function profileErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : "Could not load entity-profile.";
  return maskTinInText(message);
}

async function resolveProfilePath(input: string): Promise<{ path?: string; error?: string }> {
  if (input.trim() === "") return { error: "entity-profile path is required." };
  const asDir = await resolveSafeDirectory(input, "entity-profile path");
  if (asDir.ok) return { path: path.join(asDir.realPath, "entity-profile.json") };
  return { path: input };
}

/** Read and mask a shared `entity-profile.json` (file path or containing directory). */
export async function loadMaskedEntityProfile(input: string): Promise<ProfileLoadResult> {
  const resolved = await resolveProfilePath(input);
  if (resolved.error !== undefined || resolved.path === undefined) {
    return { ok: false, error: resolved.error ?? "entity-profile path is required." };
  }
  try {
    const profile = await readEntityProfile(resolved.path);
    return { ok: true, profile: maskEntityProfile(profile) };
  } catch (err) {
    return { ok: false, error: profileErrorMessage(err) };
  }
}

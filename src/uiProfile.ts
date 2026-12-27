/**
 * Load shared entity-profile.json and return a last-4 masked view for the UI.
 *
 * @packageDocumentation
 */
import { maskEntityProfile, type MaskedEntityProfile } from "./entityProfileMask.js";
import { readEntityProfile } from "./entityProfile.js";
import { maskTinInText } from "./tinMask.js";
import { resolveSafeDirectory } from "./uiSafeDir.js";
import * as path from "node:path";

export { maskEntityProfile } from "./entityProfileMask.js";
export type { MaskedEntityProfile } from "./entityProfileMask.js";

/** Successful profile load. */
export type ProfileLoadResult =
  | { readonly ok: true; readonly profile: MaskedEntityProfile }
  | { readonly ok: false; readonly error: string };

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

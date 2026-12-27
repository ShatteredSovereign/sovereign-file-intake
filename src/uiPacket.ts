/**
 * Build a client intake packet into a safe output directory from the browser UI.
 *
 * @packageDocumentation
 */
import * as path from "node:path";
import { intakeCpaFiles, manifestFromPacket } from "./cpaPacket.js";
import { renderCpaGapJson, renderCpaGapMarkdown } from "./cpaReports.js";
import { expandIntakePaths } from "./intakeScan.js";
import type { CpaPacketFile } from "./cpaTypes.js";
import { maskTinInText } from "./tinMask.js";
import { loadMaskedEntityProfile } from "./uiProfile.js";
import { copyPacketFile, ensurePacketFilesDir, writeAtomicText } from "./uiPacketWrite.js";
import { confineUiPath, resolveSafeDirectory, resolveSafeOutputDir } from "./uiSafeDir.js";
import { scanClientFolder, type UiScanResult } from "./uiScan.js";

/** Inputs for building a client intake packet. */
export interface UiPacketRequest {
  readonly folder: string;
  readonly outputDir: string;
  readonly engagement: string;
  readonly profilePath: string;
}

/** Packet build success or fail-closed error. */
export type UiPacketOutcome =
  | { readonly ok: true; readonly outputDir: string; readonly fileCount: number; readonly scan: UiScanResult }
  | { readonly ok: false; readonly error: string };

async function copyClassifiedFiles(folder: string, filesDir: string, packet: readonly CpaPacketFile[]): Promise<number> {
  const expanded = await expandIntakePaths([folder], folder);
  let copied = 0;
  for (let i = 0; i < packet.length; i++) {
    const source = expanded.entries[i]?.path;
    const file = packet[i];
    if (source === undefined || file === undefined) continue;
    if (!(await confineUiPath(source, folder))) continue;
    await copyPacketFile(source, filesDir, file.autoName);
    copied += 1;
  }
  return copied;
}

async function writePacketDocs(outputDir: string, scan: UiScanResult, profilePath: string): Promise<void> {
  const profile = profilePath.trim() === "" ? null : await loadMaskedEntityProfile(profilePath);
  const payload = {
    schemaVersion: "sovereign.intake-packet.v1",
    engagementType: scan.engagementType,
    profile: profile !== null && profile.ok ? profile.profile : null,
    files: scan.files,
    gaps: scan.gaps,
    hygieneWarnings: scan.hygieneWarnings,
  };
  await writeAtomicText(path.join(outputDir, "intake-packet.json"), `${JSON.stringify(payload, null, 2)}\n`);
  await writeAtomicText(path.join(outputDir, "gaps.json"), `${renderCpaGapJson(scan.gaps)}\n`);
  await writeAtomicText(path.join(outputDir, "gaps.md"), `${renderCpaGapMarkdown(scan.gaps)}\n`);
}

async function writeManifest(folder: string, outputDir: string): Promise<CpaPacketFile[]> {
  const expanded = await expandIntakePaths([folder], folder);
  const packet = await intakeCpaFiles(expanded.entries.map((entry) => entry.path), { intakeRoot: folder, decode: true });
  await writeAtomicText(path.join(outputDir, "routing.json"), `${JSON.stringify(manifestFromPacket(packet), null, 2)}\n`);
  return packet;
}

/** Scan, classify, and write a client intake packet to a safe output directory. */
export async function buildClientIntakePacket(req: UiPacketRequest): Promise<UiPacketOutcome> {
  const folder = await resolveSafeDirectory(req.folder, "client folder");
  if (!folder.ok) return folder;
  const output = await resolveSafeOutputDir(req.outputDir);
  if (!output.ok) return output;
  const scanned = await scanClientFolder(folder.realPath, req.engagement);
  if (!scanned.ok) return scanned;
  try {
    const filesDir = await ensurePacketFilesDir(output.realPath);
    const packet = await writeManifest(folder.realPath, output.realPath);
    const copied = await copyClassifiedFiles(folder.realPath, filesDir, packet);
    await writePacketDocs(output.realPath, scanned.result, req.profilePath);
    return { ok: true, outputDir: output.realPath, fileCount: copied, scan: scanned.result };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Packet build failed.";
    return { ok: false, error: maskTinInText(message) };
  }
}

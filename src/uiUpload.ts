/**
 * CSRF-protected loopback upload of client files into the active intake workspace.
 *
 * @packageDocumentation
 */
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { isHostileFileName } from "./pathGuard.js";
import { maskTinInText } from "./tinMask.js";
import { confineUiPath, resolveSafeOutputDir } from "./uiSafeDir.js";
import { scanClientFolder, type UiScanResult } from "./uiScan.js";

const DEFAULT_WORKSPACE = "sfi-intake-workspace";
const MAX_UPLOAD_FILES = 20;
const KIB = 1024;
const MIB = KIB * KIB;
const MAX_UPLOAD_FILE_BYTES = 5 * MIB;
const MAX_UPLOAD_NAME_CHARS = 180;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** One browser-supplied file payload. */
export interface UiUploadFile {
  readonly name: string;
  readonly contentBase64: string;
}

/** Upload request from the loopback UI. */
export interface UiUploadRequest {
  readonly folder: string;
  readonly engagement: string;
  readonly files: readonly UiUploadFile[];
}

/** Upload success with a fresh scan, or a fail-closed error. */
export type UiUploadOutcome =
  | { readonly ok: true; readonly saved: readonly string[]; readonly scan: UiScanResult }
  | { readonly ok: false; readonly error: string };

function fail(error: string): UiUploadOutcome {
  return { ok: false, error };
}

function workspacePath(folder: string): string {
  return folder.trim() === "" ? DEFAULT_WORKSPACE : folder.trim();
}

function baseName(fileName: string): string {
  return fileName.replace(/\\/g, "/").split("/").pop() ?? "";
}

function safeUploadName(fileName: string): string | null {
  const base = baseName(fileName).trim();
  if (base.length === 0 || base.length > MAX_UPLOAD_NAME_CHARS) return null;
  if (isHostileFileName(base)) return null;
  return base;
}

function decodePayload(raw: string): Buffer | null {
  const compact = raw.replace(/\s+/g, "");
  if (compact.length === 0 || compact.length % 4 !== 0 || !BASE64_RE.test(compact)) return null;
  const bytes = Buffer.from(compact, "base64");
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_FILE_BYTES) return null;
  return bytes;
}

async function uniqueDest(folder: string, fileName: string): Promise<string | null> {
  const ext = path.extname(fileName);
  const stem = fileName.slice(0, fileName.length - ext.length);
  for (let i = 0; i <= MAX_UPLOAD_FILES; i++) {
    const name = i === 0 ? fileName : `${stem}_${String(i)}${ext}`;
    const dest = path.join(folder, name);
    try {
      await fs.lstat(dest);
    } catch (err) {
      void err;
      return dest;
    }
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function writeUpload(folder: string, file: UiUploadFile): Promise<string | null> {
  const name = safeUploadName(file.name);
  const bytes = decodePayload(file.contentBase64);
  if (name === null || bytes === null) return null;
  const dest = await uniqueDest(folder, name);
  if (dest === null || path.dirname(dest) !== folder) return null;
  if (!(await confineUiPath(dest, folder))) return null;
  await fs.writeFile(dest, bytes, { flag: "wx" });
  return path.basename(dest);
}

function parseUploadFiles(value: unknown): UiUploadFile[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_UPLOAD_FILES) return null;
  const files: UiUploadFile[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== "string" || typeof item.contentBase64 !== "string") return null;
    files.push({ name: item.name, contentBase64: item.contentBase64 });
  }
  return files;
}

/** Parse a JSON upload body into a typed request, or null when malformed. */
export function parseUiUploadBody(body: unknown): UiUploadRequest | null {
  if (!isRecord(body)) return null;
  const files = parseUploadFiles(body.files);
  if (files === null) return null;
  const folder = typeof body.folder === "string" ? body.folder : "";
  const engagement = typeof body.engagement === "string" ? body.engagement : "";
  return { folder, engagement, files };
}

async function saveUploads(folder: string, files: readonly UiUploadFile[]): Promise<string[] | null> {
  const saved: string[] = [];
  for (const file of files) {
    const name = await writeUpload(folder, file);
    if (name === null) return null;
    saved.push(name);
  }
  return saved;
}

/** Save uploaded files into a safe workspace and classify the folder immediately. */
export async function uploadClientFiles(req: UiUploadRequest): Promise<UiUploadOutcome> {
  const workspace = await resolveSafeOutputDir(workspacePath(req.folder));
  if (!workspace.ok) return fail(workspace.error);
  try {
    const saved = await saveUploads(workspace.realPath, req.files);
    if (saved === null) return fail("Upload rejected: invalid filename or file payload.");
    const scanned = await scanClientFolder(workspace.realPath, req.engagement);
    if (!scanned.ok) return fail(scanned.error);
    return { ok: true, saved, scan: scanned.result };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed.";
    return fail(maskTinInText(message));
  }
}

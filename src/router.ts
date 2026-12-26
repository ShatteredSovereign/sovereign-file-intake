/**
 * File and buffer intake orchestration for single files and bounded directory walks.
 *
 * @packageDocumentation
 */
import { constants as fsConstants } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { decodeText } from "./decode.js";
import { guardIntakePath } from "./pathGuard.js";
import { buildDecision, normalizeExtension, TEXT_DETECTED_TYPES } from "./routePolicy.js";
import type { DecodedPayload } from "./routePolicy.js";
import { getMimeType, getOle2DirectoryOffset, sniffBuffer } from "./sniff.js";
import type { DetectedType, InspectOptions, IntakeDecision, ReviewFlag } from "./types.js";

export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
export const DEFAULT_MAX_DECODE_BYTES = 5 * 1024 * 1024;
const HEADER_SLICE_BYTES = 65536;
const TAIL_SLICE_BYTES = 65536;
const OLE2_DIR_SLICE_BYTES = 65536;

function resolveMaxBytes(options: InspectOptions): number {
  const value = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

function canDecode(detectedType: DetectedType, sizeBytes: number, options: InspectOptions): boolean {
  const maxBytes = resolveMaxBytes(options);
  const maxDecodeBytes = options.maxDecodeBytes ?? DEFAULT_MAX_DECODE_BYTES;
  return (
    options.decode === true &&
    TEXT_DETECTED_TYPES.has(detectedType) &&
    sizeBytes <= maxBytes &&
    sizeBytes <= maxDecodeBytes
  );
}

function maybeDecodeBytes(
  bytes: Uint8Array,
  detectedType: DetectedType,
  options: InspectOptions,
): DecodedPayload {
  if (!canDecode(detectedType, bytes.length, options)) {
    return { extraFlags: [] };
  }
  const decoded = decodeText(bytes);
  return {
    text: decoded.text,
    encoding: decoded.encoding,
    extraFlags: decoded.reviewFlags,
  };
}

/**
 * Inspects an in-memory buffer without touching the filesystem.
 */
export function inspectBuffer(
  bytes: Uint8Array,
  name: string,
  options: InspectOptions = {},
): IntakeDecision {
  const maxBytes = resolveMaxBytes(options);
  const head = bytes.subarray(0, Math.min(bytes.length, HEADER_SLICE_BYTES));
  const tail =
    bytes.length > HEADER_SLICE_BYTES
      ? bytes.subarray(Math.max(0, bytes.length - TAIL_SLICE_BYTES))
      : head;

  const dirOffset = getOle2DirectoryOffset(head);
  const ole2DirSlice =
    dirOffset !== null && dirOffset < bytes.length
      ? bytes.subarray(dirOffset, Math.min(bytes.length, dirOffset + OLE2_DIR_SLICE_BYTES))
      : undefined;

  const sniff = sniffBuffer({
    head,
    tail,
    totalSize: bytes.length,
    ...(ole2DirSlice !== undefined ? { ole2DirSlice } : {}),
  });

  const decoded = maybeDecodeBytes(bytes, sniff.detectedType, options);
  return buildDecision({
    filePath: name,
    name: path.basename(name),
    sizeBytes: bytes.length,
    sniff,
    maxBytes,
    decoded,
  });
}

async function readSlice(handle: fs.FileHandle, offset: number, length: number): Promise<Uint8Array> {
  if (length <= 0) return new Uint8Array(0);
  const buf = new Uint8Array(length);
  const { bytesRead } = await handle.read(buf, 0, length, offset);
  return buf.subarray(0, bytesRead);
}

function rejectNonRegular(filePath: string, sizeBytes: number, flag: ReviewFlag): IntakeDecision {
  const name = path.basename(filePath);
  return {
    path: filePath,
    name,
    sizeBytes,
    declaredExtension: normalizeExtension(name),
    detectedType: "unknown",
    mimeType: getMimeType("unknown"),
    route: "reject",
    recommendedTool: null,
    mismatch: false,
    reviewFlags: [flag],
  };
}

async function readOptionalOle2Dir(
  handle: fs.FileHandle,
  head: Uint8Array,
  sizeBytes: number,
): Promise<Uint8Array | undefined> {
  const dirOffset = getOle2DirectoryOffset(head);
  if (dirOffset === null || dirOffset < head.length || dirOffset >= sizeBytes) {
    return undefined;
  }
  return readSlice(handle, dirOffset, Math.min(OLE2_DIR_SLICE_BYTES, sizeBytes - dirOffset));
}

async function decodeOpenFile(req: {
  readonly handle: fs.FileHandle;
  readonly head: Uint8Array;
  readonly sizeBytes: number;
  readonly detectedType: DetectedType;
  readonly options: InspectOptions;
}): Promise<DecodedPayload> {
  if (!canDecode(req.detectedType, req.sizeBytes, req.options)) {
    return { extraFlags: [] };
  }
  const fullBytes = req.sizeBytes <= req.head.length ? req.head : await readSlice(req.handle, 0, req.sizeBytes);
  return maybeDecodeBytes(fullBytes, req.detectedType, req.options);
}

async function inspectOpenFile(
  handle: fs.FileHandle,
  filePath: string,
  sizeBytes: number,
  options: InspectOptions,
): Promise<IntakeDecision> {
  const maxBytes = resolveMaxBytes(options);
  const head = await readSlice(handle, 0, Math.min(sizeBytes, HEADER_SLICE_BYTES));
  const tail =
    sizeBytes > HEADER_SLICE_BYTES
      ? await readSlice(handle, Math.max(0, sizeBytes - TAIL_SLICE_BYTES), Math.min(sizeBytes, TAIL_SLICE_BYTES))
      : head;

  const ole2DirSlice = await readOptionalOle2Dir(handle, head, sizeBytes);
  const sniff = sniffBuffer({
    head,
    tail,
    totalSize: sizeBytes,
    ...(ole2DirSlice !== undefined ? { ole2DirSlice } : {}),
  });

  const decoded = await decodeOpenFile({
    handle,
    head,
    sizeBytes,
    detectedType: sniff.detectedType,
    options,
  });
  return buildDecision({
    filePath,
    name: path.basename(filePath),
    sizeBytes,
    sniff,
    maxBytes,
    decoded,
  });
}

/**
 * Inspects a file on disk using bounded slice reads so multi-GB files never OOM.
 * Rejects symlinks, directories, FIFOs, and non-regular files via lstat.
 */
export async function inspectFile(
  filePath: string,
  options: InspectOptions = {},
): Promise<IntakeDecision> {
  const guarded = await guardIntakePath(filePath, options.intakeRoot);
  if (!guarded.ok) return rejectNonRegular(filePath, guarded.sizeBytes, guarded.flag);
  let stat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    stat = await fs.lstat(filePath);
  } catch {
    return rejectNonRegular(filePath, 0, "unreadable_file");
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return rejectNonRegular(filePath, stat.size, "non_regular_file");
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
  } catch {
    return rejectNonRegular(filePath, stat.size, "unreadable_file");
  }
  try {
    const fdStat = await handle.stat();
    if (!fdStat.isFile()) return rejectNonRegular(filePath, fdStat.size, "non_regular_file");
    return await inspectOpenFile(handle, filePath, fdStat.size, options);
  } finally {
    await handle.close();
  }
}

/**
 * Inspects multiple files sequentially (bounded memory, deterministic order).
 */
export async function inspectFiles(
  filePaths: readonly string[],
  options: InspectOptions = {},
): Promise<IntakeDecision[]> {
  const results: IntakeDecision[] = [];
  for (const fp of filePaths) {
    results.push(await inspectFile(fp, options));
  }
  return results;
}

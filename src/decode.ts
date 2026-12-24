/**
 * Text decoding, BOM handling, and control-character ratio analysis.
 *
 * @packageDocumentation
 */
import type { DecodeResult, ReviewFlag, TextEncoding } from "./types.js";

/**
 * WHATWG Windows-1252 mapping for 0x80..0x9F.
 * Bytes 0x00..0x7F and 0xA0..0xFF map 1:1 to Unicode code points U+0000..U+00FF.
 */
const WIN1252_80_9F: readonly number[] = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
];

const CONTROL_CHAR_RATIO_THRESHOLD = 0.05;

interface BomSpec {
  readonly encoding: Exclude<TextEncoding, "utf-8" | "windows-1252">;
  readonly bytes: readonly number[];
}

const BOM_TABLE: readonly BomSpec[] = [
  { encoding: "utf-32le", bytes: [0xff, 0xfe, 0x00, 0x00] },
  { encoding: "utf-32be", bytes: [0x00, 0x00, 0xfe, 0xff] },
  { encoding: "utf-8-bom", bytes: [0xef, 0xbb, 0xbf] },
  { encoding: "utf-16le", bytes: [0xff, 0xfe] },
  { encoding: "utf-16be", bytes: [0xfe, 0xff] },
];

function matchesPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function detectBom(bytes: Uint8Array): { encoding: BomSpec["encoding"]; offset: number } | null {
  for (const spec of BOM_TABLE) {
    if (matchesPrefix(bytes, spec.bytes)) {
      return { encoding: spec.encoding, offset: spec.bytes.length };
    }
  }
  return null;
}

function decodeUtf32(bytes: Uint8Array, littleEndian: boolean): string | null {
  if (bytes.length % 4 !== 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 4) {
    const cp = view.getUint32(i, littleEndian);
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
    parts.push(String.fromCodePoint(cp));
  }
  return parts.join("");
}

function decodeWin1252Chunk(bytes: Uint8Array, start: number, end: number): string {
  const codes = new Array<number>(end - start);
  for (let i = start; i < end; i++) {
    const b = bytes[i] ?? 0;
    codes[i - start] = b >= 0x80 && b <= 0x9f ? (WIN1252_80_9F[b - 0x80] ?? b) : b;
  }
  return String.fromCharCode(...codes);
}

function decodeWindows1252(bytes: Uint8Array): string {
  const chunkSize = 8192;
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += chunkSize) {
    parts.push(decodeWin1252Chunk(bytes, start, Math.min(bytes.length, start + chunkSize)));
  }
  return parts.join("");
}

function tryFatalDecode(bytes: Uint8Array, label: "utf-8" | "utf-16le" | "utf-16be"): string | null {
  try {
    return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function isDisallowedControlCode(code: number): boolean {
  if (code === 0x7f) return true;
  if (code >= 0x20) return false;
  return code !== 0x09 && code !== 0x0a && code !== 0x0d && code !== 0x0c && code !== 0x0b;
}

function analyzeTextQuality(text: string): {
  readonly hasNullBytes: boolean;
  readonly controlCharRatio: number;
} {
  if (text.length === 0) return { hasNullBytes: false, controlCharRatio: 0 };
  let hasNullBytes = false;
  let controlCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0) {
      hasNullBytes = true;
      controlCount++;
    } else if (isDisallowedControlCode(code)) {
      controlCount++;
    }
  }
  return { hasNullBytes, controlCharRatio: controlCount / text.length };
}

function decodeWithBom(
  bytes: Uint8Array,
  bom: { encoding: BomSpec["encoding"]; offset: number },
): { text: string; encoding: TextEncoding } | null {
  const payload = bytes.subarray(bom.offset);
  if (bom.encoding === "utf-8-bom") {
    const text = tryFatalDecode(payload, "utf-8");
    return text !== null ? { text, encoding: "utf-8-bom" } : null;
  }
  if (bom.encoding === "utf-16le" || bom.encoding === "utf-16be") {
    if (payload.length % 2 !== 0) return null;
    const text = tryFatalDecode(payload, bom.encoding);
    return text !== null ? { text, encoding: bom.encoding } : null;
  }
  const text = decodeUtf32(payload, bom.encoding === "utf-32le");
  return text !== null ? { text, encoding: bom.encoding } : null;
}

function resolveTextAndEncoding(bytes: Uint8Array): {
  text: string;
  encoding: TextEncoding;
  fallback: boolean;
} {
  const bom = detectBom(bytes);
  const bomDecoded = bom ? decodeWithBom(bytes, bom) : null;
  if (bomDecoded !== null) return { ...bomDecoded, fallback: false };

  const strictUtf8 = tryFatalDecode(bytes, "utf-8");
  if (strictUtf8 !== null) return { text: strictUtf8, encoding: "utf-8", fallback: false };

  return { text: decodeWindows1252(bytes), encoding: "windows-1252", fallback: true };
}

/**
 * Safely decodes bytes to text.
 * Attempts BOM-directed Unicode or strict UTF-8 first, then falls back to
 * Windows-1252 with an explicit `legacy_encoding_fallback` review flag.
 */
export function decodeText(bytes: Uint8Array): DecodeResult {
  const resolved = resolveTextAndEncoding(bytes);
  const flags: ReviewFlag[] = resolved.fallback ? ["legacy_encoding_fallback"] : [];

  const quality = analyzeTextQuality(resolved.text);
  if (quality.hasNullBytes) flags.push("null_bytes_in_text");
  if (quality.controlCharRatio > CONTROL_CHAR_RATIO_THRESHOLD) flags.push("binary_as_text");

  return {
    text: resolved.text,
    encoding: resolved.encoding,
    reviewFlags: flags,
    controlCharRatio: quality.controlCharRatio,
    hasNullBytes: quality.hasNullBytes,
  };
}

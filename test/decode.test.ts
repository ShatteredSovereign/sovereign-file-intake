import { describe, expect, it } from "vitest";
import { decodeText } from "../src/decode.js";

describe("decodeText", () => {
  it("decodes clean UTF-8 without flags", () => {
    const res = decodeText(new TextEncoder().encode("Hello, world! Café 日本語"));
    expect(res.encoding).toBe("utf-8");
    expect(res.text).toBe("Hello, world! Café 日本語");
    expect(res.reviewFlags).toEqual([]);
    expect(res.hasNullBytes).toBe(false);
  });

  it("handles UTF-8, UTF-16LE, UTF-16BE, UTF-32LE, and UTF-32BE BOMs", () => {
    const utf8Bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x48, 0x69]);
    expect(decodeText(utf8Bom)).toMatchObject({ encoding: "utf-8-bom", text: "Hi", reviewFlags: [] });

    const utf16le = new Uint8Array([0xff, 0xfe, 0x48, 0x00, 0x69, 0x00]);
    expect(decodeText(utf16le)).toMatchObject({ encoding: "utf-16le", text: "Hi", reviewFlags: [] });

    const utf16be = new Uint8Array([0xfe, 0xff, 0x00, 0x48, 0x00, 0x69]);
    expect(decodeText(utf16be)).toMatchObject({ encoding: "utf-16be", text: "Hi", reviewFlags: [] });

    const utf32le = new Uint8Array([0xff, 0xfe, 0x00, 0x00, 0x48, 0x00, 0x00, 0x00, 0x69, 0x00, 0x00, 0x00]);
    expect(decodeText(utf32le)).toMatchObject({ encoding: "utf-32le", text: "Hi", reviewFlags: [] });

    const utf32be = new Uint8Array([0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x48, 0x00, 0x00, 0x00, 0x69]);
    expect(decodeText(utf32be)).toMatchObject({ encoding: "utf-32be", text: "Hi", reviewFlags: [] });
  });

  it("falls back to Windows-1252 with explicit legacy_encoding_fallback flag on invalid UTF-8", () => {
    // 0x80 = €, 0x93 = “, 0x94 = ”, 0x97 = —, 0xe9 = é
    const bytes = new Uint8Array([0x80, 0x31, 0x30, 0x20, 0x93, 0x63, 0x61, 0x66, 0xe9, 0x94, 0x97]);
    const res = decodeText(bytes);
    expect(res.encoding).toBe("windows-1252");
    expect(res.text).toBe("€10 “café”—");
    expect(res.reviewFlags).toContain("legacy_encoding_fallback");
  });

  it("handles BOM spoofing (truncated UTF-16 odd bytes, invalid UTF-32 surrogate) by falling back safely", () => {
    const badUtf16 = new Uint8Array([0xff, 0xfe, 0x41]);
    const r1 = decodeText(badUtf16);
    expect(r1.encoding).toBe("windows-1252");
    expect(r1.reviewFlags).toContain("legacy_encoding_fallback");

    // UTF-32LE with surrogate 0xD800
    const badUtf32 = new Uint8Array([0xff, 0xfe, 0x00, 0x00, 0x00, 0xd8, 0x00, 0x00]);
    const r2 = decodeText(badUtf32);
    expect(r2.encoding).toBe("windows-1252");
    expect(r2.reviewFlags).toContain("legacy_encoding_fallback");
    expect(r2.reviewFlags).toContain("null_bytes_in_text");
  });

  it("flags embedded NUL bytes and high control-character ratios", () => {
    const withNull = new Uint8Array([0x61, 0x62, 0x00, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70, 0x71, 0x72, 0x73, 0x74]);
    const r1 = decodeText(withNull);
    expect(r1.hasNullBytes).toBe(true);
    expect(r1.reviewFlags).toContain("null_bytes_in_text");

    const controlHeavy = new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05, 0x41, 0x42, 0x43]);
    const r2 = decodeText(controlHeavy);
    expect(r2.reviewFlags).toContain("binary_as_text");
    expect(r2.controlCharRatio).toBeGreaterThan(0.5);
  });

  it("handles empty buffer cleanly", () => {
    const res = decodeText(new Uint8Array(0));
    expect(res.text).toBe("");
    expect(res.encoding).toBe("utf-8");
    expect(res.reviewFlags).toEqual([]);
  });
});

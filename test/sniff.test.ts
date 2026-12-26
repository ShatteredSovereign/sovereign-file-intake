import { describe, expect, it } from "vitest";
import { getMimeType, getOle2DirectoryOffset, sniffBuffer } from "../src/sniff.js";

function makeZipLocalEntries(names: string[], extraPayload?: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (const name of names) {
    const nameBytes = enc.encode(name);
    const header = new Uint8Array(30 + nameBytes.length);
    header.set([0x50, 0x4b, 0x03, 0x04], 0);
    header[26] = nameBytes.length & 0xff;
    header[27] = (nameBytes.length >> 8) & 0xff;
    header.set(nameBytes, 30);
    chunks.push(header);
    if (extraPayload) chunks.push(extraPayload);
  }
  const eocd = new Uint8Array(22);
  eocd.set([0x50, 0x4b, 0x05, 0x06], 0);
  chunks.push(eocd);

  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function makeOle2(entryName: string): Uint8Array {
  const buf = new Uint8Array(1024);
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  // sector shift = 9 (512-byte sectors)
  buf[30] = 9;
  buf[31] = 0;
  // first directory sector = 0 -> byte offset (0 + 1) * 512 = 512
  buf[48] = 0;
  const dirOffset = 512;
  for (let i = 0; i < entryName.length; i++) {
    buf[dirOffset + i * 2] = entryName.charCodeAt(i) & 0xff;
    buf[dirOffset + i * 2 + 1] = (entryName.charCodeAt(i) >> 8) & 0xff;
  }
  const byteLen = (entryName.length + 1) * 2;
  buf[dirOffset + 64] = byteLen & 0xff;
  buf[dirOffset + 65] = (byteLen >> 8) & 0xff;
  buf[dirOffset + 66] = 2; // stream object
  return buf;
}

describe("getMimeType", () => {
  it("returns octet-stream for prototype-chain type tokens instead of Object.prototype values (FM-026)", () => {
    expect(getMimeType("constructor" as "pdf")).toBe("application/octet-stream");
    expect(getMimeType("__proto__" as "pdf")).toBe("application/octet-stream");
    expect(getMimeType("pdf")).toBe("application/pdf");
  });
});

describe("sniffBuffer", () => {
  it("detects empty files", () => {
    expect(sniffBuffer({ head: new Uint8Array(0) })).toMatchObject({
      detectedType: "empty",
      reviewFlags: ["empty_file"],
    });
  });

  it("detects PDF including offset header and truncated headers", () => {
    const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
    expect(sniffBuffer({ head: pdf })).toMatchObject({ detectedType: "pdf", mimeType: "application/pdf", reviewFlags: [] });

    const offsetPdf = new Uint8Array(128);
    offsetPdf.fill(0x20);
    offsetPdf.set(new TextEncoder().encode("%PDF-1.4\n"), 64);
    expect(sniffBuffer({ head: offsetPdf }).detectedType).toBe("pdf");

    const truncPdf = new TextEncoder().encode("%PDF-1");
    expect(sniffBuffer({ head: truncPdf })).toMatchObject({
      detectedType: "pdf",
      reviewFlags: ["truncated_header"],
    });

    const partialMagic = new TextEncoder().encode("%PDF");
    expect(sniffBuffer({ head: partialMagic })).toMatchObject({
      detectedType: "pdf",
      reviewFlags: ["truncated_header"],
    });
  });

  it("distinguishes OOXML (docx/xlsx/pptx), epub, jar, and plain zip", () => {
    expect(sniffBuffer({ head: makeZipLocalEntries(["[Content_Types].xml", "word/document.xml"]) }).detectedType).toBe("docx");
    expect(sniffBuffer({ head: makeZipLocalEntries(["[Content_Types].xml", "xl/workbook.xml"]) }).detectedType).toBe("xlsx");
    expect(sniffBuffer({ head: makeZipLocalEntries(["[Content_Types].xml", "ppt/presentation.xml"]) }).detectedType).toBe("pptx");
    expect(sniffBuffer({ head: makeZipLocalEntries(["mimetype", "META-INF/container.xml"]) }).detectedType).toBe("epub");
    expect(sniffBuffer({ head: makeZipLocalEntries(["META-INF/MANIFEST.MF", "Main.class"]) }).detectedType).toBe("jar");
    expect(sniffBuffer({ head: makeZipLocalEntries(["notes.txt"]) }).detectedType).toBe("zip");
  });

  it("detects legacy OLE2 compound documents (doc, xls, ppt, generic ole2)", () => {
    const doc = makeOle2("WordDocument");
    expect(getOle2DirectoryOffset(doc)).toBe(512);
    expect(sniffBuffer({ head: doc }).detectedType).toBe("doc");
    expect(sniffBuffer({ head: makeOle2("Workbook") }).detectedType).toBe("xls");
    expect(sniffBuffer({ head: makeOle2("PowerPoint Document") }).detectedType).toBe("ppt");
    expect(sniffBuffer({ head: makeOle2("UnknownStream") }).detectedType).toBe("ole2");

    const truncatedOle = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
    expect(sniffBuffer({ head: truncatedOle })).toMatchObject({
      detectedType: "ole2",
      reviewFlags: ["truncated_header"],
    });
  });

  it("detects executables (PE, ELF, Mach-O) without false-positiving on plain text MZ", () => {
    const pe = new Uint8Array(128);
    pe.set([0x4d, 0x5a, 0x90, 0x00], 0);
    pe[60] = 64;
    pe.set([0x50, 0x45, 0x00, 0x00], 64);
    expect(sniffBuffer({ head: pe }).detectedType).toBe("pe");

    const elf = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]);
    expect(sniffBuffer({ head: elf }).detectedType).toBe("elf");

    const macho = new Uint8Array([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01]);
    expect(sniffBuffer({ head: macho }).detectedType).toBe("macho");

    const fatMacho = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x02]);
    expect(sniffBuffer({ head: fatMacho }).detectedType).toBe("macho");

    const javaClass = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x3d]);
    expect(sniffBuffer({ head: javaClass }).detectedType).toBe("unknown");

    const textMz = new TextEncoder().encode("MZ is an airline code in plain text.");
    expect(sniffBuffer({ head: textMz }).detectedType).toBe("text");
  });

  it("detects images, archives, and SQLite", () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    expect(sniffBuffer({ head: png }).detectedType).toBe("png");

    expect(sniffBuffer({ head: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]) }).detectedType).toBe("jpeg");
    expect(sniffBuffer({ head: new TextEncoder().encode("GIF89a1234567890") }).detectedType).toBe("gif");

    const webp = new Uint8Array(16);
    webp.set(new TextEncoder().encode("RIFF"), 0);
    webp.set(new TextEncoder().encode("WEBP"), 8);
    expect(sniffBuffer({ head: webp }).detectedType).toBe("webp");

    const bmp = new Uint8Array(32);
    bmp.set([0x42, 0x4d, 0x20, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], 0);
    expect(sniffBuffer({ head: bmp }).detectedType).toBe("bmp");

    expect(sniffBuffer({ head: new Uint8Array([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]) }).detectedType).toBe("tiff");
    expect(sniffBuffer({ head: new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03]) }).detectedType).toBe("gzip");

    const tar = new Uint8Array(512);
    tar.set(new TextEncoder().encode("ustar"), 257);
    expect(sniffBuffer({ head: tar }).detectedType).toBe("tar");

    expect(sniffBuffer({ head: new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, ...new Array(30).fill(0)]) }).detectedType).toBe("7z");
    expect(sniffBuffer({ head: new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0, 0, 0, 0, 0, 0]) }).detectedType).toBe("rar");
    expect(sniffBuffer({ head: new TextEncoder().encode("BZh91AY&SY12345") }).detectedType).toBe("bzip2");
    expect(sniffBuffer({ head: new Uint8Array([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00, 0, 0, 0, 0, 0, 0]) }).detectedType).toBe("xz");

    const sqlite = new Uint8Array(128);
    sqlite.set(new TextEncoder().encode("SQLite format 3\0"), 0);
    expect(sniffBuffer({ head: sqlite }).detectedType).toBe("sqlite");
  });

  it("detects structured text formats (json, html, xml, csv, tsv, markdown, plain text)", () => {
    const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
    expect(sniffBuffer({ head: enc('{"a": 1, "b": [2, 3]}') }).detectedType).toBe("json");
    expect(sniffBuffer({ head: enc("<!DOCTYPE html><html><body>502 Bad Gateway</body></html>") }).detectedType).toBe("html");
    expect(sniffBuffer({ head: enc('<?xml version="1.0"?><root><item/></root>') }).detectedType).toBe("xml");
    expect(sniffBuffer({ head: enc("name,amount,note\nAlice,100,\"hello, world\"\nBob,200,ok") }).detectedType).toBe("csv");
    expect(sniffBuffer({ head: enc("name\tamount\tdate\nAlice\t100\t2026-01-01") }).detectedType).toBe("tsv");
    expect(sniffBuffer({ head: enc("# Title\n\nSome paragraph text.") }).detectedType).toBe("markdown");
    expect(sniffBuffer({ head: enc("Just a plain sentence with no structure.") }).detectedType).toBe("text");
  });

  it("flags polyglot PDF+ZIP and PNG+ZIP payloads", () => {
    const pdfPrefix = new TextEncoder().encode("%PDF-1.7\n1 0 obj\nendobj\n");
    const zipSuffix = makeZipLocalEntries(["payload.txt"]);
    const polyglot = new Uint8Array(pdfPrefix.length + zipSuffix.length);
    polyglot.set(pdfPrefix, 0);
    polyglot.set(zipSuffix, pdfPrefix.length);

    const res = sniffBuffer({ head: polyglot, tail: polyglot });
    expect(res.detectedType).toBe("pdf");
    expect(res.reviewFlags).toContain("polyglot_suspected");
    expect(res.polyglotTypes).toContain("zip");
  });

  it("lets offset-0 rival magic win over a windowed %PDF- marker (FM-027)", () => {
    const png = new Uint8Array(48);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.set(new TextEncoder().encode("%PDF-1.7"), 16);
    const pngRes = sniffBuffer({ head: png, tail: png });
    expect(pngRes.detectedType).toBe("png");
    expect(pngRes.reviewFlags).toContain("polyglot_suspected");
    expect(pngRes.polyglotTypes).toContain("pdf");

    const jpeg = new Uint8Array(32);
    jpeg.set([0xff, 0xd8, 0xff, 0xe0], 0);
    jpeg.set(new TextEncoder().encode("%PDF-1.7"), 8);
    const jpegRes = sniffBuffer({ head: jpeg, tail: jpeg });
    expect(jpegRes.detectedType).toBe("jpeg");
    expect(jpegRes.reviewFlags).toContain("polyglot_suspected");

    const zipPdf = makeZipLocalEntries(["%PDF-1.7.txt"]);
    const zipRes = sniffBuffer({ head: zipPdf, tail: zipPdf });
    expect(zipRes.detectedType).toBe("zip");
    expect(zipRes.reviewFlags).toContain("polyglot_suspected");
    expect(zipRes.polyglotTypes).toContain("pdf");
  });
});

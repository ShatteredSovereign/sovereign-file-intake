import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { performance } from "node:perf_hooks";
import { inspectFile } from "../dist/index.js";

const SEED = 20261224;
const TOTAL_FILES = 2500;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeZip(entries) {
  const enc = new TextEncoder();
  const parts = [];
  for (const name of entries) {
    const nb = enc.encode(name);
    const h = new Uint8Array(30 + nb.length);
    h.set([0x50, 0x4b, 0x03, 0x04], 0);
    h[26] = nb.length & 0xff;
    h.set(nb, 30);
    parts.push(h);
  }
  const eocd = new Uint8Array(22);
  eocd.set([0x50, 0x4b, 0x05, 0x06], 0);
  parts.push(eocd);
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function makeOle2(entryName) {
  const buf = new Uint8Array(1024);
  buf.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  buf[30] = 9;
  buf[48] = 0;
  for (let i = 0; i < entryName.length; i++) {
    buf[512 + i * 2] = entryName.charCodeAt(i);
  }
  buf[512 + 64] = (entryName.length + 1) * 2;
  buf[512 + 66] = 2;
  return buf;
}

function makePe() {
  const buf = new Uint8Array(128);
  buf.set([0x4d, 0x5a, 0x90, 0x00], 0);
  buf[60] = 64;
  buf.set([0x50, 0x45, 0x00, 0x00], 64);
  return buf;
}

const enc = new TextEncoder();
const TEMPLATES = [
  { category: "genuine-pdf", ext: ".pdf", bytes: () => enc.encode("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF") },
  { category: "genuine-docx", ext: ".docx", bytes: () => makeZip(["[Content_Types].xml", "word/document.xml"]) },
  { category: "genuine-xlsx", ext: ".xlsx", bytes: () => makeZip(["[Content_Types].xml", "xl/workbook.xml"]) },
  { category: "genuine-xls", ext: ".xls", bytes: () => makeOle2("Workbook") },
  { category: "genuine-csv", ext: ".csv", bytes: () => enc.encode("id,account,amount\n1,Cash,1250.00\n2,Revenue,1250.00\n") },
  { category: "mismatch-pdf-as-docx", ext: ".docx", bytes: () => enc.encode("%PDF-1.7\n1 0 obj\n%%EOF") },
  { category: "mismatch-html-as-csv", ext: ".csv", bytes: () => enc.encode("<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>") },
  { category: "disguised-pe-as-pdf", ext: ".pdf", bytes: () => makePe() },
  { category: "disguised-elf-as-txt", ext: ".txt", bytes: () => new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 0, 0, 0]) },
  {
    category: "polyglot-pdf-zip",
    ext: ".pdf",
    bytes: () => {
      const a = enc.encode("%PDF-1.7\n1 0 obj\nendobj\n");
      const b = makeZip(["hidden.bin"]);
      const out = new Uint8Array(a.length + b.length);
      out.set(a, 0);
      out.set(b, a.length);
      return out;
    },
  },
  { category: "win1252-csv", ext: ".csv", bytes: () => new Uint8Array([0x69, 0x74, 0x65, 0x6d, 0x2c, 0x63, 0x6f, 0x73, 0x74, 0x0a, 0x63, 0x61, 0x66, 0xe9, 0x2c, 0x80, 0x39]) },
  { category: "truncated-ole2", ext: ".doc", bytes: () => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]) },
  { category: "hostile-redos-xml", ext: ".xml", bytes: () => enc.encode("<" + "x".repeat(4096) + ">") },
  { category: "random-binary-as-txt", ext: ".txt", bytes: () => new Uint8Array([0x00, 0x01, 0x02, 0xff, 0xfe, 0x00, 0x03, 0x04, 0x99, 0x88]) },
];

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

const rand = mulberry32(SEED);
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-bench-"));
const fileEntries = [];

try {
  for (let i = 0; i < TOTAL_FILES; i++) {
    const tpl = TEMPLATES[Math.floor(rand() * TEMPLATES.length)];
    const filePath = path.join(tmpDir, `sample-${String(i).padStart(4, "0")}-${tpl.category}${tpl.ext}`);
    await fs.writeFile(filePath, tpl.bytes());
    fileEntries.push({ filePath, category: tpl.category });
  }

  const latencies = [];
  let crashes = 0;
  let mismatches = 0;
  let rejected = 0;
  let polyglots = 0;
  let legacyEncodings = 0;
  let peakRssBytes = process.memoryUsage().rss;

  const tStart = performance.now();
  for (const entry of fileEntries) {
    const t0 = performance.now();
    try {
      const decision = await inspectFile(entry.filePath);
      if (decision.mismatch) mismatches++;
      if (decision.route === "reject") rejected++;
      if (decision.reviewFlags.includes("polyglot_suspected")) polyglots++;
      if (decision.reviewFlags.includes("legacy_encoding_fallback")) legacyEncodings++;
    } catch {
      crashes++;
    }
    latencies.push(performance.now() - t0);
    const rss = process.memoryUsage().rss;
    if (rss > peakRssBytes) peakRssBytes = rss;
  }
  const totalMs = performance.now() - tStart;
  latencies.sort((a, b) => a - b);

  const throughput = Math.round((TOTAL_FILES / totalMs) * 1000);
  const p50 = percentile(latencies, 50).toFixed(3);
  const p99 = percentile(latencies, 99).toFixed(3);
  const peakRssMiB = (peakRssBytes / (1024 * 1024)).toFixed(1);

  const report = `# Benchmark and Stress Report

Generated by running the reproducible seeded suite:

\`\`\`sh
npm run build && npm run benchmark
\`\`\`

## Corpus

- **Seed**: \`${SEED}\` (deterministic Mulberry32 PRNG)
- **Total files**: ${TOTAL_FILES.toLocaleString("en-US")} files across ${TEMPLATES.length} categories
- **Categories**: genuine PDF, DOCX, XLSX, legacy XLS, CSV, PDF renamed \`.docx\`, HTML 502 error page renamed \`.csv\`, PE executable renamed \`.pdf\`, ELF binary renamed \`.txt\`, PDF+ZIP polyglot, Windows-1252 CSV, truncated OLE2 header, ReDoS-shaped XML, and raw binary renamed \`.txt\`.

## Results (Node ${process.version}, ${process.platform}/${process.arch})

| Metric | Value |
| --- | --- |
| Files inspected | ${TOTAL_FILES.toLocaleString("en-US")} |
| Total wall time | ${totalMs.toFixed(1)} ms |
| Throughput | ${throughput.toLocaleString("en-US")} files/sec |
| p50 latency | ${p50} ms |
| p99 latency | ${p99} ms |
| Peak RSS | ${peakRssMiB} MiB |
| Unhandled crashes / throws | ${crashes} |

## Detections on Seeded Corpus

| Signal | Count |
| --- | --- |
| Extension mismatches caught | ${mismatches.toLocaleString("en-US")} |
| Disguised executables rejected | ${rejected.toLocaleString("en-US")} |
| Polyglots flagged | ${polyglots.toLocaleString("en-US")} |
| Windows-1252 legacy fallbacks flagged | ${legacyEncodings.toLocaleString("en-US")} |

## Known Limits

- Container inspection reads bounded 64 KiB head/tail slices (plus one 64 KiB OLE2 directory sector read if needed) so multi-GB files never exhaust memory. A ZIP archive with >512 entries whose OOXML markers appear only in the middle of the file outside both 64 KiB slices will classify as plain \`zip\`.
- Polyglot detection inspects head and tail slices for secondary container signatures (ZIP/PDF). Deeply nested polyglots buried in the middle of multi-megabyte payloads are out of scope for bounded header sniffing.
- Magic-byte inspection does not replace antivirus scanning or sandboxing for untrusted executables.
`;

  await fs.writeFile(path.resolve("docs/BENCHMARK.md"), report, "utf8");
  console.log(JSON.stringify({ totalFiles: TOTAL_FILES, totalMs: Number(totalMs.toFixed(1)), throughput, p50: Number(p50), p99: Number(p99), peakRssMiB: Number(peakRssMiB), crashes, mismatches, rejected, polyglots, legacyEncodings }));
} finally {
  await fs.rm(tmpDir, { recursive: true, force: true });
}

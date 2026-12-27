# sovereign-file-intake

[![CI](https://github.com/ShatteredSovereign/sovereign-file-intake/actions/workflows/ci.yml/badge.svg)](https://github.com/ShatteredSovereign/sovereign-file-intake/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/sovereign-file-intake)](https://www.npmjs.com/package/sovereign-file-intake)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 22.12](https://img.shields.io/badge/node-%3E%3D22.12.0-brightgreen.svg)](package.json)

Dependency-free file intake router for Node.js. Inspects magic bytes, ZIP/OOXML entries, OLE2 compound headers, polyglot markers, and text encodings using bounded 64 KiB slice reads before files reach downstream parsers.

![sovereign-file-intake terminal demo](docs/demo.gif)

## Why

Filename extensions lie. Clients rename PDFs to `.docx`, upload HTML 502 error pages as `.csv`, ship Windows-1252 exports that silently corrupt under naive UTF-8 decoding, and occasionally submit disguised executables or PDF+ZIP polyglots. `sovereign-file-intake` sits at the front door of an ingestion pipeline and produces a deterministic routing decision without loading multi-gigabyte files into memory.

## Features

- **Zero runtime dependencies** (`"dependencies": {}`), TypeScript ESM, Node >= 22.12.
- **Bounded reads**: Reads only 64 KiB head/tail slices (plus one 64 KiB OLE2 directory sector read when needed) so multi-GB files never OOM.
- **Format & container detection**:
  - Documents: PDF (`%PDF-`), OOXML (`docx`, `xlsx`, `pptx` via ZIP entry inspection), legacy OLE2 (`doc`, `xls`, `ppt`, generic `ole2` via UTF-16LE directory entry inspection).
  - Executables: PE (`MZ`), ELF (`\x7fELF`), Mach-O (32/64/fat), routed to `reject` and flagged `executable_disguised` when hidden under a non-executable extension.
  - Images & Archives & DBs: PNG, JPEG, GIF, WebP, BMP, TIFF, ZIP, EPUB, JAR, gzip, tar, 7z, rar, bzip2, xz, SQLite.
  - Structured text: JSON, HTML, XML, CSV, TSV, Markdown, plain text.
- **Safe text decoding**: Strict UTF-8, UTF-8/UTF-16/UTF-32 BOM handling, explicit flagged Windows-1252 fallback (`legacy_encoding_fallback`), and NUL/control-char detection (`null_bytes_in_text`, `binary_as_text`).
- **Adversarial checks**: Extension mismatch detection, PDF+ZIP / image+ZIP / ZIP+PDF polyglot flagging, truncated header detection, size-cap enforcement, hostile filename rejection, encoded path-traversal rejection, `--root` confinement, and `lstat` rejection of symlinks/directories/FIFOs. Directory intake walks never follow symlink entries.
- **CPA engagement intake**: Deterministic classification of W-2 / 1099 / K-1 / 1098 / bank / payroll / trial-balance / prior-year returns, missing-document checklists, TIN filename hygiene (`FM-003`), collision-safe auto-names, and structured routing manifests (`classify`, `gaps`, `route`).

## Install

`sovereign-file-intake` is on npm. Requires Node.js >= 22.12.0.

```sh
# Library
npm install sovereign-file-intake

# CLI, without installing
npx sovereign-file-intake inspect invoice.pdf report.docx
```

To build from source instead:

```sh
git clone https://github.com/ShatteredSovereign/sovereign-file-intake.git
cd sovereign-file-intake
npm ci
npm run build
```

Inside a checkout, run the command line as `node dist/bin.js <command>`.

## CLI Usage

```sh
# Inspect one or more files (human-readable)
sovereign-file-intake inspect invoice.pdf report.docx legacy.csv

# Machine-readable JSON with size cap, text decoding, and CI exit code 2 on mismatch/reject
sovereign-file-intake inspect ./uploads --json --max-bytes 10485760 --decode --fail-on-mismatch --root ./uploads

# Manual-only update check (zero background network calls)
sovereign-file-intake check-update --json

# Local changelog delta only (no registry call)
sovereign-file-intake check-update --offline --from 0.1.0

# First-launch What's New, then dismiss
sovereign-file-intake whats-new --state ./whats-new.json
sovereign-file-intake whats-new --dismiss --state ./whats-new.json

# Explicit opt-in self-update (global installs only; local/npx prints the exact upgrade command)
sovereign-file-intake update --dry-run
sovereign-file-intake update

# Generate a redacted pre-filled GitHub issue URL
sovereign-file-intake feedback --bug --title "Unexpected route" --summary "..."

# Classify a CPA engagement packet, list missing docs, and emit a routing manifest
sovereign-file-intake classify ./uploads/* --json
sovereign-file-intake gaps --engagement 1040_individual ./uploads/* --format markdown
sovereign-file-intake gaps --entity-type 1120-S ./uploads/* --format markdown
sovereign-file-intake route ./uploads/* --json

# Hardened loopback CPA intake UI (127.0.0.1 only)
sovereign-file-intake ui --port 0
sfi ui --no-open

# Offline SOV1 license activation (embedded production public key; no extra flags)
sovereign-file-intake license status
sovereign-file-intake license activate ./license.sov1
sovereign-file-intake license deactivate
```

## Library Usage

```ts
import { inspectFile, inspectBuffer, decodeText, readEntityProfile } from "sovereign-file-intake";

const decision = await inspectFile("./uploads/report.docx", {
  maxBytes: 25 * 1024 * 1024,
  decode: false,
});

// decision:
// {
//   path: "./uploads/report.docx",
//   name: "report.docx",
//   sizeBytes: 14288,
//   declaredExtension: ".docx",
//   detectedType: "pdf",
//   mimeType: "application/pdf",
//   route: "pdf",
//   recommendedTool: "sovereign-pdf-extract",
//   mismatch: true,
//   reviewFlags: ["extension_mismatch"]
// }

const profile = await readEntityProfile("./engagement/entity-profile.json");
// profile.schemaVersion === "sovereign.entity-profile.v1"
// profile.legalName is required; entityName remains a read alias
// profile.ein is optional and normalized to XX-XXXXXXX
```

## Loopback CPA Intake UI

`sfi ui` starts a local HTTP server bound strictly to `127.0.0.1`. The default `--port 0` asks the OS for an ephemeral port. `--no-open` skips the browser for headless runs. Each process mints a session token and a CSRF token. Opening `/?token=` with a matching token overwrites any stale `sfi_session` cookie and redirects to `/`. API calls require the session token; mutating requests also require the CSRF header plus loopback `Host`/`Origin` checks. `POST /api/shutdown` stops the server cleanly.

The UI loads shared `entity-profile.json`, scans a client folder with the same path confinement as the CLI, and accepts drag-and-drop or multi-file picker uploads into the active intake workspace. Uploaded files are classified immediately. The review table shows detected type, confidence, routed Sovereign Suite module, missing-document checklists, and TIN hygiene warnings, and the UI can write a client intake packet to a safe output directory. EIN/TIN values display as last-4 masks (`**-***1234`) and state account numbers display as `****` plus the last 4. Raw identifiers never appear in logs, API responses, packet exports, or the browser.

The License & Updates panel shows Community / Free or the activated tier, seats, and updates-until date. Paste a `SOV1` key and click Activate Offline. Verification uses the embedded Infinite Systems LLC public key unless `--public-key-file` or `SOVEREIGN_LICENSE_PUBLIC_KEY` is set. The panel never phones home.

## CPA Engagement Intake

`classify`, `gaps`, and `route` sit on top of magic-byte inspection. The classifier uses deterministic filename aliases, extension, bounded header/snippet cues, and CSV/JSON/Excel/PDF content signatures. It returns `docType`, `taxYear`, `confidence` (`0..1`), and `matchedSignals` so a CPA can audit the decision.

These heuristics cover clearly named files, CSV headers such as `date,description,amount,balance`, and uncompressed header text such as `Wage and Tax Statement` or `Form 1099-NEC`. They do **not** replace full PDF content extraction (`sovereign-pdf-extract` / `sovereign-pdf-to-xlsx`) or human CPA review. Image-only scans, ambiguous names (`1099.pdf`, `k1.pdf`), encrypted PDFs, and low-confidence results fail closed to `Unknown` / `Unclassified` or `manual-review`.

Built-in checklists: `1040` / `1040_individual`, `1120-S` / `1120s_scorp`, `1065` / `1065_partnership`, `1120` / `1120_ccorp`, `bookkeeping` / `small_business_bookkeeping`, `audit_review_compilation`. `--prior` or `--checklist` accepts a JSON array or `{ "received": [...] }` / `{ "required": [...] }` payload for prior-year carryforward. `--entity-type` is accepted as an alias of `--engagement`.

Filenames that embed SSNs, EINs, or ITINs emit hygiene reason `FM-003`. Outputs redact the identifier to `REDACTED` and never echo the raw 9-digit value.

## Sovereign Suite Routing

| Route | Detected Types | `recommendedTool` |
| --- | --- | --- |
| `pdf` | `pdf` | [`sovereign-pdf-extract`](https://github.com/ShatteredSovereign/sovereign-pdf-extract) |
| `ooxml` | `docx`, `xlsx`, `pptx` | [`sovereign-ooxml-text-extract`](https://github.com/ShatteredSovereign/sovereign-ooxml-text-extract) |
| `legacy-office` | `doc`, `xls`, `ppt`, `ole2` | `sovereign-legacy-office-extract` |
| `text` | `json`, `xml`, `html`, `csv`, `tsv`, `markdown`, `text` | `null` (use `decode: true` or `decodeText`) |
| `image` | `png`, `jpeg`, `gif`, `webp`, `bmp`, `tiff` | `null` |
| `archive` | `zip`, `epub`, `jar`, `gzip`, `tar`, `7z`, `rar`, `bzip2`, `xz` | `null` |
| `reject` | `pe`, `elf`, `macho`, symlinks, directories, unreadable files | `null` |
| `unknown` | `sqlite`, `empty`, unknown binary | `null` |

## Part of Infinite Systems

`sovereign-file-intake` is the file intake package in the Infinite Systems Sovereign Suite, built with Grok Build. Optional assisted document work is **BYOK-only**: you bring your own API key. This package does not run local inference. Routing and checks stay deterministic.

- [Infinite Systems home](https://infinitesystems.org)
- [Open-source packages](https://infinitesystems.org/open-source)
- [Live interactive browser sandboxes](https://infinitesystems.org/demo) (no signup required)
- [Scale x Module pricing](https://infinitesystems.org/pricing)

## Benchmark and Stress Suite

Reproduce locally with `npm run build && npm run benchmark`. Full report: [`docs/BENCHMARK.md`](docs/BENCHMARK.md).

- **Corpus**: 2,500 seeded files across 14 genuine and hostile categories (seed `20261224`).
- **Results**: 7,866 files/sec (317.8 ms total), 0.073 ms p50 latency, 1.270 ms p99 latency, 60.3 MiB peak RSS, 0 unhandled crashes or throws.

## Known Limits

- Bounded 64 KiB head/tail sniffing means a ZIP archive with >512 entries whose OOXML markers live exclusively in the middle of the archive outside both slices will classify as plain `zip`.
- Polyglot detection checks head and tail slices for secondary ZIP/PDF container signatures; deeply embedded middle-of-file polyglots are out of scope for bounded header sniffing.
- Magic-byte inspection is an intake routing and hygiene layer, not an antivirus engine or sandbox.
- CPA classification is a deterministic heuristic over filenames and bounded header cues. It is not a substitute for full PDF text extraction or professional review of the engagement packet.

## Feedback and Support

- Star or watch on GitHub: [ShatteredSovereign/sovereign-file-intake](https://github.com/ShatteredSovereign/sovereign-file-intake)
- Bugs and feature requests: [Open an issue](https://github.com/ShatteredSovereign/sovereign-file-intake/issues/new/choose) (or run `sovereign-file-intake feedback`)
- Security vulnerabilities: see [`SECURITY.md`](SECURITY.md)

## License

[MIT](LICENSE)

# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to Semantic Versioning.

## [Unreleased]

### Features

- Browser drag-and-drop and multi-file picker upload on the loopback UI, backed by CSRF-protected `POST /api/upload` into the active intake workspace, with immediate classification, checklist completeness, confidence, and Sovereign Suite module routing.
- Content-based CPA classification for CSV, JSON, Excel, and PDF snippets using bounded header and text signatures, plus broader filename aliases for bank, trial-balance, payroll, sales-tax, and information-return packets.
- Classified engagement files route to Sovereign Suite modules (`sovereign-accounting`, `sovereign-workpapers`, `sovereign-payroll`, `sovereign-tax-prep`, `sovereign-eforms`, `sovereign-sales-tax`, `sovereign-fixed-assets`) instead of `manual-review` with a null tool.
- Engagement and entity-type selection (`1040`, `1120-S`, `1065`, `1120`, `bookkeeping`) in CLI `--engagement` / `--entity-type` and the browser checklist dropdown, including a C-corporation `1120` checklist.


- Canonical `sovereign.entity-profile.v1` reader and additive writer with alias support, fiscal-year-start mapping, original `entityType` spelling preservation, and last-4 EIN/account masking.
- Offline Ed25519 `SOV1` licensing with Infinite Systems LLC's embedded production public key, zero-config `license status|activate|deactivate`, and a PII-free `license-activation.json` store.
- Loopback UI License & Updates panel with CSRF-protected `GET/POST/DELETE /api/license`. Verification stays on this computer and never phones home.
- Structured Keep a Changelog sections for `Features`, `Bug fixes`, and `Tax-law updates`.
- User-initiated `check-update` changelog comparison against the local `CHANGELOG.md` or a user-specified `--changelog` / `--manifest` file, with an aggregated multi-version delta. `--offline` skips the npm registry. No background phone-home, telemetry, or startup fetch.
- Dismissible first-launch `whats-new` / `--dismiss` state stored in a user-chosen or default config path. Vault, `.vault`, and secret directories are refused with a clear error and non-zero exit.
- Shared `entity-profile.json` reader (`readEntityProfile` / `parseEntityProfile`) for canonical `schemaVersion: "sovereign.entity-profile.v1"`, including `legalName`, optional identity fields, additive unknown-key preservation, and last-4 EIN/account masking.
- Hardened detached loopback UI (`sfi ui` / `sovereign-file-intake ui`) bound strictly to `127.0.0.1`, with ephemeral `--port 0`, `--no-open`, per-session auth tokens, CSRF protection, security headers, and authenticated `POST /api/shutdown`.
- Interactive CPA intake workflows in the browser: masked entity-profile load, folder scan and classification, missing-document checklist with TIN hygiene warnings, and client intake packet builder.

### Bug fixes

- Loopback UI `GET /?token=` now accepts a matching query token before a stale `sfi_session` cookie, overwrites the `HttpOnly; SameSite=Strict; Path=/` cookie, and `302`s to `/` so a restarted server is not locked behind `401 Unauthorized: session token required`.
- CSV Trial Balance files whose account names mention a bank (`Chase Business Checking`, `Wells Fargo Savings`) classify as Trial Balance from header columns, including when `credit` is the last header cell, so 1120-S checklists no longer mark Trial Balance missing.
- Opaque CSV names such as `upload_001.csv`, `doc2.csv`, and `export.csv` classify from structural headers for trial balance, payroll, 1099/vendor, sales tax, and bank statements.
- Routing manifests emit real `npx` commands for Sovereign Suite CLIs (`sa migrate import`, `sa intake`, `swp`/`spay`/`sst`/`sef`/`stax`/`sfa`, and extract tools) and no longer emit dead `--input` or `payroll intake` argv.
- Unknown CLI flags such as `--bogus` and `-Z`, and invalid subcommands, fail closed with a stderr usage error and exit code `2`.
- Realistic client files such as `chase-checking-jan-2026.csv` and `prior-year-tb-2025.csv` classify from content and no longer leave S-corp packets at 0% completeness on a default 1040 checklist.
- CSV and other classified non-PDF files no longer fall through to `manual-review` with `tool: null`.

### Tax-law updates

- No statutory rate or form-box changes in this package. CPA intake still classifies W-2, 1099, K-1, 1098, and prior-year 1040 / 1120-S / 1065 packets used in TY2025 and TY2026 engagements.

## [0.3.0] - 2026-12-27

- Clean Alpha release. Includes the Wave 1-3 fresh-buyer fixes: a stale session cookie no longer locks out a fresh ?token= UI link, and trial-balance CSV files are classified and routed correctly.

## [0.2.0] - 2026-12-24

### Features

- Zero-telemetry offline build-age hint on interactive stderr once a build is >90 days old (baked `TOOL_RELEASE_DATE`; silent in CI, pipes, `--json`, `--quiet`, and `NO_UPDATE_NOTIFIER`; zero network calls or state files).
- Explicit opt-in `update [--dry-run] [--json]` and `check-update --apply [--dry-run] [--json]` commands that detect global vs local/npx installs, upgrade global installs without a shell, and never modify project-local `node_modules` or source checkouts.
- Deterministic CPA engagement document classifier (`classify`) covering W-2, 1099 variants, Schedule K-1, 1098, bank statements, payroll registers, trial balances, fixed-asset schedules, and prior-year 1040/1120-S/1065 returns, with fail-closed `Unknown` / `Unclassified` fallbacks, tax-year detection, bounded confidence, and explainable `matchedSignals`.
- Built-in and prior-year missing-document checklists (`gaps`) with Markdown, JSON, and CSV client requests, including CSV formula-injection neutralization (`FM-016`).
- Deterministic routing manifests (`route`) with structured argv arrays for `sovereign-pdf-extract`, `sovereign-pdf-to-xlsx`, `sovereign-ooxml-text-extract`, and `sovereign-legacy-office-extract`, plus quarantine/manual-review for rejected, encrypted, or unknown files.
- PII/TIN filename hygiene (`FM-003`) that detects SSN/EIN/ITIN patterns and redacts them to `REDACTED` in auto-names, reports, and manifests.
- Collision-safe cross-platform auto-names that reject path traversal, illegal characters, and Windows reserved stems (`FM-008`, `FM-010`).
- CLI `--root <dir>` confinement for `inspect`, `classify`, `gaps`, and `route`, plus bounded directory intake walks that never follow symlink entries.

### Bug fixes

- CLI usage errors (unknown flags, missing flag values, invalid flag values, and unexpected trailing arguments) fail closed with exit code `2` and a clean `Error:` stderr line.
- CLI subcommand dispatch no longer reads `Object.prototype` keys (`constructor`, `toString`, `__proto__`), so hostile command names fail closed with a clean error instead of a stack trace (`FM-026`).
- Offset-0 magic signatures for ZIP, OLE2, images, and archives win over the 1024-byte `%PDF-` window scan, and rival PDF markers are flagged as polyglots (`FM-027`).
- `--max-bytes` rejects non-safe integers, and library `maxBytes` values that are `NaN`, `Infinity`, or negative fail closed with `size_cap_exceeded` (`FM-029`).
- Intermediate directory symlink escapes, symlink loops, encoded traversal (`%2e%2e` and double-encoded forms), and mixed `\` separators are rejected with `path_escape`.
- Hostile filenames (NUL/control characters, Windows reserved stems, trailing dots/spaces, colons, oversized names) fail closed with `suspicious_filename` and quarantine.
- `--root` confinement canonicalizes both the intake root and target with `realpath`, allows ancestor OS symlinks such as macOS `/var` -> `/private/var`, accepts native Windows paths, and compares Windows paths case-insensitively.

### Tax-law updates

- CPA classification catalogs cover information returns and prior-year 1040 / 1120-S / 1065 documents used for TY2025 and TY2026 engagement intake. This package does not compute tax.

## [0.1.1] - 2026-12-24

### Features

- Published through npm Trusted Publishing (GitHub Actions OIDC) with provenance.
- README now shows the npm version badge and npm/npx install commands.

### Bug fixes

- Normalized the `bin` path in `package.json` to `dist/bin.js` so `npm publish` no longer warns that the bin script name was auto-corrected.

## [0.1.0] - 2026-12-24

### Features

- Magic-byte and container sniffing (`src/sniff.ts`) for PDF, OOXML (DOCX/XLSX/PPTX), ZIP/EPUB/JAR, legacy OLE2 (DOC/XLS/PPT), images (PNG/JPEG/GIF/WebP/BMP/TIFF), archives (gzip/tar/7z/rar/bzip2/xz), executables (PE/ELF/Mach-O), SQLite, and structured text (JSON/XML/HTML/CSV/TSV/Markdown/plain text).
- Safe text decoding (`src/decode.ts`) with strict UTF-8, UTF-8/UTF-16/UTF-32 BOM handling, explicit flagged Windows-1252 fallback (`legacy_encoding_fallback`), and NUL/control-char detection.
- Intake router (`src/router.ts`) with bounded 64 KiB head/tail slice reads, symlink/non-regular file rejection via `lstat`, size caps, extension mismatch detection, polyglot detection, and routing to the Sovereign extraction suite.
- CLI (`sovereign-file-intake`) with `inspect`, manual-only `check-update`, and redacted `feedback` issue URL generation.
- Reproducible 2,500-file seeded benchmark and hostile stress suite (`scripts/benchmark.mjs` -> `docs/BENCHMARK.md`).

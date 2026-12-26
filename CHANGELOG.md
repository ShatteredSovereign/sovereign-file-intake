# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Deterministic CPA engagement document classifier (`classify`) covering W-2, 1099 variants, Schedule K-1, 1098, bank statements, payroll registers, trial balances, fixed-asset schedules, and prior-year 1040/1120-S/1065 returns, with fail-closed `Unknown` / `Unclassified` fallbacks, tax-year detection, bounded confidence, and explainable `matchedSignals`.
- Built-in and prior-year missing-document checklists (`gaps`) with Markdown, JSON, and CSV client requests, including CSV formula-injection neutralization (`FM-016`).
- Deterministic routing manifests (`route`) with structured argv arrays for `sovereign-pdf-extract`, `sovereign-pdf-to-xlsx`, `sovereign-ooxml-text-extract`, and `sovereign-legacy-office-extract`, plus quarantine/manual-review for rejected, encrypted, or unknown files.
- PII/TIN filename hygiene (`FM-003`) that detects SSN/EIN/ITIN patterns and redacts them to `REDACTED` in auto-names, reports, and manifests.
- Collision-safe cross-platform auto-names that reject path traversal, illegal characters, and Windows reserved stems (`FM-008`, `FM-010`).
- CLI `--root <dir>` confinement for `inspect`, `classify`, `gaps`, and `route`, plus bounded directory intake walks that never follow symlink entries.
- Built-binary regression tests for unknown flags, missing flag values, and trailing arguments after `--help` / `--version` / `help`.
- Dedicated hostile-input regressions for filenames, encoded traversal, symlink escapes/loops, and corrupt/truncated/empty/oversized files.

### Changed
- Replaced an em dash in the README.
- Added a Part of Infinite Systems section to the README.
- CLI usage errors (unknown flags, missing flag values, invalid flag values, and unexpected trailing arguments) now fail closed with exit code `2` and a clean `Error:` stderr line.
- CPA routing quarantines files flagged `suspicious_filename`, `path_escape`, `size_cap_exceeded`, or `truncated_header`.
- Display names in CPA manifests strip control characters, trailing dots/spaces, and colon ADS markers.

### Fixed
- CLI subcommand dispatch no longer reads `Object.prototype` keys (`constructor`, `toString`, `__proto__`), so hostile command names fail closed with a clean error instead of a stack trace (`FM-026`).
- Offset-0 magic signatures for ZIP, OLE2, images, and archives now win over the 1024-byte `%PDF-` window scan, and rival PDF markers are flagged as polyglots (`FM-027`).
- `--max-bytes` rejects non-safe integers, and library `maxBytes` values that are `NaN`, `Infinity`, or negative fail closed with `size_cap_exceeded` (`FM-029`).
- `--help --bogus`, `--version --nope`, and `<subcommand> --bogus` no longer succeed or exit `1`; they exit `2`.
- Intermediate directory symlink escapes, symlink loops, encoded traversal (`%2e%2e` and double-encoded forms), and mixed `\` separators are rejected with `path_escape`.
- Hostile filenames (NUL/control characters, Windows reserved stems, trailing dots/spaces, colons, oversized names) fail closed with `suspicious_filename` and quarantine.
- `--root` confinement now canonicalizes both the intake root and target with `realpath`, allows ancestor OS symlinks such as macOS `/var` -> `/private/var`, accepts native Windows paths, and compares Windows paths case-insensitively.

## [0.2.0] - 2026-12-24

### Added
- Zero-telemetry offline build-age hint on interactive stderr once a build is >90 days old (baked `TOOL_RELEASE_DATE`; silent in CI, pipes, `--json`, `--quiet`, and `NO_UPDATE_NOTIFIER`; zero network calls or state files).
- Explicit opt-in `update [--dry-run] [--json]` and `check-update --apply [--dry-run] [--json]` commands that detect global vs local/npx installs, upgrade global installs without a shell, and never modify project-local `node_modules` or source checkouts.

## [0.1.1] - 2026-12-24

### Changed
- Normalized the `bin` path in `package.json` to `dist/bin.js` so `npm publish` no longer warns that the bin script name was auto-corrected.
- Published through npm Trusted Publishing (GitHub Actions OIDC) with provenance.
- README now shows the npm version badge and npm/npx install commands.

## [0.1.0] - 2026-12-24

### Added
- Magic-byte and container sniffing (`src/sniff.ts`) for PDF, OOXML (DOCX/XLSX/PPTX), ZIP/EPUB/JAR, legacy OLE2 (DOC/XLS/PPT), images (PNG/JPEG/GIF/WebP/BMP/TIFF), archives (gzip/tar/7z/rar/bzip2/xz), executables (PE/ELF/Mach-O), SQLite, and structured text (JSON/XML/HTML/CSV/TSV/Markdown/plain text).
- Safe text decoding (`src/decode.ts`) with strict UTF-8, UTF-8/UTF-16/UTF-32 BOM handling, explicit flagged Windows-1252 fallback (`legacy_encoding_fallback`), and NUL/control-char detection.
- Intake router (`src/router.ts`) with bounded 64 KiB head/tail slice reads, symlink/non-regular file rejection via `lstat`, size caps, extension mismatch detection, polyglot detection, and routing to the Sovereign extraction suite.
- CLI (`sovereign-file-intake`) with `inspect`, manual-only `check-update`, and redacted `feedback` issue URL generation.
- Reproducible 2,500-file seeded benchmark and hostile stress suite (`scripts/benchmark.mjs` -> `docs/BENCHMARK.md`).

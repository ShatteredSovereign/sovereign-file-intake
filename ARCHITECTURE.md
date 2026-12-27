# Architecture

`sovereign-file-intake` is a zero-dependency file-intake classifier and router that identifies true file types from bounded byte slices without trusting extensions or loading full files into memory.

## Layer Rules

- **Library core (`src/index.ts`, `src/router.ts`, `src/sniff*.ts`, `src/decode.ts`, `src/format.ts`, `src/crossHints.ts`, `src/checkUpdate.ts`, `src/changelog*.ts`, `src/entityProfile*.ts`, `src/license*.ts`, `src/boundedFile.ts`, `src/feedback.ts`, `src/types.ts`, `src/pathGuard.ts`, `src/pathContain.ts`, `src/safePath.ts`, `src/intakeScan.ts`, `src/cpa*.ts`, `src/tinMask.ts`, `src/uiLoopback.ts`, `src/uiHttp.ts`, `src/uiGuard.ts`, `src/uiSafeDir.ts`, `src/uiProfile.ts`, `src/uiScan.ts`, `src/uiPacket*.ts`, `src/uiAssets.ts`, `src/uiLicense*.ts`, `src/uiRoutes.ts`, `src/uiServer.ts`, `src/uiOpen.ts`)**: Pure library modules. Never import `src/cli.ts` or call `process.exit()`.
- **CLI shell (`src/cli.ts`, `src/bin.ts`, `src/inspectCli.ts`, `src/cpaCli.ts`, `src/whatsNewCli.ts`, `src/uiCli.ts`, `src/licenseCli.ts`, `src/cliIo.ts`)**: Argument parsing, I/O wiring, exit-code translation, and executable entry point. Usage errors and invalid subcommands fail closed with exit code 2.

## Data Flow

1. **Bounded Read (`src/router.ts`)**: `inspectFile` / `inspectFiles` read only bounded head, tail, and optional OLE2 directory slices (plus optional bounded text decode).
2. **Binary & Container Sniffing (`src/sniff.ts`, `src/sniffContainers.ts`)**: Detects executables (PE/ELF/Mach-O), PDFs, ZIP-family containers (DOCX/XLSX/PPTX/EPUB/JAR/ZIP), OLE2 containers (DOC/XLS/PPT/OLE2), images, archives, SQLite, truncated headers, and polyglots.
3. **Text Decoding & Classification (`src/decode.ts`, `src/sniffText.ts`)**: Detects BOMs/UTF-8/UTF-16/Windows-1252 and classifies JSON, HTML, XML, TSV, CSV, Markdown, and plain text.
4. **Routing & Diagnostics (`src/router.ts`, `src/crossHints.ts`, `src/format.ts`)**: Combines detected type, claimed extension, and review flags into an `IntakeDecision` with recommended downstream Sovereign tool and neutral diagnostic cross-hints.
5. **CPA Engagement Intake (`src/cpaClassify.ts`, `src/cpaContent.ts`, `src/cpaCsvHeaders.ts`, `src/cpaChecklist.ts`, `src/cpaEngage.ts`, `src/cpaRoute.ts`, `src/cpaRouteArgv.ts`, `src/cpaRouteMap.ts`, `src/cpaPacket.ts`)**: Deterministic document-type classification from filenames and bounded CSV/JSON/Excel/PDF content, with CSV header rows taking precedence over body bank-name tokens. Missing-doc gap detection by entity type, TIN filename hygiene, and structured routing manifests emit live Sovereign Suite CLI commands. Filename and bounded header cues are heuristics; full PDF content extraction and human CPA review remain required for low-confidence or image-only files.
6. **Shared entity profile (`src/entityProfile*.ts`)**: Canonical `sovereign.entity-profile.v1` reader and additive writer with alias support, unknown-key preservation, vault/traversal/symlink refusal, and last-4 PII masking.
7. **Offline licensing (`src/license*.ts`)**: Ed25519 `SOV1` verification against the embedded production public key, PII-free activation store, and perpetual fallback after the update window.
8. **What's New (`src/changelog*.ts`, `src/whatsNewCli.ts`)**: User-initiated local changelog deltas and dismissible first-launch notes. No background phone-home.
9. **Loopback UI (`src/ui*.ts`, `src/tinMask.ts`)**: Hardened `127.0.0.1` CPA intake UI with per-session auth, CSRF, last-4 EIN/TIN masking, folder scan, drag-and-drop upload, checklist review, packet build, and a License & Updates panel.

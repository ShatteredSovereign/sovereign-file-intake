# Contributing

## Setup

```sh
npm ci
npm run verify
npm run smoke
```

`verify` runs TypeScript strict typechecking, ESLint (zero warnings), Vitest with coverage thresholds, and the production build.

## Module Layout

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Public library entry point. |
| `src/types.ts` | Public TypeScript contracts. |
| `src/sniff.ts` | Bounded magic-byte, container (ZIP/OOXML/OLE2), polyglot, and structured text sniffing. |
| `src/decode.ts` | Safe UTF-8/UTF-16/UTF-32 decoding, flagged Windows-1252 fallback, NUL & control-char checks. |
| `src/router.ts` | Symlink-safe bounded file inspection, extension mismatch detection, size caps, and Sovereign suite routing. |
| `src/crossHints.ts` | Neutral stderr diagnostic cross-hints on real mismatch error paths only. |
| `src/feedback.ts` | Secret/path redaction and pre-filled GitHub issue URL builder. |
| `src/checkUpdate.ts` | Manual-only npm registry update check. |
| `src/changelogParse.ts`, `src/changelogDelta.ts`, `src/changelogLoad.ts` | Keep a Changelog parser, multi-version delta, and local manifest loader. |
| `src/entityProfile*.ts` | Shared canonical `sovereign.entity-profile.v1` reader, additive writer, and PII masking. |
| `src/license*.ts`, `src/licenseCli.ts`, `src/boundedFile.ts` | Offline Ed25519 `SOV1` verification, activation store, bounded key reads, and `license` CLI. |
| `src/whatsNewCli.ts`, `src/whatsNewState.ts` | Dismissible What's New CLI and local state. |
| `src/format.ts` | Deterministic text and JSON formatters. |
| `src/cpaClassify.ts`, `src/cpaDocCatalog.ts`, `src/cpaContent.ts`, `src/cpaCsvHeaders.ts` | Deterministic CPA document-type classifier, catalog, and CSV header signatures. |
| `src/cpaChecklist.ts`, `src/cpaReports.ts` | Engagement checklists, gap detection, and Markdown/JSON/CSV missing-docs requests. |
| `src/cpaRoute.ts`, `src/cpaRouteArgv.ts`, `src/cpaPacket.ts` | Routing manifests, live downstream CLI argv, TIN filename hygiene, and packet orchestration. |
| `src/pathGuard.ts`, `src/pathContain.ts`, `src/intakeScan.ts` | Fail-closed path confinement, hostile filename checks, and bounded directory intake walks. |
| `src/ui*.ts`, `src/tinMask.ts` | Hardened loopback CPA intake UI, session/CSRF guards, and last-4 EIN/TIN masking. |
| `src/cli.ts`, `src/cliIo.ts`, `src/inspectCli.ts`, `src/cpaCli.ts`, `src/uiCli.ts`, `src/bin.ts` | Argument parsing, command dispatch, and executable entry point. |

## Standards

- Deep, cohesive modules with strict TypeScript (no `any`, explicit return types, `import type`).
- Zero runtime dependencies.
- Unit, integration, stress, and red-team tests for every feature and security boundary.

# Security Policy

## Reporting a Vulnerability

Please report security problems privately using GitHub's
[private vulnerability reporting](https://github.com/ShatteredSovereign/sovereign-file-intake/security/advisories/new)
for this repository. Please do not open a public issue or pull request for a vulnerability.

Include what is affected, a minimal reproduction, and expected impact. Do not include real credentials or private data.

## Scope

In scope: the code in this repository, including bounded slice reading, magic-byte/container sniffing, executable/polyglot flagging, safe text decoding, symlink/non-regular file rejection, intake-root confinement, hostile filename and encoded-traversal rejection, CPA classification and routing manifests, TIN filename redaction, last-4 EIN/TIN masking, CSV formula neutralization, redaction in `feedback`, and the loopback-only `ui` server (session token, CSRF, Host/Origin checks, and security headers).

Out of scope: limits already documented in `README.md` and `docs/BENCHMARK.md` as known gaps.

## Supported Versions

Only the latest commit on `main` is supported.

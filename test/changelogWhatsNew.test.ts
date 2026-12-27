import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { computeChangelogDelta, formatChangelogDelta } from "../src/changelogDelta.js";
import { readLocalChangelogMarkdown, readUserChangelogFile } from "../src/changelogLoad.js";
import { parseChangelogMarkdown, parseReleaseManifest } from "../src/changelogParse.js";
import { runCli } from "../src/cli.js";
import { classifyUnsafePath, hasVaultOrSecretSegment } from "../src/safePath.js";
import {
  isUnsafeStatePath,
  markVersionSeen,
  readLastSeenVersion,
  resolveWhatsNewStatePath,
  shouldShowWhatsNew,
} from "../src/whatsNewState.js";

const execFileAsync = promisify(execFile);
const BIN_PATH = path.resolve("dist/bin.js");
const tmpDirs: string[] = [];

const SAMPLE = `# Changelog

## [Unreleased]

### Features

- Hidden unreleased note

## [0.2.0] - 2026-12-20

### Features

- Added nested archive masking

### Bug fixes

- Fixed unknown-client export

### Tax-law updates

- Documented TY2026 floors

## [0.1.1] - 2026-12-10

### Features

- Added client rollover
`;

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-whats-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

async function runBin(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const result = await execFileAsync(process.execPath, [BIN_PATH, ...args]);
    return { code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (err) {
    const failed = err as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

describe("changelog delta and What's New", () => {
  it("parses Features, Bug fixes, and Tax-law updates and aggregates a multi-version delta", () => {
    const releases = parseChangelogMarkdown(SAMPLE);
    expect(releases[0]?.version).toBe("unreleased");
    const delta = computeChangelogDelta(SAMPLE, "0.1.0", "0.2.0");
    expect(delta.features).toEqual(["Added nested archive masking", "Added client rollover"]);
    expect(delta.bugFixes).toEqual(["Fixed unknown-client export"]);
    expect(delta.taxLawUpdates).toEqual(["Documented TY2026 floors"]);
    expect(computeChangelogDelta(SAMPLE, "bad", "0.2.0").features).toEqual([]);
    expect(parseChangelogMarkdown("")).toEqual([]);
    expect(parseReleaseManifest(null)).toEqual([]);
    const manifest = parseReleaseManifest({
      releases: [{ version: "0.4.0", features: ["Added manifest note"], bugFixes: [], taxLawUpdates: ["Tax-law note"] }],
    });
    expect(manifest[0]?.features[0]).toBe("Added manifest note");
    expect(formatChangelogDelta(delta, "text")).toContain("What's New");
    expect(formatChangelogDelta(delta, "markdown")).toContain("### Features");
    expect(formatChangelogDelta(delta, "json")).toContain("bugFixes");
    const unsectioned = parseChangelogMarkdown("## [0.5.0]\n\n- Added loose feature\n- Fixed loose bug\n- Tax-law loose update\n- Other change\n");
    expect(unsectioned[0]?.features[0]).toBe("Added loose feature");
    expect(unsectioned[0]?.bugFixes[0]).toBe("Fixed loose bug");
    expect(unsectioned[0]?.taxLawUpdates[0]).toBe("Tax-law loose update");
  });

  it("refuses vault paths and persists dismissible What's New state", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, "whats-new.json");
    expect(shouldShowWhatsNew(statePath, "0.2.0")).toBe(true);
    expect(markVersionSeen(statePath, "0.2.0")).toBe(true);
    expect(readLastSeenVersion(statePath)).toBe("0.2.0");
    expect(shouldShowWhatsNew(statePath, "0.2.0")).toBe(false);
    const vaultPath = path.join(dir, "vault", "whats-new.json");
    expect(isUnsafeStatePath(vaultPath)).toBe(true);
    expect(hasVaultOrSecretSegment("C:\\Users\\u\\.vault\\state.json")).toBe(true);
    expect(classifyUnsafePath("/tmp/../etc/passwd")).toBe("traversal");
    expect(readLastSeenVersion(vaultPath)).toBeNull();
    expect(markVersionSeen(vaultPath, "0.2.0")).toBe(false);
    expect(resolveWhatsNewStatePath({ SOVEREIGN_WHATS_NEW_STATE: statePath })).toBe(statePath);
    expect(resolveWhatsNewStatePath({ XDG_CONFIG_HOME: dir }, dir)).toContain("sovereign-file-intake");
    expect(resolveWhatsNewStatePath({}, dir)).toContain(".config");
    expect(shouldShowWhatsNew("", "0.2.0")).toBe(false);
    expect(shouldShowWhatsNew(statePath, "bad")).toBe(false);
    expect(markVersionSeen(statePath, "bad")).toBe(false);
    await fs.writeFile(statePath, "{", "utf8");
    expect(readLastSeenVersion(statePath)).toBeNull();
    expect(readUserChangelogFile(vaultPath).ok).toBe(false);
    expect(readLocalChangelogMarkdown(path.resolve("src/cli.ts"), process.cwd())?.includes("Keep a Changelog")).toBe(true);
  });

  it("runs whats-new, --dismiss, local check-update, and vault refusal on the built binary", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, "seen.json");
    const changelogPath = path.join(dir, "CHANGELOG.md");
    await fs.writeFile(changelogPath, SAMPLE);

    const first = await runBin(["whats-new", "--state", statePath, "--changelog", changelogPath, "--peek"]);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("What's New");

    const dismissed = await runBin(["whats-new", "--dismiss", "--state", statePath]);
    expect(dismissed.code).toBe(0);
    expect(dismissed.stdout).toContain("Dismissed What's New");

    const after = await runBin(["whats-new", "--state", statePath, "--changelog", changelogPath]);
    expect(after.code).toBe(0);
    expect(after.stdout).toContain("No unseen release notes.");

    const local = await runBin(["check-update", "--offline", "--changelog", changelogPath, "--from", "0.1.0", "--json"]);
    expect(local.code).toBe(0);
    const parsed = JSON.parse(local.stdout) as { changelogDelta: { features: string[]; bugFixes: string[]; taxLawUpdates: string[] } };
    expect(parsed.changelogDelta.features.length).toBeGreaterThan(0);
    expect(parsed.changelogDelta.taxLawUpdates).toContain("Documented TY2026 floors");

    const vault = await runBin(["whats-new", "--state", path.join(dir, ".vault", "seen.json")]);
    expect(vault.code).toBe(2);
    expect(vault.stderr).toContain("vault or secret");

    const secretDir = path.join(dir, "secrets");
    await fs.mkdir(secretDir);
    const escaped = path.join(dir, "state-link");
    await fs.symlink(secretDir, escaped, process.platform === "win32" ? "junction" : "dir");
    const escapedState = await runBin(["whats-new", "--dismiss", "--state", path.join(escaped, "seen.json")]);
    expect(escapedState.code).toBe(2);
    expect(escapedState.stderr).toContain("vault or secret");

    const traversal = await runBin(["check-update", "--offline", "--changelog", "../CHANGELOG.md"]);
    expect(traversal.code).toBe(2);
    expect(traversal.stderr.toLowerCase()).toContain("traversal");
  });

  it("rejects unknown whats-new flags with exit 2", async () => {
    const err: string[] = [];
    expect(await runCli(["whats-new", "--bogus"], {
      stdout: () => {}, stderr: (t) => err.push(t), isTTY: false, isCI: true,
    })).toBe(2);
    expect(err.join("\n")).toContain("Unknown option for whats-new");
    expect(await runCli(["whats-new", "-Z"], {
      stdout: () => {}, stderr: () => {}, isTTY: false, isCI: true,
    })).toBe(2);
  });

  it("covers whats-new and local check-update through runCli for source coverage", async () => {
    const dir = await makeTempDir();
    const statePath = path.join(dir, "seen.json");
    const changelogPath = path.join(dir, "CHANGELOG.md");
    const manifestPath = path.join(dir, "manifest.json");
    await fs.writeFile(changelogPath, SAMPLE);
    await fs.writeFile(manifestPath, JSON.stringify({
      releases: [{ version: "0.2.0", features: ["Manifest feature"], bugFixes: ["Manifest fix"], taxLawUpdates: ["Manifest tax"] }],
    }));

    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (t: string) => out.push(t),
      stderr: (t: string) => err.push(t),
      isTTY: false,
      isCI: true,
      scriptPath: path.resolve("src/cli.ts"),
      env: { SOVEREIGN_WHATS_NEW_STATE: statePath },
    };

    expect(await runCli(["whats-new", "--changelog", changelogPath], io)).toBe(0);
    expect(out.join("\n")).toContain("What's New");
    out.length = 0;
    expect(await runCli(["whats-new", "--json", "--all", "--changelog", changelogPath, "--state", statePath], io)).toBe(0);
    expect(JSON.parse(out.join("")) as { show: boolean }).toMatchObject({ show: true });
    out.length = 0;
    expect(await runCli(["whats-new", "--dismiss", "--json", "--state", statePath], io)).toBe(0);
    expect(JSON.parse(out.join("")) as { dismissed: boolean }).toMatchObject({ dismissed: true });
    out.length = 0;
    expect(await runCli(["whats-new", "--state", statePath, "--changelog", changelogPath], io)).toBe(0);
    expect(out.join("\n")).toContain("No unseen release notes.");
    expect(await runCli(["whats-new", "--state"], io)).toBe(2);
    expect(await runCli(["whats-new", "extra"], io)).toBe(2);
    expect(await runCli(["whats-new", "--changelog", path.join(dir, "missing.md")], io)).toBe(2);
    expect(await runCli(["whats-new", "--state", "../seen.json"], io)).toBe(2);
    const secretDir = path.join(dir, "secrets");
    await fs.mkdir(secretDir);
    const escaped = path.join(dir, "state-link");
    await fs.symlink(secretDir, escaped, process.platform === "win32" ? "junction" : "dir");
    expect(await runCli(["whats-new", "--dismiss", "--state", path.join(escaped, "seen.json")], io)).toBe(2);

    out.length = 0;
    expect(await runCli(["check-update", "--offline", "--from", "0.1.0"], io)).toBe(0);
    expect(out.join("\n")).toContain("Features");
    out.length = 0;
    expect(await runCli(["check-update", "--manifest", manifestPath, "--from", "0.1.0", "--json"], io)).toBe(0);
    const manifestJson = JSON.parse(out.join("")) as { changelogDelta: { features: string[] } };
    expect(manifestJson.changelogDelta.features).toContain("Manifest feature");
    expect(await runCli(["check-update", "--changelog"], io)).toBe(2);
    expect(await runCli(["check-update", "--offline", "--changelog", path.join(dir, "nope.md")], io)).toBe(2);
    expect(await runCli(["update", "--offline"], io)).toBe(2);

    expect(readLocalChangelogMarkdown(undefined, "")).toBeNull();
    expect(readLocalChangelogMarkdown("/no/such/pkg/cli.ts", "/no/such/cwd-for-changelog")).toBeNull();
    const link = path.join(dir, "linked.md");
    await fs.symlink(changelogPath, link);
    expect(readUserChangelogFile(link).ok).toBe(false);

    const jsonDelta = computeChangelogDelta(JSON.stringify({
      releases: [{ version: "0.2.0", added: ["Added via alias"], fixed: ["Fixed via alias"], taxLawUpdates: ["Tax alias"] }],
    }), "0.1.0", "0.2.0");
    expect(jsonDelta.features).toContain("Added via alias");
    expect(computeChangelogDelta("{not-json", "0.1.0", "0.2.0").features).toEqual([]);
    expect(computeChangelogDelta([{ version: "0.2.0", features: ["Array feature"] }], "0.1.0", "0.2.0").features).toEqual(["Array feature"]);
    expect(parseReleaseManifest([{ tag_name: "v0.2.0", features: ["Tagged"] }])[0]?.features[0]).toBe("Tagged");
    expect(parseChangelogMarkdown("## [0.2.0]\n\n### Security\n\n- Hardened intake\n")[0]?.changed[0]).toBe("Hardened intake");
    expect(formatChangelogDelta(computeChangelogDelta("", "0.1.0", "0.2.0"), "text")).toContain("No documented changes");
  });
});

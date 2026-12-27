import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { isMissingFlagValue, isOptionToken, rejectTrailingMetaArgs } from "../src/cliIo.js";

const execFileAsync = promisify(execFile);
const BIN_PATH = path.resolve("dist/bin.js");
const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-flags-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

function ioDummy(): { stdout: (text: string) => void; stderr: (text: string) => void; isTTY: boolean; isCI: boolean } {
  return { stdout: () => {}, stderr: () => {}, isTTY: false, isCI: true };
}

async function runBin(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const result = await execFileAsync(process.execPath, [BIN_PATH, ...args]);
    return { code: 0, stdout: result.stdout, stderr: result.stderr };
  } catch (err) {
    const failed = err as { code?: number; stdout?: string; stderr?: string };
    return { code: failed.code ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

describe("CLI unknown-flag fail-closed binary regressions", () => {
  it("accepts bare help and version entry points", async () => {
    for (const args of [[], ["--help"], ["-h"], ["help"], ["--version"], ["-v"]]) {
      const result = await runBin(args);
      expect(result.code).toBe(0);
      if (args[0] === "--version" || args[0] === "-v") expect(result.stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/);
      else expect(result.stdout).toContain("Usage:");
    }
  });

  it("rejects trailing unknown flags after help and version with exit 2", async () => {
    const cases: Array<readonly string[]> = [
      ["--help", "--bogus"],
      ["-h", "--nope"],
      ["help", "--bogus"],
      ["--version", "--nope"],
      ["-v", "--bogus"],
      ["--help", "inspect"],
      ["--version", "--help"],
    ];
    for (const args of cases) {
      const result = await runBin(args);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("Error:");
      expect(result.stderr).toContain("Unexpected argument after");
      expect(result.stdout).toBe("");
    }
  });

  it("rejects invalid subcommands and unknown short flags with exit 2", async () => {
    for (const args of [["not-a-command"], ["-Z"], ["--unknown=1"]]) {
      const result = await runBin(args);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("Error:");
      expect(result.stdout).toBe("");
    }
  });

  it("rejects unknown flags on every subcommand with exit 2", async () => {
    const dir = await makeTempDir();
    const sample = path.join(dir, "sample.txt");
    await fs.writeFile(sample, "hello");
    const cases: Array<readonly string[]> = [
      ["inspect", sample, "--bogus"],
      ["classify", sample, "--bogus"],
      ["gaps", "--engagement", "1040_individual", sample, "--bogus"],
      ["route", sample, "--bogus"],
      ["check-update", "--bogus"],
      ["whats-new", "--bogus"],
      ["update", "--nope"],
      ["feedback", "--bogus"],
      ["ui", "--bogus"],
      ["ui", "--no-open", "--nope"],
      ["--bogus"],
      ["-Z"],
      ["inspect", sample, "-Z"],
    ];
    for (const args of cases) {
      const result = await runBin(args);
      expect(result.code).toBe(2);
      expect(result.stderr.toLowerCase()).toContain("unknown option");
      expect(result.stderr).not.toMatch(/TypeError|at /);
    }
  });

  it("covers default help, feedback positionals, inspect --, and --root confinement", async () => {
    const out: string[] = [];
    expect(await runCli([], { stdout: (t) => out.push(t), stderr: () => {}, isTTY: false, isCI: true })).toBe(0);
    expect(out.join("\n")).toContain("Usage:");
    expect(await runCli(["--version"])).toBe(0);
    expect(isMissingFlagValue(undefined)).toBe(true);
    expect(isMissingFlagValue("-")).toBe(true);
    expect(isMissingFlagValue("--json")).toBe(true);
    expect(isMissingFlagValue("-1")).toBe(false);
    expect(isOptionToken("--json")).toBe(true);
    expect(isOptionToken("-")).toBe(false);
    expect(rejectTrailingMetaArgs("--help", [], ioDummy())).toBeNull();
    expect(rejectTrailingMetaArgs("--help", ["--bogus"], ioDummy())).toBe(2);
    const sparse: string[] = [];
    sparse.length = 1;
    expect(rejectTrailingMetaArgs("--help", sparse, ioDummy())).toBe(2);

    const err: string[] = [];
    const io = { stdout: () => {}, stderr: (t: string) => err.push(t), isTTY: false, isCI: true };
    expect(await runCli(["feedback", "--bug", "extra-positional"], io)).toBe(2);
    expect(err.join("\n")).toContain("Unexpected argument for feedback");
    expect(await runCli(["inspect", "--root"], io)).toBe(2);
    expect(err.join("\n")).toContain("--root requires a value.");
    expect(await runCli(["classify", "--", "missing-literal.pdf"], io)).toBe(0);

    const dir = await makeTempDir();
    const sample = path.join(dir, "notes.txt");
    await fs.writeFile(sample, "hello");
    const dashed = await runBin(["inspect", "--", sample, "--json"]);
    expect(dashed.code).toBe(0);
    expect(dashed.stdout).toContain("notes.txt");
    const unitOut: string[] = [];
    expect(await runCli(["inspect", "--", sample, "--json"], {
      stdout: (t) => unitOut.push(t), stderr: () => {}, isTTY: false, isCI: true,
    })).toBe(0);
    expect(unitOut.join("\n")).toContain("notes.txt");
    expect(await runCli(["inspect", sample, "--fail-on-mismatch"], {
      stdout: () => {}, stderr: () => {}, isTTY: false, isCI: true,
    })).toBe(0);
    expect(await runCli(["inspect", sample, "--root", dir, "--json"], {
      stdout: () => {}, stderr: () => {}, isTTY: false, isCI: true,
    })).toBe(0);

    const rooted = await runBin(["inspect", sample, "--root", dir, "--json"]);
    expect(rooted.code).toBe(0);
    const outside = await makeTempDir();
    const leaked = path.join(outside, "leak.txt");
    await fs.writeFile(leaked, "leak");
    const escaped = await runBin(["inspect", leaked, "--root", dir, "--json", "--fail-on-mismatch"]);
    expect(escaped.code).toBe(2);
    expect(escaped.stdout).toContain("path_escape");
  });

  it("rejects missing flag values on every value-taking option with exit 2", async () => {
    const dir = await makeTempDir();
    const sample = path.join(dir, "sample.txt");
    await fs.writeFile(sample, "hello");
    const cases: Array<{ args: readonly string[]; needle: string }> = [
      { args: ["inspect", sample, "--max-bytes"], needle: "--max-bytes requires a value." },
      { args: ["inspect", sample, "--root"], needle: "--root requires a value." },
      { args: ["inspect", sample, "--max-bytes", "--json"], needle: "--max-bytes requires a value." },
      { args: ["classify", sample, "--root"], needle: "--root requires a value." },
      { args: ["gaps", "--engagement"], needle: "--engagement requires a value." },
      { args: ["gaps", sample, "--format"], needle: "--format requires a value." },
      { args: ["gaps", sample, "--prior"], needle: "--prior requires a value." },
      { args: ["gaps", sample, "--checklist"], needle: "--checklist requires a value." },
      { args: ["route", sample, "--root"], needle: "--root requires a value." },
      { args: ["feedback", "--title"], needle: "--title requires a value." },
      { args: ["feedback", "--summary"], needle: "--summary requires a value." },
      { args: ["feedback", "--logs"], needle: "--logs requires a value." },
      { args: ["ui", "--port"], needle: "--port requires a value." },
    ];
    for (const item of cases) {
      const result = await runBin(item.args);
      expect(result.code).toBe(2);
      expect(result.stderr).toContain("Error:");
      expect(result.stderr).toContain(item.needle);
      expect(result.stdout).toBe("");
    }
  });
});

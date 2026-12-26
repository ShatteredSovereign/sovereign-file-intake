import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { checkUpdate, isNewerVersion } from "../src/checkUpdate.js";
import { runCli } from "../src/cli.js";
import { buildFeedbackUrl, redactText } from "../src/feedback.js";

const execFileAsync = promisify(execFile);
const BIN_PATH = path.resolve("dist/bin.js");
const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-cli-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

describe("feedback redaction & URL builder", () => {
  it("redacts passwords, AWS keys, CLI tokens, URL creds, bearer/gh/npm tokens, and local paths", () => {
    const dirty = [
      "password=supersecret123",
      ["AWS_SECRET_ACCESS_KEY", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"].join("="),
      "--token my-secret-tok",
      "https://alice:hunter2@internal.corp/upload",
      ["Authorization: Bear", "er eyJhbGciOiJIUzI1NiJ9.payload.sig"].join(""),
      ["ghp", "1234567890abcdefghij1234567890abcdef"].join("_"),
      ["npm", "1234567890abcdefghij1234567890abcdef"].join("_"),
      "/home/tyler/private/tax.pdf",
      "C:\\Users\\Sovereign\\Desktop\\secret.docx",
    ].join(" ");

    const clean = redactText(dirty);
    expect(clean).not.toContain("supersecret123");
    expect(clean).not.toContain("wJalrXUtnFEMI");
    expect(clean).not.toContain("my-secret-tok");
    expect(clean).not.toContain("hunter2");
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("ghp_1234567890");
    expect(clean).not.toContain("npm_1234567890");
    expect(clean).not.toContain("/home/tyler");
    expect(clean).not.toContain("Sovereign");
    expect(clean).toContain("/home/[USER]");
    expect(clean).toContain("C:\\Users\\[USER]");
  });

  it("builds GitHub issue URLs matching bug_report.yml and feature_request.yml templates", () => {
    const bugUrl = new URL(
      buildFeedbackUrl({
        type: "bug",
        title: "Crash on /home/alice/file.pdf",
        summary: "Failed with token=abc12345",
        logs: ["ghp", "1234567890abcdefghij1234567890abcdef"].join("_"),
      }),
    );
    expect(bugUrl.searchParams.get("template")).toBe("bug_report.yml");
    expect(bugUrl.searchParams.get("title")).toBe("Crash on /home/[USER]/file.pdf");
    expect(bugUrl.searchParams.get("what-happened")).toBe("Failed with token=[REDACTED]");
    expect(bugUrl.searchParams.get("logs")).toBe("[REDACTED_GH_TOKEN]");
    expect(bugUrl.searchParams.get("version")).toBeTruthy();

    const featUrl = new URL(buildFeedbackUrl({ type: "feature", title: "Add Zstd", summary: "Support zstd magic" }));
    expect(featUrl.searchParams.get("template")).toBe("feature_request.yml");
    expect(featUrl.searchParams.get("proposal")).toBe("Support zstd magic");
  });
});

describe("checkUpdate", () => {
  it("compares semver correctly and handles registry responses", async () => {
    expect(isNewerVersion("0.2.0", "0.1.0")).toBe(true);
    expect(isNewerVersion("0.1.0", "0.1.0")).toBe(false);
    expect(isNewerVersion("0.0.9", "0.1.0")).toBe(false);

    const upToDate = await checkUpdate({
      currentVersion: "0.1.0",
      fetchImpl: async () => new Response(JSON.stringify({ version: "0.1.0" }), { status: 200 }),
    });
    expect(upToDate.status).toBe("up-to-date");
    expect(upToDate.updateAvailable).toBe(false);

    const available = await checkUpdate({
      currentVersion: "0.1.0",
      fetchImpl: async () => new Response(JSON.stringify({ version: "0.2.0" }), { status: 200 }),
    });
    expect(available.status).toBe("update-available");
    expect(available.updateAvailable).toBe(true);

    const notPub = await checkUpdate({
      currentVersion: "0.1.0",
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    expect(notPub.status).toBe("not-published");

    const networkErr = await checkUpdate({
      currentVersion: "0.1.0",
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    expect(networkErr.status).toBe("error");
  });
});

describe("runCli & child-process verification", () => {
  it("shows Star + Feedback links only on interactive TTY non-CI help", async () => {
    const ttyOut: string[] = [];
    await runCli(["--help"], { stdout: (t) => ttyOut.push(t), stderr: () => {}, isTTY: true, isCI: false });
    expect(ttyOut.join("\n")).toContain("Star on GitHub:");
    expect(ttyOut.join("\n")).toContain("Send feedback:");

    const ciOut: string[] = [];
    await runCli(["--help"], { stdout: (t) => ciOut.push(t), stderr: () => {}, isTTY: true, isCI: true });
    expect(ciOut.join("\n")).not.toContain("Star on GitHub:");

    const pipeOut: string[] = [];
    await runCli(["--help"], { stdout: (t) => pipeOut.push(t), stderr: () => {}, isTTY: false, isCI: false });
    expect(pipeOut.join("\n")).not.toContain("Star on GitHub:");
  });

  it("emits diagnostic cross-hints ONLY on stderr for mismatched files, never on happy paths or --json", async () => {
    const dir = await makeTempDir();
    const okPdf = path.join(dir, "ok.pdf");
    const badDocx = path.join(dir, "actually-pdf.docx");
    await fs.writeFile(okPdf, "%PDF-1.7\n%%EOF");
    await fs.writeFile(badDocx, "%PDF-1.7\n%%EOF");

    const okErr: string[] = [];
    const okCode = await runCli(["inspect", okPdf], {
      stdout: () => {},
      stderr: (t) => okErr.push(t),
      isTTY: false,
      isCI: false,
    });
    expect(okCode).toBe(0);
    expect(okErr).toEqual([]);

    const badErr: string[] = [];
    const badOut: string[] = [];
    const badCode = await runCli(["inspect", badDocx, "--fail-on-mismatch"], {
      stdout: (t) => badOut.push(t),
      stderr: (t) => badErr.push(t),
      isTTY: false,
      isCI: false,
    });
    expect(badCode).toBe(2);
    expect(badErr.join("\n")).toContain("sovereign-pdf-extract");
    expect(badOut.join("\n")).not.toContain("Hint:");

    const jsonErr: string[] = [];
    const jsonOut: string[] = [];
    await runCli(["inspect", badDocx, "--json"], {
      stdout: (t) => jsonOut.push(t),
      stderr: (t) => jsonErr.push(t),
      isTTY: false,
      isCI: false,
    });
    expect(jsonErr).toEqual([]);
    const parsed = JSON.parse(jsonOut.join("\n")) as { detectedType: string; mismatch: boolean };
    expect(parsed.detectedType).toBe("pdf");
    expect(parsed.mismatch).toBe(true);
  });

  it("runs built bin.js in a child process for inspect, feedback, and check-update --json", async () => {
    const dir = await makeTempDir();
    const sample = path.join(dir, "sample.json");
    await fs.writeFile(sample, '{"ok": true}');

    const inspectRes = await execFileAsync(process.execPath, [BIN_PATH, "inspect", sample, "--json"]);
    const decision = JSON.parse(inspectRes.stdout) as { detectedType: string; route: string };
    expect(decision.detectedType).toBe("json");
    expect(decision.route).toBe("text");

    const fbRes = await execFileAsync(process.execPath, [
      BIN_PATH,
      "feedback",
      "--bug",
      "--title",
      "Test /home/tester/file.pdf",
      "--summary",
      "password=secret",
    ]);
    expect(fbRes.stdout).toContain("template=bug_report.yml");
    expect(fbRes.stdout).not.toContain("secret");
    expect(fbRes.stdout).not.toContain("/home/tester");

    const updRes = await execFileAsync(process.execPath, [BIN_PATH, "check-update", "--json"]).catch(
      (err: { stdout?: string }) => ({ stdout: err.stdout ?? "" }),
    );
    const updJson = JSON.parse(updRes.stdout) as { packageName: string; currentVersion: string };
    expect(updJson.packageName).toBe("sovereign-file-intake");
    expect(updJson.currentVersion).toBe("0.2.0");
  });
});

describe("CLI prototype-name filename hardening", () => {
  it("treats a file named 'constructor' as a path instead of an Object.prototype boolean flag", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["inspect", "constructor", "--json"], {
      stdout: (s) => out.push(s),
      stderr: (s) => err.push(s),
      isTTY: false,
      isCI: true,
    });
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join("\n")) as { path: string; reviewFlags: string[] };
    expect(parsed.path).toBe("constructor");
    expect(parsed.reviewFlags).toContain("unreadable_file");
  });

  it("rejects prototype-chain command names without leaking stack traces (FM-026)", async () => {
    const hostile = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];
    for (const command of hostile) {
      const result = await execFileAsync(process.execPath, [BIN_PATH, command]).then(
        () => ({ code: 0, stdout: "", stderr: "" }),
        (err: { code?: number; stdout?: string; stderr?: string }) => ({
          code: err.code ?? 1,
          stdout: err.stdout ?? "",
          stderr: err.stderr ?? "",
        }),
      );
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(`Unknown command "${command}"`);
      expect(result.stderr).not.toMatch(/TypeError|at runCli|Node.js v/);
      expect(result.stdout).toBe("");
    }
  });

  it("rejects non-safe --max-bytes values without inspecting files (FM-029)", async () => {
    const dir = await makeTempDir();
    const sample = path.join(dir, "sample.txt");
    await fs.writeFile(sample, "hello world");
    for (const raw of ["NaN", "-1", "Infinity", "abc", "9007199254740993"]) {
      const result = await execFileAsync(process.execPath, [BIN_PATH, "inspect", sample, "--max-bytes", raw]).then(
        () => ({ code: 0, stderr: "" }),
        (err: { code?: number; stderr?: string }) => ({ code: err.code ?? 1, stderr: err.stderr ?? "" }),
      );
      expect(result.code).toBe(1);
      expect(result.stderr).toContain("--max-bytes requires a non-negative integer.");
      expect(result.stderr).not.toMatch(/TypeError|at /);
    }
  });
});

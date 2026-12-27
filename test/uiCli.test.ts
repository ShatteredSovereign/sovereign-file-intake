import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { closeActiveUiServer, runUi } from "../src/uiCli.js";

const BIN_PATH = path.resolve("dist/bin.js");
const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-ui-cli-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await closeActiveUiServer();
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

function capture(): { out: string[]; err: string[]; io: { stdout: (t: string) => void; stderr: (t: string) => void; isTTY: boolean; isCI: boolean } } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t), isTTY: false, isCI: true },
  };
}

describe("sfi ui CLI", () => {
  it("documents the ui command and rejects unknown flags with exit 2", async () => {
    const help = capture();
    expect(await runCli(["--help"], help.io)).toBe(0);
    expect(help.out.join("\n")).toContain("ui [--port <n>] [--no-open]");
    const unknown = capture();
    expect(await runCli(["ui", "--bogus"], unknown.io)).toBe(2);
    expect(unknown.err.join("\n")).toContain("Unknown option");
    const missing = capture();
    expect(await runCli(["ui", "--port"], missing.io)).toBe(2);
    const badPort = capture();
    expect(await runCli(["ui", "--port", "nope", "--no-open"], badPort.io)).toBe(2);
    const extra = capture();
    expect(await runCli(["ui", "extra", "--no-open"], extra.io)).toBe(2);
  });

  it("starts on an ephemeral loopback port and shuts down through the API", async () => {
    const started = capture();
    let resolveReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const running = runUi(["--port", "0", "--no-open"], {
      ...started.io,
      stdout: (t) => {
        started.out.push(t);
        if (t.startsWith("Loopback:")) resolveReady();
      },
    });
    const startedOrExit = await Promise.race([
      ready.then(() => "ready" as const),
      running.then((code) => code),
    ]);
    expect(startedOrExit).toBe("ready");
    const url = loopbackFrom(started.out);
    const token = tokenFrom(started.out);
    const session = await fetch(new URL("/api/session", url), { headers: { "x-sfi-session": token } });
    expect(session.status).toBe(200);
    const csrf = ((await session.json()) as { csrfToken: string }).csrfToken;
    const shutdown = await fetch(new URL("/api/shutdown", url), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-sfi-session": token,
        "x-sfi-csrf": csrf,
        origin: new URL(url).origin,
      },
      body: "{}",
    });
    expect(shutdown.status).toBe(200);
    expect(await running).toBe(0);
  });

  it("spawns the built CLI with process.execPath and shuts down without leaked handles", async () => {
    await fs.access(BIN_PATH);
    const child = spawn(process.execPath, [BIN_PATH, "ui", "--port", "0", "--no-open"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      const started = await readUntil(child, /Open: (http:\/\/127\.0\.0\.1:\d+\/\?token=([0-9a-f]{64}))/);
      const url = started[1] ?? "";
      const token = started[2] ?? "";
      const origin = new URL(url).origin;
      const session = await fetch(`${origin}/api/session`, { headers: { "x-sfi-session": token } });
      expect(session.status).toBe(200);
      const csrf = ((await session.json()) as { csrfToken: string }).csrfToken;
      const shutdown = await fetch(`${origin}/api/shutdown`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-sfi-session": token,
          "x-sfi-csrf": csrf,
          origin,
        },
        body: "{}",
      });
      expect(shutdown.status).toBe(200);
      const code = await waitExit(child);
      expect(code).toBe(0);
    } finally {
      if (!child.killed) child.kill("SIGTERM");
    }
  });

  it("refuses a vault output path from the packet helper used by the UI", async () => {
    const { buildClientIntakePacket } = await import("../src/uiPacket.js");
    const dir = await makeTempDir();
    await fs.writeFile(path.join(dir, "notes.txt"), "hello");
    const packet = await buildClientIntakePacket({
      folder: dir,
      outputDir: path.join(dir, "vault", "out"),
      engagement: "1040_individual",
      profilePath: "",
    });
    expect(packet.ok).toBe(false);
  });
});

function loopbackFrom(lines: string[]): string {
  const match = /Loopback: (http:\/\/127\.0\.0\.1:\d+\/)/.exec(lines.join("\n"));
  if (match?.[1] === undefined) throw new Error("UI URL was not printed.");
  return match[1];
}

function tokenFrom(lines: string[]): string {
  const match = /token=([0-9a-f]{64})/.exec(lines.join("\n"));
  if (match?.[1] === undefined) throw new Error("Session token was not printed.");
  return match[1];
}

function readUntil(child: ReturnType<typeof spawn>, pattern: RegExp): Promise<RegExpExecArray> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const onData = (chunk: Buffer): void => {
      buf += chunk.toString("utf8");
      const match = pattern.exec(buf);
      if (match) resolve(match);
    };
    child.stdout?.on("data", onData);
    child.once("exit", (code) => {
      reject(new Error(`ui exited early: ${String(code)} ${buf}`));
    });
    child.once("error", reject);
  });
}

function waitExit(child: ReturnType<typeof spawn>): Promise<number> {
  return new Promise((resolve, reject) => {
    child.once("exit", (code) => {
      resolve(code ?? 1);
    });
    child.once("error", reject);
  });
}

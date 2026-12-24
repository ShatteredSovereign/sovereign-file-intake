import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkUpdate, isNewerVersion } from "../src/checkUpdate.js";
import { runCli } from "../src/cli.js";
import { formatDecisionText, formatUpdateResult } from "../src/format.js";
import { inspectBuffer, inspectFile } from "../src/router.js";
import { sniffBuffer } from "../src/sniff.js";

const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-extra-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

describe("extended CLI, format, checkUpdate, and edge-case coverage", () => {
  it("handles CLI --version, unknown command, inspect option errors, and feedback option errors", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (t: string) => out.push(t),
      stderr: (t: string) => err.push(t),
      isTTY: true,
      isCI: false,
    };

    expect(await runCli(["--version"], io)).toBe(0);
    expect(out.at(-1)).toBe("0.1.1");

    expect(await runCli(["bogus-cmd"], io)).toBe(1);
    expect(err.at(-1)).toContain("Unknown command");

    expect(await runCli(["inspect"], io)).toBe(1);
    expect(err.at(-1)).toContain("at least one file path");

    expect(await runCli(["inspect", "--max-bytes", "not-a-number", "a.txt"], io)).toBe(1);
    expect(err.at(-1)).toContain("--max-bytes requires");

    expect(await runCli(["inspect", "--unknown-flag", "a.txt"], io)).toBe(1);
    expect(err.at(-1)).toContain("Unknown option");

    expect(await runCli(["feedback", "--unknown-flag"], io)).toBe(1);
    expect(err.at(-1)).toContain("Unknown option for feedback");

    expect(await runCli(["feedback", "--title"], io)).toBe(1);
    expect(err.at(-1)).toContain("--title requires a value");

    expect(await runCli(["feedback", "--feature", "--title", "Add Zstd", "--summary", "Please add", "--logs", "none"], io)).toBe(0);
    expect(out.join("\n")).toContain("template=feature_request.yml");
    expect(out.join("\n")).toContain("Star on GitHub:");
  });

  it("formats KiB and MiB sizes, encodings, and update results", () => {
    const small = inspectBuffer(new Uint8Array(2048).fill(0x41), "notes.txt");
    expect(formatDecisionText(small)).toContain("KiB");
    expect(formatDecisionText(small)).toContain("encoding: utf-8");

    const large = inspectBuffer(new Uint8Array(1024 * 1024 + 100).fill(0x41), "big.txt");
    expect(formatDecisionText(large)).toContain("MiB");

    const msg = formatUpdateResult(
      {
        packageName: "sovereign-file-intake",
        currentVersion: "0.1.0",
        latestVersion: "0.1.0",
        updateAvailable: false,
        status: "up-to-date",
        message: "sovereign-file-intake is up to date (0.1.0).",
      },
      false,
    );
    expect(msg).toContain("up to date");
    expect(
      formatUpdateResult(
        {
          packageName: "sovereign-file-intake",
          currentVersion: "0.1.0",
          latestVersion: "0.2.0",
          updateAvailable: true,
          status: "update-available",
          message: "Update available",
        },
        true,
      ),
    ).toContain('"updateAvailable": true');
  });

  it("handles checkUpdate edge cases (HTTP 500, missing version, non-semver)", async () => {
    expect(isNewerVersion("1.0.0", "0.9.9")).toBe(true);
    expect(isNewerVersion("0.1.1", "0.1.0")).toBe(true);
    expect(isNewerVersion("invalid", "0.1.0")).toBe(true);
    expect(isNewerVersion("0.1.0", "invalid")).toBe(true);

    const err500 = await checkUpdate({
      fetchImpl: async () => new Response("Server Error", { status: 500 }),
    });
    expect(err500.status).toBe("error");
    expect(err500.message).toContain("HTTP 500");

    const badJson = await checkUpdate({
      fetchImpl: async () => new Response(JSON.stringify({ nope: 123 }), { status: 200 }),
    });
    expect(badJson.status).toBe("error");
    expect(badJson.message).toContain("valid version");
  });

  it("detects binary disguised as text, unknown custom extensions, and large files with tail/OLE2 dir slices", async () => {
    const randomBin = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xfe, 0xff, 0x88, 0x99, 0x00, 0x00]);
    const binAsTxt = inspectBuffer(randomBin, "payload.txt");
    expect(binAsTxt.detectedType).toBe("unknown");
    expect(binAsTxt.mismatch).toBe(true);
    expect(binAsTxt.reviewFlags).toContain("binary_as_text");

    const customExt = inspectBuffer(new TextEncoder().encode("plain text"), "notes.customext");
    expect(customExt.mismatch).toBe(false);

    // Large buffer > 65536 bytes with ZIP central directory in tail & PDF polyglot
    const pngHead = new Uint8Array(70000);
    pngHead.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    pngHead.set([0x50, 0x4b, 0x03, 0x04], 66000);
    pngHead.set([0x50, 0x4b, 0x05, 0x06], 69950);
    const polyPng = inspectBuffer(pngHead, "avatar.png");
    expect(polyPng.detectedType).toBe("png");
    expect(polyPng.reviewFlags).toContain("polyglot_suspected");

    // Large OLE2 file where directory sector is > 65536 bytes on disk
    const dir = await makeTempDir();
    const bigOlePath = path.join(dir, "legacy.doc");
    const bigOle = new Uint8Array(70144);
    bigOle.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    bigOle[30] = 9; // 512-byte sectors
    // firstDirSector = 128 -> offset = (128 + 1) * 512 = 66048 (> 65536)
    bigOle[48] = 128;
    const entryName = "WordDocument";
    for (let i = 0; i < entryName.length; i++) {
      bigOle[66048 + i * 2] = entryName.charCodeAt(i);
    }
    const byteLen = (entryName.length + 1) * 2;
    bigOle[66048 + 64] = byteLen;
    bigOle[66048 + 66] = 2;
    await fs.writeFile(bigOlePath, bigOle);

    const oleRes = await inspectFile(bigOlePath);
    expect(oleRes.detectedType).toBe("doc");
    expect(oleRes.route).toBe("legacy-office");
    expect(oleRes.mismatch).toBe(false);
  });

  it("handles partial JSON head, XML self-closing tags, truncated PNG/OLE2, and inspect CLI with --max-bytes and --decode", async () => {
    const partialJson = new TextEncoder().encode('[{"id": 1}, {"id": 2');
    expect(sniffBuffer({ head: partialJson, totalSize: 999999 }).detectedType).toBe("json");

    const selfClosingXml = new TextEncoder().encode('<config version="1"/>');
    expect(sniffBuffer({ head: selfClosingXml }).detectedType).toBe("xml");

    const truncPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(sniffBuffer({ head: truncPng }).reviewFlags).toContain("truncated_header");

    const truncOle = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]);
    expect(sniffBuffer({ head: truncOle }).reviewFlags).toContain("truncated_header");

    const dir = await makeTempDir();
    const txtPath = path.join(dir, "hello.txt");
    await fs.writeFile(txtPath, "hello world");
    const out: string[] = [];
    const code = await runCli(["inspect", txtPath, "--max-bytes", "1024", "--decode", "--json"], {
      stdout: (t) => out.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: false,
    });
    expect(code).toBe(0);
    const parsed = JSON.parse(out.join("\n")) as { text?: string };
    expect(parsed.text).toBe("hello world");
  });
});

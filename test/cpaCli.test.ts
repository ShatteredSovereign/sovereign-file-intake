import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";

const execFileAsync = promisify(execFile);
const BIN_PATH = path.resolve("dist/bin.js");
const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-cpa-cli-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

describe("CPA CLI commands", () => {
  it("documents classify, gaps, and route in help text", async () => {
    const out: string[] = [];
    await runCli(["--help"], { stdout: (t) => out.push(t), stderr: () => {}, isTTY: false, isCI: true });
    expect(out.join("\n")).toContain("classify <path...>");
    expect(out.join("\n")).toContain("gaps --engagement");
    expect(out.join("\n")).toContain("route <path...>");
  });

  it("classifies, gap-checks, and routes a small engagement packet", async () => {
    const dir = await makeTempDir();
    const w2 = path.join(dir, "2025_W-2.pdf");
    const bank = path.join(dir, "Bank_Statement.pdf");
    await fs.writeFile(w2, "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    await fs.writeFile(bank, "%PDF-1.7\nBank Statement\n%%EOF");

    const classifyOut: string[] = [];
    expect(await runCli(["classify", w2, bank, "--json"], {
      stdout: (t) => classifyOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    const classified = JSON.parse(classifyOut.join("\n")) as Array<{ classification: { docType: string } }>;
    expect(classified[0]?.classification.docType).toBe("W-2");
    expect(classified[1]?.classification.docType).toBe("Bank Statement");

    const gapsOut: string[] = [];
    expect(await runCli(["gaps", "--entity-type", "1040", w2, "--format", "csv"], {
      stdout: (t) => gapsOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    expect(gapsOut.join("\n")).toContain("missing,Prior-Year 1040");

    const routeOut: string[] = [];
    expect(await runCli(["route", w2, bank, "--json"], {
      stdout: (t) => routeOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    const manifest = JSON.parse(routeOut.join("\n")) as { files: Array<{ argv: string[]; command: string }> };
    expect(manifest.files[0]?.argv[0]).toBe("npx");
    expect(manifest.files[0]?.argv).toContain("sovereign-pdf-extract");
    expect(manifest.files[1]?.argv).toEqual(["npx", "sa", "intake", expect.any(String), "--as", "owner"]);
    expect(manifest.files[0]?.command).not.toContain("--input");
    expect(manifest.files[1]?.command).not.toContain("--input");
  });

  it("fails closed on missing paths, unknown engagement types, and bad formats", async () => {
    const err: string[] = [];
    const io = { stdout: () => {}, stderr: (t: string) => err.push(t), isTTY: false, isCI: true };
    expect(await runCli(["classify"], io)).toBe(2);
    expect(await runCli(["gaps", "--engagement", "nope", "missing.pdf"], io)).toBe(1);
    expect(await runCli(["gaps", "--format"], io)).toBe(2);
    expect(err.join("\n")).toContain("Error:");
  });

  it("covers text classify, markdown/json gaps, prior checklists, decode, and route output", async () => {
    const dir = await makeTempDir();
    const w2 = path.join(dir, "2025_W-2.pdf");
    const notes = path.join(dir, "notes.txt");
    const prior = path.join(dir, "prior.json");
    const checklist = path.join(dir, "checklist.json");
    await fs.writeFile(w2, "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    await fs.writeFile(notes, "plain notes");
    await fs.writeFile(prior, JSON.stringify({ received: ["W-2", "Prior-Year 1040"] }));
    await fs.writeFile(checklist, JSON.stringify(["W-2", "1098"]));

    const textOut: string[] = [];
    expect(await runCli(["classify", w2, notes, "--decode"], {
      stdout: (t) => textOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    expect(textOut.join("\n")).toContain("W-2");

    const mdOut: string[] = [];
    expect(await runCli(["gaps", "--engagement", "1040_individual", w2, "--format", "markdown"], {
      stdout: (t) => mdOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    expect(mdOut.join("\n")).toContain("Client Missing-Docs Request");

    const jsonOut: string[] = [];
    expect(await runCli(["gaps", "--prior", prior, w2, "--json"], {
      stdout: (t) => jsonOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    expect(jsonOut.join("\n")).toContain("Prior-Year 1040");

    const customOut: string[] = [];
    expect(await runCli(["gaps", "--checklist", checklist, w2, "--format", "json"], {
      stdout: (t) => customOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    expect(customOut.join("\n")).toContain("1098");

    const routeOut: string[] = [];
    expect(await runCli(["route", w2], {
      stdout: (t) => routeOut.push(t),
      stderr: () => {},
      isTTY: false,
      isCI: true,
    })).toBe(0);
    expect(routeOut.join("\n")).toContain("sovereign-tax-prep");
  });

  it("rejects unknown CPA flags, missing option values, and unreadable checklist files", async () => {
    const dir = await makeTempDir();
    const w2 = path.join(dir, "W-2.pdf");
    await fs.writeFile(w2, "%PDF-1.7\n%%EOF");
    const err: string[] = [];
    const io = { stdout: () => {}, stderr: (t: string) => err.push(t), isTTY: false, isCI: true };
    expect(await runCli(["classify", "--nope", w2], io)).toBe(2);
    expect(await runCli(["gaps", "--engagement"], io)).toBe(2);
    expect(await runCli(["gaps", "--checklist", path.join(dir, "missing.json"), w2], io)).toBe(1);
    expect(await runCli(["gaps", "--engagement", "1040_individual", w2, "--format", "xml"], io)).toBe(2);
    expect(await runCli(["route"], io)).toBe(2);
    expect(err.join("\n")).toContain("Error:");
  });

  it("runs classify through the built CLI binary", async () => {
    const dir = await makeTempDir();
    const sample = path.join(dir, "1099-NEC.pdf");
    await fs.writeFile(sample, "%PDF-1.7\nForm 1099-NEC\n%%EOF");
    const result = await execFileAsync(process.execPath, [BIN_PATH, "classify", sample, "--json"]);
    const parsed = JSON.parse(result.stdout) as Array<{ classification: { docType: string } }>;
    expect(parsed[0]?.classification.docType).toBe("1099-NEC");
  });
});

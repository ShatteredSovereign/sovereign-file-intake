import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { intakeCpaFile, intakeCpaFiles } from "../src/cpaPacket.js";
import { sanitizeCpaDisplayName } from "../src/cpaFileName.js";
import { neutralizeCsvCell, renderCpaGapCsv } from "../src/cpaReports.js";
import { computeCpaGapReport } from "../src/cpaChecklist.js";
import { classifyCpaDocument } from "../src/cpaClassify.js";
import { expandIntakePaths, MAX_SCAN_DEPTH } from "../src/intakeScan.js";
import { inspectBuffer, inspectFile } from "../src/router.js";
import {
  hasEncodedTraversal,
  isHostileFileName,
  MAX_INTAKE_NAME_CHARS,
  splitPathSegments,
} from "../src/pathGuard.js";
import { confineToRoot, isInsideRoot, normalizeIntakePath, walkIntakeComponents } from "../src/pathContain.js";

const execFileAsync = promisify(execFile);
const BIN_PATH = path.resolve("dist/bin.js");
const tmpDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-hostile-"));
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

describe("hostile filename handling", () => {
  it("flags NUL, control characters, reserved names, trailing dots, colons, and oversized names", async () => {
    expect(isHostileFileName("ok.pdf")).toBe(false);
    expect(isHostileFileName("bad\u0000.pdf")).toBe(true);
    expect(isHostileFileName("bad\n.pdf")).toBe(true);
    expect(isHostileFileName("CON.pdf")).toBe(true);
    expect(isHostileFileName("NUL")).toBe(true);
    expect(isHostileFileName("file.")).toBe(true);
    expect(isHostileFileName("file ")).toBe(true);
    expect(isHostileFileName("file:ads.pdf")).toBe(true);
    expect(isHostileFileName(`${"a".repeat(MAX_INTAKE_NAME_CHARS + 1)}.pdf`)).toBe(true);

    const nul = inspectBuffer(new TextEncoder().encode("hello"), "bad\u0000.txt");
    expect(nul.reviewFlags).toContain("suspicious_filename");
    const reserved = inspectBuffer(new TextEncoder().encode("%PDF-1.7\n%%EOF"), "CON.pdf");
    expect(reserved.reviewFlags).toContain("suspicious_filename");
  });

  it("sanitizes hostile display names and neutralizes CSV formula prefixes", () => {
    expect(sanitizeCpaDisplayName("ok.pdf")).toBe("ok.pdf");
    expect(sanitizeCpaDisplayName("..\\..\\CON.pdf")).not.toContain("..");
    expect(sanitizeCpaDisplayName("bad\u0000name.pdf").includes("\u0000")).toBe(false);
    expect(sanitizeCpaDisplayName("file:ads.pdf").includes(":")).toBe(false);
    for (const cell of ["=CMD()", "+1+1", "-2+3", "@SUM(A1)", "\t=1", "\r=1"]) {
      expect(neutralizeCsvCell(cell).startsWith("'")).toBe(true);
    }
    const report = computeCpaGapReport(
      [{ label: "=1+1.pdf", classification: classifyCpaDocument({ fileName: "notes.pdf" }) }],
      { engagementType: "1040_individual" },
    );
    expect(renderCpaGapCsv(report)).toContain("'=1+1.pdf");
  });
});

describe("path traversal and symlink confinement", () => {
  it("rejects encoded traversal sequences fail-closed", async () => {
    expect(hasEncodedTraversal("safe/file.pdf")).toBe(false);
    expect(hasEncodedTraversal("safe/%2e%2e/secret.pdf")).toBe(true);
    expect(hasEncodedTraversal("safe/%2e./secret.pdf")).toBe(true);
    expect(hasEncodedTraversal("safe/.%2e/secret.pdf")).toBe(true);
    expect(hasEncodedTraversal("safe/%252e%252e/secret.pdf")).toBe(true);
    expect(hasEncodedTraversal("safe/%zz/file.pdf")).toBe(false);
    const empty = await inspectFile("");
    expect(empty.route).toBe("reject");
    const tooLong = await inspectFile(`${"a".repeat(5000)}.pdf`);
    expect(tooLong.reviewFlags).toContain("path_escape");
    const decision = await inspectFile("safe/%2e%2e/secret.pdf");
    expect(decision.route).toBe("reject");
    expect(decision.reviewFlags).toContain("path_escape");
  });

  it("rejects file symlinks, directory symlink escapes, and symlink loops", async () => {
    const dir = await makeTempDir();
    const outside = await makeTempDir();
    const inside = path.join(dir, "inside.pdf");
    const secret = path.join(outside, "secret.pdf");
    await fs.writeFile(inside, "%PDF-1.7\n%%EOF");
    await fs.writeFile(secret, "%PDF-1.7\nsecret\n%%EOF");

    const fileLink = path.join(dir, "file-link.pdf");
    await fs.symlink(inside, fileLink);
    const fileLinkDecision = await inspectFile(fileLink, { intakeRoot: dir });
    expect(fileLinkDecision.route).toBe("reject");

    const dirLink = path.join(dir, "escape-dir");
    await fs.symlink(outside, dirLink);
    const escaped = await inspectFile(path.join(dirLink, "secret.pdf"), { intakeRoot: dir });
    expect(escaped.route).toBe("reject");
    expect(escaped.reviewFlags).toContain("path_escape");

    const loopA = path.join(dir, "loop-a");
    const loopB = path.join(dir, "loop-b");
    await fs.symlink(loopB, loopA);
    await fs.symlink(loopA, loopB);
    const looped = await inspectFile(path.join(loopA, "missing.pdf"), { intakeRoot: dir });
    expect(looped.route).toBe("reject");
    expect(["path_escape", "unreadable_file", "non_regular_file"]).toContain(looped.reviewFlags[0]);
  });

  it("rejects parent traversal that leaves --root and mixed separators that encode traversal", async () => {
    const dir = await makeTempDir();
    const outside = await makeTempDir();
    const inside = path.join(dir, "ok.txt");
    const leaked = path.join(outside, "leak.txt");
    await fs.writeFile(inside, "ok");
    await fs.writeFile(leaked, "leak");

    const traversal = await inspectFile(path.join(dir, "..", path.basename(outside), "leak.txt"), { intakeRoot: dir });
    expect(traversal.route).toBe("reject");
    expect(traversal.reviewFlags).toContain("path_escape");

    const mixed = await inspectFile(`${dir}\\..\\${path.basename(outside)}\\leak.txt`, { intakeRoot: dir });
    expect(mixed.route).toBe("reject");

    const ok = await inspectFile(inside, { intakeRoot: dir });
    expect(ok.route).toBe("text");
  });

  it("accepts files when intakeRoot or an ancestor directory is a symlink", async () => {
    const real = await makeTempDir();
    const holder = await makeTempDir();
    const alias = path.join(holder, "var-link");
    await fs.symlink(real, alias);
    const root = path.join(alias, "intake");
    await fs.mkdir(root);
    const sample = path.join(root, "ok.txt");
    await fs.writeFile(sample, "ok");

    const viaAncestor = await inspectFile(sample, { intakeRoot: root });
    expect(viaAncestor.route).toBe("text");
    expect(viaAncestor.reviewFlags).not.toContain("path_escape");

    const linkedRoot = path.join(holder, "root-link");
    await fs.symlink(root, linkedRoot);
    const viaLinkedRoot = await inspectFile(path.join(linkedRoot, "ok.txt"), { intakeRoot: linkedRoot });
    expect(viaLinkedRoot.route).toBe("text");
  });

  it("keeps native Windows separators legal while still catching traversal segments", async () => {
    expect(splitPathSegments("C:\\Users\\Temp\\intake\\file.txt")).toEqual(["C:", "Users", "Temp", "intake", "file.txt"]);
    expect(splitPathSegments("C:/Users/Temp/intake/file.txt")).toEqual(["C:", "Users", "Temp", "intake", "file.txt"]);
    expect(splitPathSegments("C:\\Users\\Temp\\intake\\..\\secret.txt")).toContain("..");
    expect(normalizeIntakePath("C:\\Users\\Temp\\intake\\file.txt", "win32")).toBe("C:\\Users\\Temp\\intake\\file.txt");
    expect(normalizeIntakePath("intake\\..\\secret.txt", "linux")).toBe("intake/../secret.txt");
    expect(isInsideRoot("/tmp/intake", "/tmp/intake/file.txt")).toBe(true);
    expect(isInsideRoot("/tmp/intake", "/tmp/outside/file.txt")).toBe(false);
    expect(isInsideRoot("C:\\Users\\Temp\\Intake", "C:\\Users\\Temp\\Intake\\file.txt", "win32")).toBe(true);
    expect(isInsideRoot("C:\\Users\\Temp\\Intake", "c:\\users\\temp\\intake\\file.txt", "win32")).toBe(true);
    expect(isInsideRoot("C:\\Users\\Temp\\Intake", "C:/Users/Temp/Intake/file.txt", "win32")).toBe(true);
    expect(isInsideRoot("C:\\Users\\Temp\\Intake", "C:\\Users\\Temp\\Other\\file.txt", "win32")).toBe(false);

    const dir = await makeTempDir();
    const outside = await makeTempDir();
    const inside = path.join(dir, "ok.txt");
    await fs.writeFile(inside, "ok");
    await fs.writeFile(path.join(outside, "leak.txt"), "leak");
    const native = await inspectFile(inside, { intakeRoot: dir });
    expect(native.route).toBe("text");

    const mixedHostile = `${dir}${path.sep}..${path.sep === "\\" ? "/" : "\\"}${path.basename(outside)}${path.sep}leak.txt`;
    const mixed = await inspectFile(mixedHostile, { intakeRoot: dir });
    expect(mixed.route).toBe("reject");
    expect(mixed.reviewFlags).toContain("path_escape");

    const relativeHostile = await inspectFile(`..${path.sep}${path.basename(outside)}${path.sep}leak.txt`, {
      intakeRoot: dir,
    });
    expect(relativeHostile.route).toBe("reject");
  });

  it("handles missing intake roots and missing files without throwing", async () => {
    const dir = await makeTempDir();
    const sample = path.join(dir, "ok.txt");
    await fs.writeFile(sample, "ok");
    const missingRoot = await inspectFile(sample, { intakeRoot: path.join(dir, "missing-root") });
    expect(missingRoot.route).toBe("reject");
    const missingFile = await confineToRoot(path.join(dir, "nope.txt"), dir);
    expect(missingFile.ok).toBe(true);
    const missingParent = await confineToRoot(path.join(dir, "no-dir", "nope.txt"), dir);
    expect(missingParent.ok).toBe(false);
    const walked = await walkIntakeComponents(sample, dir);
    expect(walked.ok).toBe(true);
  });

  it("does not walk directory symlink entries during packet intake", async () => {
    const dir = await makeTempDir();
    const outside = await makeTempDir();
    await fs.writeFile(path.join(dir, "W-2.pdf"), "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    await fs.writeFile(path.join(outside, "secret.pdf"), "%PDF-1.7\nsecret\n%%EOF");
    await fs.symlink(outside, path.join(dir, "linked-out"));
    const packet = await intakeCpaFiles([dir]);
    const names = packet.map((file) => file.sourceName);
    expect(names).toContain("W-2.pdf");
    expect(names.some((name) => name.includes("secret"))).toBe(false);
    const linked = packet.find((file) => file.sourceName === "linked-out");
    expect(linked?.route.action).toBe("quarantine");
  });

  it("walks nested directories and quarantines hostile names discovered in the tree", async () => {
    const dir = await makeTempDir();
    const nested = path.join(dir, "nested");
    await fs.mkdir(nested);
    await fs.writeFile(path.join(nested, "W-2.pdf"), "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    await fs.writeFile(path.join(nested, "CON.pdf"), "%PDF-1.7\n%%EOF");
    const packet = await intakeCpaFiles([dir]);
    expect(packet.some((file) => file.sourceName === "W-2.pdf")).toBe(true);
    const reserved = packet.find((file) => file.reviewFlags.includes("suspicious_filename"));
    expect(reserved?.route.action).toBe("quarantine");

    const cli = await runBin(["inspect", dir, "--json"]);
    expect(cli.code).toBe(0);
    expect(cli.stdout).toContain("W-2.pdf");
  });

  it("fails closed when a directory walk exceeds max depth or cannot be read", async () => {
    const dir = await makeTempDir();
    let current = dir;
    for (let i = 0; i <= MAX_SCAN_DEPTH + 1; i++) {
      current = path.join(current, `d${i}`);
      await fs.mkdir(current);
    }
    const deep = await expandIntakePaths([dir]);
    expect(deep.error).toContain("max depth");

    const locked = path.join(await makeTempDir(), "locked");
    await fs.mkdir(locked);
    await fs.chmod(locked, 0);
    const unread = await expandIntakePaths([locked]);
    await fs.chmod(locked, 0o700);
    if (unread.error !== undefined) expect(unread.error).toContain("Unable to read intake directory");
    else expect(unread.entries).toEqual([]);
  });
});

describe("corrupt, truncated, empty, masquerading, and oversized files", () => {
  it("handles zero-byte, truncated, corrupt, and binary-masquerading files without throwing", async () => {
    const dir = await makeTempDir();
    const empty = path.join(dir, "empty.pdf");
    const truncated = path.join(dir, "trunc.pdf");
    const corrupt = path.join(dir, "corrupt.pdf");
    const fakeText = path.join(dir, "notes.txt");
    await fs.writeFile(empty, "");
    await fs.writeFile(truncated, "%PDF");
    await fs.writeFile(corrupt, Buffer.from([0x00, 0xff, 0x13, 0x37, 0x00, 0x01]));
    await fs.writeFile(fakeText, Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe]));

    const emptyDecision = await inspectFile(empty);
    expect(emptyDecision.detectedType).toBe("empty");
    expect(emptyDecision.reviewFlags).toContain("empty_file");

    const truncDecision = await inspectFile(truncated);
    expect(truncDecision.reviewFlags).toContain("truncated_header");

    const corruptDecision = await inspectFile(corrupt);
    expect(corruptDecision.detectedType).toBe("unknown");

    const fakeDecision = await inspectFile(fakeText);
    expect(fakeDecision.reviewFlags).toContain("binary_as_text");

    const emptyPacket = await intakeCpaFile(empty);
    expect(["quarantine", "manual-review"]).toContain(emptyPacket.route.action);
    const truncPacket = await intakeCpaFile(truncated);
    expect(truncPacket.route.action).toBe("quarantine");
  });

  it("enforces bounded reads on oversized files and quarantines them in CPA routing", async () => {
    const dir = await makeTempDir();
    const huge = path.join(dir, "huge.txt");
    const handle = await fs.open(huge, "w");
    await handle.truncate(2 * 1024 * 1024);
    await handle.close();
    const decision = await inspectFile(huge, { maxBytes: 1024, decode: true });
    expect(decision.reviewFlags).toContain("size_cap_exceeded");
    expect(decision.text).toBeUndefined();
    expect(decision.sizeBytes).toBe(2 * 1024 * 1024);

    const packet = await intakeCpaFile(huge, { maxBytes: 1024 });
    expect(packet.route.action).toBe("quarantine");
  });

  it("CLI inspect of hostile names and traversal fails closed without crashing", async () => {
    const dir = await makeTempDir();
    const reserved = path.join(dir, "CON.pdf");
    await fs.writeFile(reserved, "%PDF-1.7\n%%EOF");
    const reservedRun = await runBin(["inspect", reserved, "--json", "--fail-on-mismatch"]);
    expect(reservedRun.code).toBe(2);
    expect(reservedRun.stdout).toContain("suspicious_filename");

    const encoded = await runBin(["inspect", path.join(dir, "%2e%2e", "secret.pdf"), "--json"]);
    expect(encoded.stdout).toContain("path_escape");
    expect(encoded.stderr).not.toMatch(/TypeError|ENOMEM|at runCli/);
  });
});

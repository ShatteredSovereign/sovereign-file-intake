import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { IncomingMessage, request } from "node:http";
import { Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { maskAccountNumber, maskTinValue } from "../src/tinMask.js";
import { closeActiveUiServer, runUi } from "../src/uiCli.js";
import { presentedSessionToken } from "../src/uiGuard.js";
import { readJsonBody } from "../src/uiHttp.js";
import { copyPacketFile } from "../src/uiPacketWrite.js";
import { buildClientIntakePacket } from "../src/uiPacket.js";
import { loadMaskedEntityProfile, maskEntityProfile } from "../src/uiProfile.js";
import { parseEntityProfile } from "../src/entityProfile.js";
import { confineUiPath, resolveSafeDirectory, resolveSafeOutputDir } from "../src/uiSafeDir.js";
import { scanClientFolder } from "../src/uiScan.js";
import { parseUiRequestUrl, startUiServer, type UiServerHandle } from "../src/uiServer.js";
import * as uiRoutes from "../src/uiRoutes.js";
import { tokensMatch } from "../src/uiGuard.js";

const tmpDirs: string[] = [];
const servers: UiServerHandle[] = [];

const PROFILE = {
  schemaVersion: "sovereign.entity-profile.v1",
  entityName: "Bayou Books LLC",
  ein: "12-3456789",
  entityType: "llc-partnership",
  taxYear: 2026,
  filingState: "LA",
  fiscalYearEnd: "12-31",
  accountingMethod: "cash",
};

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-ui-cov-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await closeActiveUiServer();
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.close();
  }
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

function auth(server: UiServerHandle, mutating = false): Record<string, string> {
  const headers: Record<string, string> = { "x-sfi-session": server.sessionToken };
  if (mutating) {
    headers["content-type"] = "application/json";
    headers["x-sfi-csrf"] = server.csrfToken;
    headers.origin = server.url.slice(0, -1);
  }
  return headers;
}

describe("UI coverage for fail-closed branches", () => {
  it("covers remaining mask, token, cookie, and URL helpers", () => {
    expect(maskTinValue("not-a-tin")).toBe("**-*******");
    expect(maskAccountNumber("LA-99887766")).toBe("****7766");
    expect(maskAccountNumber("AB")).toBe("****");
    expect(maskAccountNumber("WXYZ")).toBe("****WXYZ");
    expect(maskTinValue("123456789")).toBe("***-**-6789");
    expect(tokensMatch("a".repeat(64), "b".repeat(63) + "c")).toBe(false);
    expect(tokensMatch("g".repeat(10), "g".repeat(10))).toBe(false);
    const req = new IncomingMessage(new Socket());
    req.headers.cookie = "other=1; sfi_session=";
    expect(presentedSessionToken(req, new URL("http://127.0.0.1/?token="))).toBe("");
    const cookieMiss = new IncomingMessage(new Socket());
    cookieMiss.headers.cookie = "novalue; =x; other=1";
    expect(presentedSessionToken(cookieMiss, new URL("http://127.0.0.1/"))).toBeUndefined();
    expect(parseUiRequestUrl(undefined)?.pathname).toBe("/");
    expect(parseUiRequestUrl("http://[")).toBeNull();
    expect(maskEntityProfile(parseEntityProfile({ ...PROFILE, ein: null, entityType: "individual", entityName: "Alex" })).einMasked).toBeNull();
    expect(maskEntityProfile(parseEntityProfile({ ...PROFILE, ein: null, entityType: "individual", entityName: "Alex" })).legalName).toBe("Alex");
  });

  it("covers JSON body edge cases", async () => {
    const empty = new IncomingMessage(new Socket());
    const emptyPending = readJsonBody(empty);
    empty.emit("end");
    expect(await emptyPending).toEqual({ ok: true, data: {} });

    const huge = new IncomingMessage(new Socket());
    const hugePending = readJsonBody(huge);
    huge.emit("data", Buffer.alloc(70_000, 97));
    huge.emit("end");
    expect((await hugePending).ok).toBe(false);

    const errored = new IncomingMessage(new Socket());
    const errPending = readJsonBody(errored);
    errored.emit("error", new Error("boom"));
    expect((await errPending).ok).toBe(false);

    const twice = new IncomingMessage(new Socket());
    const twicePending = readJsonBody(twice);
    twice.emit("data", Buffer.alloc(70_000, 97));
    twice.emit("data", Buffer.from("{}"));
    twice.emit("end");
    expect((await twicePending).ok).toBe(false);
  });

  it("covers safe directory, profile, scan, and packet failures", async () => {
    const dir = await makeTempDir();
    expect((await resolveSafeDirectory("", "client folder")).ok).toBe(false);
    expect((await resolveSafeDirectory(path.join(dir, "missing"), "client folder")).ok).toBe(false);
    const filePath = path.join(dir, "notes.txt");
    await fs.writeFile(filePath, "hello");
    expect((await resolveSafeDirectory(filePath, "client folder")).ok).toBe(false);
    expect((await resolveSafeOutputDir("")).ok).toBe(false);
    expect((await resolveSafeOutputDir(filePath)).ok).toBe(false);
    const blocked = path.join(dir, "blocked-parent");
    await fs.writeFile(blocked, "not-a-dir");
    expect((await resolveSafeOutputDir(path.join(blocked, "out"))).ok).toBe(false);
    expect(await confineUiPath(filePath, dir)).toBe(true);
    expect(await confineUiPath("", dir)).toBe(false);
    expect(await confineUiPath(path.join(os.tmpdir(), "outside-sfi.txt"), dir)).toBe(false);

    expect((await loadMaskedEntityProfile("")).ok).toBe(false);
    await fs.writeFile(path.join(dir, "entity-profile.json"), JSON.stringify(PROFILE));
    const fromFile = await loadMaskedEntityProfile(path.join(dir, "entity-profile.json"));
    expect(fromFile.ok).toBe(true);
    await fs.writeFile(path.join(dir, "bad.json"), "{");
    expect((await loadMaskedEntityProfile(path.join(dir, "bad.json"))).ok).toBe(false);

    await fs.writeFile(path.join(dir, "W-2_12-3456789.pdf"), "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    const scan = await scanClientFolder(dir, "");
    expect(scan.ok).toBe(true);
    if (scan.ok) expect(scan.result.hygieneWarnings.length).toBeGreaterThan(0);
    expect((await scanClientFolder(path.join(dir, "missing-folder"), "1040_individual")).ok).toBe(false);
    const deepRoot = await makeTempDir();
    let deep = deepRoot;
    for (let i = 0; i < 34; i++) {
      deep = path.join(deep, `d${String(i)}`);
      await fs.mkdir(deep);
    }
    expect((await scanClientFolder(deepRoot, "1040_individual")).ok).toBe(false);

    const packet = await buildClientIntakePacket({
      folder: dir,
      outputDir: path.join(dir, "packet"),
      engagement: "nope",
      profilePath: "",
    });
    expect(packet.ok).toBe(false);
    const badOut = await buildClientIntakePacket({
      folder: dir,
      outputDir: filePath,
      engagement: "1040_individual",
      profilePath: "",
    });
    expect(badOut.ok).toBe(false);
    const packetDir = await makeTempDir();
    await fs.writeFile(path.join(packetDir, "2026_W-2.pdf"), "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    const collideOut = path.join(packetDir, "packet");
    await fs.mkdir(collideOut);
    await fs.writeFile(path.join(collideOut, "files"), "not-a-directory");
    expect((await buildClientIntakePacket({
      folder: packetDir,
      outputDir: collideOut,
      engagement: "1040_individual",
      profilePath: "",
    })).ok).toBe(false);

    const link = path.join(dir, "linked.pdf");
    await fs.symlink(filePath, link);
    await expect(copyPacketFile(link, dir, "copy.pdf")).rejects.toThrow(/non-regular/);
    const { writeAtomicText } = await import("../src/uiPacketWrite.js");
    await expect(writeAtomicText("", "x")).rejects.toThrow(/required/);
  });

  it("covers route failures, index.html, busy ports, and CLI open/close paths", async () => {
    const server = await startUiServer();
    servers.push(server);
    const index = await fetch(new URL(`/index.html?token=${server.sessionToken}`, server.url), { redirect: "manual" });
    expect(index.status).toBe(302);
    expect(index.headers.get("location")).toBe("/index.html");
    const badJson = await fetch(new URL("/api/profile", server.url), {
      method: "POST",
      headers: { ...auth(server, true), "content-type": "application/json" },
      body: "{",
    });
    expect(badJson.status).toBe(400);
    const badProfile = await fetch(new URL("/api/profile", server.url), {
      method: "POST",
      headers: auth(server, true),
      body: JSON.stringify({ path: "" }),
    });
    expect(badProfile.status).toBe(400);
    const badScan = await fetch(new URL("/api/scan", server.url), {
      method: "POST",
      headers: auth(server, true),
      body: JSON.stringify({ folder: "", engagement: "1040_individual" }),
    });
    expect(badScan.status).toBe(400);
    const badPacket = await fetch(new URL("/api/packet", server.url), {
      method: "POST",
      headers: auth(server, true),
      body: JSON.stringify({ folder: "", outputDir: "", engagement: "1040_individual" }),
    });
    expect(badPacket.status).toBe(400);
    const unknownPost = await fetch(new URL("/api/unknown", server.url), {
      method: "POST",
      headers: auth(server, true),
      body: "{}",
    });
    expect(unknownPost.status).toBe(404);
    const invalidUrl = await new Promise<number>((resolve, reject) => {
      const req = request({
        hostname: "127.0.0.1",
        port: server.port,
        path: "http://[",
        method: "GET",
        headers: { host: `127.0.0.1:${String(server.port)}`, "x-sfi-session": server.sessionToken },
      }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
    expect([400, 401, 403]).toContain(invalidUrl);

    const busyOut: string[] = [];
    const busyErr: string[] = [];
    const busy = await runUi(["--port", String(server.port), "--no-open"], {
      stdout: (t) => busyOut.push(t),
      stderr: (t) => busyErr.push(t),
      isTTY: false,
      isCI: true,
    });
    expect(busy).toBe(1);
    expect(busyErr.join("\n")).toContain("Error:");

    const started: string[] = [];
    let resolveReady: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const running = runUi(["--port", "0"], {
      stdout: (t) => {
        started.push(t);
        if (t.startsWith("Loopback:")) resolveReady();
      },
      stderr: () => undefined,
      isTTY: true,
      isCI: false,
    });
    const startedOrExit = await Promise.race([
      ready.then(() => "ready" as const),
      running.then((code) => code),
    ]);
    expect(startedOrExit).toBe("ready");
    expect(started.join("\n")).toContain("Loopback:");
    await closeActiveUiServer();
    expect(await running).toBe(0);
    await closeActiveUiServer();
  });

  it("returns 500 when a route handler rejects", async () => {
    const spy = vi.spyOn(uiRoutes, "dispatchUiRequest").mockRejectedValueOnce(new Error("boom"));
    const server = await startUiServer();
    servers.push(server);
    try {
      const res = await fetch(new URL(`/api/session?token=${server.sessionToken}`, server.url));
      expect(res.status).toBe(500);
    } finally {
      spy.mockRestore();
    }
  });
});

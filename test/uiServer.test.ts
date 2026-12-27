import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { request } from "node:http";
import { startUiServer, type UiServerHandle } from "../src/uiServer.js";
import { openUiBrowser } from "../src/uiOpen.js";
import { loadMaskedEntityProfile } from "../src/uiProfile.js";
import { scanClientFolder } from "../src/uiScan.js";
import { buildClientIntakePacket } from "../src/uiPacket.js";
import { resolveSafeDirectory, resolveSafeOutputDir } from "../src/uiSafeDir.js";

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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-ui-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.close();
  }
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
});

async function withServer(): Promise<UiServerHandle> {
  const server = await startUiServer({ port: 0, host: "127.0.0.1" });
  servers.push(server);
  expect(server.host).toBe("127.0.0.1");
  expect(server.url.startsWith("http://127.0.0.1:")).toBe(true);
  return server;
}

function authHeaders(server: UiServerHandle, mutating = false): Record<string, string> {
  const headers: Record<string, string> = {
    host: `127.0.0.1:${String(server.port)}`,
    "x-sfi-session": server.sessionToken,
  };
  if (mutating) {
    headers["content-type"] = "application/json";
    headers["x-sfi-csrf"] = server.csrfToken;
    headers.origin = `http://127.0.0.1:${String(server.port)}`;
  }
  return headers;
}

async function get(server: UiServerHandle, pathname: string): Promise<Response> {
  return fetch(new URL(pathname, server.url), { headers: authHeaders(server) });
}

async function post(server: UiServerHandle, pathname: string, body: unknown): Promise<Response> {
  return fetch(new URL(pathname, server.url), {
    method: "POST",
    headers: authHeaders(server, true),
    body: JSON.stringify(body),
  });
}

function rawGet(server: UiServerHandle, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: "127.0.0.1",
      port: server.port,
      path: "/api/session",
      method: "GET",
      headers,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      res.on("end", () => {
        resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("hardened loopback UI server", () => {
  it("binds 127.0.0.1, requires a session token, and serves self-contained assets", async () => {
    const server = await withServer();
    const denied = await fetch(new URL("/", server.url));
    expect(denied.status).toBe(401);
    const boot = await fetch(new URL(`/?token=${server.sessionToken}`, server.url), { redirect: "manual" });
    expect(boot.status).toBe(302);
    expect(boot.headers.get("location")).toBe("/");
    const cookie = (boot.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const home = await fetch(new URL("/", server.url), { headers: { cookie } });
    expect(home.status).toBe(200);
    expect(home.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(home.headers.get("x-content-type-options")).toBe("nosniff");
    expect(home.headers.get("x-frame-options")).toBe("DENY");
    expect(home.headers.get("referrer-policy")).toBe("no-referrer");
    expect(home.headers.get("cache-control")).toBe("no-store");
    const html = await home.text();
    expect(html).toContain("Sovereign File Intake");
    expect(html).toContain("dropzone");
    expect(html).toContain("id=\"file-picker\"");
    expect(html).toContain("BYOK-only");
    expect(html).toContain("Grok Build");
    expect(html).not.toContain("Local AI");
    expect(html).not.toContain("cdn.");
    const css = await get(server, "/app.css");
    const js = await get(server, "/app.js");
    const favicon = await get(server, "/favicon.ico");
    expect(css.status).toBe(200);
    expect(js.status).toBe(200);
    expect(favicon.status).toBe(200);
    expect(await js.text()).not.toContain("https://");
    const session = await (await get(server, "/api/session")).json() as { csrfToken: string };
    expect(session.csrfToken).toBe(server.csrfToken);
  });

  it("blocks hostile Host headers, missing CSRF, and unknown routes", async () => {
    const server = await withServer();
    const badHost = await rawGet(server, { host: "evil.example", "x-sfi-session": server.sessionToken });
    expect(badHost.status).toBe(403);
    const noCsrf = await fetch(new URL("/api/scan", server.url), {
      method: "POST",
      headers: { ...authHeaders(server), "content-type": "application/json" },
      body: JSON.stringify({ folder: "." }),
    });
    expect(noCsrf.status).toBe(403);
    const missing = await get(server, "/nope");
    expect(missing.status).toBe(404);
    const put = await fetch(new URL("/api/session", server.url), { method: "PUT", headers: authHeaders(server, true) });
    expect(put.status).toBe(405);
  });

  it("loads a masked entity profile, scans a folder, and builds a packet", async () => {
    const server = await withServer();
    const dir = await makeTempDir();
    const profilePath = path.join(dir, "entity-profile.json");
    await fs.writeFile(profilePath, JSON.stringify(PROFILE));
    await fs.writeFile(path.join(dir, "2026_W-2.pdf"), "%PDF-1.7\nWage and Tax Statement\n%%EOF");
    await fs.writeFile(path.join(dir, "Bank_Statement.pdf"), "%PDF-1.7\nBank Statement\n%%EOF");

    const profileRes = await post(server, "/api/profile", { path: profilePath });
    const profileBody = await profileRes.json() as { profile: { einMasked: string; legalName: string } };
    expect(profileRes.status).toBe(200);
    expect(profileBody.profile.einMasked).toBe("**-***6789");
    expect(JSON.stringify(profileBody)).not.toContain("12-3456789");
    expect(JSON.stringify(profileBody)).not.toContain("123456789");

    const scanRes = await post(server, "/api/scan", { folder: dir, engagement: "1040_individual" });
    const scanBody = await scanRes.json() as { files: Array<{ docType: string }>; gaps: { missing: string[] } };
    expect(scanRes.status).toBe(200);
    expect(scanBody.files.some((file) => file.docType === "W-2")).toBe(true);
    expect(scanBody.gaps.missing.length).toBeGreaterThan(0);

    const outDir = path.join(dir, "packet-out");
    const packetRes = await post(server, "/api/packet", {
      folder: dir,
      outputDir: outDir,
      engagement: "1040_individual",
      profilePath,
    });
    const packetBody = await packetRes.json() as { fileCount: number; outputDir: string };
    expect(packetRes.status).toBe(200);
    expect(packetBody.fileCount).toBeGreaterThan(0);
    const written = await fs.readFile(path.join(outDir, "intake-packet.json"), "utf8");
    expect(written).toContain("**-***6789");
    expect(written).not.toContain("12-3456789");
    expect(await fs.readFile(path.join(outDir, "gaps.md"), "utf8")).toContain("Missing");
  });

  it("shuts down cleanly through POST /api/shutdown", async () => {
    const server = await startUiServer({ port: 0 });
    servers.push(server);
    const stopped = post(server, "/api/shutdown", {});
    await server.closed;
    await expect(stopped).resolves.toMatchObject({ status: 200 });
    await server.close();
  });
});

describe("UI path and workflow helpers", () => {
  it("refuses traversal, vault paths, and symlink folders", async () => {
    expect((await resolveSafeDirectory("../outside", "client folder")).ok).toBe(false);
    expect((await resolveSafeDirectory("/tmp/vault/client", "client folder")).ok).toBe(false);
    const dir = await makeTempDir();
    const link = path.join(dir, "linked");
    await fs.symlink(dir, link, process.platform === "win32" ? "junction" : "dir");
    expect((await resolveSafeDirectory(link, "client folder")).ok).toBe(false);
    const out = await resolveSafeOutputDir(path.join(dir, "out"));
    expect(out.ok).toBe(true);
    expect((await resolveSafeOutputDir(path.join(dir, "secrets", "out"))).ok).toBe(false);
  });

  it("masks profiles and refuses unknown engagements", async () => {
    const dir = await makeTempDir();
    const profilePath = path.join(dir, "entity-profile.json");
    await fs.writeFile(profilePath, JSON.stringify(PROFILE));
    const loaded = await loadMaskedEntityProfile(dir);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(loaded.profile.einMasked).toBe("**-***6789");
    const missing = await loadMaskedEntityProfile(path.join(dir, "missing.json"));
    expect(missing.ok).toBe(false);
    await fs.writeFile(path.join(dir, "notes.txt"), "hello");
    const scan = await scanClientFolder(dir, "not-a-real-engagement");
    expect(scan.ok).toBe(false);
    const packet = await buildClientIntakePacket({
      folder: path.join(dir, "vault"),
      outputDir: path.join(dir, "out"),
      engagement: "1040_individual",
      profilePath: "",
    });
    expect(packet.ok).toBe(false);
  });

  it("opens only loopback URLs and treats opener failure as non-fatal", async () => {
    expect(await openUiBrowser("http://example.com/")).toBe(false);
    const fake = { cmd: process.execPath, args: ["-e", ""] };
    expect(await openUiBrowser("http://127.0.0.1:9/", { platform: "linux", skipLaunch: true })).toBe(true);
    expect(await openUiBrowser("http://127.0.0.1:9/", { platform: "darwin", skipLaunch: true })).toBe(true);
    expect(await openUiBrowser("http://127.0.0.1:9/", { platform: "win32", skipLaunch: true })).toBe(true);
    expect(await openUiBrowser("http://127.0.0.1:9/", { opener: fake })).toBe(true);
    expect(await openUiBrowser("http://127.0.0.1:9/", { opener: { cmd: "sfi-missing-opener", args: [] } })).toBe(false);
  });
});

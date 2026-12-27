import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startUiServer, type UiServerHandle } from "../src/uiServer.js";

const tmpDirs: string[] = [];
const servers: UiServerHandle[] = [];
const STALE_TOKEN = "0".repeat(64);

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-session-"));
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
  return server;
}

function cookiePair(setCookie: string | null): string {
  return (setCookie ?? "").split(";")[0] ?? "";
}

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

describe("loopback UI session bootstrap", () => {
  it("replaces a stale cookie when GET /?token= matches, then serves HTML", async () => {
    const server = await withServer();
    const boot = await fetch(new URL(`/?token=${server.sessionToken}`, server.url), {
      redirect: "manual",
      headers: { cookie: `sfi_session=${STALE_TOKEN}` },
    });
    expect(boot.status).toBe(302);
    expect(boot.headers.get("location")).toBe("/");
    const setCookie = boot.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`sfi_session=${server.sessionToken}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Path=/");
    const home = await fetch(new URL("/", server.url), { headers: { cookie: cookiePair(setCookie) } });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("Sovereign File Intake");
  });

  it("rejects a stale cookie without ?token= and rejects a wrong query token", async () => {
    const server = await withServer();
    const stale = await fetch(new URL("/", server.url), {
      headers: { cookie: `sfi_session=${STALE_TOKEN}` },
    });
    expect(stale.status).toBe(401);
    expect(await stale.json()).toEqual({ error: "Unauthorized: session token required" });
    const wrong = await fetch(new URL("/?token=wrong", server.url), { redirect: "manual" });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "Unauthorized: session token required" });
  });

  it("uploads a Trial Balance CSV after the session cookie is established", async () => {
    const server = await withServer();
    const boot = await fetch(new URL(`/?token=${server.sessionToken}`, server.url), {
      redirect: "manual",
      headers: { cookie: `sfi_session=${STALE_TOKEN}` },
    });
    const cookie = cookiePair(boot.headers.get("set-cookie"));
    const session = await fetch(new URL("/api/session", server.url), { headers: { cookie } });
    const sessionBody = await session.json() as { csrfToken: string };
    expect(session.status).toBe(200);
    const dir = await makeTempDir();
    const uploaded = await fetch(new URL("/api/upload", server.url), {
      method: "POST",
      headers: {
        cookie,
        origin: `http://127.0.0.1:${String(server.port)}`,
        "content-type": "application/json",
        "x-sfi-csrf": sessionBody.csrfToken,
      },
      body: JSON.stringify({
        folder: dir,
        engagement: "1120-S",
        files: [{
          name: "trial-balance.csv",
          contentBase64: b64("account_code,account_name,debit,credit\n1000,Cash,100,0\n2000,Accounts Payable,0,100\n"),
        }],
      }),
    });
    const body = await uploaded.json() as { files: Array<{ docType: string }> };
    expect(uploaded.status).toBe(200);
    expect(body.files.map((file) => file.docType)).toEqual(["Trial Balance"]);
  });
});

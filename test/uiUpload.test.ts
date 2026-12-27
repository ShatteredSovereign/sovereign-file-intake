import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startUiServer, type UiServerHandle } from "../src/uiServer.js";
import { parseUiUploadBody, uploadClientFiles } from "../src/uiUpload.js";

const tmpDirs: string[] = [];
const servers: UiServerHandle[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-upload-"));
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

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64");
}

describe("loopback drag-and-drop upload API", () => {
  it("serves a dropzone and file picker and uploads into the workspace", async () => {
    const server = await startUiServer({ port: 0, host: "127.0.0.1" });
    servers.push(server);
    const boot = await fetch(new URL(`/?token=${server.sessionToken}`, server.url), { redirect: "manual" });
    expect(boot.status).toBe(302);
    const cookie = (boot.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const home = await fetch(new URL("/", server.url), { headers: { cookie } });
    const html = await home.text();
    expect(html).toContain("dropzone");
    expect(html).toContain("type=\"file\"");
    expect(html).toContain("multiple");
    const js = await fetch(new URL("/app.js", server.url), { headers: { "x-sfi-session": server.sessionToken } });
    expect(await js.text()).toContain("/api/upload");

    const dir = await makeTempDir();
    const denied = await fetch(new URL("/api/upload", server.url), {
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(server.port)}`,
        "x-sfi-session": server.sessionToken,
        "content-type": "application/json",
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
      body: JSON.stringify({ folder: dir, engagement: "1120-S", files: [] }),
    });
    expect(denied.status).toBe(403);
    const malformed = await fetch(new URL("/api/upload", server.url), {
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(server.port)}`,
        "x-sfi-session": server.sessionToken,
        "x-sfi-csrf": server.csrfToken,
        "content-type": "application/json",
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
      body: JSON.stringify({ folder: dir, files: [] }),
    });
    expect(malformed.status).toBe(400);
    const rejected = await fetch(new URL("/api/upload", server.url), {
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(server.port)}`,
        "x-sfi-session": server.sessionToken,
        "x-sfi-csrf": server.csrfToken,
        "content-type": "application/json",
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
      body: JSON.stringify({ folder: dir, engagement: "bookkeeping", files: [{ name: "CON.csv", contentBase64: b64("a,b\n1,2\n") }] }),
    });
    expect(rejected.status).toBe(400);

    const uploaded = await fetch(new URL("/api/upload", server.url), {
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(server.port)}`,
        "x-sfi-session": server.sessionToken,
        "x-sfi-csrf": server.csrfToken,
        "content-type": "application/json",
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
      body: JSON.stringify({
        folder: dir,
        engagement: "1120-S",
        files: [
          { name: "chase-checking-jan-2026.csv", contentBase64: b64("Date,Description,Amount,Balance\n2026-01-02,Chase Deposit,10,10\n") },
          { name: "prior-year-tb-2025.csv", contentBase64: b64("Account,Debit,Credit,Balance\nCash,5,0,5\n") },
        ],
      }),
    });
    const body = await uploaded.json() as {
      files: Array<{ docType: string; confidence: number; routeTool: string | null }>;
      gaps: { completionPercent: number; engagementType: string };
      folder: string;
    };
    expect(uploaded.status).toBe(200);
    expect(body.files.map((file) => file.docType).sort()).toEqual(["Bank Statement", "Trial Balance"]);
    expect(body.files.every((file) => file.confidence > 0 && file.routeTool !== null)).toBe(true);
    expect(body.gaps.engagementType).toBe("1120s_scorp");
    expect(body.gaps.completionPercent).toBeGreaterThan(0);
    expect(await fs.readFile(path.join(dir, "chase-checking-jan-2026.csv"), "utf8")).toContain("Chase Deposit");
  });

  it("rejects hostile names, bad payloads, and traversal folders", async () => {
    expect(parseUiUploadBody(null)).toBeNull();
    expect(parseUiUploadBody({})).toBeNull();
    expect(parseUiUploadBody({ files: [{ name: "a.csv" }] })).toBeNull();
    const dir = await makeTempDir();
    const traversal = await uploadClientFiles({
      folder: dir,
      engagement: "bookkeeping",
      files: [{ name: "../escape.csv", contentBase64: b64("Date,Description,Amount\n1,2,3\n") }],
    });
    expect(traversal.ok).toBe(true);
    if (traversal.ok) expect(traversal.saved[0]).toBe("escape.csv");
    const hostile = await uploadClientFiles({
      folder: dir,
      engagement: "bookkeeping",
      files: [{ name: "CON.csv", contentBase64: b64("a,b\n1,2\n") }],
    });
    expect(hostile.ok).toBe(false);
    const bad64 = await uploadClientFiles({
      folder: dir,
      engagement: "bookkeeping",
      files: [{ name: "ok.csv", contentBase64: "%%%" }],
    });
    expect(bad64.ok).toBe(false);
    const missing = await uploadClientFiles({
      folder: path.join(dir, "vault", "nope"),
      engagement: "bookkeeping",
      files: [{ name: "ok.csv", contentBase64: b64("Date,Description,Amount\n1,x,2\n") }],
    });
    expect(missing.ok).toBe(false);
    const again = await uploadClientFiles({
      folder: dir,
      engagement: "bookkeeping",
      files: [{ name: "ok.csv", contentBase64: b64("Date,Description,Amount\n1,x,2\n") }],
    });
    expect(again.ok).toBe(true);
    const dup = await uploadClientFiles({
      folder: dir,
      engagement: "bookkeeping",
      files: [{ name: "ok.csv", contentBase64: b64("Date,Description,Amount\n1,x,3\n") }],
    });
    expect(dup.ok).toBe(true);
    if (dup.ok) expect(dup.saved[0]).toBe("ok_1.csv");
  });
});

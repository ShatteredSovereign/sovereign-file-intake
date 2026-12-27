import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import {
  activateLicenseKey,
  deactivateLicenseKey,
  EMBEDDED_LICENSE_PUBLIC_KEY,
  getActiveLicenseStatus,
  resolveLicensePublicKey,
  verifyLicenseEntitlement,
} from "../src/index.js";
import {
  embeddedLicensePublicKeyBytes,
  embeddedLicensePublicKeySha256,
  rawEd25519PublicKeyToSpki,
} from "../src/licensePublicKey.js";
import { loadLicensePublicKey } from "../src/licenseVerify.js";
import { licenseKeyFingerprint } from "../src/licenseStatus.js";
import { skuCoversFileIntake, updateWindowThrough, readVerifiedLicenseMeta } from "../src/licenseProduct.js";
import { startUiServer, type UiServerHandle } from "../src/uiServer.js";
import { parseSemver, isIsoDate } from "../src/licenseDates.js";
import { toEntitlement } from "../src/licensePayload.js";
import { readBoundedUtf8Sync } from "../src/boundedFile.js";
import { parseLicenseCliArgs } from "../src/licenseCli.js";
import { resolveLicenseDataDir } from "../src/licenseStore.js";

const pair = generateKeyPairSync("ed25519");
const PUBLIC_RAW = String(pair.publicKey.export({ format: "jwk" }).x);
const other = generateKeyPairSync("ed25519");
const tmpDirs: string[] = [];
const servers: UiServerHandle[] = [];

function b64u(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function makeKey(payload: Record<string, unknown>, privateKey: KeyObject = pair.privateKey): string {
  const body = `SOV1.${b64u(JSON.stringify(payload))}`;
  return `${body}.${sign(null, Buffer.from(body, "ascii"), privateKey).toString("base64url")}`;
}

const BASE = {
  licenseId: "lic_file_intake_1",
  accountEmail: "buyer@example.com",
  productSku: "sovereign-file-intake",
  tier: "standard",
  seats: 3,
  modules: ["sovereign-file-intake", "sovereign-suite"],
  issuedAt: 1_766_707_200,
  expiresAt: null,
  kind: "paid",
  note: "offline fixture",
  license_type: "perpetual_snapshot",
  entitled_through: "2025-12-26",
  snapshot_branch: "0.1",
};

async function tmpDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-license-"));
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

async function capture(
  argv: readonly string[],
  env: Record<string, string | undefined> = {},
  stdinText?: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = "";
  let stderr = "";
  const code = await runCli(argv, {
    stdout: (text) => { stdout += `${text}\n`; },
    stderr: (text) => { stderr += `${text}\n`; },
    isTTY: false,
    isCI: true,
    env,
    ...(stdinText === undefined ? {} : { readStdin: () => Promise.resolve(stdinText) }),
  });
  return { code, stdout, stderr };
}

describe("license public key resolution", () => {
  it("embeds the production key, converts SPKI, and honors file then env overrides", async () => {
    expect(EMBEDDED_LICENSE_PUBLIC_KEY).toBe("_iYZmfKxGXABBr_iJ0CnDiTjaQaJOW7SZn9J50yg6LQ");
    const raw = embeddedLicensePublicKeyBytes();
    expect(raw.length).toBe(32);
    expect(rawEd25519PublicKeyToSpki(raw).subarray(0, 12).toString("hex")).toBe("302a300506032b6570032100");
    expect(loadLicensePublicKey(EMBEDDED_LICENSE_PUBLIC_KEY)?.asymmetricKeyType).toBe("ed25519");
    expect(embeddedLicensePublicKeySha256().length).toBe(64);
    expect(resolveLicensePublicKey()).toBe(EMBEDDED_LICENSE_PUBLIC_KEY);
    expect(resolveLicensePublicKey(undefined, PUBLIC_RAW)).toBe(PUBLIC_RAW);
    expect(resolveLicensePublicKey(undefined, "  ")).toBe(EMBEDDED_LICENSE_PUBLIC_KEY);
    const dir = await tmpDir();
    const file = path.join(dir, "pub.txt");
    await fs.writeFile(file, `  ${PUBLIC_RAW}\n`);
    expect(resolveLicensePublicKey(file, "env-should-lose")).toBe(PUBLIC_RAW);
    expect(resolveLicensePublicKey(path.join(dir, "missing.txt"), PUBLIC_RAW)).toBe(PUBLIC_RAW);
  });

  it("rejects a test-signed key against the embedded production key", () => {
    const wellFormed = makeKey(BASE);
    const verified = verifyLicenseEntitlement(wellFormed, EMBEDDED_LICENSE_PUBLIC_KEY);
    expect(verified.ok).toBe(false);
    if (!verified.ok) expect(verified.reason).toBe("bad_signature");
    const malformed = verifyLicenseEntitlement("SOV1.not-a-key", EMBEDDED_LICENSE_PUBLIC_KEY);
    expect(malformed.ok).toBe(false);
    if (!malformed.ok) expect(malformed.reason).toBe("malformed");
  });
});

describe("file-intake SKU gating and update window", () => {
  it("accepts file-intake and bundle SKUs and computes the early-adopter window", () => {
    expect(skuCoversFileIntake("sovereign-file-intake")).toBe(true);
    expect(skuCoversFileIntake("sovereign-suite")).toBe(true);
    expect(skuCoversFileIntake("sovereign-payroll")).toBe(false);
    const key = makeKey(BASE);
    const meta = readVerifiedLicenseMeta(key);
    const verified = verifyLicenseEntitlement(key, PUBLIC_RAW);
    expect(verified.ok).toBe(true);
    if (!verified.ok || meta === null) return;
    expect(meta.seats).toBe(3);
    expect(updateWindowThrough(verified.entitlement, meta)).toBe("2027-12-26");
  });
});

describe("license activation store", () => {
  it("activates a key, stores no email, and falls back after the update window", async () => {
    const dir = await tmpDir();
    const status = activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
    expect(status.status).toBe("active");
    expect(status.productSku).toBe("sovereign-file-intake");
    expect(status.seats).toBe(3);
    expect(JSON.stringify(status).includes("buyer@example.com")).toBe(false);
    expect(JSON.stringify(status).includes(makeKey(BASE))).toBe(false);
    const onDisk = await fs.readFile(path.join(dir, "license-activation.json"), "utf8");
    expect(onDisk.includes("buyer@example.com")).toBe(false);
    expect(onDisk.includes("accountEmail")).toBe(false);
    expect(onDisk).toMatch(/"seats": 3/);
    expect(getActiveLicenseStatus(dir, PUBLIC_RAW, "2027-12-26").status).toBe("active");
    const lapsed = getActiveLicenseStatus(dir, PUBLIC_RAW, "2027-12-27");
    expect(lapsed.status).toBe("perpetual-fallback");
    expect(lapsed.perpetualFallbackGuaranteed).toBe(true);
    expect(deactivateLicenseKey(dir).status).toBe("community");
  });

  it("fails closed on invalid, wrong-SKU, and tampered activations", async () => {
    const dir = await tmpDir();
    expect(getActiveLicenseStatus(dir, PUBLIC_RAW).status).toBe("community");
    expect(() => activateLicenseKey(dir, "SOV1.bad.sig", PUBLIC_RAW)).toThrow(/malformed|verification/);
    expect(() => activateLicenseKey(dir, "   ", PUBLIC_RAW)).toThrow(/non-empty/);
    expect(() => activateLicenseKey(dir, makeKey({ ...BASE, productSku: "sovereign-payroll", modules: ["sovereign-payroll"] }), PUBLIC_RAW)).toThrow(/not entitled/);
    expect(() => activateLicenseKey(dir, makeKey(BASE, other.privateKey), PUBLIC_RAW)).toThrow(/bad_signature/);
    activateLicenseKey(dir, makeKey(BASE), PUBLIC_RAW);
    await fs.writeFile(path.join(dir, "license-activation.json"), JSON.stringify({ licenseKey: "SOV1.tampered.sig" }));
    expect(getActiveLicenseStatus(dir, PUBLIC_RAW).status).toBe("tampered");
    await fs.writeFile(path.join(dir, "license-activation.json"), "{");
    expect(getActiveLicenseStatus(dir, PUBLIC_RAW).status).toBe("tampered");
    expect(getActiveLicenseStatus(dir, null).status).toBe("tampered");
  });
});

describe("sfi license CLI and UI", () => {
  it("prints community status and activates without echoing secrets", async () => {
    const dir = await tmpDir();
    const pub = path.join(dir, "pub.txt");
    await fs.writeFile(pub, PUBLIC_RAW);
    const status = await capture(["license", "status", "--dir", dir, "--json"]);
    expect(status.code).toBe(0);
    expect((JSON.parse(status.stdout) as { status: string }).status).toBe("community");
    const key = makeKey(BASE);
    const activated = await capture(["license", "activate", key, "--dir", dir, "--public-key-file", pub, "--json"]);
    expect(activated.code).toBe(0);
    expect(activated.stdout.includes(key)).toBe(false);
    expect(activated.stdout.includes("buyer@example.com")).toBe(false);
    expect(activated.stdout).toMatch(/"status":"active"/);
    const viaKey = await capture(["license", "activate", "--key", key, "--dir", dir, "--public-key-file", pub]);
    expect(viaKey.code).toBe(0);
    const keyFile = path.join(dir, "license.key");
    await fs.writeFile(keyFile, `${key}\n`);
    expect((await capture(["license", "activate", "--file", keyFile, "--dir", dir, "--public-key-file", pub])).code).toBe(0);
    expect((await capture(["license", "activate", "--license-file", keyFile, "--dir", dir, "--public-key-file", pub])).code).toBe(0);
    expect((await capture(["license", "activate", "--stdin", "--dir", dir, "--public-key-file", pub], {}, `${key}\n`)).code).toBe(0);
    const envAct = await capture(["license", "activate", key, "--dir", dir, "--json"], { SOVEREIGN_LICENSE_PUBLIC_KEY: PUBLIC_RAW });
    expect(envAct.code).toBe(0);
    const embedded = await capture(["license", "activate", key, "--dir", dir]);
    expect(embedded.code).toBe(1);
    expect(embedded.stderr).toMatch(/bad_signature/);
    expect(embedded.stderr.includes(key)).toBe(false);
    const text = await capture(["license", "status", "--dir", dir, "--public-key-file", pub, "--as-of", "2027-12-27"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toMatch(/perpetual-fallback/);
    expect((await capture(["license", "activate", "--dir", dir, "--public-key-file", pub])).code).toBe(1);
    expect((await capture(["license", "revoke", "--dir", dir])).code).toBe(2);
    const cleared = await capture(["license", "deactivate", "--dir", dir, "--json"]);
    expect(cleared.code).toBe(0);
    expect((JSON.parse(cleared.stdout) as { status: string }).status).toBe("community");
    const help = await capture(["--help"]);
    expect(help.stdout).toMatch(/license status/);
    expect(licenseKeyFingerprint(key).length).toBe(16);
    await fs.writeFile(path.join(dir, "license-activation.json"), "{");
    const tampered = await capture(["license", "status", "--dir", dir, "--public-key-file", pub, "--json"]);
    expect(tampered.code).toBe(1);
    expect((JSON.parse(tampered.stdout) as { status: string }).status).toBe("tampered");
  });

  it("serves CSRF-protected /api/license activation without returning the raw key", async () => {
    const dir = await tmpDir();
    const server = await startUiServer({ port: 0, host: "127.0.0.1", licenseDir: dir, licensePublicKey: PUBLIC_RAW });
    servers.push(server);
    const boot = await fetch(new URL(`/?token=${server.sessionToken}`, server.url), { redirect: "manual" });
    expect(boot.status).toBe(302);
    const cookie = (boot.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const html = await (await fetch(new URL("/", server.url), { headers: { cookie } })).text();
    expect(html).toMatch(/License &amp; Updates/);
    expect(html).toMatch(/Activate Offline/);
    expect(html).toMatch(/Community \/ Free/);
    expect(html.includes("\u2014")).toBe(false);
    const auth = {
      host: `127.0.0.1:${String(server.port)}`,
      "x-sfi-session": server.sessionToken,
    };
    const before = await (await fetch(new URL("/api/license", server.url), { headers: auth })).json() as { status: string };
    expect(before.status).toBe("community");
    const key = makeKey(BASE);
    const denied = await fetch(new URL("/api/license", server.url), {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ licenseKey: key }),
    });
    expect(denied.status).toBe(403);
    const act = await fetch(new URL("/api/license", server.url), {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json",
        "x-sfi-csrf": server.csrfToken,
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
      body: JSON.stringify({ licenseKey: key }),
    });
    expect(act.status).toBe(200);
    const activated = await act.json() as { status: string; keyFingerprint: string };
    expect(activated.status).toBe("active");
    expect(JSON.stringify(activated).includes(key)).toBe(false);
    expect(JSON.stringify(activated).includes("buyer@example.com")).toBe(false);
    const badKey = await fetch(new URL("/api/license", server.url), {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json",
        "x-sfi-csrf": server.csrfToken,
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
      body: JSON.stringify({ licenseKey: "SOV1.bad.sig" }),
    });
    expect(badKey.status).toBe(400);
    const noCsrfDelete = await fetch(new URL("/api/license", server.url), {
      method: "DELETE",
      headers: { ...auth, origin: `http://127.0.0.1:${String(server.port)}` },
    });
    expect(noCsrfDelete.status).toBe(403);
    const cleared = await fetch(new URL("/api/license", server.url), {
      method: "DELETE",
      headers: {
        ...auth,
        "x-sfi-csrf": server.csrfToken,
        origin: `http://127.0.0.1:${String(server.port)}`,
      },
    });
    expect(cleared.status).toBe(200);
    expect(((await cleared.json()) as { status: string }).status).toBe("community");
  });
});

describe("license coverage for fail-closed branches", () => {
  it("covers payload, date, key, and bounded-read edge cases", async () => {
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate(12)).toBe(false);
    expect(parseSemver("v1.2.3")).toEqual({ branch: "1.2", patch: 3 });
    expect(parseSemver("nope")).toBeNull();
    expect(parseSemver(1)).toBeNull();
    expect(toEntitlement({ ...BASE, license_type: "trial" })).toBeNull();
    expect(toEntitlement({ ...BASE, entitled_through: "not-a-date" })).toBeNull();
    expect(toEntitlement({ ...BASE, snapshot_branch: "bad" })).toBeNull();
    const legacy = { ...BASE, expiresAt: 1_800_000_000 } as Record<string, unknown>;
    delete legacy["license_type"];
    delete legacy["entitled_through"];
    expect(toEntitlement(legacy)).not.toBeNull();
    const overflow = { ...legacy, expiresAt: Number.MAX_SAFE_INTEGER };
    expect(toEntitlement(overflow)).toBeNull();
    const withPatches = toEntitlement({ ...BASE, critical_patches: ["1.2.3", "bad", 9] });
    expect(withPatches?.critical_patches).toEqual(["1.2.3"]);
    expect(toEntitlement({ ...BASE, licenseId: 1 })).toBeNull();
    const pem = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(loadLicensePublicKey(pem)?.asymmetricKeyType).toBe("ed25519");
    const spki = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    expect(loadLicensePublicKey(spki)?.asymmetricKeyType).toBe("ed25519");
    expect(loadLicensePublicKey(pair.publicKey)?.asymmetricKeyType).toBe("ed25519");
    expect(loadLicensePublicKey("not-a-key")).toBeNull();
    expect(loadLicensePublicKey(generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey)).toBeNull();
    expect(verifyLicenseEntitlement(makeKey(BASE), "bad-key").ok).toBe(false);
    expect(verifyLicenseEntitlement(`SOV1.${"a".repeat(5000)}.${"b".repeat(86)}`, PUBLIC_RAW).ok).toBe(false);
    const badPayload = `SOV1.${b64u("[]")}`;
    const signedBad = `${badPayload}.${sign(null, Buffer.from(badPayload, "ascii"), pair.privateKey).toString("base64url")}`;
    expect(verifyLicenseEntitlement(signedBad, PUBLIC_RAW)).toEqual({ ok: false, reason: "invalid_payload" });
    const notJson = `SOV1.${b64u("not-json")}`;
    const signedNotJson = `${notJson}.${sign(null, Buffer.from(notJson, "ascii"), pair.privateKey).toString("base64url")}`;
    expect(verifyLicenseEntitlement(signedNotJson, PUBLIC_RAW)).toEqual({ ok: false, reason: "invalid_payload" });
    expect(() => rawEd25519PublicKeyToSpki(Buffer.alloc(16))).toThrow(/32 bytes/);
    const dir = await tmpDir();
    const keyFile = path.join(dir, "pub.txt");
    await fs.writeFile(keyFile, PUBLIC_RAW);
    expect(readBoundedUtf8Sync(keyFile, 8192)?.includes(PUBLIC_RAW.slice(0, 8))).toBe(true);
    expect(readBoundedUtf8Sync(path.join(dir, "missing.txt"), 16)).toBeNull();
    const link = path.join(dir, "pub.link");
    await fs.symlink(keyFile, link);
    expect(readBoundedUtf8Sync(link, 8192)).toBeNull();
    expect(resolveLicensePublicKey(link, PUBLIC_RAW)).toBe(PUBLIC_RAW);
    await fs.writeFile(path.join(dir, "huge.txt"), "x".repeat(9000));
    expect(resolveLicensePublicKey(path.join(dir, "huge.txt"))).toBe(EMBEDDED_LICENSE_PUBLIC_KEY);
    expect(resolveLicenseDataDir({ SOVEREIGN_LICENSE_DIR: dir }, "/tmp")).toBe(dir);
    expect(resolveLicenseDataDir({ SOVEREIGN_LICENSE_DIR: "  " }, dir)).toBe(dir);
  });

  it("covers CLI usage errors, file activation, and store tamper branches", async () => {
    const dir = await tmpDir();
    const pub = path.join(dir, "pub.txt");
    await fs.writeFile(pub, PUBLIC_RAW);
    expect(parseLicenseCliArgs(["status", "--bogus"]).error).toMatch(/Unknown option/);
    expect(parseLicenseCliArgs(["status", "--dir"]).error).toMatch(/requires a value/);
    expect(parseLicenseCliArgs(["activate", "a", "b"]).error).toMatch(/Unexpected argument/);
    expect((await capture(["license", "status", "--dir"])).code).toBe(2);
    expect((await capture(["license", "status", "--json", "--dir", dir])).code).toBe(0);
    const key = makeKey(BASE);
    const keyFile = path.join(dir, "activate.sov1");
    await fs.writeFile(keyFile, `${key}\n`);
    expect((await capture(["license", "activate", keyFile, "--dir", dir, "--public-key-file", pub])).code).toBe(0);
    expect((await capture(["license", "activate", "--file", path.join(dir, "missing.sov1"), "--dir", dir, "--public-key-file", pub])).code).toBe(1);
    const huge = path.join(dir, "huge.sov1");
    await fs.writeFile(huge, "x".repeat(9000));
    expect((await capture(["license", "activate", "--file", huge, "--dir", dir, "--public-key-file", pub])).code).toBe(1);
    const link = path.join(dir, "key.link");
    await fs.symlink(keyFile, link);
    expect((await capture(["license", "activate", "--file", link, "--dir", dir, "--public-key-file", pub])).code).toBe(1);
    activateLicenseKey(dir, key, PUBLIC_RAW);
    const stored = JSON.parse(await fs.readFile(path.join(dir, "license-activation.json"), "utf8")) as Record<string, unknown>;
    stored["tier"] = "core";
    await fs.writeFile(path.join(dir, "license-activation.json"), JSON.stringify(stored));
    expect(getActiveLicenseStatus(dir, PUBLIC_RAW).status).toBe("tampered");
    stored["tier"] = "standard";
    stored["keyFingerprint"] = "deadbeefdeadbeef";
    await fs.writeFile(path.join(dir, "license-activation.json"), JSON.stringify(stored));
    expect(getActiveLicenseStatus(dir, PUBLIC_RAW).status).toBe("tampered");
    expect(() => activateLicenseKey(path.join(dir, "vault"), key, PUBLIC_RAW)).toThrow(/vault|Refusing/);
    expect(deactivateLicenseKey(dir).status).toBe("community");
    const sub = makeKey({
      ...BASE,
      license_type: "subscription",
      entitled_through: "2026-12-31",
      expiresAt: null,
    });
    expect(activateLicenseKey(dir, sub, PUBLIC_RAW).licenseType).toBe("subscription");
    const modulesOnly = makeKey({ ...BASE, productSku: "other-sku", modules: ["sovereign-file-intake"] });
    expect(activateLicenseKey(dir, modulesOnly, PUBLIC_RAW).status).toBe("active");
  });

  it("covers UI license error paths without echoing secrets", async () => {
    const dir = await tmpDir();
    const server = await startUiServer({
      port: 0,
      host: "127.0.0.1",
      licenseDir: dir,
      licensePublicKey: null,
    });
    servers.push(server);
    const auth = {
      host: `127.0.0.1:${String(server.port)}`,
      "x-sfi-session": server.sessionToken,
      "x-sfi-csrf": server.csrfToken,
      origin: `http://127.0.0.1:${String(server.port)}`,
      "content-type": "application/json",
    };
    const missingKey = await fetch(new URL("/api/license", server.url), {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ licenseKey: makeKey(BASE) }),
    });
    expect(missingKey.status).toBe(400);
    const badJson = await fetch(new URL("/api/license", server.url), {
      method: "POST",
      headers: auth,
      body: "{",
    });
    expect(badJson.status).toBe(400);
    const vaultServer = await startUiServer({
      port: 0,
      host: "127.0.0.1",
      licenseDir: path.join(dir, "vault"),
      licensePublicKey: PUBLIC_RAW,
    });
    servers.push(vaultServer);
    const vaultAuth = {
      host: `127.0.0.1:${String(vaultServer.port)}`,
      "x-sfi-session": vaultServer.sessionToken,
    };
    const vaultGet = await fetch(new URL("/api/license", vaultServer.url), { headers: vaultAuth });
    expect(vaultGet.status).toBe(500);
    const vaultDelete = await fetch(new URL("/api/license", vaultServer.url), {
      method: "DELETE",
      headers: {
        ...vaultAuth,
        "x-sfi-csrf": vaultServer.csrfToken,
        origin: `http://127.0.0.1:${String(vaultServer.port)}`,
      },
    });
    expect(vaultDelete.status).toBe(400);
  });
});

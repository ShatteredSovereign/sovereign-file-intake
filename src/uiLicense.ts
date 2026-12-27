/**
 * CSRF-protected loopback license routes. Status is PII-free and never echoes the raw key.
 *
 * @packageDocumentation
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { bodyString, HTTP_BAD_REQUEST, HTTP_OK, readJsonBody, sendJson } from "./uiHttp.js";
import { resolveLicensePublicKey } from "./licensePublicKey.js";
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  resolveLicenseDataDir,
  type ActiveLicenseStatus,
} from "./licenseStore.js";

/** License directory and optional public-key override for the UI server. */
export interface UiLicenseContext {
  readonly licenseDir: string;
  readonly licensePublicKey: string | null;
}

function publicKeyOf(ctx: UiLicenseContext): string | null {
  return ctx.licensePublicKey;
}

function sendStatus(res: ServerResponse, status: ActiveLicenseStatus): void {
  sendJson(res, HTTP_OK, status);
}

/** GET `/api/license`: current PII-free activation status. */
export function handleLicenseGet(res: ServerResponse, ctx: UiLicenseContext): void {
  sendStatus(res, getActiveLicenseStatus(ctx.licenseDir, publicKeyOf(ctx)));
}

async function readLicenseBody(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  const body = await readJsonBody(req);
  if (body.ok) return body.data;
  sendJson(res, body.status, { error: body.error });
  return null;
}

/** POST `/api/license`: verify and persist a SOV1 key offline. */
export async function handleLicensePost(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: UiLicenseContext,
): Promise<void> {
  const body = await readLicenseBody(req, res);
  if (body === null) return;
  const publicKey = publicKeyOf(ctx);
  if (publicKey === null) {
    sendJson(res, HTTP_BAD_REQUEST, { error: "Ed25519 license public key is not configured." });
    return;
  }
  try {
    sendStatus(res, activateLicenseKey(ctx.licenseDir, bodyString(body, "licenseKey"), publicKey));
  } catch (err) {
    sendJson(res, HTTP_BAD_REQUEST, { error: err instanceof Error ? err.message : "License activation failed." });
  }
}

/** DELETE `/api/license`: clear the local activation record. */
export function handleLicenseDelete(res: ServerResponse, ctx: UiLicenseContext): void {
  try {
    sendStatus(res, deactivateLicenseKey(ctx.licenseDir));
  } catch (err) {
    sendJson(res, HTTP_BAD_REQUEST, { error: err instanceof Error ? err.message : "Could not clear activation." });
  }
}

/** Options used to resolve the UI license directory and verification key. */
export interface UiLicenseDefaults {
  readonly licenseDir?: string;
  readonly licensePublicKey?: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
}

/** Default UI license context using the embedded production key. */
export function defaultUiLicenseContext(options: UiLicenseDefaults = {}): UiLicenseContext {
  const env = options.env ?? {};
  return {
    licenseDir: options.licenseDir ?? resolveLicenseDataDir(env, options.cwd ?? "."),
    licensePublicKey: options.licensePublicKey === undefined
      ? resolveLicensePublicKey(undefined, env["SOVEREIGN_LICENSE_PUBLIC_KEY"])
      : options.licensePublicKey,
  };
}

/** HTML section for the local License & Updates panel. */
export const LICENSE_PANEL_HTML = `    <section class="card" id="license-updates">
      <h2>License &amp; Updates</h2>
      <p class="muted">Offline Ed25519 SOV1 activation. This panel never phones home and never prints the raw key or email.</p>
      <div id="license-status" class="muted">Community / Free</div>
      <p id="license-notice" class="muted">This app never phones home. After the update window, the perpetual offline fallback stays active.</p>
      <label for="license-key">SOV1 license key</label>
      <input id="license-key" type="password" autocomplete="off" spellcheck="false" maxlength="4096">
      <button type="button" id="license-activate-btn">Activate Offline</button>
      <button type="button" class="secondary" id="license-deactivate-btn">Clear activation</button>
      <p id="license-out" class="muted">Paste a SOV1 key and click Activate Offline. Verification stays on this computer.</p>
    </section>`;

/** Browser helpers that load, activate, and clear a local license. */
export const LICENSE_CLIENT_JS = `
  function licenseLabel(status) {
    if (!status) return "Community / Free";
    if (status.status === "community") return "Community / Free";
    if (status.status === "tampered") return "Tampered activation record";
    if (status.status === "perpetual-fallback") return "Activated " + (status.tier || "") + " (perpetual fallback)";
    return "Activated " + (status.tier || "");
  }
  function renderLicense(status) {
    var box = el("license-status");
    if (!box || !status) return;
    var seats = status.seats == null ? "none" : String(status.seats);
    var until = status.updatesUntil == null ? "none" : status.updatesUntil;
    box.className = "";
    box.textContent = [
      "Status: " + licenseLabel(status),
      "Tier: " + (status.status === "community" ? "Community / Free" : (status.tier || "free")),
      "Seats: " + seats,
      "Updates until: " + until,
      "License type: " + (status.licenseType || "community"),
      "Key fingerprint: " + (status.keyFingerprint == null ? "none" : status.keyFingerprint)
    ].join(" · ");
    setText("license-notice", status.notice || "", "muted");
  }
  function loadLicense() {
    api("/api/license").then(function (out) {
      if (!out.ok) { setText("license-status", out.data.error || "License status failed", "bad"); return; }
      renderLicense(out.data);
    }).catch(function () { setText("license-status", "License status failed", "bad"); });
  }
  el("license-activate-btn").addEventListener("click", function () {
    var input = el("license-key");
    var key = input && input.value ? input.value : "";
    api("/api/license", { licenseKey: key }).then(function (out) {
      if (input) input.value = "";
      if (!out.ok) { setText("license-out", out.data.error || "License activation failed.", "bad"); return; }
      renderLicense(out.data);
      setText("license-out", "License activated. Fingerprint " + (out.data.keyFingerprint || ""), "muted");
    }).catch(function () { setText("license-out", "License activation failed.", "bad"); });
  });
  el("license-deactivate-btn").addEventListener("click", function () {
    apiDelete("/api/license").then(function (out) {
      if (!out.ok) { setText("license-out", out.data.error || "Could not clear activation.", "bad"); return; }
      renderLicense(out.data);
      setText("license-out", "Activation cleared. This install is back on Community / Free.", "muted");
    }).catch(function () { setText("license-out", "Could not clear activation.", "bad"); });
  });
`;

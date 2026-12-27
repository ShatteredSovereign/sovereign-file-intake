/**
 * Authenticated loopback UI routes for profile, scan, packet, and shutdown.
 *
 * @packageDocumentation
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  bodyString,
  HTTP_BAD_REQUEST,
  HTTP_METHOD_NOT_ALLOWED,
  HTTP_NOT_FOUND,
  HTTP_OK,
  MAX_UPLOAD_BODY_BYTES,
  readJsonBody,
  sendJson,
  sendText,
} from "./uiHttp.js";
import { renderUiPage, UI_CLIENT_JS, UI_STYLES } from "./uiAssets.js";
import { loadMaskedEntityProfile } from "./uiProfile.js";
import { buildClientIntakePacket } from "./uiPacket.js";
import { scanClientFolder } from "./uiScan.js";
import { parseUiUploadBody, uploadClientFiles } from "./uiUpload.js";
import { sessionCookieHeader, type UiSecrets } from "./uiGuard.js";
import {
  handleLicenseDelete,
  handleLicenseGet,
  handleLicensePost,
  type UiLicenseContext,
} from "./uiLicense.js";

/** Runtime hooks owned by the UI server. */
export interface UiRouteContext {
  readonly secrets: UiSecrets;
  readonly requestShutdown: () => void;
  readonly license: UiLicenseContext;
}

function methodOf(req: IncomingMessage): string {
  return (req.method ?? "GET").toUpperCase();
}

async function readBodyOrFail(req: IncomingMessage, res: ServerResponse): Promise<Record<string, unknown> | null> {
  const body = await readJsonBody(req);
  if (body.ok) return body.data;
  sendJson(res, body.status, { error: body.error });
  return null;
}

async function handleProfile(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBodyOrFail(req, res);
  if (body === null) return;
  const loaded = await loadMaskedEntityProfile(bodyString(body, "path"));
  if (!loaded.ok) {
    sendJson(res, HTTP_BAD_REQUEST, { error: loaded.error });
    return;
  }
  sendJson(res, HTTP_OK, { profile: loaded.profile });
}

async function handleUpload(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJsonBody(req, MAX_UPLOAD_BODY_BYTES);
  if (!body.ok) {
    sendJson(res, body.status, { error: body.error });
    return;
  }
  const parsed = parseUiUploadBody(body.data);
  if (parsed === null) {
    sendJson(res, HTTP_BAD_REQUEST, { error: "Upload requires one or more files." });
    return;
  }
  const uploaded = await uploadClientFiles(parsed);
  if (!uploaded.ok) {
    sendJson(res, HTTP_BAD_REQUEST, { error: uploaded.error });
    return;
  }
  sendJson(res, HTTP_OK, { saved: uploaded.saved, ...uploaded.scan });
}

async function handleScan(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBodyOrFail(req, res);
  if (body === null) return;
  const scanned = await scanClientFolder(bodyString(body, "folder"), bodyString(body, "engagement"));
  if (!scanned.ok) {
    sendJson(res, HTTP_BAD_REQUEST, { error: scanned.error });
    return;
  }
  sendJson(res, HTTP_OK, scanned.result);
}

async function handlePacket(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBodyOrFail(req, res);
  if (body === null) return;
  const built = await buildClientIntakePacket({
    folder: bodyString(body, "folder"),
    outputDir: bodyString(body, "outputDir"),
    engagement: bodyString(body, "engagement"),
    profilePath: bodyString(body, "profilePath"),
  });
  if (!built.ok) {
    sendJson(res, HTTP_BAD_REQUEST, { error: built.error });
    return;
  }
  sendJson(res, HTTP_OK, { outputDir: built.outputDir, fileCount: built.fileCount, scan: built.scan });
}

function handleShutdown(res: ServerResponse, ctx: UiRouteContext): void {
  sendJson(res, HTTP_OK, { ok: true, shuttingDown: true });
  ctx.requestShutdown();
}

function serveStatic(res: ServerResponse, pathname: string, ctx: UiRouteContext): boolean {
  if (pathname === "/" || pathname === "/index.html") {
    sendText(res, HTTP_OK, {
      contentType: "text/html; charset=utf-8",
      body: renderUiPage(),
      extra: { "Set-Cookie": sessionCookieHeader(ctx.secrets.sessionToken) },
    });
    return true;
  }
  if (pathname === "/app.css") {
    sendText(res, HTTP_OK, { contentType: "text/css; charset=utf-8", body: UI_STYLES });
    return true;
  }
  if (pathname === "/app.js") {
    sendText(res, HTTP_OK, { contentType: "text/javascript; charset=utf-8", body: UI_CLIENT_JS });
    return true;
  }
  if (pathname === "/favicon.ico") {
    sendText(res, HTTP_OK, { contentType: "image/x-icon", body: "" });
    return true;
  }
  return false;
}

async function dispatchPost(req: IncomingMessage, res: ServerResponse, pathname: string, ctx: UiRouteContext): Promise<void> {
  if (pathname === "/api/profile") return handleProfile(req, res);
  if (pathname === "/api/scan") return handleScan(req, res);
  if (pathname === "/api/upload") return handleUpload(req, res);
  if (pathname === "/api/packet") return handlePacket(req, res);
  if (pathname === "/api/license") return handleLicensePost(req, res, ctx.license);
  if (pathname === "/api/shutdown") {
    handleShutdown(res, ctx);
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: "Not found" });
}

function dispatchGet(res: ServerResponse, pathname: string, ctx: UiRouteContext): void {
  if (serveStatic(res, pathname, ctx)) return;
  if (pathname === "/api/session") {
    sendJson(res, HTTP_OK, { ok: true, csrfToken: ctx.secrets.csrfToken });
    return;
  }
  if (pathname === "/api/license") {
    handleLicenseGet(res, ctx.license);
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: "Not found" });
}

function dispatchDelete(res: ServerResponse, pathname: string, ctx: UiRouteContext): void {
  if (pathname === "/api/license") {
    handleLicenseDelete(res, ctx.license);
    return;
  }
  sendJson(res, HTTP_NOT_FOUND, { error: "Not found" });
}

/** Dispatch one authenticated UI request. */
export async function dispatchUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  ctx: UiRouteContext,
): Promise<void> {
  const method = methodOf(req);
  if (method === "GET") {
    dispatchGet(res, url.pathname, ctx);
    return;
  }
  if (method === "POST") {
    await dispatchPost(req, res, url.pathname, ctx);
    return;
  }
  if (method === "DELETE") {
    dispatchDelete(res, url.pathname, ctx);
    return;
  }
  sendJson(res, HTTP_METHOD_NOT_ALLOWED, { error: "Method not allowed" });
}

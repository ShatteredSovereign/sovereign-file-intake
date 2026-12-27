/**
 * Host, Origin, session, and CSRF enforcement for loopback UI requests.
 *
 * @packageDocumentation
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HTTP_FORBIDDEN, HTTP_UNAUTHORIZED, sendJson, sendRedirect } from "./uiHttp.js";
import { isAllowedHostHeader, isAllowedOriginHeader } from "./uiLoopback.js";

const TOKEN_BYTES = 32;
const TOKEN_HEX_CHARS = TOKEN_BYTES * 2;

const MUTATING: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SESSION_COOKIE = "sfi_session";

/** Per-process UI secrets. */
export interface UiSecrets {
  readonly sessionToken: string;
  readonly csrfToken: string;
}

/** Inputs for Host, Origin, session, and CSRF enforcement. */
export interface UiSecurityCheck {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly port: number;
  readonly secrets: UiSecrets;
  readonly url: URL;
}

/** Cryptographically random 32-byte hex token. */
export function generateUiToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

/** Constant-time comparison of two hex tokens. */
export function tokensMatch(provided: string | undefined, expected: string): boolean {
  if (provided === undefined || provided.length !== expected.length) return false;
  if (provided.length !== TOKEN_HEX_CHARS || expected.length !== TOKEN_HEX_CHARS) return false;
  return timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"));
}

/** Read a single-string header value. */
export function headerString(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return undefined;
}

function queryToken(url: URL): string | undefined {
  const token = url.searchParams.get("token");
  return token === null || token.length === 0 ? undefined : token;
}

/** Collect a presented session token from query, header, or cookie. Query wins so a fresh `?token=` can replace a stale cookie. */
export function presentedSessionToken(req: IncomingMessage, url: URL): string | undefined {
  const query = queryToken(url);
  if (query !== undefined) return query;
  const header = headerString(req.headers["x-sfi-session"]) ?? bearerToken(req);
  if (header !== undefined) return header;
  return cookieValue(headerString(req.headers.cookie), SESSION_COOKIE);
}

function bearerToken(req: IncomingMessage): string | undefined {
  const raw = headerString(req.headers.authorization);
  if (raw === undefined) return undefined;
  const prefix = "Bearer ";
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : undefined;
}

function csrfFrom(req: IncomingMessage): string | undefined {
  return headerString(req.headers["x-sfi-csrf"]) ?? headerString(req.headers["x-csrf-token"]);
}

function reject(res: ServerResponse, status: number, error: string): false {
  sendJson(res, status, { error });
  return false;
}

/** Cookie header that stores the session token for same-origin browser calls. */
export function sessionCookieHeader(sessionToken: string): string {
  return `${SESSION_COOKIE}=${sessionToken}; HttpOnly; SameSite=Strict; Path=/`;
}

function isGetMethod(method: string | undefined): boolean {
  return (method ?? "GET").toUpperCase() === "GET";
}

function isUiDocumentPath(pathname: string): boolean {
  return pathname === "/" || pathname === "/index.html";
}

/**
 * After a matching `?token=` page GET, overwrite the session cookie and redirect
 * to the same path without the query so the token is not left in the URL bar.
 */
export function bootstrapBrowserSession(check: UiSecurityCheck): boolean {
  if (!isGetMethod(check.req.method)) return false;
  if (!isUiDocumentPath(check.url.pathname)) return false;
  if (!tokensMatch(queryToken(check.url), check.secrets.sessionToken)) return false;
  sendRedirect(check.res, check.url.pathname, {
    "Set-Cookie": sessionCookieHeader(check.secrets.sessionToken),
  });
  return true;
}

/** Returns false after writing 401/403 when Host, Origin, session, or CSRF checks fail. */
export function enforceUiSecurity(check: UiSecurityCheck): boolean {
  if (!isAllowedHostHeader(headerString(check.req.headers.host), check.port)) {
    return reject(check.res, HTTP_FORBIDDEN, "Forbidden: invalid Host header");
  }
  if (!isAllowedOriginHeader(headerString(check.req.headers.origin), check.port)) {
    return reject(check.res, HTTP_FORBIDDEN, "Forbidden: cross-origin request blocked");
  }
  if (!tokensMatch(presentedSessionToken(check.req, check.url), check.secrets.sessionToken)) {
    return reject(check.res, HTTP_UNAUTHORIZED, "Unauthorized: session token required");
  }
  const method = (check.req.method ?? "GET").toUpperCase();
  if (MUTATING.has(method) && !tokensMatch(csrfFrom(check.req), check.secrets.csrfToken)) {
    return reject(check.res, HTTP_FORBIDDEN, "Forbidden: missing or invalid CSRF token");
  }
  return true;
}

/** True when the HTTP method mutates server state. */
export function isMutatingMethod(method: string | undefined): boolean {
  return MUTATING.has((method ?? "GET").toUpperCase());
}

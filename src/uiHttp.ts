/**
 * HTTP helpers, security headers, and bounded JSON body reader for the loopback UI.
 *
 * @packageDocumentation
 */
import type { IncomingMessage, ServerResponse } from "node:http";

export const HTTP_OK = 200;
export const HTTP_FOUND = 302;
export const HTTP_BAD_REQUEST = 400;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;
export const HTTP_NOT_FOUND = 404;
export const HTTP_METHOD_NOT_ALLOWED = 405;
export const HTTP_TOO_LARGE = 413;
export const HTTP_INTERNAL_ERROR = 500;
const KIB = 1024;
const MIB = KIB * KIB;
const MAX_BODY_BYTES = 64 * KIB;
/** Upload JSON bodies may carry base64 file payloads for the loopback UI. */
export const MAX_UPLOAD_BODY_BYTES = 16 * MIB;

/** Strict browser security headers applied to every UI response. */
export const UI_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

function writeHead(res: ServerResponse, status: number, contentType: string, extra?: Record<string, string>): void {
  res.writeHead(status, { ...UI_SECURITY_HEADERS, "Content-Type": contentType, ...(extra ?? {}) });
}

/** Send a JSON payload with security headers. */
export function sendJson(res: ServerResponse, status: number, payload: unknown, extra?: Record<string, string>): void {
  writeHead(res, status, "application/json; charset=utf-8", extra);
  res.end(`${JSON.stringify(payload)}\n`);
}

/** HTML, CSS, or JS payload for a text UI response. */
export interface UiTextPayload {
  readonly contentType: string;
  readonly body: string;
  readonly extra?: Record<string, string>;
}

/** Send HTML, CSS, or JS with security headers. */
export function sendText(res: ServerResponse, status: number, payload: UiTextPayload): void {
  writeHead(res, status, payload.contentType, payload.extra);
  res.end(payload.body);
}

/** Redirect a browser GET and keep the same security headers as other UI responses. */
export function sendRedirect(res: ServerResponse, location: string, extra?: Record<string, string>): void {
  writeHead(res, HTTP_FOUND, "text/plain; charset=utf-8", { Location: location, ...(extra ?? {}) });
  res.end();
}

/** JSON object body accepted by UI POST handlers. */
export interface UiRequestBody {
  readonly [field: string]: unknown;
}

/** Result of reading a bounded JSON request body. */
export type UiBodyResult =
  | { readonly ok: true; readonly data: UiRequestBody }
  | { readonly ok: false; readonly status: number; readonly error: string };

function parseObject(raw: string): UiRequestBody | null {
  if (raw.trim() === "") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as UiRequestBody;
  } catch (err) {
    void err;
    return null;
  }
}

interface BodyState {
  readonly chunks: Buffer[];
  total: number;
  settled: boolean;
}

function finishBody(state: BodyState, resolve: (result: UiBodyResult) => void, result: UiBodyResult): void {
  if (state.settled) return;
  state.settled = true;
  resolve(result);
}

function takeChunk(state: BodyState, chunk: Buffer, finish: (result: UiBodyResult) => void, maxBytes: number): void {
  state.total += chunk.byteLength;
  if (state.total > maxBytes) finish({ ok: false, status: HTTP_TOO_LARGE, error: "Request body exceeds size cap." });
  else if (!state.settled) state.chunks.push(chunk);
}

function parsedBody(chunks: readonly Buffer[]): UiBodyResult {
  const parsed = parseObject(Buffer.concat(chunks).toString("utf8"));
  if (parsed === null) return { ok: false, status: HTTP_BAD_REQUEST, error: "Malformed JSON body." };
  return { ok: true, data: parsed };
}

/** Read a bounded JSON object body. */
export function readJsonBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<UiBodyResult> {
  const cap = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : MAX_BODY_BYTES;
  return new Promise((resolve) => {
    const state: BodyState = { chunks: [], total: 0, settled: false };
    const finish = (result: UiBodyResult): void => {
      finishBody(state, resolve, result);
    };
    req.on("data", (chunk: Buffer) => {
      takeChunk(state, chunk, finish, cap);
    });
    req.on("end", () => {
      finish(parsedBody(state.chunks));
    });
    req.on("error", () => {
      finish({ ok: false, status: HTTP_BAD_REQUEST, error: "Request stream error." });
    });
  });
}

/** Read a string field from a JSON body. */
export function bodyString(body: UiRequestBody, key: string): string {
  const value = body[key];
  return typeof value === "string" ? value : "";
}

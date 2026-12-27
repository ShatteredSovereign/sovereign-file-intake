/**
 * Loopback-only HTTP server for `sfi ui`. Binds strictly to 127.0.0.1.
 *
 * @packageDocumentation
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { bootstrapBrowserSession, enforceUiSecurity, generateUiToken, type UiSecrets } from "./uiGuard.js";
import { HTTP_BAD_REQUEST, HTTP_INTERNAL_ERROR, sendJson } from "./uiHttp.js";
import { assertUiBindHost, loopbackUiUrl, parseUiPort, UI_BIND_HOST, UI_DEFAULT_PORT } from "./uiLoopback.js";
import { dispatchUiRequest } from "./uiRoutes.js";
import { defaultUiLicenseContext, type UiLicenseContext, type UiLicenseDefaults } from "./uiLicense.js";

/** Options for starting the local UI server. */
export interface UiServerOptions {
  readonly port?: number;
  readonly host?: string;
  readonly licenseDir?: string;
  readonly licensePublicKey?: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
}

/** Running local UI server handle. */
export interface UiServerHandle {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly sessionToken: string;
  readonly csrfToken: string;
  readonly closed: Promise<void>;
  close(): Promise<void>;
}

function uiLicenseDefaults(options: UiServerOptions): UiLicenseDefaults {
  const defaults: {
    licenseDir?: string;
    licensePublicKey?: string | null;
    env?: Readonly<Record<string, string | undefined>>;
    cwd?: string;
  } = {};
  if (options.licenseDir !== undefined) defaults.licenseDir = options.licenseDir;
  if (options.licensePublicKey !== undefined) defaults.licensePublicKey = options.licensePublicKey;
  if (options.env !== undefined) defaults.env = options.env;
  if (options.cwd !== undefined) defaults.cwd = options.cwd;
  return defaults;
}

function boundPort(server: Server, fallback: number): number {
  const addr = server.address();
  return typeof addr === "object" && addr !== null ? addr.port : fallback;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => {
      if (err) reject(err);
      else resolve();
    });
    server.closeAllConnections();
  });
}

/** Parse a request URL against the loopback origin. */
export function parseUiRequestUrl(reqUrl: string | undefined): URL | null {
  try {
    return new URL(reqUrl ?? "/", "http://127.0.0.1");
  } catch (err) {
    void err;
    return null;
  }
}

function listen(server: Server, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      resolve();
    });
  });
}

function handleUiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  ctx: {
    readonly secrets: UiSecrets;
    readonly port: number;
    readonly requestShutdown: () => void;
    readonly license: UiLicenseContext;
  },
): void {
  const url = parseUiRequestUrl(req.url);
  if (url === null) {
    sendJson(res, HTTP_BAD_REQUEST, { error: "Invalid request URL." });
    return;
  }
  const security = { req, res, port: ctx.port, secrets: ctx.secrets, url };
  if (!enforceUiSecurity(security)) return;
  if (bootstrapBrowserSession(security)) return;
  void dispatchUiRequest(req, res, url, ctx).catch(() => {
    if (!res.headersSent) sendJson(res, HTTP_INTERNAL_ERROR, { error: "UI request failed." });
  });
}

function attachHandler(
  server: Server,
  ctx: {
    readonly secrets: UiSecrets;
    readonly fallbackPort: number;
    readonly requestShutdown: () => void;
    readonly license: UiLicenseContext;
  },
): void {
  server.on("request", (req, res) => {
    handleUiRequest(req, res, {
      secrets: ctx.secrets,
      port: boundPort(server, ctx.fallbackPort),
      requestShutdown: ctx.requestShutdown,
      license: ctx.license,
    });
  });
}

function createClose(server: Server, resolveClosed: () => void): () => Promise<void> {
  let closing: Promise<void> | null = null;
  return async (): Promise<void> => {
    if (closing !== null) return closing;
    closing = closeServer(server).then(() => {
      resolveClosed();
    });
    return closing;
  };
}

/** Start the local UI on 127.0.0.1 and return tokens plus a close handle. */
export async function startUiServer(options: UiServerOptions = {}): Promise<UiServerHandle> {
  const host = assertUiBindHost(options.host ?? UI_BIND_HOST);
  const requested = parseUiPort(options.port === undefined ? String(UI_DEFAULT_PORT) : String(options.port));
  const secrets: UiSecrets = { sessionToken: generateUiToken(), csrfToken: generateUiToken() };
  const server = createServer();
  let resolveClosed: () => void = () => undefined;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  const close = createClose(server, resolveClosed);
  const license = defaultUiLicenseContext(uiLicenseDefaults(options));
  attachHandler(server, {
    secrets,
    fallbackPort: requested,
    requestShutdown: () => {
      void close();
    },
    license,
  });
  await listen(server, requested, host);
  const port = boundPort(server, requested);
  return { url: loopbackUiUrl(port), host, port, sessionToken: secrets.sessionToken, csrfToken: secrets.csrfToken, closed, close };
}

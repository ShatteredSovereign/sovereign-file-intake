/**
 * Loopback-only bind, port, Host, and Origin checks for `sfi ui`.
 *
 * @packageDocumentation
 */

const LOOPBACK_HOST = "127.0.0.1";
const LOCALHOST_ALIAS = "localhost";
const MAX_TCP_PORT = 65_535;

/** Canonical bind address. The UI never listens on `0.0.0.0` or a non-loopback NIC. */
export const UI_BIND_HOST = LOOPBACK_HOST;

/** Default listen port. `0` asks the OS for an ephemeral port. */
export const UI_DEFAULT_PORT = 0;

/** Fail closed unless the requested bind host is loopback IPv4. */
export function assertUiBindHost(host: string): typeof LOOPBACK_HOST {
  const normalized = host.trim().toLowerCase();
  if (normalized === LOOPBACK_HOST || normalized === LOCALHOST_ALIAS) return LOOPBACK_HOST;
  throw new Error(`UI host must be ${LOOPBACK_HOST}; refused "${host}".`);
}

/** Parse a TCP port, allowing `0` for an ephemeral bind. */
export function parseUiPort(raw: string | undefined): number {
  const text = raw === undefined || raw.trim() === "" ? String(UI_DEFAULT_PORT) : raw.trim();
  if (!/^\d+$/.test(text)) throw new Error("--port must be an integer 0-65535.");
  const port = Number.parseInt(text, 10);
  if (!Number.isInteger(port) || port < 0 || port > MAX_TCP_PORT) {
    throw new Error("--port must be an integer 0-65535.");
  }
  return port;
}

function hostSuffix(port: number): string {
  return `:${String(port)}`;
}

/** True when the Host header names this loopback listener. */
export function isAllowedHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (hostHeader === undefined) return false;
  const value = hostHeader.trim().toLowerCase();
  const suffix = hostSuffix(port);
  return value === `${LOOPBACK_HOST}${suffix}` || value === `${LOCALHOST_ALIAS}${suffix}`;
}

/** True when Origin is absent or a loopback origin for this port. */
export function isAllowedOriginHeader(originHeader: string | undefined, port: number): boolean {
  if (originHeader === undefined || originHeader.trim() === "") return true;
  const value = originHeader.trim().toLowerCase();
  const suffix = hostSuffix(port);
  return value === `http://${LOOPBACK_HOST}${suffix}` || value === `http://${LOCALHOST_ALIAS}${suffix}`;
}

/** Build the loopback UI URL for a bound port. */
export function loopbackUiUrl(port: number): string {
  return `http://${LOOPBACK_HOST}:${String(port)}/`;
}

/** True when a URL is an http loopback address the UI may open. */
export function isLoopbackUiUrl(url: string): boolean {
  return url.startsWith(`http://${LOOPBACK_HOST}:`) || url.startsWith(`http://${LOCALHOST_ALIAS}:`);
}

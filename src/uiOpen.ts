/**
 * Cross-platform default-browser opener for the loopback UI. Failures are non-fatal.
 *
 * @packageDocumentation
 */
import { spawn } from "node:child_process";
import { isLoopbackUiUrl } from "./uiLoopback.js";

const OPEN_TIMEOUT_MS = 5_000;

/** Optional opener override used by tests to avoid launching a GUI browser. */
export interface UiOpenOptions {
  readonly platform?: NodeJS.Platform;
  readonly opener?: { readonly cmd: string; readonly args: readonly string[] };
  readonly skipLaunch?: boolean;
}

function commandFor(platform: NodeJS.Platform): { readonly cmd: string; readonly args: readonly string[] } {
  if (platform === "darwin") return { cmd: "open", args: [] };
  if (platform === "win32") return { cmd: "cmd", args: ["/c", "start", ""] };
  return { cmd: "xdg-open", args: [] };
}

function spawnBrowser(cmd: string, args: readonly string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(cmd, [...args], { detached: true, stdio: "ignore", timeout: OPEN_TIMEOUT_MS });
    child.once("error", () => {
      resolve(false);
    });
    child.once("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}

/** Open the default browser to a loopback UI URL. Returns false when the opener fails. */
export async function openUiBrowser(url: string, options: UiOpenOptions = {}): Promise<boolean> {
  if (!isLoopbackUiUrl(url)) return false;
  const spec = options.opener ?? commandFor(options.platform ?? process.platform);
  if (options.skipLaunch === true) return spec.cmd.length > 0;
  return spawnBrowser(spec.cmd, [...spec.args, url]);
}

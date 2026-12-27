/**
 * Cross-platform default-browser opener for the loopback UI. Failures are non-fatal.
 *
 * @packageDocumentation
 */
import { spawn } from "node:child_process";
import { isLoopbackUiUrl } from "./uiLoopback.js";

function commandFor(platform: NodeJS.Platform): { readonly cmd: string; readonly args: readonly string[] } {
  if (platform === "darwin") return { cmd: "open", args: [] };
  if (platform === "win32") return { cmd: "cmd", args: ["/c", "start", ""] };
  return { cmd: "xdg-open", args: [] };
}

const OPEN_TIMEOUT_MS = 5_000;

function spawnBrowser(cmd: string, args: readonly string[], url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(cmd, [...args, url], { detached: true, stdio: "ignore", timeout: OPEN_TIMEOUT_MS });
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
export async function openUiBrowser(url: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (!isLoopbackUiUrl(url)) return false;
  const spec = commandFor(platform);
  return spawnBrowser(spec.cmd, spec.args, url);
}

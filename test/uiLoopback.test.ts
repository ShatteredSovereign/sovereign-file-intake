import { describe, expect, it } from "vitest";
import { maskEin, maskSsn, maskTinInText, maskTinValue } from "../src/tinMask.js";
import { parseUiCliArgs } from "../src/uiCli.js";
import {
  enforceUiSecurity,
  generateUiToken,
  headerString,
  isMutatingMethod,
  presentedSessionToken,
  sessionCookieHeader,
  tokensMatch,
} from "../src/uiGuard.js";
import { bodyString, readJsonBody, sendJson, sendRedirect, sendText } from "../src/uiHttp.js";
import {
  assertUiBindHost,
  isAllowedHostHeader,
  isAllowedOriginHeader,
  isLoopbackUiUrl,
  loopbackUiUrl,
  parseUiPort,
} from "../src/uiLoopback.js";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";

function fakeRes(): { res: ServerResponse; status: () => number; body: () => string; headers: () => Record<string, unknown> } {
  const req = new IncomingMessage(new Socket());
  const res = new ServerResponse(req);
  let status = 0;
  let body = "";
  let headers: Record<string, unknown> = {};
  res.writeHead = ((code: number, hdrs?: Record<string, unknown>) => {
    status = code;
    headers = hdrs ?? {};
    return res;
  }) as typeof res.writeHead;
  res.end = ((chunk?: unknown) => {
    body = typeof chunk === "string" ? chunk : "";
    return res;
  }) as typeof res.end;
  return { res, status: () => status, body: () => body, headers: () => headers };
}

describe("TIN last-4 masking", () => {
  it("masks EIN and SSN values and never echoes the raw identifier", () => {
    expect(maskEin("12-3456789")).toBe("**-***6789");
    expect(maskEin("123456789")).toBe("**-***6789");
    expect(maskEin(null)).toBeNull();
    expect(maskSsn("123-45-6789")).toBe("***-**-6789");
    expect(maskTinValue("12-3456789")).toBe("**-***6789");
    expect(maskTinValue("123-45-6789")).toBe("***-**-6789");
    expect(maskTinInText("EIN 12-3456789 SSN 123-45-6789")).toBe("EIN **-***6789 SSN ***-**-6789");
    expect(maskTinInText("EIN 12-3456789")).not.toContain("12-3456789");
    expect(maskEin("12")).toBe("**-*******");
  });
});

describe("loopback bind and token helpers", () => {
  it("accepts only loopback hosts and ephemeral ports", () => {
    expect(assertUiBindHost("127.0.0.1")).toBe("127.0.0.1");
    expect(assertUiBindHost("localhost")).toBe("127.0.0.1");
    expect(() => assertUiBindHost("0.0.0.0")).toThrow(/127\.0\.0\.1/);
    expect(() => assertUiBindHost("::")).toThrow(/refused/);
    expect(parseUiPort(undefined)).toBe(0);
    expect(parseUiPort("0")).toBe(0);
    expect(parseUiPort("8080")).toBe(8080);
    expect(() => parseUiPort("nope")).toThrow(/integer/);
    expect(() => parseUiPort("70000")).toThrow(/integer/);
    expect(isAllowedHostHeader("127.0.0.1:9", 9)).toBe(true);
    expect(isAllowedHostHeader("localhost:9", 9)).toBe(true);
    expect(isAllowedHostHeader("evil.example:9", 9)).toBe(false);
    expect(isAllowedHostHeader(undefined, 9)).toBe(false);
    expect(isAllowedOriginHeader(undefined, 9)).toBe(true);
    expect(isAllowedOriginHeader("http://127.0.0.1:9", 9)).toBe(true);
    expect(isAllowedOriginHeader("http://evil.example", 9)).toBe(false);
    expect(loopbackUiUrl(1234)).toBe("http://127.0.0.1:1234/");
    expect(isLoopbackUiUrl("http://127.0.0.1:1234/?token=abc")).toBe(true);
    expect(isLoopbackUiUrl("http://example.com/")).toBe(false);
  });

  it("generates 32-byte hex tokens and compares them in constant time", () => {
    const token = generateUiToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(tokensMatch(token, token)).toBe(true);
    expect(tokensMatch("0".repeat(64), token)).toBe(false);
    expect(tokensMatch(undefined, token)).toBe(false);
    expect(tokensMatch("short", token)).toBe(false);
    expect(headerString("abc")).toBe("abc");
    expect(headerString(["abc"])).toBeUndefined();
    expect(sessionCookieHeader(token)).toContain("HttpOnly");
    expect(isMutatingMethod("POST")).toBe(true);
    expect(isMutatingMethod("GET")).toBe(false);
  });

  it("parses ui CLI flags and rejects unknown options", () => {
    expect(parseUiCliArgs([]).port).toBe(0);
    expect(parseUiCliArgs(["--port", "0", "--no-open"]).noOpen).toBe(true);
    expect(parseUiCliArgs(["--port"]).error).toContain("--port requires a value.");
    expect(parseUiCliArgs(["--bogus"]).error).toContain("Unknown option");
    expect(parseUiCliArgs(["extra"]).error).toContain("Unexpected argument");
    expect(parseUiCliArgs(["--port", "nope"]).error).toContain("integer");
  });
});

describe("UI HTTP helpers", () => {
  it("writes security headers and reads JSON bodies", async () => {
    const json = fakeRes();
    sendJson(json.res, 200, { ok: true });
    expect(json.status()).toBe(200);
    expect(json.headers()["X-Frame-Options"]).toBe("DENY");
    expect(json.headers()["Cache-Control"]).toBe("no-store");
    const text = fakeRes();
    sendText(text.res, 200, { contentType: "text/plain; charset=utf-8", body: "hi" });
    expect(text.body()).toBe("hi");
    const redirect = fakeRes();
    sendRedirect(redirect.res, "/", { "Set-Cookie": "sfi_session=abc" });
    expect(redirect.status()).toBe(302);
    expect(redirect.headers().Location).toBe("/");
    expect(bodyString({ path: "a" }, "path")).toBe("a");
    expect(bodyString({}, "path")).toBe("");

    const req = new IncomingMessage(new Socket());
    const pending = readJsonBody(req);
    req.emit("data", Buffer.from('{"folder":"x"}'));
    req.emit("end");
    await expect(pending).resolves.toEqual({ ok: true, data: { folder: "x" } });

    const bad = new IncomingMessage(new Socket());
    const badPending = readJsonBody(bad);
    bad.emit("data", Buffer.from("{"));
    bad.emit("end");
    expect((await badPending).ok).toBe(false);

    const arr = new IncomingMessage(new Socket());
    const arrPending = readJsonBody(arr);
    arr.emit("data", Buffer.from("[]"));
    arr.emit("end");
    expect((await arrPending).ok).toBe(false);
  });
});

describe("session token presentation", () => {
  it("reads session tokens from header, bearer, cookie, and query", () => {
    const req = new IncomingMessage(new Socket());
    req.headers["x-sfi-session"] = "a".repeat(64);
    expect(presentedSessionToken(req, new URL("http://127.0.0.1/"))).toBe("a".repeat(64));
    const bearer = new IncomingMessage(new Socket());
    bearer.headers.authorization = `Bearer ${"b".repeat(64)}`;
    expect(presentedSessionToken(bearer, new URL("http://127.0.0.1/"))).toBe("b".repeat(64));
    const cookie = new IncomingMessage(new Socket());
    cookie.headers.cookie = `sfi_session=${"c".repeat(64)}`;
    expect(presentedSessionToken(cookie, new URL("http://127.0.0.1/"))).toBe("c".repeat(64));
    const query = new IncomingMessage(new Socket());
    expect(presentedSessionToken(query, new URL(`http://127.0.0.1/?token=${"d".repeat(64)}`))).toBe("d".repeat(64));
    const staleCookie = new IncomingMessage(new Socket());
    staleCookie.headers.cookie = `sfi_session=${"e".repeat(64)}`;
    expect(presentedSessionToken(staleCookie, new URL(`http://127.0.0.1/?token=${"f".repeat(64)}`))).toBe("f".repeat(64));
  });

  it("rejects bad host, origin, session, and CSRF", () => {
    const secrets = { sessionToken: "a".repeat(64), csrfToken: "b".repeat(64) };
    const url = new URL("http://127.0.0.1/");
    const hostFail = fakeRes();
    const hostReq = new IncomingMessage(new Socket());
    hostReq.headers.host = "evil.example:9";
    expect(enforceUiSecurity({ req: hostReq, res: hostFail.res, port: 9, secrets, url })).toBe(false);
    expect(hostFail.status()).toBe(403);

    const originFail = fakeRes();
    const originReq = new IncomingMessage(new Socket());
    originReq.headers.host = "127.0.0.1:9";
    originReq.headers.origin = "http://evil.example";
    expect(enforceUiSecurity({ req: originReq, res: originFail.res, port: 9, secrets, url })).toBe(false);

    const sessionFail = fakeRes();
    const sessionReq = new IncomingMessage(new Socket());
    sessionReq.headers.host = "127.0.0.1:9";
    expect(enforceUiSecurity({ req: sessionReq, res: sessionFail.res, port: 9, secrets, url })).toBe(false);
    expect(sessionFail.status()).toBe(401);

    const csrfFail = fakeRes();
    const csrfReq = new IncomingMessage(new Socket());
    csrfReq.method = "POST";
    csrfReq.headers.host = "127.0.0.1:9";
    csrfReq.headers["x-sfi-session"] = secrets.sessionToken;
    expect(enforceUiSecurity({ req: csrfReq, res: csrfFail.res, port: 9, secrets, url })).toBe(false);
    expect(csrfFail.status()).toBe(403);
  });
});

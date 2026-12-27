/**
 * Self-contained HTML, CSS, and browser script for the loopback CPA intake UI.
 *
 * @packageDocumentation
 */
import { PACKAGE_VERSION } from "./feedback.js";
import { LICENSE_CLIENT_JS, LICENSE_PANEL_HTML } from "./uiLicense.js";

function option(value: string, label: string): string {
  return `<option value="${value}">${label}</option>`;
}

/** HTML document served at `/`. Tokens stay in JS memory after bootstrap. */
export function renderUiPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sovereign File Intake</title>
  <link rel="stylesheet" href="/app.css">
</head>
<body>
  <header>
    <h1>Sovereign File Intake</h1>
    <p class="muted">Local CPA intake UI · v${PACKAGE_VERSION} · loopback only · BYOK-only Sovereign Suite · built with Grok Build</p>
  </header>
  <main>
    <section class="card" id="session-card">
      <h2>Session</h2>
      <p id="session-status" class="muted">Authenticating local session…</p>
      <button type="button" class="secondary" id="shutdown-btn">Shut down UI</button>
    </section>
${LICENSE_PANEL_HTML}
    <section class="card">
      <h2>Entity Profile</h2>
      <label for="profile-path">entity-profile.json path or folder</label>
      <input id="profile-path" type="text" autocomplete="off" spellcheck="false">
      <button type="button" id="profile-btn">Load profile</button>
      <div id="profile-view" class="muted">EIN/TIN values display as last-4 masks only.</div>
    </section>
    <section class="card">
      <h2>Folder Scan and CPA Review</h2>
      <div class="row">
        <div>
          <label for="folder-path">Client folder</label>
          <input id="folder-path" type="text" autocomplete="off" spellcheck="false">
        </div>
        <div>
          <label for="engagement">Engagement checklist</label>
          <select id="engagement">
            ${option("1040", "1040 individual")}
            ${option("1120-S", "1120-S S corporation")}
            ${option("1065", "1065 partnership")}
            ${option("1120", "1120 C corporation")}
            ${option("bookkeeping", "Bookkeeping")}
            ${option("audit_review_compilation", "Audit / review / compilation")}
          </select>
        </div>
      </div>
      <button type="button" id="scan-btn">Scan folder</button>
      <div id="dropzone" class="dropzone" tabindex="0">
        <p>Drag and drop bank statements, trial balances, W-2/1099, payroll, or sales-tax files here.</p>
        <label for="file-picker">Or choose files</label>
        <input id="file-picker" type="file" multiple>
      </div>
      <div id="scan-view"></div>
    </section>
    <section class="card">
      <h2>Client Intake Packet</h2>
      <label for="output-path">Safe output directory</label>
      <input id="output-path" type="text" autocomplete="off" spellcheck="false">
      <button type="button" id="packet-btn">Build intake packet</button>
      <p id="packet-status" class="muted">Writes classifications, gaps, routing, and collision-safe copies.</p>
    </section>
  </main>
  <script src="/app.js"></script>
</body>
</html>
`;
}

/** Application stylesheet served at `/app.css`. */
export const UI_STYLES = `:root {
  color-scheme: light;
  --bg: #f4f1ea;
  --ink: #1d2430;
  --muted: #5c6570;
  --card: #fffdf8;
  --line: #d7d0c3;
  --accent: #1f4d3a;
  --warn: #8a3b12;
  --bad: #8b1e1e;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font: 16px/1.45 "Segoe UI", "Helvetica Neue", sans-serif;
  background: var(--bg);
  color: var(--ink);
}
header, main { max-width: 980px; margin: 0 auto; padding: 1.25rem; }
header { padding-bottom: 0; }
h1 { margin: 0 0 0.35rem; font-size: 1.6rem; }
.muted { color: var(--muted); }
.card {
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 1rem 1.1rem;
  margin: 1rem 0;
}
label { display: block; margin: 0.6rem 0 0.25rem; font-weight: 600; }
input, select, button, textarea {
  font: inherit;
  padding: 0.45rem 0.6rem;
  border-radius: 8px;
  border: 1px solid var(--line);
}
input, select, textarea { width: 100%; background: #fff; }
button {
  background: var(--accent);
  color: #fff;
  border-color: var(--accent);
  cursor: pointer;
  margin-top: 0.75rem;
}
button.secondary { background: #fff; color: var(--ink); }
table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
th, td { text-align: left; padding: 0.4rem 0.35rem; border-bottom: 1px solid var(--line); vertical-align: top; }
.warn { color: var(--warn); }
.bad { color: var(--bad); }
.row { display: grid; gap: 0.75rem; grid-template-columns: 1fr 1fr; }
.dropzone {
  margin-top: 0.9rem;
  padding: 1rem;
  border: 2px dashed var(--line);
  border-radius: 12px;
  background: #fff;
}
.dropzone.active { border-color: var(--accent); background: #eef6f1; }
@media (max-width: 720px) { .row { grid-template-columns: 1fr; } }
`;

/** Application script served at `/app.js`. */
export const UI_CLIENT_JS = `(function () {
  var params = new URLSearchParams(window.location.search);
  var token = params.get("token") || window.sessionStorage.getItem("sfiToken") || "";
  if (token) window.sessionStorage.setItem("sfiToken", token);
  if (params.has("token")) window.history.replaceState({}, "", "/");
  var csrf = "";

  function el(id) { return document.getElementById(id); }
  function setText(id, text, cls) {
    var node = el(id);
    if (!node) return;
    node.className = cls || "";
    node.textContent = text;
  }
  function headers(mutating) {
    var out = { "x-sfi-session": token };
    if (mutating) {
      out["content-type"] = "application/json";
      out["x-sfi-csrf"] = csrf;
    }
    return out;
  }
  function api(path, body) {
    var mutating = body !== undefined;
    return fetch(path, {
      method: mutating ? "POST" : "GET",
      headers: headers(mutating),
      credentials: "same-origin",
      body: mutating ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
    });
  }
  function apiDelete(path) {
    return fetch(path, {
      method: "DELETE",
      headers: headers(true),
      credentials: "same-origin"
    }).then(function (res) {
      return res.json().then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
    });
  }
  function cell(text) {
    var td = document.createElement("td");
    td.textContent = text;
    return td;
  }
  function renderProfile(profile) {
    var view = el("profile-view");
    if (!view) return;
    view.textContent = "";
    var regs = (profile.stateRegistrations || []).map(function (row) {
      return row.state + " " + row.accountNumber;
    }).join(", ");
    var lines = [
      "Name: " + (profile.legalName || profile.entityName || ""),
      "Type: " + (profile.entityType || "none"),
      "EIN: " + (profile.einMasked || "none"),
      "Tax year: " + (profile.taxYear || "none"),
      "State: " + (profile.state || profile.filingState || "none"),
      "Year end: " + profile.fiscalYearEnd,
      "Method: " + profile.accountingMethod,
      "Registrations: " + (regs || "none")
    ];
    view.textContent = lines.join(" · ");
  }
  function renderScan(result) {
    var view = el("scan-view");
    if (!view) return;
    view.textContent = "";
    var summary = document.createElement("p");
    summary.textContent = "Completion " + result.gaps.completionPercent.toFixed(1) + "% · missing " + result.gaps.missing.join(", ");
    view.appendChild(summary);
    if (result.hygieneWarnings.length) {
      var warn = document.createElement("p");
      warn.className = "warn";
      warn.textContent = "TIN hygiene: " + result.hygieneWarnings.join("; ");
      view.appendChild(warn);
    }
    var table = document.createElement("table");
    var head = document.createElement("tr");
    ["File", "Type", "Confidence", "Module", "Year", "Hygiene"].forEach(function (label) {
      var th = document.createElement("th");
      th.textContent = label;
      head.appendChild(th);
    });
    table.appendChild(head);
    result.files.forEach(function (file) {
      var tr = document.createElement("tr");
      tr.appendChild(cell(file.sourceName));
      tr.appendChild(cell(file.docType));
      tr.appendChild(cell((Number(file.confidence) * 100).toFixed(0) + "%"));
      tr.appendChild(cell(file.routeTool || file.routeAction || "manual-review"));
      tr.appendChild(cell(file.taxYear === null ? "unknown" : String(file.taxYear)));
      tr.appendChild(cell(file.hygieneDetected ? file.hygieneReason : "ok"));
      table.appendChild(tr);
    });
    view.appendChild(table);
  }

  api("/api/session").then(function (out) {
    if (!out.ok) { setText("session-status", out.data.error || "Session failed", "bad"); return; }
    csrf = out.data.csrfToken || "";
    setText("session-status", "Loopback session ready. EIN/TIN values stay masked.", "muted");
    loadLicense();
  }).catch(function () { setText("session-status", "Session failed", "bad"); });
${LICENSE_CLIENT_JS}

  el("profile-btn").addEventListener("click", function () {
    api("/api/profile", { path: el("profile-path").value }).then(function (out) {
      if (!out.ok) { setText("profile-view", out.data.error || "Profile load failed", "bad"); return; }
      renderProfile(out.data.profile);
    });
  });
  function scanFolder() {
    api("/api/scan", { folder: el("folder-path").value, engagement: el("engagement").value }).then(function (out) {
      if (!out.ok) { setText("scan-view", out.data.error || "Scan failed", "bad"); return; }
      renderScan(out.data);
    });
  }
  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || "");
        var comma = result.indexOf(",");
        resolve({ name: file.name, contentBase64: comma >= 0 ? result.slice(comma + 1) : result });
      };
      reader.onerror = function () { reject(new Error("read failed")); };
      reader.readAsDataURL(file);
    });
  }
  function uploadFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    Promise.all(files.map(fileToBase64)).then(function (payload) {
      return api("/api/upload", {
        folder: el("folder-path").value,
        engagement: el("engagement").value,
        files: payload
      });
    }).then(function (out) {
      if (!out.ok) { setText("scan-view", out.data.error || "Upload failed", "bad"); return; }
      if (out.data.folder) el("folder-path").value = out.data.folder;
      renderScan(out.data);
    }).catch(function () { setText("scan-view", "Upload failed", "bad"); });
  }
  el("scan-btn").addEventListener("click", scanFolder);
  el("engagement").addEventListener("change", function () {
    if (el("folder-path").value) scanFolder();
  });
  el("file-picker").addEventListener("change", function (event) {
    uploadFiles(event.target.files);
  });
  (function bindDropzone() {
    var zone = el("dropzone");
    if (!zone) return;
    zone.addEventListener("dragover", function (event) {
      event.preventDefault();
      zone.classList.add("active");
    });
    zone.addEventListener("dragleave", function () { zone.classList.remove("active"); });
    zone.addEventListener("drop", function (event) {
      event.preventDefault();
      zone.classList.remove("active");
      uploadFiles(event.dataTransfer && event.dataTransfer.files);
    });
  })();
  el("packet-btn").addEventListener("click", function () {
    api("/api/packet", {
      folder: el("folder-path").value,
      outputDir: el("output-path").value,
      engagement: el("engagement").value,
      profilePath: el("profile-path").value
    }).then(function (out) {
      if (!out.ok) { setText("packet-status", out.data.error || "Packet build failed", "bad"); return; }
      setText("packet-status", "Wrote " + out.data.fileCount + " files to " + out.data.outputDir, "muted");
    });
  });
  el("shutdown-btn").addEventListener("click", function () {
    api("/api/shutdown", {}).then(function () {
      setText("session-status", "UI shut down.", "muted");
    });
  });
})();
`;

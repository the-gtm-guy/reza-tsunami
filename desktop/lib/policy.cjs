"use strict";
/**
 * Pure, Electron-free helpers for the desktop shell (desktop/main.cjs).
 * Kept free of the `electron` module so the repo's Node test runner can exercise every rule here.
 */
const net = require("node:net");
const http = require("node:http");
const path = require("node:path");

/** Stable loopback origin so localStorage drafts and the saved theme survive restarts. */
const DEFAULT_PORT = 47321;
/** The embedded server is only ever reachable from this machine (loopback, never a wildcard address). */
const LOOPBACK_HOST = "127.0.0.1";
/** The only protocols the app will hand to the operating system. */
const EXTERNAL_PROTOCOLS = Object.freeze(["https:", "http:", "mailto:"]);
/** The app-server's own identity from /api/health (guards against a foreign process on the port). */
const HEALTH_SERVICE = "reza-tsunami";
/** Names the user's config.env may never override: they define the sandbox the server runs in. */
const RESERVED_ENV = Object.freeze(new Set(["PORT", "HOSTNAME", "NODE_ENV", "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_PATH", "NODE_EXTRA_CA_CERTS", "NEXT_OUTPUT"]));

/** True when `url` may be opened with shell.openExternal(): https, http or mailto only. */
function isExternalUrlAllowed(url) {
  try {
    return EXTERNAL_PROTOCOLS.includes(new URL(String(url)).protocol);
  } catch {
    return false;
  }
}

/** The local origin, e.g. http://127.0.0.1:47321 */
function originFor(port) {
  return `http://${LOOPBACK_HOST}:${port}`;
}

/** True when `url` is the app's own loopback origin (blob: URLs count when they wrap that origin). */
function isLocalUrl(url, port) {
  try {
    const u = new URL(String(url));
    if (u.protocol === "blob:") return new URL(u.pathname).origin === originFor(port);
    return u.origin === originFor(port);
  } catch {
    return false;
  }
}

/** Keeps only a base file name from a server-supplied download name, ASCII-safe for the Save dialog. */
function safeDownloadName(name) {
  const base = path.basename(String(name || "").replace(/\\/g, "/")).replace(/[\u0000-\u001f<>:"|?*]/g, "").trim();
  return base && base !== "." && base !== ".." ? base.slice(0, 180) : "download";
}

/** Minimal KEY=VALUE parser for <userData>/config.env (comments, blank lines, quotes, `export `). */
function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.endsWith(q) && v.length >= 2) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, "");
    out[m[1]] = v;
  }
  return out;
}

/** Environment for the embedded server: the app's fixed settings always win over config.env. */
function buildServerEnv(baseEnv, userEnv, port) {
  const env = { ...baseEnv };
  const applied = [];
  const ignored = [];
  for (const [k, v] of Object.entries(userEnv || {})) {
    if (RESERVED_ENV.has(k) || /^(?:DYLD_|LD_)/.test(k)) ignored.push(k);
    else {
      env[k] = v;
      applied.push(k);
    }
  }
  // Solo, local use: the sliding-window limiter exists for shared deployments. It is on unless
  // the user's config.env explicitly sets RATE_LIMIT_ENABLED.
  if (!applied.includes("RATE_LIMIT_ENABLED")) env.RATE_LIMIT_ENABLED = "false";
  Object.assign(env, {
    ELECTRON_RUN_AS_NODE: "1",
    HOSTNAME: LOOPBACK_HOST,
    PORT: String(port),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  return { env, applied, ignored };
}

/** Resolves true when nothing is listening on host:port (bind test; the probe server is closed again). */
function isPortFree(port, host = LOOPBACK_HOST) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => resolve(false));
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

/** Ephemeral loopback port chosen by the OS. */
function ephemeralPort(host = LOOPBACK_HOST) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen({ port: 0, host, exclusive: true }, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Prefer the fixed port; if an unrelated process owns it, fall back to an ephemeral one. */
async function pickPort(preferred = DEFAULT_PORT, host = LOOPBACK_HOST) {
  if (await isPortFree(preferred, host)) return { port: preferred, fellBack: false };
  return { port: await ephemeralPort(host), fellBack: true };
}

/** GET http://127.0.0.1:<port>/api/health once. Resolves { ok, status, body } and never throws. */
function probeHealth(port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get({ host: LOOPBACK_HOST, port, path: "/api/health", timeout: timeoutMs }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        let body = null;
        try {
          body = JSON.parse(data);
        } catch {
          /* not JSON */
        }
        resolve({ ok: Boolean(res.statusCode === 200 && body && body.service === HEALTH_SERVICE && body.status === "ok"), status: res.statusCode, body });
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve({ ok: false, status: 0, body: null }));
  });
}

/**
 * Polls /api/health until it reports the app-server's own healthy identity.
 * `isAlive()` lets the caller abort early when the child process has already exited.
 */
async function waitForHealth(port, { timeoutMs = 20000, intervalMs = 250, isAlive = () => true, probe = probeHealth } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    if (!isAlive()) return { ok: false, reason: "exited", last };
    last = await probe(port);
    if (last.ok) return { ok: true, last };
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { ok: false, reason: "timeout", last };
}

/** Where the staged Next.js standalone server lives: Resources/app-server when packaged. */
function serverEntry({ isPackaged, resourcesPath, desktopDir }) {
  return path.join(isPackaged ? resourcesPath : desktopDir, "app-server", "server.js");
}

/** Keeps the last `max` lines of child output for the startup-error page. */
function createLogTail(max = 200) {
  const lines = [];
  return {
    push(chunk) {
      for (const l of String(chunk).split(/\r?\n/)) if (l.length) lines.push(l);
      while (lines.length > max) lines.shift();
    },
    text: () => lines.join("\n"),
    lines: () => lines.slice(),
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Self-contained local pages (loaded as data: URLs; no scripts, no remote assets). */
function loadingPageHtml(productName) {
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(productName)}</title>
<style>html,body{height:100%;margin:0;font:15px -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;background:#0f172a;color:#e2e8f0}
main{height:100%;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px}h1{font-size:18px;margin:0}p{margin:0;color:#94a3b8}</style>
<main><h1>${escapeHtml(productName)}</h1><p>Starting the local resume engine…</p></main>`;
}

function errorPageHtml({ productName, message, logText, logFile }) {
  return `<!doctype html><meta charset="utf-8"><title>${escapeHtml(productName)} — could not start</title>
<style>body{margin:0;padding:32px;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;background:#0f172a;color:#e2e8f0}
h1{font-size:20px;margin:0 0 8px}p{color:#cbd5e1;line-height:1.5;max-width:720px}pre{background:#020617;border:1px solid #334155;border-radius:8px;padding:14px;overflow:auto;max-height:55vh;font:12px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap}code{background:#1e293b;padding:1px 5px;border-radius:4px}</style>
<h1>${escapeHtml(productName)} could not start its local engine</h1>
<p>${escapeHtml(message)}</p>
<p>Nothing was uploaded anywhere — the app runs entirely on this Mac. Choose <code>File → Restart App</code> to try again, or quit and reopen. The full log is at <code>${escapeHtml(logFile || "(no log file)")}</code>.</p>
<pre>${escapeHtml(logText || "(no output captured)")}</pre>`;
}

module.exports = {
  DEFAULT_PORT,
  LOOPBACK_HOST,
  EXTERNAL_PROTOCOLS,
  HEALTH_SERVICE,
  RESERVED_ENV,
  isExternalUrlAllowed,
  originFor,
  isLocalUrl,
  safeDownloadName,
  parseEnvFile,
  buildServerEnv,
  isPortFree,
  ephemeralPort,
  pickPort,
  probeHealth,
  waitForHealth,
  serverEntry,
  createLogTail,
  escapeHtml,
  loadingPageHtml,
  errorPageHtml,
};

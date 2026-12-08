/**
 * macOS desktop packaging (desktop/): static + behavioral checks that need no Electron, no network
 * and no build. The real standalone-server end-to-end run lives in desktop/scripts/verify-standalone.mjs.
 *
 * Covers: conditional `output: "standalone"`, the Electron main process's security rules (loopback
 * only, contextIsolation, sandbox, single instance, external-URL protocol allowlist, Edit-menu
 * shortcuts, clean teardown), the pure helpers in desktop/lib, the generated icon, electron-builder
 * config, the manual-only macOS workflow, and the invariants the desktop work must not disturb.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { inflateSync } from "node:zlib";

import { ICON_SIZE, encodePng, generateIcon } from "../desktop/scripts/generate-icon.mjs";

const require = createRequire(import.meta.url);
const policy = require("../desktop/lib/policy.cjs");
const { buildMenuTemplate } = require("../desktop/lib/menu.cjs");

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
/** Source without comments, so a rule such as "never bind 0.0.0.0" is checked against code only. */
const code = (p: string) =>
  read(p)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

const main = code("desktop/main.cjs");
const policySrc = code("desktop/lib/policy.cjs");

// ---------------------------------------------------------------------------------------------
// 1. next.config.mjs: standalone only on request
// ---------------------------------------------------------------------------------------------
async function configWith(value: string | undefined, tag: string) {
  const prev = process.env.NEXT_OUTPUT;
  if (value === undefined) delete process.env.NEXT_OUTPUT;
  else process.env.NEXT_OUTPUT = value;
  try {
    // A unique query string defeats the ESM module cache so the config is evaluated afresh.
    return (await import(`../next.config.mjs?${tag}`)).default as Record<string, unknown>;
  } finally {
    if (prev === undefined) delete process.env.NEXT_OUTPUT;
    else process.env.NEXT_OUTPUT = prev;
  }
}

test("DT-1 next.config.mjs leaves `output` undefined by default (Vercel, Docker, next start)", async () => {
  const cfg = await configWith(undefined, "default");
  assert.equal(cfg.output, undefined);
  assert.equal("output" in cfg, false, "the key is absent, not merely undefined");
});

test("DT-2 NEXT_OUTPUT=standalone sets output: standalone; any other value does not", async () => {
  assert.equal((await configWith("standalone", "standalone")).output, "standalone");
  for (const [i, v] of ["", "export", "Standalone", "1", "true"].entries()) {
    assert.equal("output" in (await configWith(v, `other${i}`)), false, `NEXT_OUTPUT=${JSON.stringify(v)}`);
  }
});

test("DT-3 the standalone switch changes nothing else in the config", async () => {
  const base = await configWith(undefined, "cmp-a");
  const standalone = await configWith("standalone", "cmp-b");
  const { output, ...rest } = standalone;
  assert.equal(output, "standalone");
  assert.deepEqual(Object.keys(rest).sort(), Object.keys(base).sort());
  assert.equal(rest.poweredByHeader, false);
  assert.deepEqual(rest.serverExternalPackages, ["docx", "pdf-lib", "mammoth", "pdf-parse", "jszip"]);
  assert.match(read("next.config.mjs"), /process\.env\.NEXT_OUTPUT === "standalone" \? \{ output: "standalone" \} : \{\}/);
});

test("DT-4 serverExternalPackages still names every runtime package the desktop bundle verifies", async () => {
  const cfg = await configWith(undefined, "ext");
  const prep = read("desktop/scripts/prepare-standalone.mjs");
  const m = /REQUIRED_RUNTIME_PACKAGES = (\[[^\]]*\])/.exec(prep);
  assert.ok(m, "prepare-standalone declares REQUIRED_RUNTIME_PACKAGES");
  const required = JSON.parse(m![1]) as string[];
  assert.deepEqual([...required].sort(), ["docx", "jszip", "mammoth", "pdf-lib", "pdf-parse"]);
  for (const p of required) assert.ok((cfg.serverExternalPackages as string[]).includes(p), p);
});

// ---------------------------------------------------------------------------------------------
// 2. Electron main process: security rules
// ---------------------------------------------------------------------------------------------
test("DT-5 main process: loopback-only, never 0.0.0.0, fixed port 47321 first", () => {
  assert.equal(policy.LOOPBACK_HOST, "127.0.0.1");
  assert.equal(policy.DEFAULT_PORT, 47321);
  assert.equal(policy.originFor(47321), "http://127.0.0.1:47321");
  for (const src of [main, policySrc]) {
    assert.doesNotMatch(src, /0\.0\.0\.0/);
    assert.doesNotMatch(src, /["']::["']|["']localhost["']/, "no wildcard or name-based bind");
  }
  assert.match(main, /policy\.pickPort\(policy\.DEFAULT_PORT, policy\.LOOPBACK_HOST\)/);
  assert.match(main, /policy\.originFor\(serverPort\)/, "the window only ever loads the loopback origin");
  // Every listen() in the helpers passes an explicit host.
  for (const m of policySrc.matchAll(/\.listen\(\{[^}]*\}/g)) assert.match(m[0], /host/, m[0]);
});

test("DT-6 BrowserWindow is hardened and sized as specified", () => {
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /webSecurity: true/);
  assert.match(main, /allowRunningInsecureContent: false/);
  assert.match(main, /webviewTag: false/);
  assert.doesNotMatch(main, /nodeIntegration: true|contextIsolation: false|sandbox: false|webSecurity: false/);
  assert.doesNotMatch(main, /preload/, "no preload bridge is exposed to the page");
  assert.match(main, /width: 1440/);
  assert.match(main, /height: 920/);
  assert.match(main, /minWidth: 960/);
  assert.match(main, /minHeight: 680/);
});

test("DT-7 single-instance lock: a second launch focuses the existing window", () => {
  assert.match(main, /app\.requestSingleInstanceLock\(\)/);
  assert.match(main, /app\.on\("second-instance"/);
  assert.match(main, /if \(!gotSingleInstanceLock\) \{\s*app\.quit\(\);/);
  const body = /app\.on\("second-instance",[\s\S]*?\n  \}\);/.exec(main)![0];
  for (const call of ["restore()", "show()", "focus()"]) assert.ok(body.includes(call), call);
});

test("DT-8 external links: only https:, http: and mailto: reach shell.openExternal", () => {
  assert.deepEqual([...policy.EXTERNAL_PROTOCOLS].sort(), ["http:", "https:", "mailto:"]);
  for (const ok of ["https://example.com/a?b=1", "http://example.com", "mailto:jane@example.com", "HTTPS://EXAMPLE.COM"]) {
    assert.equal(policy.isExternalUrlAllowed(ok), true, ok);
  }
  for (const bad of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,<script>1</script>",
    "ftp://example.com",
    "smb://host/share",
    "vbscript:msgbox(1)",
    "x-apple.systempreferences:com.apple.preference.security",
    "tel:+14155550100",
    "blob:http://127.0.0.1:47321/abc",
    "not a url",
    "",
    undefined,
    null,
  ]) {
    assert.equal(policy.isExternalUrlAllowed(bad), false, String(bad));
  }
  // Wiring: window.open and navigation both funnel through one guarded opener.
  assert.equal((main.match(/shell\.openExternal\(/g) ?? []).length, 1, "a single call site");
  assert.match(main, /function openExternalIfAllowed\(url\) \{\s*if \(policy\.isExternalUrlAllowed\(url\)\)/);
  assert.match(main, /setWindowOpenHandler\(\(\{ url \}\) => \{\s*openExternalIfAllowed\(url\);\s*return \{ action: "deny" \};/);
  assert.match(main, /contents\.on\("will-navigate", guard\)/);
  assert.match(main, /contents\.on\("will-redirect", guard\)/);
  assert.match(main, /will-attach-webview/);
});

test("DT-9 in-window navigation is restricted to the local origin", () => {
  const p = 47321;
  for (const ok of ["http://127.0.0.1:47321/", "http://127.0.0.1:47321/preview?x=1#y", "blob:http://127.0.0.1:47321/8b1c-uuid"]) {
    assert.equal(policy.isLocalUrl(ok, p), true, ok);
  }
  for (const bad of [
    "http://localhost:47321/",
    "http://127.0.0.1:47322/",
    "https://127.0.0.1:47321/",
    "http://127.0.0.1.evil.example/",
    "http://evil.example/http://127.0.0.1:47321/",
    "http://127.0.0.1:47321@evil.example/",
    "blob:https://evil.example/uuid",
    "file:///Users/me/secret.txt",
    "",
  ]) {
    assert.equal(policy.isLocalUrl(bad, p), false, bad);
  }
  assert.match(main, /if \(policy\.isLocalUrl\(url, serverPort\)\) return;\s*event\.preventDefault\(\);/);
});

test("DT-10 Edit menu: Cmd+C / Cmd+V / Cmd+Z (and X, A, redo) work on macOS", () => {
  const mac = buildMenuTemplate({ productName: "ATS Resume Builder", isMac: true });
  const edit = mac.find((m: { label?: string }) => m.label === "Edit");
  assert.ok(edit, "an Edit menu exists");
  const byRole = Object.fromEntries(edit.submenu.filter((i: { role?: string }) => i.role).map((i: { role: string }) => [i.role, i]));
  assert.equal(byRole.undo.accelerator, "CmdOrCtrl+Z");
  assert.equal(byRole.redo.accelerator, "Shift+CmdOrCtrl+Z");
  assert.equal(byRole.cut.accelerator, "CmdOrCtrl+X");
  assert.equal(byRole.copy.accelerator, "CmdOrCtrl+C");
  assert.equal(byRole.paste.accelerator, "CmdOrCtrl+V");
  assert.equal(byRole.selectAll.accelerator, "CmdOrCtrl+A");
  const labels = mac.map((m: { label?: string }) => m.label);
  assert.deepEqual(labels, ["ATS Resume Builder", "File", "Edit", "View", "Window"]);
  const view = mac.find((m: { label?: string }) => m.label === "View").submenu.map((i: { role?: string }) => i.role);
  for (const r of ["reload", "forceReload", "resetZoom", "zoomIn", "zoomOut"]) assert.ok(view.includes(r), r);
  const app = mac[0].submenu.find((i: { role?: string }) => i.role === "quit");
  assert.equal(app.accelerator, "CmdOrCtrl+Q");
  assert.equal(mac.flatMap((m: { submenu: Array<{ role?: string }> }) => m.submenu).some((i: { role?: string }) => i.role === "toggleDevTools"), false);
  const other = buildMenuTemplate({ productName: "ATS Resume Builder", isMac: false });
  assert.equal(other[0].label, "File", "no macOS application menu elsewhere");
  // main.cjs actually installs it.
  assert.match(main, /Menu\.setApplicationMenu\(\s*Menu\.buildFromTemplate\(\s*buildMenuTemplate\(/);
});

test("DT-11 embedded server: Electron's own Node, loopback env, limiter off, config.env cannot weaken it", () => {
  assert.match(main, /spawn\(process\.execPath, \[entry\]/);
  const { env, applied, ignored } = policy.buildServerEnv({ HOSTNAME: "my-mac.local", PORT: "3000", PATH: "/usr/bin", NODE_ENV: "development" }, {}, 47321);
  assert.equal(env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(env.HOSTNAME, "127.0.0.1", "overrides the shell's machine hostname");
  assert.equal(env.PORT, "47321");
  assert.equal(env.NODE_ENV, "production");
  assert.equal(env.RATE_LIMIT_ENABLED, "false");
  assert.equal(env.PATH, "/usr/bin");
  assert.deepEqual([applied, ignored], [[], []]);

  const user = policy.parseEnvFile(
    ["# comment", "", "TAILOR_OPENAI_API_KEY=sk-test", 'TAILOR_OPENAI_MODEL="gpt-x"', "export TAILOR_ZERO_RETENTION=confirmed # inline", "HOSTNAME=0.0.0.0", "PORT=80", "NODE_OPTIONS=--require /tmp/evil.js", "DYLD_INSERT_LIBRARIES=/tmp/x.dylib", "ELECTRON_RUN_AS_NODE=0", "NODE_ENV=development", "garbage line"].join("\n"),
  );
  const merged = policy.buildServerEnv({ PATH: "/usr/bin" }, user, 47321);
  assert.equal(merged.env.TAILOR_OPENAI_API_KEY, "sk-test");
  assert.equal(merged.env.TAILOR_OPENAI_MODEL, "gpt-x");
  assert.equal(merged.env.TAILOR_ZERO_RETENTION, "confirmed");
  assert.equal(merged.env.HOSTNAME, "127.0.0.1");
  assert.equal(merged.env.PORT, "47321");
  assert.equal(merged.env.NODE_ENV, "production");
  assert.equal(merged.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(merged.env.NODE_OPTIONS, undefined);
  assert.equal(merged.env.DYLD_INSERT_LIBRARIES, undefined);
  assert.deepEqual(merged.applied.sort(), ["TAILOR_OPENAI_API_KEY", "TAILOR_OPENAI_MODEL", "TAILOR_ZERO_RETENTION"]);
  assert.deepEqual(merged.ignored.sort(), ["DYLD_INSERT_LIBRARIES", "ELECTRON_RUN_AS_NODE", "HOSTNAME", "NODE_ENV", "NODE_OPTIONS", "PORT"]);
  // The limiter default can be reversed deliberately, and only by an explicit setting.
  assert.equal(policy.buildServerEnv({}, { RATE_LIMIT_ENABLED: "true" }, 1).env.RATE_LIMIT_ENABLED, "true");
  // config.env is optional: no file means no keys and the app still starts.
  assert.match(main, /if \(!fs\.existsSync\(file\)\) return \{\};/);
});

test("DT-12 server readiness: polls /api/health for 20 s, aborts early if the child dies, shows an error page", async () => {
  assert.match(main, /waitForHealth\(serverPort, \{ timeoutMs: 20000, isAlive: \(\) => !serverExited \}\)/);
  assert.match(policySrc, /pathname|path: "\/api\/health"/);
  let n = 0;
  const probe = async () => (++n < 3 ? { ok: false, status: 0, body: null } : { ok: true, status: 200, body: { status: "ok" } });
  const up = await policy.waitForHealth(1, { timeoutMs: 2000, intervalMs: 5, probe });
  assert.equal(up.ok, true);
  assert.equal(n, 3);
  const dead = await policy.waitForHealth(1, { timeoutMs: 2000, intervalMs: 5, isAlive: () => false, probe: async () => ({ ok: false }) });
  assert.deepEqual([dead.ok, dead.reason], [false, "exited"]);
  const slow = await policy.waitForHealth(1, { timeoutMs: 40, intervalMs: 5, probe: async () => ({ ok: false }) });
  assert.deepEqual([slow.ok, slow.reason], [false, "timeout"]);
  // A foreign process answering 200 on the port is not mistaken for the app server.
  const foreign = http.createServer((_req, res) => res.writeHead(200, { "Content-Type": "text/plain" }).end("hi"));
  await new Promise<void>((r) => foreign.listen({ port: 0, host: "127.0.0.1" }, r));
  const { port } = foreign.address() as net.AddressInfo;
  try {
    assert.equal((await policy.probeHealth(port)).ok, false);
  } finally {
    foreign.closeAllConnections();
    await new Promise((r) => foreign.close(r));
  }
  const page = policy.errorPageHtml({ productName: "ATS Resume Builder", message: "<boom>", logText: "line <1>\nline 2", logFile: "/x/y.log" });
  assert.ok(page.includes("&lt;boom&gt;") && page.includes("line &lt;1&gt;") && page.includes("/x/y.log"));
  assert.doesNotMatch(page, /<script|<boom>/);
});

test("DT-13 port choice: prefer 47321, fall back to an ephemeral loopback port when it is taken", async () => {
  // A port we hold ourselves stands in for "an unrelated app owns 47321".
  const holder = net.createServer();
  await new Promise<void>((r) => holder.listen({ port: 0, host: "127.0.0.1" }, r));
  const taken = (holder.address() as net.AddressInfo).port;
  const fb = await policy.pickPort(taken, "127.0.0.1");
  assert.equal(fb.fellBack, true);
  assert.notEqual(fb.port, taken);
  assert.ok(fb.port > 0 && fb.port < 65536);
  assert.equal(await policy.isPortFree(fb.port), true, "the fallback is genuinely free");
  await new Promise((r) => holder.close(r));
  const free = await policy.pickPort(taken, "127.0.0.1");
  assert.deepEqual(free, { port: taken, fellBack: false });
  assert.match(main, /is in use by another application; using \$\{serverPort\} instead/, "the fallback is logged");
});

test("DT-14 downloads: native Save dialog with the server's intended file name", () => {
  assert.match(main, /ses\.on\("will-download"/);
  assert.match(main, /item\.setSaveDialogOptions\(\{/);
  assert.match(main, /defaultPath: path\.join\(app\.getPath\("downloads"\), name\)/);
  assert.match(main, /policy\.safeDownloadName\(item\.getFilename\(\)\)/);
  for (const [input, expected] of [
    ["Johnny-Scott-Account-Executive-Resume.docx", "Johnny-Scott-Account-Executive-Resume.docx"],
    ["Johnny-Scott-Account-Executive-Resume.pdf", "Johnny-Scott-Account-Executive-Resume.pdf"],
    ["Johnny-Scott-Private-Interview-Brag-Book.md", "Johnny-Scott-Private-Interview-Brag-Book.md"],
    ["../../etc/passwd", "passwd"],
    ["..\\..\\Windows\\evil.exe", "evil.exe"],
    ["a/b\u0000c?.pdf", "bc.pdf"],
    ["", "download"],
    ["..", "download"],
    [undefined, "download"],
  ] as const) {
    assert.equal(policy.safeDownloadName(input), expected, JSON.stringify(input));
  }
  // The shell denies every permission request (camera, microphone, geolocation, notifications …).
  assert.match(main, /setPermissionRequestHandler\(\(_wc, _permission, callback\) => callback\(false\)\)/);
});

test("DT-15 clean teardown: before-quit, window-all-closed, SIGTERM, SIGINT, SIGKILL fallback", () => {
  assert.match(main, /app\.on\("before-quit"/);
  assert.match(main, /app\.on\("window-all-closed", \(\) => \{\s*app\.quit\(\);/);
  assert.match(main, /for \(const sig of \["SIGTERM", "SIGINT"\]\)/);
  assert.match(main, /child\.kill\("SIGTERM"\)/);
  assert.match(main, /child\.kill\("SIGKILL"\)/);
  assert.match(main, /SHUTDOWN_GRACE_MS = 3000/);
  assert.match(main, /process\.on\("exit", killNow\)/, "synchronous last-resort kill");
  assert.match(main, /event\.preventDefault\(\);\s*stopServer\(\)\.finally\(\(\) => app\.quit\(\)\)/, "quit waits for the child to exit");
  assert.match(main, /stopServer\(\)\.finally\(\(\) => app\.exit\(0\)\)/);
});

// ---------------------------------------------------------------------------------------------
// 3. Icon, builder config, workflow, ignores
// ---------------------------------------------------------------------------------------------
test("DT-16 generated icon is a valid 1024x1024 RGBA PNG (pure Node) and deterministic", () => {
  const dir = mkdtempSync(join(tmpdir(), "icon-"));
  try {
    const out = join(dir, "icon.png");
    const info = generateIcon(out);
    assert.equal(info.size, 1024);
    assert.equal(ICON_SIZE, 1024);
    const png = readFileSync(out);
    assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(png.subarray(12, 16).toString("ascii"), "IHDR");
    assert.equal(png.readUInt32BE(16), 1024);
    assert.equal(png.readUInt32BE(20), 1024);
    assert.deepEqual([png[24], png[25]], [8, 6], "8-bit RGBA");
    // Walk the chunks, verify CRCs and that IDAT inflates to exactly (1 + 4*1024) * 1024 bytes.
    let off = 8;
    const idat: Buffer[] = [];
    let ended = false;
    while (off < png.length) {
      const len = png.readUInt32BE(off);
      const type = png.subarray(off + 4, off + 8).toString("ascii");
      const body = png.subarray(off + 8, off + 8 + len);
      const stored = png.readUInt32BE(off + 8 + len);
      let c = 0xffffffff;
      for (const b of png.subarray(off + 4, off + 8 + len)) {
        c ^= b;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      assert.equal((c ^ 0xffffffff) >>> 0, stored, `${type} CRC`);
      if (type === "IDAT") idat.push(body);
      if (type === "IEND") ended = true;
      off += 12 + len;
    }
    assert.ok(ended && off === png.length, "ends cleanly with IEND");
    const raw = inflateSync(Buffer.concat(idat));
    assert.equal(raw.length, (1 + 4 * 1024) * 1024);
    const px = (x: number, y: number) => {
      const o = y * (1 + 4 * 1024) + 1 + x * 4;
      return [raw[o], raw[o + 1], raw[o + 2], raw[o + 3]];
    };
    assert.equal(px(2, 2)[3], 0, "outside the macOS icon plate is transparent");
    assert.equal(px(512, 512 + 400)[3], 255, "the plate is opaque");
    assert.ok(px(400, 350)[0] > 230 && px(400, 350)[3] === 255, "the résumé page is near-white");
    assert.deepEqual(px(690, 700).slice(0, 3).map((v) => v > 120), [false, true, false], "green check badge");
    // Re-encoding the decoded pixels reproduces the file byte for byte (the encoder is deterministic).
    const rgba = Buffer.alloc(1024 * 1024 * 4);
    for (let y = 0; y < 1024; y++) raw.copy(rgba, y * 4096, y * (1 + 4096) + 1, (y + 1) * (1 + 4096));
    assert.equal(createHash("sha256").update(encodePng(rgba)).digest("hex"), createHash("sha256").update(png).digest("hex"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("DT-17 desktop/package.json is isolated and pins Electron + electron-builder", () => {
  const pkg = JSON.parse(read("desktop/package.json"));
  assert.equal(pkg.private, true);
  assert.equal(pkg.main, "main.cjs");
  assert.equal(pkg.type, "commonjs");
  for (const name of ["electron", "electron-builder"]) {
    assert.match(pkg.devDependencies[name], /^\d+\.\d+\.\d+$/, `${name} is pinned exactly`);
  }
  assert.ok(Number(pkg.devDependencies.electron.split(".")[0]) >= 33, "a recent Electron (Node 20+ runtime, runs Next 15.5)");
  assert.equal(pkg.dependencies, undefined, "the shell has no runtime npm dependencies");
  for (const s of ["prepare:server", "verify:server", "dist", "dist:x64", "dist:universal"]) assert.ok(pkg.scripts[s], s);
  assert.ok(existsSync(new URL("../desktop/package-lock.json", import.meta.url)), "desktop has its own lockfile (workflow uses npm ci)");
  const lock = JSON.parse(read("desktop/package-lock.json"));
  assert.equal(lock.packages[""].devDependencies.electron, pkg.devDependencies.electron);
  assert.equal(lock.packages["node_modules/electron"].version, pkg.devDependencies.electron);
  assert.equal(lock.packages["node_modules/electron-builder"].version, pkg.devDependencies["electron-builder"]);
});

test("DT-18 the root package, its lockfile and the web toolchain are untouched by the desktop work", () => {
  const root = JSON.parse(read("package.json"));
  assert.equal(root.name, "ats-resume-scope-header");
  assert.deepEqual(Object.keys(root.scripts).sort(), ["build", "dev", "start", "test"]);
  assert.equal(root.scripts.build, "next build", "no NEXT_OUTPUT in the normal build");
  assert.equal(root.scripts.start, "next start");
  assert.equal(root.engines.node, "24.x");
  assert.match(root.dependencies.zod, /^\^3\./);
  assert.match(root.devDependencies.typescript, /^\^6\./);
  const all = JSON.stringify({ ...root.dependencies, ...root.devDependencies });
  assert.doesNotMatch(all, /electron/, "Electron never enters the web app's dependency graph");
  const lock = read("package-lock.json");
  assert.doesNotMatch(lock, /"node_modules\/electron/, "nor its lockfile");
  assert.deepEqual(JSON.parse(lock).packages[""].engines, { node: "24.x" });
  // tsc only sees src/, so desktop/ cannot affect `npx tsc --noEmit`.
  assert.deepEqual(JSON.parse(read("tsconfig.json")).include, ["next-env.d.ts", "src/**/*.ts", "src/**/*.tsx", ".next/types/**/*.ts"]);
  // The Docker image and Vercel build ignore the desktop workspace.
  assert.ok(read(".dockerignore").split("\n").includes("desktop"));
  assert.doesNotMatch(read("Dockerfile"), /desktop|NEXT_OUTPUT/);
  assert.doesNotMatch(read("vercel.json"), /desktop|NEXT_OUTPUT/);
});

test("DT-19 electron-builder config: ids, unpacked server, macOS targets, unsigned identity", () => {
  const y = read("desktop/electron-builder.yml");
  assert.match(y, /^appId: com\.thegtmguy\.ats-resume-builder$/m);
  assert.match(y, /^productName: ATS Resume Builder$/m);
  assert.match(y, /extraResources:\s*\n\s*- from: app-server\s*\n\s*to: app-server/);
  assert.match(y, /^asar: true$/m);
  const files = /^files:\n((?:  - .*\n)+)/m.exec(y)![1];
  assert.deepEqual(files.trim().split("\n").map((l) => l.replace(/^\s*- /, "")), ["main.cjs", "lib/**/*", "package.json"]);
  assert.doesNotMatch(files, /app-server/, "the server is not packed into app.asar");
  assert.match(y, /^ {2}identity: null$/m);
  assert.match(y, /- target: dmg\s*\n\s*arch: \[arm64\]/);
  assert.match(y, /- target: zip\s*\n\s*arch: \[arm64\]/);
  assert.match(y, /icon: assets\/icon\.png/);
  assert.match(y, /afterPack: scripts\/after-pack\.cjs/);
  assert.doesNotMatch(y, /filter:/, "no extraResources filter: none of them can bring node_modules back");
  for (const f of ["after-pack", "adhoc-sign", "copy-server-modules"]) assert.ok(existsSync(new URL(`../desktop/scripts/${f}.cjs`, import.meta.url)), f);
  assert.equal(typeof require("../desktop/scripts/adhoc-sign.cjs").default, "function");
  const ap = read("desktop/scripts/after-pack.cjs");
  assert.ok(ap.indexOf("copyServerModules(context)") < ap.indexOf("await adhocSign(context)"), "the bundle is completed before it is sealed");
});

test("DT-19b afterPack copies the COMPLETE stage (electron-builder drops node_modules from extraResources)", () => {
  const { copyServerModules, resourcesDirFor, countFiles } = require("../desktop/scripts/copy-server-modules.cjs");
  const dir = mkdtempSync(join(tmpdir(), "afterpack-"));
  try {
    const stage = join(dir, "stage");
    const files: Record<string, string> = {
      "server.js": "1",
      ".next/BUILD_ID": "x",
      ".next/static/chunks/a.js": "a",
      "node_modules/mammoth/package.json": "{}",
      "node_modules/@scope/pkg/index.js": "b",
      "node_modules/docx/dist/index.mjs": "c",
    };
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(stage, p)), { recursive: true });
      writeFileSync(join(stage, p), c);
    }
    const ctx = (platform: string) => ({ electronPlatformName: platform, appOutDir: join(dir, `out-${platform}`), packager: { appInfo: { productFilename: "ATS Resume Builder" } } });
    assert.equal(resourcesDirFor(ctx("darwin")), join(dir, "out-darwin", "ATS Resume Builder.app", "Contents", "Resources"));
    assert.equal(resourcesDirFor(ctx("linux")), join(dir, "out-linux", "resources"));
    for (const platform of ["darwin", "linux"]) {
      const c = ctx(platform);
      // What electron-builder leaves behind: the server without any node_modules.
      const res = resourcesDirFor(c);
      mkdirSync(join(res, "app-server", ".next"), { recursive: true });
      writeFileSync(join(res, "app-server", "server.js"), "1");
      writeFileSync(join(res, "app-server", "stale-file.txt"), "left over");
      const out = copyServerModules(c, stage);
      assert.equal(out.files, Object.keys(files).length);
      assert.equal(countFiles(join(res, "app-server")), countFiles(stage));
      for (const p of Object.keys(files)) assert.equal(readFileSync(join(res, "app-server", p), "utf8"), files[p], p);
      assert.equal(existsSync(join(res, "app-server", "stale-file.txt")), false, "replaced, not merged");
    }
    assert.throws(() => copyServerModules(ctx("linux"), join(dir, "nope")), /prepare-standalone/);
    const bad = join(dir, "bad");
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "server.js"), "1");
    assert.throws(() => copyServerModules(ctx("linux"), bad), /node_modules is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("DT-20 prepare-standalone: builds with NEXT_OUTPUT=standalone and stages server, static and public", () => {
  const s = read("desktop/scripts/prepare-standalone.mjs");
  assert.match(s, /NEXT_OUTPUT: "standalone"/);
  assert.match(s, /\["run", "build"\]/);
  assert.match(s, /join\(repoRoot, "\.next", "static"\), join\(stageDir, "\.next", "static"\)/);
  assert.match(s, /existsSync\(join\(repoRoot, "public"\)\)/);
  assert.match(s, /join\(desktopDir, "app-server"\)/);
  assert.match(s, /desktop\/app-server\/server\.js is missing/);
  assert.match(s, /pdf-parse\/lib\/pdf-parse\.js/);
  assert.match(s, /generateIcon\(/);
  // The optional sharp image optimizer ships CPU-specific binaries; the stage must be pure JavaScript.
  assert.match(s, /for \(const name of \["sharp", "@img"\]\)/);
  assert.match(s, /native binaries are CPU-specific/);
  assert.match(s, /import\.meta\.resolve\(spec\)/, "packages are resolved the way the server loads them (docx via its ESM entry)");
});

test("DT-21 .gitignore keeps desktop build output, local deps and the generated icon out of git", () => {
  const lines = read(".gitignore").split("\n");
  for (const l of ["desktop/app-server/", "desktop/dist/", "desktop/node_modules/", "desktop/assets/icon.png"]) assert.ok(lines.includes(l), l);
  assert.ok(lines.includes(".env"), "existing secret ignores kept");
});

test("DT-22 macOS workflow: manual or v* tag only, Apple Silicon runner, Node 24, verified before packaging", () => {
  const path = existsSync(new URL("../.github/workflows/build-macos-desktop.yml", import.meta.url))
    ? ".github/workflows/build-macos-desktop.yml"
    : "desktop/workflows/build-macos-desktop.yml";
  const w = read(path);
  const on = /^on:\n([\s\S]*?)\n(?=\S)/m.exec(w)![1];
  assert.match(on, /workflow_dispatch:/);
  assert.match(on, /tags:\s*\n\s*- "v\*"/);
  assert.doesNotMatch(on, /pull_request|branches:|schedule:/, "no ordinary pushes, PRs or cron");
  assert.match(on, /type: choice\s*\n\s*default: arm64\s*\n\s*options:\s*\n\s*- arm64\s*\n\s*- x64\s*\n\s*- universal/);
  assert.match(w, /runs-on: macos-latest/);
  assert.match(w, /actions\/setup-node@v4/);
  assert.match(w, /node-version: 24\.x/);
  assert.match(w, /actions\/upload-artifact@v4/);
  const steps = [
    "npm ci --no-audit --no-fund",
    "working-directory: desktop",
    "node desktop/scripts/prepare-standalone.mjs",
    "node desktop/scripts/verify-standalone.mjs --full --port 47321",
    'npx electron-builder --mac dmg zip "--$ARCH" --publish never',
  ];
  let at = -1;
  for (const s of steps) {
    const i = w.indexOf(s, at + 1);
    assert.ok(i > at, `step in order: ${s}`);
    at = i;
  }
  assert.match(w, /ARCH: \$\{\{ inputs\.arch \|\| 'arm64' \}\}/);
  assert.match(w, /if: startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(w, /desktop\/dist\/\*\.dmg/);
  assert.match(w, /desktop\/dist\/\*\.zip/);
});

test("DT-23 README documents the macOS download, Gatekeeper steps and the config.env option", () => {
  const r = read("README.md");
  assert.match(r, /## Download & Run on macOS \(MacBook Air\)/);
  for (const s of ["Open Anyway", "xattr -cr", "47321", "config.env", "Apple Silicon", "workflow_dispatch|Run workflow"]) {
    assert.match(r, new RegExp(s), s);
  }
});

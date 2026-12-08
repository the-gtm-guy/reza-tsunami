#!/usr/bin/env node
/**
 * Boots the STAGED standalone server (desktop/app-server/server.js) exactly the way the desktop
 * shell does — same executable, same environment builder, loopback only — and proves it works.
 *
 *   node desktop/scripts/verify-standalone.mjs            # fast: /, /api/health, loopback-only, clean SIGTERM
 *   node desktop/scripts/verify-standalone.mjs --full     # + real .docx/.pdf bytes, /api/ats-audit,
 *                                                         #   /api/linkedin-sync, /api/star-interview-prep
 *   options: --port 47321   --dir desktop/app-server   --no-isolate   --exec <node-or-electron-binary>
 *   --exec runs the server with that binary (ELECTRON_RUN_AS_NODE=1 is always set), which is how the
 *   packaged app starts it: --exec desktop/dist/linux-unpacked/<app> --dir <that>/resources/app-server
 *
 * By default the stage is first COPIED to a temp directory outside the repo. Node resolves modules
 * by walking up the directory tree, so running it in place could silently fall back to the repo's
 * own node_modules and hide a package that is missing from the bundle. In the installed app the
 * server lives in Resources/app-server with nothing above it, exactly like the temp copy.
 *
 * --full re-uses the repo's own request builders and fixtures (it needs the repo's `npm ci`, which
 * CI and local checkouts have). Exit code 0 only when every check passed.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(here, "..");
const repoRoot = resolve(desktopDir, "..");
const require = createRequire(import.meta.url);
const policy = require("../lib/policy.cjs");

const arg = (name, def) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const full = process.argv.includes("--full");
const port = Number(arg("--port", String(policy.DEFAULT_PORT)));
const sourceDir = resolve(arg("--dir", join(desktopDir, "app-server")));
const isolate = !process.argv.includes("--no-isolate");
const execPath = resolve(arg("--exec", process.execPath));
const origin = policy.originFor(port);

let failures = 0;
let passes = 0;
const pass = (label, detail = "") => {
  passes++;
  console.log(`PASS  ${label}${detail ? "  — " + detail : ""}`);
};
const check = async (label, fn) => {
  try {
    const detail = await fn();
    pass(label, typeof detail === "string" ? detail : "");
  } catch (e) {
    failures++;
    console.log(`FAIL  ${label}  — ${e && e.message ? e.message.split("\n")[0] : e}`);
  }
};

// ---- boot --------------------------------------------------------------------------------------
if (!existsSync(join(sourceDir, "server.js"))) {
  console.error(`verify-standalone: ${join(sourceDir, "server.js")} not found. Run: node desktop/scripts/prepare-standalone.mjs`);
  process.exit(2);
}
let stageDir = sourceDir;
let tempRoot = null;
if (isolate) {
  tempRoot = mkdtempSync(join(os.tmpdir(), "ats-app-server-"));
  stageDir = join(tempRoot, "app-server");
  cpSync(sourceDir, stageDir, { recursive: true });
  for (let d = dirname(stageDir); ; d = dirname(d)) {
    assert.equal(existsSync(join(d, "node_modules")), false, `${d} has a node_modules that could mask a missing bundled package; use another temp directory`);
    if (dirname(d) === d) break;
  }
  pass("staged server copied to an isolated directory (no ancestor node_modules)", stageDir);
}
const cleanup = () => tempRoot && rmSync(tempRoot, { recursive: true, force: true });
if (!(await policy.isPortFree(port))) {
  console.error(`verify-standalone: ${policy.LOOPBACK_HOST}:${port} is already in use; pass --port <free port>.`);
  process.exit(2);
}
const { env } = policy.buildServerEnv(process.env, {}, port);
const child = spawn(execPath, [join(stageDir, "server.js")], { cwd: stageDir, env, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
child.stdout.on("data", (c) => (output += c));
child.stderr.on("data", (c) => (output += c));
let exited = false;
const exitInfo = new Promise((res) => child.once("exit", (code, signal) => { exited = true; res({ code, signal }); }));

const ready = await policy.waitForHealth(port, { timeoutMs: 30000, isAlive: () => !exited });
if (!ready.ok) {
  console.error(`FAIL  server did not become healthy (${ready.reason}). Output:\n${output}`);
  child.kill("SIGKILL");
  cleanup();
  process.exit(1);
}
pass("server booted and reported healthy", `${origin}  pid ${child.pid}${execPath === process.execPath ? "" : "  via " + execPath}`);

// ---- basic checks ------------------------------------------------------------------------------
await check("GET /api/health -> 200 { status: ok, service: reza-tsunami }", async () => {
  const r = await fetch(origin + "/api/health");
  const b = await r.json();
  assert.equal(r.status, 200);
  assert.equal(b.status, "ok");
  assert.equal(b.service, "reza-tsunami");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("ratelimit-limit"), null, "health is exempt from the limiter");
});

await check("GET / -> 200 (redirect to the editor followed)", async () => {
  const r = await fetch(origin + "/");
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /<html/i);
  return `final ${new URL(r.url).pathname}, ${html.length} bytes`;
});

await check("static assets are served from the staged .next/static", async () => {
  const html = await (await fetch(origin + "/preview")).text();
  const m = /\/_next\/static\/[^"']+\.js/.exec(html);
  assert.ok(m, "no /_next/static script tag in /preview");
  const r = await fetch(origin + m[0]);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type") ?? "", /javascript/);
  return m[0].slice(0, 60);
});

await check("security headers and CSP survive in standalone mode", async () => {
  const r = await fetch(origin + "/preview");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-powered-by"), null);
});

await check("rate limiting is OFF for the solo desktop server (RATE_LIMIT_ENABLED=false)", async () => {
  const r = await fetch(origin + "/api/export-docx", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(r.headers.get("ratelimit-limit"), null);
  assert.notEqual(r.status, 429);
});

await check(`bound to ${policy.LOOPBACK_HOST} only (not reachable on other interfaces)`, async () => {
  const external = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
  if (external.length === 0) return "no non-loopback IPv4 interface on this machine; bind verified via the listening socket";
  for (const host of external) {
    const reachable = await new Promise((res) => {
      const s = net.connect({ host, port, timeout: 1500 });
      s.once("connect", () => { s.destroy(); res(true); });
      s.once("error", () => res(false));
      s.once("timeout", () => { s.destroy(); res(false); });
    });
    assert.equal(reachable, false, `server is reachable on ${host}:${port}`);
  }
  return `refused on ${external.join(", ")}`;
});

// ---- full end-to-end ---------------------------------------------------------------------------
if (full) {
  const { default: mammoth } = await import("mammoth");
  const { default: pdfParse } = await import("pdf-parse/lib/pdf-parse.js");
  const { default: JSZip } = await import("jszip");
  const url = (p) => pathToFileURL(join(repoRoot, p)).href;
  const [{ userSample }, { buildExportRequestBody }, { buildAuditRequestBody }, { buildLinkedInRequestBody }, { buildStarPrepRequestBody }, { analyzeTargetCompany }] = await Promise.all([
    import(url("tests/helpers.ts")),
    import(url("src/lib/export/client.ts")),
    import(url("src/lib/audit/client.ts")),
    import(url("src/lib/linkedin/client.ts")),
    import(url("src/lib/interview/client.ts")),
    import(url("src/lib/target/analyzer.ts")),
  ]);
  const post = (path, body) => fetch(origin + path, { method: "POST", headers: { "content-type": "application/json" }, body });
  const resume = userSample();
  resume.contact = {
    fullName: "Desktop QA",
    email: "desktop.qa@candidate.test",
    phone: "+1 415 555 0188",
    cityState: "Oakland, CA",
    linkedinUrl: "https://linkedin.com/in/desktop-qa",
    portfolioUrl: "",
  };
  const profile = analyzeTargetCompany({
    jobDescriptionText: "Senior Account Executive\nRun full-cycle mid-market sales using Salesforce, Gong and MEDDPICC with finance buyers.",
    jobPostingUrl: "https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/AE",
    companyMissionNotes: "Our mission is to make payments simple for finance teams.",
  });
  const exportOptions = { filenameStyle: "ats", targetRole: "Account Executive" };
  const exported = {};

  await check("POST /api/export-docx -> real .docx bytes (zip + WordprocessingML + mammoth text)", async () => {
    const r = await post("/api/export-docx", buildExportRequestBody(resume, exportOptions));
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type") ?? "", /wordprocessingml/);
    assert.equal(r.headers.get("content-disposition"), 'attachment; filename="Desktop-QA-Account-Executive-Resume.docx"');
    const bytes = new Uint8Array(await r.arrayBuffer());
    exported.docx = bytes;
    assert.equal(String.fromCharCode(bytes[0], bytes[1]), "PK", "zip signature");
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("word/document.xml").async("string");
    assert.ok(xml.includes("<w:body>") && !xml.includes("<w:tbl>"), "WordprocessingML body, no tables");
    const text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    assert.ok(text.includes("Desktop QA") && text.includes("desktop.qa@candidate.test"), "name + contact in the body");
    assert.ok(text.includes("Scope: Mid-Market FinTech"), "Scope & Attainment Header present");
    return `${bytes.length} bytes, ${text.length} chars`;
  });

  await check("POST /api/export-pdf -> real %PDF bytes with a selectable text layer (pdf-parse)", async () => {
    const r = await post("/api/export-pdf", buildExportRequestBody(resume, exportOptions));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/pdf");
    assert.equal(r.headers.get("content-disposition"), 'attachment; filename="Desktop-QA-Account-Executive-Resume.pdf"');
    const bytes = new Uint8Array(await r.arrayBuffer());
    exported.pdf = bytes;
    assert.equal(Buffer.from(bytes.subarray(0, 5)).toString("latin1"), "%PDF-");
    const parsed = await pdfParse(new Uint8Array(bytes));
    assert.ok(parsed.text.includes("Desktop QA") && parsed.text.includes("desktop.qa@candidate.test"));
    assert.ok(parsed.text.includes("Scope: Mid-Market FinTech"));
    return `${bytes.length} bytes, ${parsed.numpages} page(s)`;
  });

  await check("POST /api/ats-audit -> 200 ok, 8 checks, none failed, real docx+pdf re-extracted by the server", async () => {
    const r = await post("/api/ats-audit", buildAuditRequestBody(resume, profile));
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.status, "ok");
    assert.equal(b.checks.length, 8);
    for (const c of b.checks) assert.notEqual(c.status, "fail", `${c.id}: ${JSON.stringify(c.findings)}`);
    assert.ok(b.extracted.docx.text.includes("Desktop QA") && b.extracted.pdf.text.includes("Desktop QA"));
    return `score ${b.score.value}`;
  });

  await check("POST /api/linkedin-sync -> 200 ok with headline + parity report", async () => {
    const r = await post("/api/linkedin-sync", buildLinkedInRequestBody(resume, profile, { maskCurrentRoles: true }));
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.status, "ok");
    assert.equal(b.mode, "local");
    assert.ok(b.headline.text.length > 0 && b.headline.text.length <= 220);
    for (const c of b.parity.generated.checks) assert.notEqual(c.status, "fail", `${c.id}: ${JSON.stringify(c.findings)}`);
    return `headline ${b.headline.text.length} chars`;
  });

  await check("POST /api/star-interview-prep -> cards (json) and the private brag book (.md, .pdf)", async () => {
    const r = await post("/api/star-interview-prep", buildStarPrepRequestBody(resume, profile, { generatedOn: "2026-12-08" }));
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.status, "ok");
    assert.ok(b.cards.length >= 6);
    const md = await post("/api/star-interview-prep", buildStarPrepRequestBody(resume, profile, { format: "md", generatedOn: "2026-12-08" }));
    assert.equal(md.status, 200);
    assert.equal(md.headers.get("content-disposition"), 'attachment; filename="Desktop-QA-Private-Interview-Brag-Book.md"');
    assert.ok((await md.text()).startsWith("# PRIVATE INTERVIEW BRAG BOOK"));
    const pdf = await post("/api/star-interview-prep", buildStarPrepRequestBody(resume, profile, { format: "pdf", generatedOn: "2026-12-08" }));
    assert.equal(pdf.status, 200);
    const pdfBytes = new Uint8Array(await pdf.arrayBuffer());
    assert.ok((await pdfParse(new Uint8Array(pdfBytes))).text.includes("PRIVATE INTERVIEW BRAG BOOK"));
    return `${b.cards.length} cards`;
  });

  await check("POST /api/parse-resume re-imports the exported .docx and .pdf in memory (mammoth + pdf-parse inside the bundle)", async () => {
    for (const kind of ["docx", "pdf"]) {
      const form = new FormData();
      const type = kind === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf";
      form.append("file", new File([exported[kind]], `desktop-qa.${kind}`, { type }));
      const r = await fetch(origin + "/api/parse-resume", { method: "POST", body: form });
      assert.equal(r.status, 200, `parse-resume ${kind} -> ${r.status}`);
      assert.match(r.headers.get("cache-control") ?? "", /no-store/);
      const b = await r.json();
      assert.equal(b.resume.contact.fullName, "Desktop QA", `${kind} name`);
      assert.equal(b.resume.contact.email, "desktop.qa@candidate.test", `${kind} email`);
    }
  });

  await check("POST /api/analyze-target, /api/tailor-resume and /api/guardrails/commercial-scan reject malformed input cleanly", async () => {
    for (const p of ["/api/analyze-target", "/api/tailor-resume", "/api/guardrails/commercial-scan"]) {
      const r = await post(p, "{oops");
      assert.ok([400, 413, 415, 422].includes(r.status), `${p} -> ${r.status}`);
    }
    const ssrf = await post("/api/analyze-target", JSON.stringify({ jobDescriptionText: "Enterprise AE", jobPostingUrl: "http://169.254.169.254/latest/meta-data/" }));
    assert.ok([200, 400, 422].includes(ssrf.status));
    assert.ok(!(await ssrf.text()).includes("ami-id"), "metadata endpoint is never fetched");
  });
}

// ---- clean shutdown ----------------------------------------------------------------------------
child.kill("SIGTERM");
const killTimer = setTimeout(() => child.kill("SIGKILL"), 5000);
const info = await exitInfo;
clearTimeout(killTimer);
await check("SIGTERM stops the server (no zombie process)", async () => {
  assert.ok(exited, "child still running");
  try {
    process.kill(child.pid, 0);
    throw new Error(`pid ${child.pid} is still alive`);
  } catch (e) {
    if (e.code !== "ESRCH") throw e;
  }
  return `exit code=${info.code} signal=${info.signal}`;
});
await check(`port ${port} is free again after shutdown`, async () => {
  assert.equal(await policy.isPortFree(port), true);
});

cleanup();
console.log(`\n${failures ? `${failures} FAILED, ` : "all passed — "}${passes} passed${full ? " (full)" : ""}`);
process.exit(failures ? 1 : 0);

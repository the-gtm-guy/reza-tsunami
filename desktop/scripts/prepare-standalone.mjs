#!/usr/bin/env node
/**
 * Builds the root Next.js app as a standalone server and stages it for Electron:
 *
 *   1. NEXT_OUTPUT=standalone `npm run build` (root)      -> .next/standalone/server.js
 *   2. .next/standalone/          -> desktop/app-server/
 *      .next/static/              -> desktop/app-server/.next/static/
 *      public/ (if present)       -> desktop/app-server/public/
 *   3. verifies server.js exists and that mammoth, jszip, pdf-parse, pdf-lib and docx really load
 *      from desktop/app-server/node_modules (not from the repo's node_modules)
 *   4. regenerates desktop/assets/icon.png (pure Node) so electron-builder can make the .icns
 *
 * Usage:  node desktop/scripts/prepare-standalone.mjs [--skip-build]
 *   --skip-build  reuse an existing .next/standalone (it must have been built with NEXT_OUTPUT=standalone)
 *
 * The normal build (Vercel, Docker, `next start`) is untouched: only this script sets NEXT_OUTPUT.
 * NOTE: it rebuilds the repo's `.next/` as a standalone build; run `npm run build` again afterwards
 * if you want a regular `next start` build back.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { generateIcon } from "./generate-icon.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const desktopDir = resolve(here, "..");
const repoRoot = resolve(desktopDir, "..");
const stageDir = join(desktopDir, "app-server");
const skipBuild = process.argv.includes("--skip-build");

/** Packages the exporters, audit and importer need at runtime (see next.config.mjs serverExternalPackages). */
export const REQUIRED_RUNTIME_PACKAGES = ["mammoth", "jszip", "pdf-parse", "pdf-lib", "docx"];

const log = (m) => console.log(`[prepare-standalone] ${m}`);
const fail = (m) => {
  console.error(`[prepare-standalone] ERROR: ${m}`);
  process.exit(1);
};

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", ...opts });
  if (r.status !== 0) fail(`${cmd} ${args.join(" ")} exited with ${r.status ?? r.signal}`);
}

function walk(dir, visit) {
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) walk(p, visit);
    else visit(p);
  }
}

// ---- 1. build --------------------------------------------------------------------------------
const standaloneDir = join(repoRoot, ".next", "standalone");
if (!skipBuild) {
  log("building the Next.js app with NEXT_OUTPUT=standalone …");
  rmSync(join(repoRoot, ".next"), { recursive: true, force: true });
  rmSync(stageDir, { recursive: true, force: true }); // never let a previous stage leak into tracing
  run(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
    cwd: repoRoot,
    env: { ...process.env, NEXT_OUTPUT: "standalone", NEXT_TELEMETRY_DISABLED: "1" },
  });
}
if (!existsSync(join(standaloneDir, "server.js"))) {
  fail(`${relative(repoRoot, standaloneDir)}/server.js is missing. The build did not run with NEXT_OUTPUT=standalone.`);
}

// ---- 2. stage --------------------------------------------------------------------------------
log(`staging into ${relative(repoRoot, stageDir)}/ …`);
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });
// dereference: npm's node_modules may contain symlinks that would dangle once copied into an .app.
cpSync(standaloneDir, stageDir, { recursive: true, dereference: true });
cpSync(join(repoRoot, ".next", "static"), join(stageDir, ".next", "static"), { recursive: true, dereference: true });
if (existsSync(join(repoRoot, "public"))) {
  cpSync(join(repoRoot, "public"), join(stageDir, "public"), { recursive: true, dereference: true });
  log("copied public/");
} else {
  log("no public/ directory in this repo — nothing to copy");
}
// Secrets and desktop-only folders must never ride along inside the installer.
for (const name of readdirSync(stageDir)) {
  if (/^\.env(\..*)?$/.test(name) && name !== ".env.example") rmSync(join(stageDir, name), { force: true });
}
rmSync(join(stageDir, "desktop"), { recursive: true, force: true });
// Next's tracing pulls in the OPTIONAL `sharp` image optimizer and its platform-specific native
// binaries (@img/*). This app renders no next/image, and a native .node/.dylib built for one CPU
// would break x64 / universal builds made on an arm64 runner (and vice versa), so they are not shipped.
for (const name of ["sharp", "@img"]) {
  if (existsSync(join(stageDir, "node_modules", name))) {
    rmSync(join(stageDir, "node_modules", name), { recursive: true, force: true });
    log(`removed optional image-optimizer package ${name} (unused: the app has no next/image)`);
  }
}

// ---- 3. verify -------------------------------------------------------------------------------
if (!existsSync(join(stageDir, "server.js"))) fail("desktop/app-server/server.js is missing after staging.");
if (!existsSync(join(stageDir, ".next", "static"))) fail("desktop/app-server/.next/static is missing after staging.");

const missing = REQUIRED_RUNTIME_PACKAGES.filter((p) => !existsSync(join(stageDir, "node_modules", p, "package.json")));
if (missing.length) {
  fail(`missing from desktop/app-server/node_modules: ${missing.join(", ")}. Check serverExternalPackages in next.config.mjs.`);
}
// Load each package from INSIDE the stage (cwd = stage, NODE_PATH cleared) to prove it is self-contained.
// ESM resolution on purpose: the server loads `docx` through its "import" condition (dist/index.mjs);
// docx's published "require" target (dist/index.cjs) does not exist, even in a normal install.
const loader = `
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
const out = {};
for (const spec of ${JSON.stringify(["mammoth", "jszip", "pdf-parse/lib/pdf-parse.js", "pdf-lib", "docx"])}) {
  const file = fileURLToPath(import.meta.resolve(spec));
  if (!file.startsWith(process.cwd() + sep)) throw new Error(spec + " resolved outside the stage: " + file);
  const mod = await import(spec);
  if (!mod || (typeof mod !== "object" && typeof mod !== "function")) throw new Error(spec + " did not load");
  out[spec] = file.slice(process.cwd().length + 1);
}
console.log(JSON.stringify(out));`;
const probe = spawnSync(process.execPath, ["--input-type=module", "-e", loader], {
  cwd: stageDir,
  env: { ...process.env, NODE_PATH: "" },
  encoding: "utf8",
});
if (probe.status !== 0) fail(`a required package failed to load inside desktop/app-server:\n${probe.stderr || probe.stdout}`);
for (const [name, where] of Object.entries(JSON.parse(probe.stdout.trim().split("\n").pop()))) log(`  ok  ${name.padEnd(27)} -> ${where}`);

// pdf-parse 1.1.1 requires its bundled pdf.js build lazily; prove the files are present.
const pdfJs = join(stageDir, "node_modules", "pdf-parse", "lib", "pdf.js");
if (!existsSync(pdfJs) || readdirSync(pdfJs).length === 0) fail("pdf-parse's bundled pdf.js build is missing from the stage.");

// Native add-ons are architecture specific. The server itself is pure JavaScript; report any binary
// so a cross-arch (x64 / universal) build is never surprised by an arm64-only .node file.
const natives = [];
walk(stageDir, (p) => {
  if (/\.(node|dylib|so)$/.test(p)) natives.push(relative(stageDir, p));
});
if (natives.length) {
  fail(`native binaries are CPU-specific and would break x64 / universal builds. Found:\n    ${natives.join("\n    ")}`);
}
log("no native binaries staged (pure JavaScript server: safe for arm64, x64 and universal builds)");

let bytes = 0;
let files = 0;
walk(stageDir, (p) => {
  bytes += statSync(p).size;
  files++;
});
log(`staged ${files} files, ${(bytes / 1048576).toFixed(1)} MiB`);

// ---- 4. icon ---------------------------------------------------------------------------------
const icon = generateIcon(join(desktopDir, "assets", "icon.png"));
log(`icon: ${relative(repoRoot, icon.outPath)} (${icon.size}x${icon.size})`);

// Make the staged tree's package manifest explicit for diagnostics.
try {
  const next = JSON.parse(readFileSync(join(stageDir, "node_modules", "next", "package.json"), "utf8")).version;
  log(`Next.js ${next} standalone server ready: desktop/app-server/server.js`);
} catch {
  log("standalone server ready: desktop/app-server/server.js");
}

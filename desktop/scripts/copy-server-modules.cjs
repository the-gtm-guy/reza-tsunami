"use strict";
/**
 * Puts the complete staged server (desktop/app-server) into the packaged app's Resources folder.
 *
 * electron-builder ignores every `node_modules` directory inside `extraResources` (verified: even an
 * explicit "**\/node_modules/**" filter does not bring them back), which would ship a server with
 * no dependencies. This afterPack step therefore replaces Resources/app-server with an exact copy of
 * the stage and checks that no file was lost.
 */
const fs = require("node:fs");
const path = require("node:path");

function countFiles(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? countFiles(p) : 1;
  }
  return n;
}

/** Resources folder of the unpacked app for the platform electron-builder is packing. */
function resourcesDirFor(context) {
  if (context.electronPlatformName === "darwin") {
    return path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources");
  }
  return path.join(context.appOutDir, "resources");
}

function copyServerModules(context, stageDir = path.join(__dirname, "..", "app-server")) {
  if (!fs.existsSync(path.join(stageDir, "server.js"))) {
    throw new Error(`desktop/app-server/server.js is missing. Run "node desktop/scripts/prepare-standalone.mjs" before electron-builder.`);
  }
  const dest = path.join(resourcesDirFor(context), "app-server");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(stageDir, dest, { recursive: true });
  const want = countFiles(stageDir);
  const got = countFiles(dest);
  if (got !== want) throw new Error(`app-server copy is incomplete: ${got} of ${want} files in ${dest}`);
  if (!fs.existsSync(path.join(dest, "node_modules", "mammoth", "package.json"))) {
    throw new Error(`app-server/node_modules is missing from the package (${dest})`);
  }
  console.log(`  • copy-server-modules: Resources/app-server complete (${got} files, node_modules included)`);
  return { dest, files: got };
}

module.exports = { copyServerModules, resourcesDirFor, countFiles };

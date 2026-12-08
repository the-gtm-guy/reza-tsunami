"use strict";
/**
 * electron-builder `afterPack` hook: ad-hoc code signature for personal (unsigned) macOS builds.
 *
 * `mac.identity: null` means "no Apple Developer certificate", so electron-builder skips signing.
 * Apple Silicon refuses to run a modified bundle whose signature no longer matches, so this seals
 * the packed .app with an ad-hoc signature (`codesign --sign -`: no certificate, no cost, no
 * notarization). It does not make the app "trusted"; the first launch still needs the Gatekeeper
 * steps in the README. It is skipped off macOS and when SKIP_ADHOC_SIGN=1, and a failure only warns.
 * It also skips the per-architecture "-x64-temp" / "-arm64-temp" folders electron-builder uses while
 * assembling a universal app, so the two halves stay byte-identical for the merge.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");

exports.default = async function adhocSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  if (process.env.SKIP_ADHOC_SIGN === "1") return;
  if (process.platform !== "darwin") {
    console.warn("  • adhoc-sign: not running on macOS, skipping (the .app will be signed ad-hoc only when built on a Mac)");
    return;
  }
  if (/-(?:x64|arm64)-temp$/.test(context.appOutDir)) return;
  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  try {
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
    console.log(`  • adhoc-sign: sealed ${path.basename(appPath)} with an ad-hoc signature`);
  } catch (err) {
    console.warn(`  • adhoc-sign: codesign failed (${err.message}); continuing with an unsigned bundle`);
  }
};

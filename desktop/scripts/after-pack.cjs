"use strict";
/** electron-builder `afterPack`: (1) complete the bundled server, (2) ad-hoc sign the macOS bundle. */
const { copyServerModules } = require("./copy-server-modules.cjs");
const adhocSign = require("./adhoc-sign.cjs").default;

exports.default = async function afterPack(context) {
  copyServerModules(context);
  await adhocSign(context);
};

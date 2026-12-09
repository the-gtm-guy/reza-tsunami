"use strict";
/**
 * Native application menu template. Pure data (no `electron` import) so tests can inspect it.
 *
 * The Edit menu is not optional on macOS: without it Cmd+C / Cmd+V / Cmd+X / Cmd+A / Cmd+Z do
 * nothing inside the editor's inputs, because Chromium relies on the menu's responder-chain roles.
 */
function buildMenuTemplate({ productName, isMac = true, onRestart = () => {}, onShowData = () => {} } = {}) {
  const appMenu = {
    label: productName,
    submenu: [
      { role: "about", label: `About ${productName}` },
      { type: "separator" },
      { role: "hide", label: `Hide ${productName}` },
      { role: "hideOthers" },
      { role: "unhide" },
      { type: "separator" },
      { role: "quit", label: `Quit ${productName}`, accelerator: "CmdOrCtrl+Q" },
    ],
  };
  const fileMenu = {
    label: "File",
    submenu: [
      { label: "Restart App", accelerator: "CmdOrCtrl+Shift+Alt+R", click: onRestart },
      { label: "Show Logs and Config Folder", click: onShowData },
      { type: "separator" },
      isMac ? { role: "close", accelerator: "CmdOrCtrl+W" } : { role: "quit", accelerator: "CmdOrCtrl+Q" },
    ],
  };
  const editMenu = {
    label: "Edit",
    submenu: [
      { role: "undo", accelerator: "CmdOrCtrl+Z" },
      { role: "redo", accelerator: isMac ? "Shift+CmdOrCtrl+Z" : "CmdOrCtrl+Y" },
      { type: "separator" },
      { role: "cut", accelerator: "CmdOrCtrl+X" },
      { role: "copy", accelerator: "CmdOrCtrl+C" },
      { role: "paste", accelerator: "CmdOrCtrl+V" },
      { role: "pasteAndMatchStyle" },
      { role: "delete" },
      { role: "selectAll", accelerator: "CmdOrCtrl+A" },
    ],
  };
  const viewMenu = {
    label: "View",
    submenu: [
      { role: "reload", accelerator: "CmdOrCtrl+R" },
      { role: "forceReload" },
      { type: "separator" },
      { role: "resetZoom", accelerator: "CmdOrCtrl+0" },
      { role: "zoomIn", accelerator: "CmdOrCtrl+Plus" },
      { role: "zoomOut", accelerator: "CmdOrCtrl+-" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };
  const windowMenu = {
    label: "Window",
    submenu: [{ role: "minimize" }, { role: "zoom" }, ...(isMac ? [{ type: "separator" }, { role: "front" }] : [{ role: "close" }])],
  };
  return [...(isMac ? [appMenu] : []), fileMenu, editMenu, viewMenu, windowMenu];
}

module.exports = { buildMenuTemplate };

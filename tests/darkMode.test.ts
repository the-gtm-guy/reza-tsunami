// Workspace dark mode: theme helpers (class on <html>, localStorage "reza-theme", OS default), the
// pre-hydration script, the CSS contract (class-based variant, dark palette, white resume paper in both
// themes), WCAG contrast of every bg/text utility pair the editor uses once the dark palette is applied,
// and proof that the templates and exporters never see the theme.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync, readdirSync } from "node:fs";

import {
  DARK_CLASS,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  applyTheme,
  parseStoredTheme,
  readStoredTheme,
  resolveInitialTheme,
  themeOfRoot,
  toggledTheme,
  writeStoredTheme,
} from "../src/lib/ui/theme.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const globals = read("src/app/globals.css");
const layout = read("src/app/layout.tsx");
const paper = read("src/components/editor/PaperPreview.tsx");
const toggle = read("src/components/editor/ThemeToggle.tsx");
const page = read("src/app/preview/page.tsx");

// ---- fakes ---------------------------------------------------------------------------------------
function fakeRoot() {
  const set = new Set<string>();
  return {
    classList: {
      add: (t: string) => void set.add(t),
      remove: (t: string) => void set.delete(t),
      contains: (t: string) => set.has(t),
    },
    style: {} as { colorScheme?: string },
    classes: set,
  };
}
function fakeStorage(initial: Record<string, string> = {}, opts: { throwOnRead?: boolean; throwOnWrite?: boolean } = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(k: string) {
      if (opts.throwOnRead) throw new Error("blocked");
      return k in data ? data[k] : null;
    },
    setItem(k: string, v: string) {
      if (opts.throwOnWrite) throw new Error("quota");
      data[k] = v;
    },
  };
}

test("DM-1 the storage key and the two themes are exactly as specified; junk values are ignored", () => {
  assert.equal(THEME_STORAGE_KEY, "reza-theme");
  assert.equal(DARK_CLASS, "dark");
  assert.equal(parseStoredTheme("light"), "light");
  assert.equal(parseStoredTheme("dark"), "dark");
  for (const junk of ["", "Dark", "auto", "system", null, undefined, 1, {}]) assert.equal(parseStoredTheme(junk), null);
  assert.equal(toggledTheme("light"), "dark");
  assert.equal(toggledTheme("dark"), "light");
});

test("DM-2 first visit follows the OS; a saved choice always wins over the OS", () => {
  assert.equal(resolveInitialTheme(null, true), "dark");
  assert.equal(resolveInitialTheme(null, false), "light");
  assert.equal(resolveInitialTheme("light", true), "light");
  assert.equal(resolveInitialTheme("dark", false), "dark");
  assert.equal(resolveInitialTheme("garbage", true), "dark", "unknown saved value behaves like no saved value");
});

test("DM-3 applyTheme switches the document element's class list between light and dark and sets color-scheme", () => {
  const root = fakeRoot();
  assert.equal(themeOfRoot(root), "light");
  applyTheme(root, "dark");
  assert.ok(root.classes.has("dark"));
  assert.equal(root.style.colorScheme, "dark");
  assert.equal(themeOfRoot(root), "dark");
  applyTheme(root, "dark"); // idempotent
  assert.equal([...root.classes].filter((c) => c === "dark").length, 1);
  applyTheme(root, "light");
  assert.ok(!root.classes.has("dark"));
  assert.equal(root.style.colorScheme, "light");
});

test("DM-4 the choice persists to localStorage and storage failures never throw", () => {
  const s = fakeStorage();
  assert.equal(readStoredTheme(s), null);
  assert.equal(writeStoredTheme(s, "dark"), true);
  assert.equal(s.data[THEME_STORAGE_KEY], "dark");
  assert.equal(readStoredTheme(s), "dark");
  assert.equal(writeStoredTheme(s, "light"), true);
  assert.equal(readStoredTheme(s), "light");
  assert.equal(readStoredTheme(fakeStorage({}, { throwOnRead: true })), null);
  assert.equal(writeStoredTheme(fakeStorage({}, { throwOnWrite: true }), "dark"), false);
  assert.equal(readStoredTheme(null), null);
  assert.equal(writeStoredTheme(undefined, "dark"), false);
});

/** Runs the real inline script in a sandbox with a fake document/window. */
function runInit(opts: { stored?: string; prefersDark?: boolean; noStorage?: boolean; noMatchMedia?: boolean }) {
  const root = fakeRoot();
  const win: Record<string, unknown> = {
    localStorage: opts.noStorage
      ? { getItem() { throw new Error("blocked"); } }
      : fakeStorage(opts.stored ? { [THEME_STORAGE_KEY]: opts.stored } : {}),
  };
  if (!opts.noMatchMedia) win.matchMedia = (q: string) => ({ matches: q.includes("dark") && !!opts.prefersDark });
  const ctx = vm.createContext({ window: win, document: { documentElement: root } });
  vm.runInContext(THEME_INIT_SCRIPT, ctx);
  return { dark: root.classes.has("dark"), scheme: root.style.colorScheme };
}

test("DM-5 the pre-hydration script applies saved > OS > light, survives blocked storage, and never throws", () => {
  assert.deepEqual(runInit({ stored: "dark" }), { dark: true, scheme: "dark" });
  assert.deepEqual(runInit({ stored: "light", prefersDark: true }), { dark: false, scheme: "light" });
  assert.deepEqual(runInit({ prefersDark: true }), { dark: true, scheme: "dark" });
  assert.deepEqual(runInit({ prefersDark: false }), { dark: false, scheme: "light" });
  assert.deepEqual(runInit({ stored: "bogus", prefersDark: true }), { dark: true, scheme: "dark" });
  assert.deepEqual(runInit({ noStorage: true, prefersDark: true }), { dark: true, scheme: "dark" });
  assert.deepEqual(runInit({ noMatchMedia: true }), { dark: false, scheme: "light" });
  assert.ok(!/\bimport\b|\brequire\b|fetch\(|XMLHttpRequest/.test(THEME_INIT_SCRIPT), "self-contained and offline");
});

test("DM-6 layout: the script runs in <head> before hydration and <html> tolerates the class it adds (no hydration mismatch)", () => {
  assert.ok(layout.includes("<html lang=\"en\" suppressHydrationWarning>"));
  assert.ok(layout.includes("<head>") && layout.includes("THEME_INIT_SCRIPT"));
  assert.ok(layout.indexOf("<head>") < layout.indexOf("<body"));
  // The toggle renders the server's answer first ("light"), then syncs from the real class after mount.
  assert.ok(toggle.includes('useState<Theme>("light")') && /useEffect\(\(\) => \{[\s\S]*themeOfRoot\(root\)/.test(toggle));
  assert.ok(!/typeof window|localStorage/.test(toggle.slice(0, toggle.indexOf("useEffect"))), "no browser-only reads during render");
  // No CSP script-src was added (the headers test pins the policy); the inline script needs none.
  assert.ok(!/value: "[^"]*script-src/.test(read("next.config.mjs")), "no script-src directive in the CSP value");
});

test("DM-7 toggle: aria-pressed, whitespace-nowrap, zero uppercase, wired to the shared helpers, in the workspace header", () => {
  assert.ok(toggle.includes("aria-pressed={dark}"));
  assert.ok(toggle.includes("Dark mode"));
  assert.match(toggle, /<button[\s\S]*?whitespace-nowrap/);
  assert.ok(!/\buppercase\b|normal-case/.test(toggle));
  for (const fn of ["applyTheme", "writeStoredTheme", "toggledTheme", "themeOfRoot"]) assert.ok(toggle.includes(fn), fn);
  assert.ok(page.includes('data-testid="workspace-header"') && page.includes("<ThemeToggle />"));
  const header = page.slice(page.indexOf('data-testid="workspace-header"'), page.indexOf("</header>"));
  assert.ok(header.includes("<ThemeToggle />"), "the toggle sits in the top workspace header");
});

// ---- CSS contract ---------------------------------------------------------------------------------
test("DM-8 Tailwind v4 class-based dark variant is configured and the dark palette lives under .dark", () => {
  assert.ok(globals.includes("@custom-variant dark (&:where(.dark, .dark *));"));
  assert.match(globals, /\n\.dark \{\n  color-scheme: dark;/);
  assert.match(globals, /\n\.light-scope \{\n  color-scheme: light;/);
  assert.ok(/--color-white: oklch\(20\.8% 0\.042 265\.755\)/.test(globals.slice(globals.indexOf("\n.dark {"))), "cards: white -> slate-900");
  assert.ok(!/text-transform\s*:\s*uppercase/i.test(globals));
});

test("DM-9 the visual resume paper is a white sheet with dark ink in BOTH themes", () => {
  assert.ok(paper.includes('data-testid="paper-sheet"'));
  const sheet = paper.slice(paper.indexOf('data-testid="paper-sheet"'), paper.indexOf("style={{ zoom: scale }}"));
  for (const cls of ["light-scope", "bg-white", "text-black"]) assert.ok(sheet.includes(cls), `paper sheet carries ${cls}`);
  assert.ok(!/\bdark:/.test(sheet), "the sheet has no dark: variants");
  assert.match(globals, /\.dark \.resume-paper \{\s*color-scheme: light;\s*background: #fff;\s*color: #000;\s*\}/);
  assert.match(globals, /\.resume-paper \{ background: #fff; color: #000; \}/);
  // light-scope restores Tailwind's original white/slate/status palette for everything inside the sheet.
  const light = globals.slice(globals.indexOf("\n.light-scope {"), globals.indexOf("\n.dark .resume-paper"));
  assert.ok(light.includes("--color-white: #fff;"));
  assert.ok(light.includes("--color-slate-900: oklch(20.8% 0.042 265.755);"));
  assert.ok(light.includes("--color-amber-50: oklch(98.7% 0.022 95.277);"));
});

test("DM-10 theme is presentation-only: templates, exporters, schema and export engines never import it", () => {
  const scan = (dir: string) => readdirSync(new URL(`../${dir}`, import.meta.url)).filter((f) => /\.tsx?$/.test(f)).map((f) => [`${dir}/${f}`, read(`${dir}/${f}`)] as const);
  for (const [name, src] of [...scan("src/components/templates"), ...scan("src/lib/export"), ...scan("src/lib/schema"), ...scan("src/lib/resume")]) {
    assert.ok(!/lib\/ui\/theme|ThemeToggle|reza-theme|prefers-color-scheme|\bdark:/.test(src), `${name} must not know about the theme`);
  }
  // Templates paint with inline styles only (no Tailwind palette), so the dark remap cannot reach them.
  for (const [name, src] of scan("src/components/templates")) {
    assert.ok(!/className="[^"]*\b(?:bg|text|border)-(?:white|black|slate|amber|sky)/.test(src), `${name} uses no palette utility classes`);
  }
});

// ---- contrast ---------------------------------------------------------------------------------------
type Rgb = [number, number, number];
function oklchToRgb(l: number, c: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h), b = c * Math.sin(h);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return lin.map((v) => Math.min(1, Math.max(0, v))) as Rgb; // linear sRGB 0..1
}
function parseColor(v: string): Rgb {
  const t = v.trim();
  if (t === "#fff") return [1, 1, 1];
  if (t === "#000") return [0, 0, 0];
  const m = /^oklch\(([\d.]+)%\s+([\d.]+)\s+([\d.]+)\)$/.exec(t);
  assert.ok(m, `unparsable colour: ${t}`);
  return oklchToRgb(Number(m[1]) / 100, Number(m[2]), Number(m[3]));
}
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b; // inputs are already linear
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function varsOf(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--color-([a-z]+(?:-\d+)?):\s*([^;]+);/g)) out[m[1]] = m[2];
  return out;
}
const darkVars = varsOf(globals.slice(globals.indexOf("\n.dark {"), globals.indexOf("\n.light-scope {")));
const lightVars = varsOf(globals.slice(globals.indexOf("\n.light-scope {"), globals.indexOf("\n.dark .resume-paper")));

/** Every className string in the workspace UI that sets BOTH a plain background and a plain text colour. */
function colourPairs(): Array<{ file: string; bg: string; fg: string }> {
  const files = [
    ...readdirSync(new URL("../src/components/editor/", import.meta.url)).filter((f) => f.endsWith(".tsx")).map((f) => `src/components/editor/${f}`),
    "src/app/preview/page.tsx",
  ];
  const pairs: Array<{ file: string; bg: string; fg: string }> = [];
  for (const file of files) {
    const src = read(file);
    for (const m of src.matchAll(/(?:className=(?:"([^"]*)"|\{`([^`]*)`\})|:\s*"([^"]*(?:bg|text)-[^"]*)")/g)) {
      const cls = m[1] ?? m[2] ?? m[3] ?? "";
      if (cls.includes("light-scope")) continue; // the white resume sheet: pinned light, checked in DM-9
      const tokens = cls.split(/\s+/);
      const plain = (prefix: string) => tokens.filter((t) => new RegExp(`^${prefix}-(?:white|black|[a-z]+-\\d+)$`).test(t)).map((t) => t.slice(prefix.length + 1));
      const bgs = plain("bg"), fgs = plain("text");
      if (bgs.length === 1 && fgs.length === 1) pairs.push({ file, bg: bgs[0], fg: fgs[0] });
    }
  }
  return pairs;
}

test("DM-11 dark palette: every bg + text colour pair used by the workspace UI stays legible (WCAG AA 4.5:1) once remapped", () => {
  const dark = (name: string) => parseColor(name === "white" ? darkVars["white"] : name === "black" ? "#000" : darkVars[name]);
  const pairs = colourPairs();
  assert.ok(pairs.length > 100, `scanned ${pairs.length} real class pairs`);
  const seen = new Set<string>();
  const failures: string[] = [];
  for (const { file, bg, fg } of pairs) {
    const key = `${bg}|${fg}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!(bg === "white" || bg === "black" || darkVars[bg]) || !(fg === "white" || fg === "black" || darkVars[fg])) continue;
    const ratio = contrast(dark(bg), dark(fg));
    if (ratio < 4.5) failures.push(`bg-${bg} + text-${fg} = ${ratio.toFixed(2)}:1 (${file})`);
  }
  assert.deepEqual(failures, [], `low-contrast dark pairs:\n${failures.join("\n")}`);
});

test("DM-12 negative control: the contrast checker really detects dark-on-dark and white-on-white", () => {
  const c = (a: string, b: string) => contrast(parseColor(a), parseColor(b));
  assert.ok(c(darkVars["slate-900"], darkVars["white"]) > 4.5, "slate-900 text on a dark card is legible after the remap");
  assert.ok(c(lightVars["slate-900"], darkVars["white"]) < 2, "UNREMAPPED slate-900 ink on a dark card would be dark-on-dark");
  assert.ok(c(lightVars["slate-100"], lightVars["white"]) < 1.2, "white-on-white is detected");
  assert.ok(c("#fff", "#000") > 20);
});

test("DM-13 diff panes and status callouts stay legible in dark mode: tinted bg + text pairs from the review UI", () => {
  const dark = (name: string) => parseColor(name === "white" ? darkVars["white"] : darkVars[name]);
  const lightPairs: Array<[string, string]> = [
    ["slate-50", "slate-700"], ["sky-50", "slate-700"], ["emerald-100", "emerald-900"], ["amber-50", "amber-950"],
    ["red-50", "red-950"], ["indigo-50", "indigo-950"], ["sky-50", "sky-950"], ["slate-50", "slate-800"],
  ];
  for (const [bg, fg] of lightPairs) assert.ok(contrast(dark(bg), dark(fg)) >= 4.5, `${bg}/${fg}`);
  // Original and Proposed panes remain distinguishable from each other and from the card around them.
  assert.ok(contrast(dark("slate-50"), dark("sky-50")) > 1.0);
  assert.ok(contrast(dark("slate-50"), dark("white")) > 1.0);
  assert.ok(contrast(dark("sky-50"), dark("white")) > 1.0);
});

test("DM-14 rules written under .dark outside the palette block use literal colours, never the remapped --color-* variables", () => {
  // `--color-slate-950` etc. are INVERTED under .dark, so `background: var(--color-slate-950)` would paint the
  // field near-white (the bug the real-browser check caught). Literal oklch values are immune.
  const afterPalette = globals.slice(globals.indexOf("\n.dark .resume-paper"));
  const darkRules = afterPalette.match(/\.dark[^{]*\{[^}]*\}/g) ?? [];
  assert.ok(darkRules.length >= 3, "found the dark form-control / focus / placeholder rules");
  for (const rule of darkRules) assert.ok(!/var\(--color-/.test(rule), `dark rule references a remapped variable: ${rule.slice(0, 80)}`);
  assert.ok(/background-color: oklch\(12\.9% 0\.042 264\.695\)/.test(afterPalette), "dark fields use the original slate-950 literal");
});

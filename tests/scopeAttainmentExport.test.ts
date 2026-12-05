import test from "node:test";
import assert from "node:assert/strict";
import mammoth from "mammoth";
import JSZip from "jszip";
// pdf-parse's index.js runs a debug harness when imported as ESM; import the lib directly.
import pdfParse from "pdf-parse/lib/pdf-parse.js";

import {
  ResumeDataSchema,
  ScopeHeaderSchema,
  TEMPLATE_IDS,
  type ResumeData,
  type TemplateId,
} from "../src/lib/schema/resumeSchema.ts";
import { buildScopeHeader, acvBandLabel } from "../src/lib/resume/scopeHeader.ts";
import { applyMaskToCurrentRoles } from "../src/lib/resume/mask.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { renderResumeDocx } from "../src/lib/export/docx.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import {
  buildResumeBlocks,
  dateRange,
  roleLeft,
  roleTrackFor,
} from "../src/lib/export/resumeBlocks.ts";

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

function withTemplate(r: ResumeData, templateId: TemplateId): ResumeData {
  return { ...r, templateSettings: { ...r.templateSettings, templateId } };
}

async function docxLines(resume: ResumeData): Promise<string[]> {
  const buf = await renderResumeDocx(resume);
  const { value } = await mammoth.extractRawText({ buffer: buf });
  return value.split("\n").map((l) => l.trim()).filter(Boolean);
}

/**
 * pdf-parse 1.1.1 bundles pdf.js 1.10, which reads a Buffer's WHOLE underlying ArrayBuffer and
 * ignores byteOffset. Node hands out pooled Buffers (fs.readFileSync, Buffer.from(...)), so the
 * parser can read unrelated memory. Always give it a standalone copy.
 */
const standalone = (b: Uint8Array) => new Uint8Array(b);

async function pdfLines(resume: ResumeData): Promise<string[]> {
  const { bytes } = await renderResumePdf(resume);
  const { text } = await pdfParse(standalone(bytes));
  return text.split("\n").map((l: string) => l.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------
// 1. Formatter: the three exact strings from the spec
// ---------------------------------------------------------------------------

const sample = makeSampleResume();
const [ae, cs, sdr] = sample.workExperience;

test("1a. AE header matches the spec string exactly", () => {
  const h = buildScopeHeader(ae.scopeHeader, "ACCOUNT_EXECUTIVE");
  assert.equal(
    h.text,
    "Scope: Mid-Market FinTech ($85K ACV · 4-mo cycle · 29% win rate) | Attainment: FY25: 127% ($3.1M/$2.45M) · FY24: 104% ($2.3M/$2.2M) · FY23: 91% ($1.6M/$1.75M) · President's Club"
  );
});

test("1b. SDR header matches the spec string exactly", () => {
  const h = buildScopeHeader(sdr.scopeHeader, "SDR_BDR");
  assert.equal(
    h.text,
    "Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: 134% Q3 SQO Quota · $4.2M Annual Qualified Pipeline Sourced"
  );
});

test("1c. CS header matches the spec string exactly", () => {
  const h = buildScopeHeader(cs.scopeHeader, "CUSTOMER_SUCCESS");
  assert.equal(
    h.text,
    "Scope: $6M Mid-Market Book (45 Accounts) | Metrics: 112% NRR · 94% GRR · $1.1M Expansion ARR"
  );
});

test("1d. Years are ordered newest-first even if entered oldest-first", () => {
  const scope = ScopeHeaderSchema.parse({
    ae: {
      multiYearAttainment: [
        { fiscalYear: "FY23", attainmentPct: 91 },
        { fiscalYear: "FY25", attainmentPct: 127 },
        { fiscalYear: "FY24", attainmentPct: 104 },
      ],
    },
  });
  const h = buildScopeHeader(scope, "ACCOUNT_EXECUTIVE");
  assert.equal(h.text, "Attainment: FY25: 127% · FY24: 104% · FY23: 91%");
});

// ---------------------------------------------------------------------------
// 2. Mask Raw Dollar Quotas
// ---------------------------------------------------------------------------

test("2a. Masked AE header shows % + deal-size band and no raw dollars", () => {
  const h = buildScopeHeader(ae.scopeHeader, "ACCOUNT_EXECUTIVE", { mask: true });
  assert.equal(
    h.text,
    "Scope: Mid-Market FinTech ($75K–$150K ACV · 4-mo cycle · 29% win rate) | Attainment: FY25: 127% · FY24: 104% · FY23: 91% · President's Club"
  );
  assert.doesNotMatch(h.text, /\$3\.1M|\$2\.45M|\$2\.3M|\$2\.2M|\$1\.6M|\$1\.75M|\$85K/);
  assert.ok(h.warnings.some((w) => w.code === "ACV_BAND_DERIVED"));
});

test("2b. Masked SDR / CS headers keep % and counts, drop every $ figure", () => {
  const s = buildScopeHeader(sdr.scopeHeader, "SDR_BDR", { mask: true });
  assert.equal(s.text, "Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: 134% Q3 SQO Quota");
  const c = buildScopeHeader(cs.scopeHeader, "CUSTOMER_SUCCESS", { mask: true });
  assert.equal(c.text, "Scope: Mid-Market Book (45 Accounts) | Metrics: 112% NRR · 94% GRR");
  assert.doesNotMatch(s.text + c.text, /\$/);
});

test("2c. A custom acvBand overrides the derived band; band edges are stable", () => {
  const scope = ScopeHeaderSchema.parse({
    segmentOrTerritory: "SMB",
    ae: { acv: 85000, acvBand: { minUsd: 50000, maxUsd: 100000 } },
  });
  assert.equal(
    buildScopeHeader(scope, "ACCOUNT_EXECUTIVE", { mask: true }).text,
    "Scope: SMB ($50K–$100K ACV)"
  );
  assert.equal(acvBandLabel(10_000), "Under $25K");
  assert.equal(acvBandLabel(75_000), "$75K–$150K");
  assert.equal(acvBandLabel(1_200_000), "$1M+");
});

test("2d. Free-text $ figures are never leaked in mask mode", () => {
  const scope = ScopeHeaderSchema.parse({
    segmentOrTerritory: "Mid-Market",
    dealSizeOrBookSummary: "$2.4M quota book",
    ae: { winRate: 30 },
  });
  const h = buildScopeHeader(scope, "ACCOUNT_EXECUTIVE", { mask: true });
  assert.doesNotMatch(h.text, /\$2\.4M/);
  assert.ok(h.warnings.some((w) => w.code === "MASKED_DOLLARS_HIDDEN"));
});

test("2e. Honesty: nothing is invented when inputs are blank; mismatched % is flagged", () => {
  const empty = ScopeHeaderSchema.parse({});
  for (const t of ["ACCOUNT_EXECUTIVE", "SDR_BDR", "CUSTOMER_SUCCESS", "GENERAL"] as const) {
    const h = buildScopeHeader(empty, t);
    assert.equal(h.text, "");
    assert.deepEqual(h.lines, []);
  }
  const bad = ScopeHeaderSchema.parse({
    ae: { multiYearAttainment: [{ fiscalYear: "FY25", attainmentPct: 150, closedAmount: 1000000, quotaAmount: 1000000 }] },
  });
  assert.ok(buildScopeHeader(bad, "ACCOUNT_EXECUTIVE").warnings.some((w) => w.code === "PCT_MISMATCH"));
  const derived = ScopeHeaderSchema.parse({
    ae: { multiYearAttainment: [{ fiscalYear: "FY25", closedAmount: 3100000, quotaAmount: 2450000 }] },
  });
  const d = buildScopeHeader(derived, "ACCOUNT_EXECUTIVE");
  assert.equal(d.text, "Attainment: FY25: 127% ($3.1M/$2.45M)");
  assert.ok(d.warnings.some((w) => w.code === "PCT_COMPUTED"));
});

// ---------------------------------------------------------------------------
// 3. Block model: header sits directly between role line and Bullet 1
// ---------------------------------------------------------------------------

test("3. Block order: role -> scope -> bullet 1 for every role", () => {
  const { blocks } = buildResumeBlocks(sample);
  blocks.forEach((b, i) => {
    if (b.kind === "role") {
      assert.equal(blocks[i + 1].kind, "scope");
      assert.equal(blocks[i + 2].kind, "bullet");
    }
  });
});

// ---------------------------------------------------------------------------
// 4. .docx — OpenXML structure + mammoth extraction (all 4 templates)
// ---------------------------------------------------------------------------

test("4a. .docx OpenXML: no tables/boxes/headers/footers; header is a tight, unboxed body paragraph", async () => {
  const buf = await renderResumeDocx(sample);
  const zip = await JSZip.loadAsync(buf);
  const names = Object.keys(zip.files);
  assert.ok(!names.some((n) => /word\/(header|footer)\d*\.xml/.test(n)), "no header/footer parts");
  const xml = await zip.file("word/document.xml")!.async("string");
  assert.doesNotMatch(xml, /<w:tbl[ >]/, "no tables");
  assert.doesNotMatch(xml, /txbxContent|<w:drawing|<w:pict|<mc:AlternateContent/, "no text boxes/shapes");

  const paras = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? [];
  const scopeParas = paras.filter((p) => /<w:t[^>]*>Scope:<\/w:t>/.test(p));
  assert.equal(scopeParas.length, 3, "one header paragraph per role");
  for (const p of scopeParas) {
    assert.doesNotMatch(p, /<w:pBdr|<w:shd/, "no border box / shading on header");
    assert.match(p, /<w:keepNext\/>/, "header stays glued to bullet 1");
    assert.match(p, /<w:spacing[^>]*w:after="40"/, "tight spacing.after");
    assert.match(p, /<w:b\/>/, "bold labels");
  }
  // role lines use a native right tab stop
  assert.match(xml, /<w:tab w:val="right"/);
});

for (const id of TEMPLATE_IDS) {
  test(`4b. .docx [${id}] mammoth: header on its own line between role line and bullet 1`, async () => {
    const resume = withTemplate(sample, id);
    const lines = await docxLines(resume);
    for (const entry of resume.workExperience) {
      const header = buildScopeHeader(entry.scopeHeader, roleTrackFor(resume, entry)).text;
      const roleIdx = lines.findIndex((l) => l.startsWith(roleLeft(entry)));
      assert.ok(roleIdx >= 0, `role line for ${entry.company}`);
      assert.ok(lines[roleIdx].endsWith(dateRange(entry)), "right-aligned dates on the role line");
      assert.equal(norm(lines[roleIdx]), norm(`${roleLeft(entry)} ${dateRange(entry)}`), "role line = left + separator + dates");
      assert.equal(lines[roleIdx + 1], header, "header is the very next line, on its own");
      assert.equal(lines[roleIdx + 2], entry.bullets[0].finalBullet.trim(), "bullet 1 follows header");
    }
  });
}

test("4c. .docx mammoth HTML: header is a <p> with <strong> labels, not in a table", async () => {
  const buf = await renderResumeDocx(sample);
  const { value: html } = await mammoth.convertToHtml({ buffer: buf });
  assert.doesNotMatch(html, /<table/);
  assert.match(html, /<p><strong>Scope:<\/strong> Mid-Market FinTech/);
  assert.match(html, /\| <\/strong>|<strong>Attainment:<\/strong>/);
});

// ---------------------------------------------------------------------------
// 5. .pdf — pdf-parse extraction (all 4 templates)
// ---------------------------------------------------------------------------

for (const id of TEMPLATE_IDS) {
  test(`5. .pdf [${id}] pdf-parse: header lines sit between role line and bullet 1`, async () => {
    const resume = withTemplate(sample, id);
    const lines = await pdfLines(resume);
    for (const entry of resume.workExperience) {
      const header = buildScopeHeader(entry.scopeHeader, roleTrackFor(resume, entry)).text;
      const roleIdx = lines.findIndex((l) => l.startsWith(roleLeft(entry)));
      assert.ok(roleIdx >= 0, `role line for ${entry.company}`);
      assert.ok(lines[roleIdx].endsWith(dateRange(entry)), `dates on role line: "${lines[roleIdx]}"`);
      assert.equal(norm(lines[roleIdx]), norm(`${roleLeft(entry)} ${dateRange(entry)}`), "no glued tokens like CA03/2023");
      const bulletIdx = lines.findIndex((l, i) => i > roleIdx && l.startsWith("•"));
      const headerLines = lines.slice(roleIdx + 1, bulletIdx);
      assert.ok(headerLines.length >= 1 && headerLines.length <= 2, `header wraps to 1–2 lines, got ${headerLines.length}`);
      assert.equal(norm(headerLines.join(" ")), header);
      assert.ok(lines[bulletIdx].startsWith("• " + entry.bullets[0].finalBullet.trim().slice(0, 25)));
    }
  });
}

// ---------------------------------------------------------------------------
// 6. Parity under masking + privacy
// ---------------------------------------------------------------------------

test("6a. Masked current role: docx and pdf both show % + band, zero raw AE dollars", async () => {
  const masked = applyMaskToCurrentRoles(sample, true);
  const expected = buildScopeHeader(masked.workExperience[0].scopeHeader, "ACCOUNT_EXECUTIVE").text;
  assert.match(expected, /\$75K–\$150K ACV/);

  const dl = await docxLines(masked);
  const pl = await pdfLines(masked);
  assert.ok(dl.includes(expected), "docx has masked header line");
  assert.ok(norm(pl.join(" ")).includes(expected), "pdf has masked header text");

  const rawAe = /\$3\.1M|\$2\.45M|\$2\.3M|\$2\.2M|\$1\.6M|\$1\.75M|\$85K|\$85,000/;
  assert.doesNotMatch(expected, rawAe, "masked header itself is clean");

  // The mask rewrites the HEADER only. The user's own bullet 1 still says "$3.1M ... $2.45M",
  // so the only place raw AE dollars may survive is a bullet line — and we must warn about it.
  for (const lines of [dl, pl]) {
    const leaking = lines.filter((l) => rawAe.test(l));
    assert.ok(leaking.length > 0 && leaking.every((l) => l.includes("Closed $3.1M")), "leak is bullets only");
    assert.ok(!lines.some((l) => l.startsWith("Scope:") && rawAe.test(l)), "no Scope line leaks");
  }
  const { warnings } = buildResumeBlocks(masked);
  assert.ok(
    warnings.some((w) => w.code === "MASK_BULLET_DOLLARS" && w.roleLabel.includes("Northwind")),
    "preview/export warns that a bullet still shows $"
  );
  // past roles were not toggled and keep their figures
  assert.ok(dl.some((l) => l.includes("$4.2M Annual Qualified Pipeline Sourced")));
});

test("6b. Un-masking restores the full header in both formats", async () => {
  const back = applyMaskToCurrentRoles(applyMaskToCurrentRoles(sample, true), false);
  const expected = buildScopeHeader(back.workExperience[0].scopeHeader, "ACCOUNT_EXECUTIVE").text;
  assert.ok((await docxLines(back)).includes(expected));
  assert.ok(norm((await pdfLines(back)).join(" ")).includes(expected));
});

test("6c. STAR notes and draft text never reach .docx or .pdf", async () => {
  const dl = (await docxLines(sample)).join("\n");
  const pl = (await pdfLines(sample)).join("\n");
  assert.doesNotMatch(dl, /STAR-SECRET/);
  assert.doesNotMatch(pl, /STAR-SECRET/);
});

test("6d. Roles with no scope data render no header and no placeholder", async () => {
  const bare = ResumeDataSchema.parse({
    ...sample,
    workExperience: [{ ...sample.workExperience[0], scopeHeader: {} }],
  });
  const dl = await docxLines(bare);
  const pl = await pdfLines(bare);
  for (const lines of [dl, pl]) {
    assert.ok(!lines.some((l) => /^Scope:|^Attainment:/.test(l)));
  }
  const idx = dl.findIndex((l) => l.startsWith(roleLeft(bare.workExperience[0])));
  assert.equal(dl[idx + 1], bare.workExperience[0].bullets[0].finalBullet);
});

test("6e. Legacy template ids still load", () => {
  const r = ResumeDataSchema.parse({
    ...sample,
    templateSettings: { templateId: "GTM_SCORECARD" },
  });
  assert.equal(r.templateSettings.templateId, "HybridPivot");
});

// ---------------------------------------------------------------------------
// 7. PDF robustness: legacy extractor (pdf.js 1.x) + an independent parser (poppler)
// ---------------------------------------------------------------------------

test("7a. pdf.js 1.x extracts every template/size/margin/mask variant, header included", async () => {
  let n = 0;
  for (const id of TEMPLATE_IDS) {
    for (const mask of [false, true]) {
      for (const [size, margin] of [[10, 0.5], [10.5, 0.65], [12, 1.0], [11, 0.5]] as const) {
        const base = withTemplate(sample, id);
        base.templateSettings = { ...base.templateSettings, bodyFontSizePt: size, marginInches: margin };
        const r = applyMaskToCurrentRoles(base, mask);
        const { bytes } = await renderResumePdf(r);
        const { text } = await pdfParse(standalone(bytes));
        assert.ok(text.includes("Scope:"), `${id} ${size}pt ${margin}in mask=${mask}`);
        n++;
      }
    }
  }
  assert.equal(n, 32);
});

test("7b. PDF is plain-text-extractable with poppler too (independent parser), header under role line", async (t) => {
  const { spawnSync } = await import("node:child_process");
  if (spawnSync("pdftotext", ["-v"]).error) return t.skip("pdftotext not installed");
  const { bytes } = await renderResumePdf(sample);
  const out = spawnSync("pdftotext", ["-layout", "-", "-"], { input: Buffer.from(bytes) }).stdout.toString();
  const lines = out.split("\n").map((l) => l.trim()).filter(Boolean);
  const roleIdx = lines.findIndex((l) => l.startsWith(roleLeft(ae)));
  assert.ok(roleIdx >= 0);
  assert.ok(lines[roleIdx + 1].startsWith("Scope: Mid-Market FinTech"));
  assert.ok(lines.slice(roleIdx + 1, roleIdx + 3).join(" ").includes("President's Club"));
  assert.ok(lines[roleIdx + 3].startsWith("•"), "bullet 1 right after the 2-line header");
});

test("7c. PDF: multi-page keeps role line + header + bullet 1 together (no orphaned header)", async () => {
  const many = ResumeDataSchema.parse({
    ...sample,
    workExperience: Array.from({ length: 9 }, (_, i) => ({
      ...sample.workExperience[i % 3],
      id: `exp-${i}`,
      company: `${sample.workExperience[i % 3].company} ${i + 1}`,
    })),
    templateSettings: { ...sample.templateSettings, marginInches: 1.0, bodyFontSizePt: 12 },
  });
  const lines = await pdfLines(many);
  lines.forEach((l, i) => {
    if (l.startsWith("Scope:")) {
      assert.ok(/\d{2}\/\d{4} – (Present|\d{2}\/\d{4})$/.test(lines[i - 1]), `header preceded by role line, got "${lines[i - 1]}"`);
    }
  });
  assert.equal(lines.filter((l) => l.startsWith("Scope:")).length, 9);
});

test("7d. Characters outside WinAnsi are reported, never silently dropped", async () => {
  const odd = ResumeDataSchema.parse({
    ...sample,
    executiveSummary: "Sold to 日本 buyers",
  });
  const r = await renderResumePdf(odd);
  assert.ok(r.substitutions.includes("日"));
});

test("7e. PDF spacing: the gap after the \" | \" separator equals the gap before it (no kerning drift)", async (t) => {
  const { spawnSync } = await import("node:child_process");
  if (spawnSync("pdftotext", ["-v"]).error) return t.skip("pdftotext not installed");
  const { bytes } = await renderResumePdf(sample);
  const out = spawnSync("pdftotext", ["-bbox", "-", "-"], { input: Buffer.from(bytes) }).stdout.toString();
  const words = [...out.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)<\/word>/g)]
    .map((m) => ({ x0: +m[1], y: +m[2], x1: +m[3], text: m[4] }));
  let checked = 0;
  words.forEach((w, i) => {
    if (w.text === "|" && words[i + 1]?.text === "Attainment:" && words[i - 1]?.y === w.y) {
      const before = w.x0 - words[i - 1].x1;
      const after = words[i + 1].x0 - w.x1;
      assert.ok(Math.abs(before - after) < 0.6, `gap before ${before.toFixed(2)}pt vs after ${after.toFixed(2)}pt`);
      checked++;
    }
  });
  assert.ok(checked >= 1, "found a Scope | Attainment separator on a single line");
});

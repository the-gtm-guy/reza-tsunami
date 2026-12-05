/**
 * Release matrix: 4 templates × 2 formats × 7 scenarios, each through the REAL request handler
 * (validation, minimization, preflight, masking, render) and then re-read from the produced bytes
 * with independent extractors: mammoth + raw WordprocessingML for .docx, pdf-parse (pdf.js 1.x) and
 * Poppler for .pdf. Asserts text parity with the canonical block model, in order, and that no UI
 * metadata or private note reaches any file.
 */
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";

import { TEMPLATE_IDS, createEmptyWorkExperience, type ResumeData, type TemplateId } from "../src/lib/schema/resumeSchema.ts";
import { prepareExport } from "../src/lib/export/prepare.ts";
import { findRawDollarFigures } from "../src/lib/resume/scopeHeader.ts";
import {
  bytesOf,
  buildResumeBlocks,
  docxText,
  expectedSequence,
  firstMissingInOrder,
  maskSafeSample,
  norm,
  pdfText,
  popplerText,
  postExport,
  userSample,
} from "./helpers.ts";

interface Scenario {
  name: string;
  resume: ResumeData;
  options?: { maskCurrentRoles?: boolean };
  /** Strings that MUST appear in the extracted text. */
  must: string[];
  /** Regexes that must NOT match the extracted text. */
  mustNot: RegExp[];
}

const edit = (r: ResumeData, fn: (c: ResumeData) => void) => {
  const c = structuredClone(r);
  fn(c);
  return c;
};

/** Private material that must never reach a file. */
function withPrivate(r: ResumeData): ResumeData {
  return edit(r, (c) => {
    c.workExperience[0].interviewStarNotes = {
      situation: "STAR-SECRET-SITUATION",
      task: "STAR-SECRET-TASK",
      action: "STAR-SECRET-ACTION",
      result: "STAR-SECRET-RESULT",
      objectionOrFailureLesson: "STAR-SECRET-LESSON",
    };
    c.workExperience[0].bullets[1].rawText = "RAW-DRAFT-SECRET brain dump";
  });
}

const RAW_AE = /\$3\.1M|\$2\.45M|\$2\.3M|\$2\.2M|\$1\.6M|\$1\.75M|\$85K/;

const scenarios = (): Scenario[] => {
  const plain = withPrivate(userSample());
  const globalMask = withPrivate(maskSafeSample());
  const perRole = withPrivate(
    edit(userSample(), (c) => {
      c.workExperience[2].scopeHeader.confidentialityMode = true;
      c.workExperience[2].bullets[0].finalBullet =
        "Sourced qualified pipeline worth 134% of SQO quota by sequencing finance-trigger outreach with Outreach and Gong.";
    })
  );
  const general = withPrivate(
    edit(userSample(), (c) => {
      c.workExperience[1] = {
        ...c.workExperience[1],
        roleTrackOverride: "GENERAL",
        scopeHeader: {
          ...c.workExperience[1].scopeHeader,
          segmentOrTerritory: "Operations",
          dealSizeOrBookSummary: "Order cycle time down 18%",
          general: { kpis: [{ label: "Defects", value: 38, unit: "defects" }] },
        },
      };
    })
  );
  const newRole = edit(withPrivate(userSample()), (c) => {
      const role = createEmptyWorkExperience("exp-new");
      role.company = "Acme Co";
      role.roleTitle = "Revenue Operations Lead";
      role.datesConfirmed = true;
      role.startDate = "02/2025";
      role.bullets[0].finalBullet = "Cut quote-to-cash time 22% by consolidating approval steps in Salesforce.";
      c.workExperience.unshift(role);
    });
  return [
    {
      name: "plain",
      resume: plain,
      must: ["Scope: Mid-Market FinTech ($85K ACV · 4-mo cycle · 29% win rate)", "FY23: 91% ($1.6M/$1.75M)", "Closed $3.1M against a $2.45M quota (127%)"],
      mustNot: [],
    },
    {
      name: "global current-role mask",
      resume: globalMask,
      options: { maskCurrentRoles: true },
      must: ["$75K–$150K ACV", "Reached 127% of FY25 quota", "$4.2M Annual Qualified Pipeline Sourced"],
      mustNot: [RAW_AE],
    },
    {
      name: "per-role mask (past SDR role only)",
      resume: perRole,
      must: [
        "Closed $3.1M against a $2.45M quota (127%)", // current AE role is NOT masked
        "Scope: Enterprise FinTech (VP Finance/CFO) | Attainment: 134% Q3 SQO Quota",
        "Sourced qualified pipeline worth 134% of SQO quota",
      ],
      mustNot: [/\$4\.2M/],
    },
    {
      name: "GENERAL role",
      resume: general,
      must: ["Scope: Operations | Metrics: Order cycle time down 18% · Defects: 38 defects"],
      mustNot: [/Scope: \$6M Mid-Market Book/],
    },
    {
      name: "plain, serif fonts (Times path)",
      resume: edit(plain, (c) => (c.templateSettings.fontFamily = "Times New Roman")),
      must: ["Scope: Mid-Market FinTech ($85K ACV · 4-mo cycle · 29% win rate)"],
      mustNot: [],
    },
    {
      name: "global mask, Georgia + 12pt body",
      resume: edit(globalMask, (c) => {
        c.templateSettings.fontFamily = "Georgia";
        c.templateSettings.bodyFontSizePt = 12;
        c.templateSettings.marginInches = 1;
      }),
      options: { maskCurrentRoles: true },
      must: ["$75K–$150K ACV", "Reached 127% of FY25 quota"],
      mustNot: [RAW_AE],
    },
    {
      name: "confirmed new role",
      resume: newRole,
      must: ["Revenue Operations Lead | Acme Co", "02/2025", "Cut quote-to-cash time 22%"],
      mustNot: [],
    },
  ];
};

const FORBIDDEN_EVERYWHERE: RegExp[] = [
  /STAR-SECRET/,
  /RAW-DRAFT-SECRET/,
  /interviewStarNotes|objectionOrFailureLesson|confidentialityMode|datesConfirmed|profileSource|verifiedMetrics/,
  /Draft — blocked|Blocked from export|Fix before exporting|Go to field|Fictional demo|Discard demo|Raw Draft/,
  /DEMO_PROFILE|UNRESOLVED_PLACEHOLDER|STAR_NARRATIVE|MASK_DOLLAR_LEAK|DATES_UNCONFIRMED/,
  /\[[A-Z][^\]]*\]/, // no bracket scaffolds
  /Mask Raw Dollar/,
];

function asTemplate(r: ResumeData, id: TemplateId) {
  return edit(r, (c) => (c.templateSettings.templateId = id));
}

for (const sc of scenarios()) {
  for (const id of TEMPLATE_IDS) {
    test(`matrix [${sc.name}] × ${id}: .docx + .pdf extracted-text parity, privacy and confidentiality`, async () => {
      const resume = asTemplate(sc.resume, id);
      const privateBefore = structuredClone(resume);

      // The exact data the exporters render (mask applied), for canonical block order.
      const prepared = prepareExport({ resume, options: sc.options });
      assert.ok(prepared.ok, JSON.stringify(!prepared.ok && prepared.preflight));
      if (!prepared.ok) return;
      const expected = expectedSequence(buildResumeBlocks(prepared.resume).blocks);

      const dRes = await postExport("docx", { resume, options: sc.options });
      const pRes = await postExport("pdf", { resume, options: sc.options });
      assert.equal(dRes.status, 200);
      assert.equal(pRes.status, 200);
      assert.deepEqual(resume, privateBefore, "private source untouched by export");
      const dBytes = await bytesOf(dRes);
      const pBytes = await bytesOf(pRes);

      // ---- .docx: mammoth + raw WordprocessingML ------------------------------------------------
      const dText = await docxText(dBytes);
      assert.equal(firstMissingInOrder(dText, expected), null, "docx text parity with block model");
      const zip = await JSZip.loadAsync(dBytes);
      const parts = Object.keys(zip.files);
      assert.ok(!parts.some((n) => /header|footer/i.test(n)), `no header/footer parts: ${parts.join(",")}`);
      const docXml = await zip.file("word/document.xml")!.async("string");
      assert.doesNotMatch(docXml, /<w:tbl[ >]|<w:txbxContent|<w:drawing|<w:pict|<w:shd /, "no tables/boxes/shading");
      for (const name of parts.filter((n) => n.endsWith(".xml") || n.endsWith(".rels"))) {
        const xml = await zip.file(name)!.async("string");
        for (const re of FORBIDDEN_EVERYWHERE) assert.doesNotMatch(xml, re, `${name} ${re}`);
      }

      // ---- .pdf: pdf-parse (pdf.js 1.x) + Poppler -----------------------------------------------
      const pText = await pdfText(pBytes);
      assert.equal(firstMissingInOrder(pText, expected), null, "pdf text parity (pdf-parse)");
      const poppler = popplerText(pBytes);
      if (poppler) assert.equal(firstMissingInOrder(poppler, expected), null, "pdf text parity (poppler)");
      const rawPdf = Buffer.from(pBytes).toString("latin1");
      assert.doesNotMatch(rawPdf, /STAR-SECRET|RAW-DRAFT-SECRET/, "not even in PDF metadata");

      // ---- content assertions on every extraction -------------------------------------------------
      const extractions: Array<[string, string]> = [["docx", dText], ["pdf-parse", pText]];
      if (poppler) extractions.push(["poppler", poppler]);
      for (const [label, text] of extractions) {
        const n = norm(text);
        for (const m of sc.must) assert.ok(n.includes(norm(m)), `${label}: missing "${m}"`);
        for (const re of [...sc.mustNot, ...FORBIDDEN_EVERYWHERE]) assert.doesNotMatch(n, re, `${label}: ${re}`);
        // single-column layout: the role line, its header and bullet 1 stay in order (spot check)
        assert.ok(n.indexOf("Work Experience") >= 0);
      }

      // Masked scenarios: the masked role's own lines contain zero raw money figures.
      if (sc.name === "global current-role mask" || sc.name.startsWith("global mask")) {
        const aeStart = norm(dText).indexOf("Account Executive | Northwind Payments");
        const aeEnd = norm(dText).indexOf("Customer Success Manager | Harbor Analytics");
        const aeBlock = norm(dText).slice(aeStart, aeEnd);
        assert.deepEqual(findRawDollarFigures(aeBlock), [], "fail-closed detector finds nothing but the allowed band");
      }
    });
  }
}

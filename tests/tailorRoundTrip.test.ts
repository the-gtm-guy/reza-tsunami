/** Release contract: real tailor response -> browser review decision -> real export HTTP
 * response -> independent byte parser. No synthetic proposals or renderer-only tests. */
import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import {
  ResumeDataSchema,
  TEMPLATE_IDS,
  type ResumeData,
  type TemplateId,
} from "../src/lib/schema/resumeSchema.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { applyApproval, undoApproval, verifiedEdit } from "../src/lib/tailor/approval.ts";
import {
  projectForTailoring,
  sourceVersionHash,
  type TailorProposal,
  type TailorResult,
} from "../src/lib/tailor/contract.ts";
import { buildExportRequestBody } from "../src/lib/export/client.ts";
import {
  buildResumeBlocks,
  bytesOf,
  docxText,
  expectedSequence,
  firstMissingInOrder,
  norm,
  pdfText,
  postExport,
} from "./helpers.ts";

const target = {
  description: "Required: onboarding playbooks. Preferred: Snowflake.",
  mission: "",
  values: [],
  businessProblems: [],
  jobUrl: "",
  terms: [],
};
const contact = {
  fullName: "Mira Vale",
  email: "privatebox@hidden-mail.test",
  phone: "+1 (555) 014-9183",
  cityState: "Tamarack Hollow, MT",
  linkedinUrl: "https://linkedin.com/in/secretlink-owl",
  portfolioUrl: "https://closed-folio.test/secret",
};
const original = "Documented intake steps for field analysts.";
const privateContent = [
  contact.email,
  contact.phone,
  contact.cityState,
  contact.linkedinUrl,
  contact.portfolioUrl,
  "VaultOtter",
  "DraftMink",
  "ProofWalrus",
  "Marigold checklist",
  "Snowflake",
];
const metadata =
  /interviewStarNotes|rawText|confirmedWin|verifiedMetrics|coreKpi|sourceVersionHash|evidenceRequests|honestGaps|Qualitative CAR|Outcome Front-Loaded|decisionStatus|approvalState|confidentialityMode|Draft — blocked|DEMO_PROFILE/i;
const demoOrScaffold =
  /Alex Morgan|Northwind Payments|Harbor Analytics|Ledgerline|example\.com|01\/2024|\[[^\]\r\n]+\]|\{\{[^}]+\}\}/i;
const roleId = "field-operations";
const bulletId = "handoff-win";
type Masks = { global: boolean; past: boolean };

// From scratch, not a repurposed demo. Raw monetary controls are unique to their
// role. GENERAL/SDR/CS/AE headers and all original dates survive review and projection.
function fixture(templateId: TemplateId, masks: Masks, fullName = contact.fullName): ResumeData {
  return ResumeDataSchema.parse({
    profileSource: "user",
    roleTrack: "ACCOUNT_EXECUTIVE",
    templateSettings: { templateId },
    contact: { ...contact, fullName },
    targetHeadline: "Operations Lead",
    executiveSummary: "Builds repeatable delivery practices.",
    skills: ["Facilitation", "Process design"],
    education: [
      { id: "ed-a", institution: "Cedar Institute", degree: "BS Operations", graduationDate: "06/2016" },
    ],
    certifications: ["Field Service Operations"],
    workExperience: [
      {
        id: "ae",
        company: "Ochre Systems",
        roleTitle: "Account Executive",
        startDate: "04/2024",
        endDate: "Present",
        isCurrentRole: true,
        datesConfirmed: true,
        scopeHeader: {
          segmentOrTerritory: "Industrial",
          targetPersona: "Buyers",
          ae: {
            acv: 82000,
            salesCycleLength: "5-mo",
            winRate: 31,
            multiYearAttainment: [
              { fiscalYear: "FY24", attainmentPct: 109, closedAmount: 1090000, quotaAmount: 1000000 },
              { fiscalYear: "FY25", attainmentPct: 115, closedAmount: 1380000, quotaAmount: 1200000 },
            ],
            rankOrClub: "Regional finalist",
          },
        },
        bullets: [
          {
            id: "ae-win",
            framework: "CAR",
            finalBullet: "Standardized account planning across the region.",
            verifiedMetrics: ["ProofWalrus"],
          },
        ],
      },
      {
        id: "cs",
        company: "Birch Studio",
        roleTitle: "Success Lead",
        startDate: "05/2022",
        endDate: "03/2024",
        datesConfirmed: true,
        roleTrackOverride: "CUSTOMER_SUCCESS",
        scopeHeader: {
          confidentialityMode: masks.past,
          segmentOrTerritory: "Coastal",
          cs: {
            bookSizeArr: 7400000,
            accountCount: 26,
            nrrPct: 109,
            grrPct: 96,
            logoChurnPct: 2,
            expansionArr: 440000,
          },
        },
        bullets: [
          {
            id: "cs-win",
            framework: "CAR",
            finalBullet: "Published a handover guide for renewals.",
            confirmedWin: {
              outcome: "Built a renewal playbook that clarified renewal priorities",
              action: "documenting the Marigold checklist",
              coreKpi: "",
              tools: [],
              category: "playbook",
            },
          },
        ],
      },
      {
        id: "sdr",
        company: "Beacon Press",
        roleTitle: "Development Rep",
        startDate: "06/2020",
        endDate: "04/2022",
        datesConfirmed: true,
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          confidentialityMode: masks.past,
          segmentOrTerritory: "Regional",
          targetPersona: "Directors",
          sdr: {
            attainmentPeriodLabel: "Q4",
            quotaMetric: "Meeting",
            sqoOrMeetingAttainmentPct: 118,
            pipelineWindowLabel: "Annual",
            pipelineSourcedUsd: 2830000,
          },
        },
        bullets: [
          { id: "sdr-win", framework: "CAR", finalBullet: "Created referral workflows for partner teams." },
        ],
      },
      {
        id: roleId,
        company: "Flint Works",
        roleTitle: "Operations Analyst",
        startDate: "07/2016",
        endDate: "05/2020",
        datesConfirmed: true,
        roleTrackOverride: "GENERAL",
        scopeHeader: {
          confidentialityMode: masks.past,
          segmentOrTerritory: "Field support",
          targetPersona: "Analysts",
          general: {
            kpis: [
              { label: "Cycle time", value: 3, unit: "days", period: "H2" },
              { label: "Savings", value: 61000, unit: "USD" },
            ],
          },
        },
        interviewStarNotes: { situation: "VaultOtter", result: "[private scaffold]" },
        bullets: [
          {
            id: bulletId,
            framework: "CAR",
            rawText: "DraftMink: try stating $937K instead",
            finalBullet: original,
            confirmedWin: {
              outcome: "Built an onboarding playbook that clarified intake ownership",
              action: "documenting shift handoffs",
              coreKpi: "",
              tools: [],
              category: "playbook",
            },
          },
        ],
      },
    ],
  });
}

/** Full strings, not regenerated with the formatter under test. */
function trackHeaders({ global, past }: Masks): string[] {
  return [
    `Scope: Industrial (Buyers · ${global ? "$75K–$150K" : "$82K"} ACV · 5-mo cycle · 31% win rate) | Attainment: FY25: 115%${global ? "" : " ($1.38M/$1.2M)"} · FY24: 109%${global ? "" : " ($1.09M/$1M)"} · Regional finalist`,
    `Scope: ${past ? "" : "$7.4M "}Coastal Book (26 Accounts) | Metrics: 109% NRR · 96% GRR · 2% Logo Churn${past ? "" : " · $440K Expansion ARR"}`,
    `Scope: Regional (Directors) | Attainment: 118% Q4 Meeting Quota${past ? "" : " · $2.83M Annual Qualified Pipeline Sourced"}`,
    `Scope: Field support (Analysts) | Metrics: Cycle time: 3 days (H2)${past ? "" : " · Savings: $61K"}`,
  ];
}

async function tailor(
  source: ResumeData,
  maskCurrent: boolean,
  edit?: TailorProposal,
): Promise<TailorResult> {
  const body = {
    resume: projectForTailoring(source),
    target,
    maskCurrent,
    ...(edit
      ? {
          edit: {
            roleId: edit.roleId,
            bulletId: edit.bulletId,
            text: edit.text,
            framework: edit.framework,
            sourceVersionHash: edit.sourceVersionHash,
          },
        }
      : {}),
  };
  const res = await handleTailor(
    new Request("http://localhost/api/tailor-resume", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    null,
  );
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  assert.ok(Array.isArray(json.proposals));
  return json;
}

function safeText(text: string, hash: string, masks: Masks) {
  for (const secret of [...privateContent, "$937K", hash])
    assert.ok(!text.includes(secret), `leaked ${secret}`);
  assert.doesNotMatch(text, metadata);
  // Also forbid obvious surrogates for the private contact (e.g. a projection's disposable email).
  assert.doesNotMatch(text, /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|withheld@|secretlink-owl|closed-folio\.test/i);
  if (masks.global)
    assert.doesNotMatch(
      text,
      /\$82K|\$1\.38M|\$1\.2M|\$1\.09M|\$1M\b|1,380,000|1,200,000|1,090,000|1,000,000/,
    );
  if (masks.past)
    assert.doesNotMatch(text, /\$7\.4M|\$440K|\$2\.83M|\$61K|7,400,000|440,000|2,830,000|61,000/);
}

/** Independent oracle: every visible block from the PRIVATE original, changing only
 * the one reviewed win and mask flags. Never used as an input to a production export. */
function oracle(before: ResumeData, masks: Masks, text: string): string[] {
  const r = structuredClone(before);
  for (const role of r.workExperience)
    if (role.isCurrentRole && masks.global) role.scopeHeader.confidentialityMode = true;
  const b = r.workExperience.find((x) => x.id === roleId)!.bullets.find((x) => x.id === bulletId)!;
  b.finalBullet = text;
  return expectedSequence(buildResumeBlocks(r).blocks.filter((x) => x.kind !== "contact"));
}

async function checkFile(
  kind: "docx" | "pdf",
  res: Response,
  sequence: string[],
  headers: string[],
  p: TailorProposal,
  excluded: string,
  masks: Masks,
) {
  if (res.status !== 200) assert.fail(`${kind} returned ${res.status}: ${await res.text()}`);
  assert.equal(
    res.headers.get("content-type")?.split(";")[0],
    kind === "pdf"
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
  const bytes = await bytesOf(res);
  assert.equal(
    Buffer.from(bytes.subarray(0, kind === "pdf" ? 5 : 4)).toString("latin1"),
    kind === "pdf" ? "%PDF-" : "PK\x03\x04",
  );
  // pdfText hands pdf-parse a fresh Uint8Array, not a pooled Buffer; docxText uses mammoth.
  const text = norm(kind === "pdf" ? await pdfText(bytes) : await docxText(bytes));
  safeText(text, p.sourceVersionHash, masks);
  assert.doesNotMatch(text, demoOrScaffold);
  assert.ok(!text.includes(excluded), `included unapproved or superseded wording: ${excluded}`);
  assert.equal(firstMissingInOrder(text, sequence), null, `${kind}: canonical block order`);
  assert.equal(
    firstMissingInOrder(text, headers),
    null,
    `${kind}: all four independently specified track headers`,
  );
  // A subsequence alone tolerates extra or duplicate (including unrecognized private) text.
  assert.equal(
    norm(text.replace(/•/g, " ")),
    sequence.join(" "),
    `${kind}: complete visible content, no unapproved extras`,
  );
  if (kind === "docx") {
    const zip = await JSZip.loadAsync(bytes);
    for (const part of Object.values(zip.files)) {
      if (part.dir || !/\.(?:xml|rels)$/.test(part.name)) continue;
      safeText(await part.async("string"), p.sourceVersionHash, masks);
    }
  } else {
    const meta = await PDFDocument.load(bytes);
    safeText(
      [
        meta.getTitle(),
        meta.getSubject(),
        meta.getAuthor(),
        meta.getKeywords(),
        meta.getCreator(),
        meta.getProducer(),
      ].join(" "),
      p.sourceVersionHash,
      masks,
    );
  }
}

async function review(source: ResumeData, masks: Masks) {
  const before = structuredClone(source);
  const result = await tailor(source, masks.global);
  const proposed = result.proposals.find((p) => p.roleId === roleId && p.bulletId === bulletId);
  assert.ok(proposed, `Expected a genuine GENERAL playbook proposal, got ${JSON.stringify(result)}`);
  assert.notEqual(proposed.text, original, "fixture must discriminate accepted bytes from rejected bytes");
  assert.equal(proposed.framework, "CAR");
  assert.match(proposed.text, /onboarding playbook/i);
  assert.ok(
    result.honestGaps.some((term) => /snowflake/i.test(term)),
    "unsupported target keyword is an actual gap",
  );

  // Match the acceptance workflow: independently hash the private source, reverify the
  // exact wording on the server, validate the returned receipt, then apply by stable ID.
  const hash = await sourceVersionHash(source, target, masks.global, roleId, bulletId);
  assert.equal(hash, proposed.sourceVersionHash);
  const rechecked = await tailor(source, masks.global, proposed);
  const p = verifiedEdit(rechecked.proposals, proposed);
  assert.ok(p, "server did not reverify this exact proposal");
  const approval = applyApproval(source, source, hash, p);
  assert.ok(approval, "client declined the reverified receipt");
  const changed = structuredClone(before);
  const win = changed.workExperience.find((e) => e.id === roleId)!.bullets.find((b) => b.id === bulletId)!;
  Object.assign(win, { finalBullet: p.text, framework: p.framework });
  assert.deepEqual(approval.resume, changed, "no other bullet, proof, role, raw data or contact may change");
  assert.deepEqual(
    source,
    before,
    "generation, reverification and approval do not mutate the private original",
  );
  assert.deepEqual(
    undoApproval(approval.resume, approval.undo),
    before,
    "real client undo restores every field",
  );
  // Reject is a dismissal in the review UI, not a second kind of resume write: export the
  // still-live original, NOT a clone manually patched back into shape by the test.
  return { before, p, accepted: approval.resume, rejected: source };
}

async function matrixCase(template: TemplateId, masks: Masks, unicode = false) {
  const name = unicode ? "Łuna Šimek" : contact.fullName; // Ł outside WinAnsi, Š inside
  const source = fixture(template, masks, name);
  const { before, p, accepted, rejected } = await review(source, masks);
  for (const [decision, resume] of [
    ["accepted", accepted],
    ["rejected", rejected],
  ] as const) {
    const expectedBullet = decision === "accepted" ? p.text : original;
    const excluded = decision === "accepted" ? original : p.text;
    const seq = oracle(before, masks, expectedBullet);
    const headers = trackHeaders(masks);
    const roleSequence = before.workExperience.flatMap((e, i) => [
      `${e.roleTitle} | ${e.company}`,
      `${e.startDate} – ${e.endDate}`,
      headers[i],
      e.id === roleId ? expectedBullet : e.bullets[0].finalBullet,
    ]);
    const options = { maskCurrentRoles: masks.global };
    const snap = structuredClone(resume);
    const body = JSON.parse(buildExportRequestBody(resume, options));
    assert.doesNotMatch(
      JSON.stringify(body),
      /confirmedWin|interviewStarNotes|DraftMink|ProofWalrus|VaultOtter|Marigold checklist|sourceVersionHash|Qualitative CAR/,
    );
    await checkFile("docx", await postExport("docx", body), seq, roleSequence, p, excluded, masks);
    const pdf = await postExport("pdf", body);
    if (unicode) {
      assert.equal(pdf.status, 409, "no PDF bytes by default when the display name cannot be encoded");
      assert.match(pdf.headers.get("content-type") ?? "", /json/);
      assert.equal(pdf.headers.get("content-disposition"), null);
      const gate = await pdf.json();
      assert.equal(gate.error, "PDF_UNENCODABLE_CHARACTERS");
      assert.equal(gate.recommendation, "docx");
      assert.deepEqual(gate.characters, ["Ł"]);
      const opted = await postExport("pdf", {
        ...body,
        options: { ...options, acceptPdfCharacterSubstitution: true },
      });
      assert.equal(opted.headers.get("x-export-substituted-chars"), "1");
      assert.equal(opted.headers.get("x-export-substituted-list"), "U+0141");
      await checkFile(
        "pdf",
        opted,
        seq.map((x) => (x === name ? "?una Šimek" : x)),
        roleSequence,
        p,
        excluded,
        masks,
      );
    } else {
      await checkFile("pdf", pdf, seq, roleSequence, p, excluded, masks);
    }
    assert.deepEqual(resume, snap, `${decision}: export did not change the reviewed profile`);
    assert.deepEqual(
      source,
      before,
      "private source, including both proof records and all original scorecards, preserved",
    );
  }
}

for (const template of TEMPLATE_IDS) {
  for (const global of [false, true])
    for (const past of [false, true]) {
      test(`tailor round trip ${template} | current-role mask=${global} | past-role masks=${past} | accept/reject × DOCX/PDF`, async () => {
        await matrixCase(template, { global, past });
      });
    }
}

test("reviewed Unicode display name: both decisions preserve DOCX; default PDF blocks and only explicit opt-in substitutes", async () => {
  await matrixCase("ModernTech", { global: true, past: true }, true);
});

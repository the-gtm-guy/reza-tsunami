/**
 * Production smoke for Monthly quota cadence + multi-period SDR/BDR quota history. Start the built
 * server separately (`next start -p 3100`) and pass BASE_URL if needed. Synthetic QA data created in
 * memory; never loads a candidate profile or API key.
 *
 * Over real HTTP: the periods in downloaded .docx / .pdf bytes (masked and unmasked, newest first,
 * Monthly quota kept, no $ when masked, contact block visible), schema validation of a bad year,
 * atomic period binding in /api/tailor-resume (a swapped period/year is never proposed),
 * the commercial scanner, buyer-safe LinkedIn copy (whole-range headline) and the private brag
 * book (all periods, missed-quarter question, STAR notes isolated).
 */
import assert from "node:assert/strict";
import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { ResumeDataSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
let checks = 0;
const ok = (name: string) => {
  checks++;
  console.log(`ok ${checks} - ${name}`);
};

const SECRET = "QUOTA-QA-STAR-SECRET-4417";

function fixture(opts: { masked?: boolean } = {}): ResumeData {
  return ResumeDataSchema.parse({
    roleTrack: "SDR_BDR",
    contact: { fullName: "Quota QA", email: "quota.qa@fixture.test", phone: "415-555-0114", cityState: "Oakland, CA", linkedinUrl: "linkedin.com/in/quota-qa" },
    skills: ["Salesforce", "Outreach"],
    workExperience: [
      {
        id: "sdr",
        company: "Fixture Systems",
        roleTitle: "Senior Sales Development Representative",
        startDate: "03/2024",
        endDate: "Present",
        isCurrentRole: true,
        scopeHeader: {
          segmentOrTerritory: "Mid-Market SaaS",
          targetPersona: "VP Sales",
          confidentialityMode: opts.masked ?? false,
          sdr: {
            attainmentCadence: "MONTHLY",
            quotaMetric: "SQO",
            pipelineWindowLabel: "Annual",
            pipelineSourcedUsd: 4_200_000,
            quotaPeriods: [
              { id: "q1-25", periodLabel: "Q1", year: "2025", attainmentPct: 105, pipelineSourced: null },
              { id: "q3-25", periodLabel: "Q3", year: "2025", attainmentPct: 134, pipelineSourced: 1_400_000 },
              { id: "q2-25", periodLabel: "Q2", year: "2025", attainmentPct: 112, pipelineSourced: null },
              { id: "q4-25", periodLabel: "Q4", year: "2025", attainmentPct: 128, pipelineSourced: null },
              { id: "q1-26", periodLabel: "Q1", year: "2026", attainmentPct: 97, pipelineSourced: null },
            ],
          },
        },
        bullets: [
          {
            id: "win-q3",
            finalBullet: "Reached 134% of SQO quota in Q3 2025 by sequencing finance-trigger outreach.",
            confirmedWin: { outcome: "Reached 134% of SQO quota in Q3 2025", coreKpi: "134%", action: "sequencing finance-trigger outreach", tools: [], category: "outcome" },
          },
          {
            id: "swap",
            finalBullet: "Held quota with disciplined follow-up sequences.",
            confirmedWin: { outcome: "Reached 134% of SQO quota in Q1 2025", coreKpi: "134%", action: "sequencing finance-trigger outreach", tools: [], category: "outcome" },
          },
          {
            id: "wrong-year",
            finalBullet: "Held quota with disciplined follow-up sequences again.",
            confirmedWin: { outcome: "Reached 134% of SQO quota in Q3 2024", coreKpi: "134%", action: "tightening qualification handoffs", tools: [], category: "outcome" },
          },
          {
            id: "q1-26",
            finalBullet: "Recovered focus after a slow start with weekly pipeline reviews.",
            confirmedWin: { outcome: "Attained 97% of SQO quota in Q1 2026", coreKpi: "97%", action: "reviewing pipeline every week", tools: [], category: "outcome" },
          },
        ],
        interviewStarNotes: { situation: SECRET, task: SECRET, action: SECRET, result: SECRET, objectionOrFailureLesson: SECRET },
      },
    ],
  });
}

const post = (path: string, body: unknown) =>
  fetch(new URL(path, base), { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const extract = async (kind: "docx" | "pdf", res: Response) => {
  const bytes = new Uint8Array(await res.arrayBuffer());
  return norm(kind === "docx" ? (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value : (await pdfParse(new Uint8Array(bytes))).text);
};

const ORDER = ["Q1 2026: 97%", "Q4 2025: 128%", "Q3 2025: 134%", "Q2 2025: 112%", "Q1 2025: 105%", "(Monthly quota, SQO)"];
const inOrder = (text: string, frags: string[]) => {
  let at = -1;
  for (const f of frags) {
    const i = text.indexOf(f, at + 1);
    assert.ok(i > at, `"${f}" missing/out of order in: ${text.slice(0, 500)}`);
    at = i;
  }
};

// 1. Downloads: unmasked then masked, both formats, both real routes.
{
  const plain = fixture();
  for (const kind of ["docx", "pdf"] as const) {
    const res = await post(`/api/export-${kind}`, { resume: plain });
    assert.equal(res.status, 200, `${kind}: ${await res.clone().text()}`);
    const text = await extract(kind, res);
    inOrder(text, ORDER);
    assert.ok(text.includes("Q3 2025: 134% ($1.4M pipeline)") && text.includes("$4.2M Annual Qualified Pipeline Sourced"), `${kind} unmasked $`);
    assert.ok(text.includes("quota.qa@fixture.test") && text.includes("415-555-0114"), `${kind} contact visible`);
    assert.ok(!text.includes(SECRET), `${kind} STAR notes leaked`);
  }
  const masked = fixture({ masked: true });
  masked.workExperience[0].bullets = masked.workExperience[0].bullets.map((b) => ({ ...b }));
  for (const kind of ["docx", "pdf"] as const) {
    const res = await post(`/api/export-${kind}`, { resume: masked });
    assert.equal(res.status, 200, `${kind} masked: ${await res.clone().text()}`);
    const text = await extract(kind, res);
    inOrder(text, ORDER);
    assert.ok(!/\$\s?\d/.test(text) && !text.includes("Qualified Pipeline Sourced"), `${kind} masked leaked a $: ${text.slice(0, 500)}`);
    assert.ok(text.includes("97%") && text.includes("Monthly quota") && text.includes("2026"), `${kind} masked keeps cadence/years/%`);
    assert.ok(text.includes("quota.qa@fixture.test"), `${kind} masked contact visible`);
  }
  ok("real .docx/.pdf: every period newest first, Monthly quota kept, $ only when unmasked, contact visible, no STAR notes");
}

// 2. Schema validation over HTTP: a bad year is a clear 422, never a silent export.
{
  const bad = structuredClone(fixture());
  (bad.workExperience[0].scopeHeader.sdr.quotaPeriods![0] as { year: string }).year = "2036";
  const res = await post("/api/export-docx", { resume: bad });
  assert.equal(res.status, 422, await res.clone().text());
  const j = (await res.json()) as { issues?: Array<{ path: string; message: string }> };
  assert.ok(j.issues?.some((i) => /quotaPeriods/.test(i.path) && /between 1990 and 2035/.test(i.message)), JSON.stringify(j));
  ok("a year outside 1990–2035 is rejected with the exact path and message");
}

// 3. Tailoring Gate 1: period/year swaps never become proposals.
{
  const resume = fixture();
  const res = await post("/api/tailor-resume", {
    resume: projectForTailoring(resume),
    target: { description: "Sales Development Representative. Required: SQO quota attainment and qualified pipeline." },
    maskCurrent: false,
  });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as TailorResult;
  const mine = out.proposals.filter((p) => p.roleId === "sdr");
  assert.ok(mine.some((p) => p.bulletId === "win-q3" && /134% of SQO quota in Q3 2025/.test(p.text)), JSON.stringify(out.proposals));
  assert.ok(mine.some((p) => p.bulletId === "q1-26" && /97% of SQO quota in Q1 2026/.test(p.text)), `sub-100% period stays: ${JSON.stringify(out)}`);
  assert.ok(!mine.some((p) => p.bulletId === "swap"), "Q3's 134% attributed to Q1 2025 must never be proposed");
  assert.ok(!mine.some((p) => p.bulletId === "wrong-year"), "Q3 2025's 134% attributed to 2024 must never be proposed");
  assert.ok(!mine.some((p) => /Q1 2025/.test(p.text) && /134%/.test(p.text)), "no swapped text anywhere");
  assert.ok(!JSON.stringify(out).includes(SECRET));
  ok("tailoring: atomic period binding — Q3 2025 verifies, Q1 2025 / 2024 swaps are never proposed, sub-100% preserved");
}

// 4. Commercial scanner: duplicate rows warn.
{
  const dup = structuredClone(fixture());
  dup.workExperience[0].scopeHeader.sdr.quotaPeriods!.push({ id: "dup", periodLabel: "q1", year: "2025", attainmentPct: 110, pipelineSourced: null });
  const res = await post("/api/guardrails/commercial-scan", { roleTrack: dup.roleTrack, workExperience: dup.workExperience });
  assert.equal(res.status, 200, await res.clone().text());
  const scan = (await res.json()) as { findings: Array<{ ruleCode: string; severity: string; matchedSnippet?: string }> };
  const f = scan.findings.find((x) => x.ruleCode === "SDR_DUPLICATE_QUOTA_PERIOD");
  assert.ok(f && f.severity === "WARNING" && f.matchedSnippet === "Q1 2025", JSON.stringify(scan.findings));
  ok("scanner flags a duplicate (year, period) row");
}

// 5. LinkedIn: buyer-safe, whole-range headline.
{
  const res = await post("/api/linkedin-sync", { resume: fixture(), options: { maskCurrentRoles: true } });
  assert.equal(res.status, 200, await res.clone().text());
  const li = (await res.json()) as {
    status: string;
    headline: { text: string };
    experience: Array<{ highlights: Array<{ source: string; text: string }> }>;
  };
  assert.equal(li.status, "ok");
  const score = li.experience[0].highlights.find((h) => h.source === "scorecard")!;
  inOrder(score.text, ["Q1 2026: 97%", "Q4 2025: 128%", "Q3 2025: 134%", "Q2 2025: 112%", "Q1 2025: 105%"]);
  assert.ok(!/\$/.test(score.text) && !/\$/.test(li.headline.text), "no $ in masked LinkedIn copy");
  assert.ok(li.headline.text.includes("Quota attainment 97%\u2013134% across 5 periods (Q1 2025\u2013Q1 2026)"), li.headline.text);
  assert.ok(!li.headline.text.includes("Q3 2025: 134%"), "headline never cherry-picks one quarter");
  assert.ok(!JSON.stringify(li).includes(SECRET));
  ok("LinkedIn: every period in the buyer-safe highlight, no $, headline states the whole logged range");
}

// 6. STAR prep: private book keeps every period unmasked and unlocks the missed-quarter question.
{
  const masked = fixture({ masked: true });
  const res = await post("/api/star-interview-prep", { resume: masked, format: "json" });
  assert.equal(res.status, 200, await res.clone().text());
  const prep = (await res.json()) as {
    scorecard: Array<{ metric: string; period: string; value: string }>;
    cards: Array<{ question: { kind: string; text: string }; sections: Array<{ text: string }> }>;
  };
  const rows = prep.scorecard.filter((r) => /quota attainment/.test(r.metric)).map((r) => `${r.period} ${r.value}`);
  assert.deepEqual(rows, ["Q1 2026 97%", "Q4 2025 128%", "Q3 2025 134%", "Q2 2025 112%", "Q1 2025 105%"]);
  assert.ok(prep.scorecard.some((r) => r.value === "$1.4M" && r.period === "Q3 2025"), "private book keeps per-period $ even for a masked role");
  const recovery = prep.cards.filter((c) => c.question.kind === "missed_target_recovery");
  assert.equal(recovery.length, 1);
  assert.match(recovery[0].sections.map((s) => s.text).join(" "), /Q1 2026 I finished at 97% of my quota/);

  const md = await post("/api/star-interview-prep", { resume: masked, format: "md" });
  assert.equal(md.status, 200);
  const book = await md.text();
  assert.ok(book.includes("PRIVATE INTERVIEW BRAG BOOK") && book.includes("Q3 2025") && book.includes("97%"));
  ok("brag book: all periods unmasked, missed-quarter recovery question, private title kept");
}

console.log(`\n${checks}/${checks} quota-period smoke checks passed`);

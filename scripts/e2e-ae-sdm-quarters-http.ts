/**
 * Production smoke for optional Quarter / Half periods on the Account Executive scorecard and
 * optional team attainment `quotaPeriods` on the Sales Development Manager scorecard. Start the
 * built server separately (`next start -p 3100`) and pass BASE_URL if needed. Synthetic QA data
 * created in memory; never loads a candidate profile or API key.
 *
 * Over real HTTP: the quarters in downloaded .docx / .pdf bytes (masked and unmasked, newest first,
 * no $ when masked, contact block visible), schema validation (a quarter needs a year, a bad SDM
 * year), atomic (year, period, attainment) binding in /api/tailor-resume, the commercial scanner,
 * buyer-safe LinkedIn copy (whole-range headline) and the private brag book (every quarter, the
 * missed-quarter question for the AE and SDM roles, STAR notes isolated).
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

const SECRET = "AE-SDM-QA-STAR-SECRET-5530";

const win = (outcome: string, coreKpi: string, action: string) => ({ outcome, coreKpi, action, tools: [] as string[], category: "outcome" as const });

function fixture(opts: { masked?: boolean } = {}): ResumeData {
  const masked = opts.masked ?? false;
  return ResumeDataSchema.parse({
    roleTrack: "ACCOUNT_EXECUTIVE",
    contact: { fullName: "Quarter QA", email: "quarter.qa@fixture.test", phone: "415-555-0188", cityState: "Oakland, CA", linkedinUrl: "linkedin.com/in/quarter-qa" },
    skills: ["Salesforce", "Outreach"],
    workExperience: [
      {
        id: "ae",
        company: "Fixture Systems",
        roleTitle: "Account Executive",
        startDate: "04/2026",
        endDate: "Present",
        isCurrentRole: true,
        scopeHeader: {
          segmentOrTerritory: "Mid-Market SaaS",
          confidentialityMode: masked,
          ae: {
            multiYearAttainment: [
              { fiscalYear: "2026", periodLabel: "Q1", attainmentPct: 96, closedAmount: 240_000, quotaAmount: 250_000 },
              { fiscalYear: "2026", periodLabel: "Q3", attainmentPct: 118, closedAmount: 295_000, quotaAmount: 250_000 },
              { fiscalYear: "2026", periodLabel: "Q2", attainmentPct: 105, closedAmount: 262_500, quotaAmount: 250_000 },
            ],
          },
        },
        bullets: [
          { id: "ae-q3", finalBullet: "Held pace with disciplined pipeline reviews every week.", confirmedWin: win("Reached 118% of quota in Q3 2026", "118%", "running multi-threaded evaluations") },
          { id: "ae-swap", finalBullet: "Kept deals moving with mutual close plans.", confirmedWin: win("Reached 118% of quota in Q1 2026", "118%", "building mutual close plans") },
          { id: "ae-wrong-year", finalBullet: "Stayed close to champions through legal review.", confirmedWin: win("Reached 118% of quota in Q3 2025", "118%", "pulling legal review earlier") },
          { id: "ae-fy", finalBullet: "Worked renewals alongside customer success.", confirmedWin: win("Reached 118% of quota in FY26", "118%", "partnering with customer success") },
          { id: "ae-q1", finalBullet: "Recovered focus after a slow start with weekly deal reviews.", confirmedWin: win("Attained 96% of quota in Q1 2026", "96%", "reviewing every open deal each week") },
        ],
        interviewStarNotes: { situation: SECRET, task: SECRET, action: SECRET, result: SECRET, objectionOrFailureLesson: SECRET },
      },
      {
        id: "sdm",
        company: "Prior Fixture Co",
        roleTitle: "Sales Development Manager",
        startDate: "06/2024",
        endDate: "03/2026",
        isCurrentRole: false,
        roleTrackOverride: "SALES_DEVELOPMENT_MANAGER",
        scopeHeader: {
          segmentOrTerritory: "Mid-Market SaaS",
          confidentialityMode: masked,
          sdm: {
            teamSize: 8,
            teamQuotaAttainmentPct: 108,
            quotaPeriods: [
              { id: "s-q1", periodLabel: "Q1", year: "2025", attainmentPct: 94, pipelineSourced: null },
              { id: "s-q3", periodLabel: "Q3", year: "2025", attainmentPct: 111, pipelineSourced: 1_400_000 },
              { id: "s-q2", periodLabel: "Q2", year: "2025", attainmentPct: 103, pipelineSourced: null },
              { id: "s-q4", periodLabel: "Q4", year: "2025", attainmentPct: 118, pipelineSourced: null },
            ],
          },
        },
        bullets: [
          { id: "sdm-q3", finalBullet: "Coached reps through weekly call reviews.", confirmedWin: win("Reached 111% team quota attainment in Q3 2025", "111%", "coaching reps through weekly call reviews") },
          { id: "sdm-swap", finalBullet: "Ran a new-hire bootcamp for the team.", confirmedWin: win("Reached 111% team quota attainment in Q1 2025", "111%", "running a new-hire bootcamp") },
          { id: "sdm-q1", finalBullet: "Reset territories after a slow start.", confirmedWin: win("Attained 94% team quota attainment in Q1 2025", "94%", "resetting territories") },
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

const ORDER = ["Q3 2026: 118%", "Q2 2026: 105%", "Q1 2026: 96%", "Q4 2025: 118%", "Q3 2025: 111%", "Q2 2025: 103%", "Q1 2025: 94% (Team quota)"];
const inOrder = (text: string, frags: string[]) => {
  let at = -1;
  for (const f of frags) {
    const i = text.indexOf(f, at + 1);
    assert.ok(i > at, `"${f}" missing/out of order in: ${text.slice(0, 600)}`);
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
    assert.ok(text.includes("Q3 2026: 118% ($295K/$250K)") && text.includes("Q1 2026: 96% ($240K/$250K)"), `${kind} AE unmasked $`);
    assert.ok(text.includes("Q3 2025: 111% ($1.4M team pipeline)"), `${kind} SDM unmasked $`);
    assert.ok(text.includes("quarter.qa@fixture.test") && text.includes("415-555-0188"), `${kind} contact visible`);
    assert.ok(!text.includes(SECRET), `${kind} STAR notes leaked`);
  }
  const masked = fixture({ masked: true });
  for (const kind of ["docx", "pdf"] as const) {
    const res = await post(`/api/export-${kind}`, { resume: masked });
    assert.equal(res.status, 200, `${kind} masked: ${await res.clone().text()}`);
    const text = await extract(kind, res);
    inOrder(text, ORDER);
    assert.ok(!/\$\s?\d/.test(text), `${kind} masked leaked a $: ${text.slice(0, 600)}`);
    assert.ok(text.includes("96%") && text.includes("94%") && text.includes("2026") && text.includes("2025"), `${kind} masked keeps years/%`);
    assert.ok(text.includes("quarter.qa@fixture.test"), `${kind} masked contact visible`);
  }
  ok("real .docx/.pdf: AE quarters and SDM team periods newest first, $ only when unmasked, below-quota periods kept, contact visible, no STAR notes");
}

// 2. Schema validation over HTTP.
{
  const noYear = structuredClone(fixture());
  noYear.workExperience[0].scopeHeader.ae.multiYearAttainment[0] = { fiscalYear: "Current", periodLabel: "Q3", attainmentPct: 118, closedAmount: null, quotaAmount: null };
  const a = await post("/api/export-docx", { resume: noYear });
  assert.equal(a.status, 422, await a.clone().text());
  const ja = (await a.json()) as { issues?: Array<{ path: string; message: string }> };
  assert.ok(ja.issues?.some((i) => /multiYearAttainment\.0\.fiscalYear/.test(i.path) && /needs its year/.test(i.message)), JSON.stringify(ja));

  const bad = structuredClone(fixture());
  (bad.workExperience[1].scopeHeader.sdm!.quotaPeriods![0] as { year: string }).year = "2036";
  const b = await post("/api/export-docx", { resume: bad });
  assert.equal(b.status, 422, await b.clone().text());
  const jb = (await b.json()) as { issues?: Array<{ path: string; message: string }> };
  assert.ok(jb.issues?.some((i) => /sdm\.quotaPeriods/.test(i.path) && /between 1990 and 2035/.test(i.message)), JSON.stringify(jb));
  ok("a quarter with no year and an out-of-range SDM year are rejected with the exact path and message");
}

// 3. Tailoring Gate 1: period/year swaps never become proposals.
{
  const res = await post("/api/tailor-resume", {
    resume: projectForTailoring(fixture()),
    target: { description: "Account Executive and Sales Development Manager. Required: quota attainment and team quota attainment." },
    maskCurrent: false,
  });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as TailorResult;
  const ae = out.proposals.filter((p) => p.roleId === "ae");
  const sdm = out.proposals.filter((p) => p.roleId === "sdm");
  assert.ok(ae.some((p) => p.bulletId === "ae-q3" && /118% of quota in Q3 2026/.test(p.text)), JSON.stringify(out.proposals));
  assert.ok(ae.some((p) => p.bulletId === "ae-q1" && /96% of quota in Q1 2026/.test(p.text)), `sub-100% quarter stays: ${JSON.stringify(out.proposals)}`);
  for (const bad of ["ae-swap", "ae-wrong-year", "ae-fy"]) assert.ok(!ae.some((p) => p.bulletId === bad), `${bad}: Q3 2026's 118% attributed elsewhere must never be proposed`);
  assert.ok(sdm.some((p) => p.bulletId === "sdm-q3" && /111% team quota attainment in Q3 2025/.test(p.text)), JSON.stringify(out.proposals));
  assert.ok(sdm.some((p) => p.bulletId === "sdm-q1" && /94% team quota attainment in Q1 2025/.test(p.text)), `SDM sub-100% quarter stays: ${JSON.stringify(out.proposals)}`);
  assert.ok(!sdm.some((p) => p.bulletId === "sdm-swap"), "Q3 2025's 111% attributed to Q1 2025 must never be proposed");
  assert.ok(!out.proposals.some((p) => /Q1 2026/.test(p.text) && /118%/.test(p.text)) && !out.proposals.some((p) => /Q1 2025/.test(p.text) && /111%/.test(p.text)), "no swapped text anywhere");
  assert.ok(!JSON.stringify(out).includes(SECRET));
  ok("tailoring: atomic (year, period, attainment) binding for AE and SDM — swaps are never proposed, sub-100% quarters preserved");
}

// 4. Commercial scanner: duplicate rows warn on both tracks.
{
  const dup = structuredClone(fixture());
  dup.workExperience[0].scopeHeader.ae.multiYearAttainment.push({ fiscalYear: "FY26", periodLabel: "Q1", attainmentPct: 99, closedAmount: null, quotaAmount: null });
  dup.workExperience[1].scopeHeader.sdm!.quotaPeriods!.push({ id: "dup", periodLabel: "q1", year: "2025", attainmentPct: 99, pipelineSourced: null });
  const res = await post("/api/guardrails/commercial-scan", { roleTrack: dup.roleTrack, workExperience: dup.workExperience });
  assert.equal(res.status, 200, await res.clone().text());
  const scan = (await res.json()) as { findings: Array<{ ruleCode: string; severity: string; matchedSnippet?: string }> };
  const a = scan.findings.find((x) => x.ruleCode === "AE_DUPLICATE_ATTAINMENT_PERIOD");
  const s = scan.findings.find((x) => x.ruleCode === "SDM_DUPLICATE_QUOTA_PERIOD");
  assert.ok(a && a.severity === "WARNING" && a.matchedSnippet === "Q1 2026", JSON.stringify(scan.findings));
  assert.ok(s && s.severity === "WARNING" && s.matchedSnippet === "Q1 2025", JSON.stringify(scan.findings));
  assert.ok(!scan.findings.some((x) => x.ruleCode === "AE_SINGLE_PEAK_YEAR_ON_MULTI_YEAR_ROLE"), "a short AE role with quarterly rows is never penalised");
  ok("scanner: duplicate (year, period) rows warn on AE and SDM; a short quarterly AE role gets no single-year tip");
}

// 5. LinkedIn: buyer-safe, whole-range headline.
{
  // Per-role mask flags on both roles: the SDM role is a past role, which the current-role toggle alone never masks.
  const res = await post("/api/linkedin-sync", { resume: fixture({ masked: true }), options: { maskCurrentRoles: true } });
  assert.equal(res.status, 200, await res.clone().text());
  const li = (await res.json()) as {
    status: string;
    headline: { text: string };
    about: { text: string };
    experience: Array<{ roleId: string; highlights: Array<{ source: string; text: string }> }>;
  };
  assert.equal(li.status, "ok");
  const ae = li.experience.find((e) => e.roleId === "ae")!.highlights.find((h) => h.source === "scorecard")!;
  inOrder(ae.text, ["Q3 2026: 118%", "Q2 2026: 105%", "Q1 2026: 96%"]);
  const sdm = li.experience.find((e) => e.roleId === "sdm")!.highlights.find((h) => h.source === "scorecard")!;
  inOrder(sdm.text, ["Q4 2025: 118%", "Q3 2025: 111%", "Q2 2025: 103%", "Q1 2025: 94%", "(Team quota)"]);
  assert.ok(!/\$/.test(ae.text) && !/\$/.test(sdm.text) && !/\$/.test(li.headline.text) && !/\$/.test(li.about.text), "no $ in masked LinkedIn copy");
  assert.ok(li.headline.text.includes("Quota attainment 96%\u2013118% across 3 periods (Q1 2026\u2013Q3 2026)"), li.headline.text);
  assert.ok(!li.headline.text.includes("Q3 2026: 118%"), "headline never cherry-picks one quarter");
  assert.ok(!JSON.stringify(li).includes(SECRET));
  ok("LinkedIn: AE and SDM periods in the buyer-safe highlights, no $, headline states the whole logged range");
}

// 6. STAR prep: private book keeps every period unmasked and unlocks the missed-quarter questions.
{
  const res = await post("/api/star-interview-prep", { resume: fixture({ masked: true }), format: "json" });
  assert.equal(res.status, 200, await res.clone().text());
  const prep = (await res.json()) as {
    scorecard: Array<{ roleId: string; metric: string; period: string; value: string }>;
    cards: Array<{ roleId: string; question: { kind: string; text: string }; sections: Array<{ text: string }> }>;
  };
  const aeRows = prep.scorecard.filter((r) => r.roleId === "ae" && r.metric === "Quota attainment").map((r) => `${r.period} ${r.value.split(" ")[0]}`);
  assert.deepEqual(aeRows, ["Q3 2026 118%", "Q2 2026 105%", "Q1 2026 96%"]);
  const sdmRows = prep.scorecard.filter((r) => r.roleId === "sdm" && r.metric === "Team quota attainment" && r.period).map((r) => `${r.period} ${r.value}`);
  assert.deepEqual(sdmRows, ["Q4 2025 118%", "Q3 2025 111%", "Q2 2025 103%", "Q1 2025 94%"]);
  assert.ok(prep.scorecard.some((r) => r.roleId === "sdm" && r.value === "$1.4M" && r.period === "Q3 2025"), "private book keeps per-period $ even for a masked role");
  assert.ok(prep.scorecard.some((r) => r.roleId === "ae" && r.value.includes("$295K")), "private book keeps AE quarter $ for a masked role");
  const aeRecovery = prep.cards.filter((c) => c.roleId === "ae" && c.question.kind === "missed_target_recovery");
  const sdmRecovery = prep.cards.filter((c) => c.roleId === "sdm" && c.question.kind === "missed_target_recovery");
  assert.equal(aeRecovery.length, 1);
  assert.equal(sdmRecovery.length, 1);
  assert.match(aeRecovery[0].question.text, /quarter when you missed your number/);
  assert.match(sdmRecovery[0].question.text, /quarter when your team missed its number/);
  assert.match(aeRecovery[0].sections.map((s) => s.text).join(" "), /In Q1 2026 I finished at 96%/);
  assert.match(sdmRecovery[0].sections.map((s) => s.text).join(" "), /In Q1 2025 my team finished at 94% of its quota/);

  const md = await post("/api/star-interview-prep", { resume: fixture({ masked: true }), format: "md" });
  assert.equal(md.status, 200);
  const book = await md.text();
  assert.ok(book.includes("PRIVATE INTERVIEW BRAG BOOK") && book.includes("Q3 2026") && book.includes("Q1 2025") && book.includes("94%"));
  ok("brag book: every AE and SDM period unmasked, missed-quarter recovery questions for both roles, private title kept");
}

console.log(`\n${checks}/${checks} AE/SDM quarterly smoke checks passed`);

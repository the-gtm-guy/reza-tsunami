/**
 * Tab 6 — 60–90 second STAR interview prep & PRIVATE brag book (/api/star-interview-prep).
 * Covers all four role tracks, unmasked AE multi-year attainment (incl. the sub-100% recovery
 * question), paired CS NRR + GRR, zero fabrication, the evidence gate, privacy isolation of
 * interviewStarNotes across every other route, the mock provider transport, and the .md / .pdf
 * brag book downloads.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ResumeDataSchema, ScopeHeaderSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { handleStarInterviewPrep, runStarInterviewPrep } from "../src/lib/interview/service.ts";
import { generateStarPrep, splitBullet } from "../src/lib/interview/generate.ts";
import { questionBank } from "../src/lib/interview/questions.ts";
import { buildScorecard, unmaskedScorecardLine } from "../src/lib/interview/scorecard.ts";
import { projectForInterview, toInterviewTarget } from "../src/lib/interview/privacy.ts";
import { buildStarPrepRequestBody } from "../src/lib/interview/client.ts";
import { configuredQuestionPolisher, rejectQuestionPolish, type QuestionPolisher } from "../src/lib/interview/provider.ts";
import { countSpokenWords, figuresIn } from "../src/lib/interview/text.ts";
import {
  BRAG_BOOK_TITLE,
  CONTEXT_PROMPT_RE,
  MAX_CARDS,
  MAX_CARDS_PER_ROLE,
  SCRIPT_MAX_WORDS,
  SCRIPT_MIN_WORDS,
  type InterviewTarget,
  type StarPrepOk,
  type StarPrepResult,
} from "../src/lib/interview/types.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { TargetJobInputSchema, projectForTailoring } from "../src/lib/tailor/contract.ts";
import type { Ranker } from "../src/lib/tailor/model.ts";
import { handleAtsAudit } from "../src/lib/audit/service.ts";
import { buildAuditRequestBody } from "../src/lib/audit/client.ts";
import { handleLinkedInSync } from "../src/lib/linkedin/service.ts";
import { buildLinkedInRequestBody } from "../src/lib/linkedin/client.ts";
import type { Polisher } from "../src/lib/linkedin/provider.ts";
import { buildExportRequestBody } from "../src/lib/export/client.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { bytesOf, docxText, pdfText, postExport, userSample } from "./helpers.ts";

const SENT = "STAR-PRIVATE-SENTINEL-7Q";
const CONTACT = {
  fullName: "Jordan Reyes",
  email: "jordan.private@candidate.test",
  phone: "+1 415 555 0199",
  cityState: "Fremont, CA",
  linkedinUrl: "https://linkedin.com/in/jordan-private-canary",
  portfolioUrl: "https://jordan-portfolio.test/work",
};
const CONTACT_VALUES = [CONTACT.email, CONTACT.phone, CONTACT.cityState, CONTACT.linkedinUrl, CONTACT.portfolioUrl, "415 555", "jordan-private-canary"];

/** AE (FY25 127% / FY24 104% / FY23 91%), CS (112% NRR + 94% GRR), SDR and a GENERAL role. */
function fourTrackProfile(): ResumeData {
  const r = userSample();
  r.contact = { ...CONTACT };
  r.workExperience[0].interviewStarNotes = { situation: `${SENT} situation`, task: "", action: "", result: "", objectionOrFailureLesson: "" };
  r.workExperience.push({
    id: "exp-ops",
    company: "Brightline Logistics",
    roleTitle: "Operations Analyst",
    location: "Oakland, CA",
    startDate: "01/2017",
    endDate: "05/2019",
    isCurrentRole: false,
    datesConfirmed: true,
    roleTrackOverride: "GENERAL",
    scopeHeader: ScopeHeaderSchema.parse({ segmentOrTerritory: "Operations", general: { kpis: [{ label: "Order cycle time", value: 18, unit: "%", period: "FY18" }] } }),
    bullets: [
      { framework: "XYZ", rawText: "", verifiedMetrics: [], finalBullet: "Cut order cycle time 18% in FY18 by standardizing intake checks across two warehouses." },
      { framework: "CAR", rawText: "", verifiedMetrics: [], finalBullet: "Built a weekly defect review that gave warehouse leads one shared dashboard." },
    ],
  });
  return ResumeDataSchema.parse(r);
}

const post = (body: unknown, polisher: QuestionPolisher | null = null) =>
  handleStarInterviewPrep(new Request("http://localhost/api/star-interview-prep", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), polisher);

async function okJson(body: unknown, polisher: QuestionPolisher | null = null): Promise<StarPrepOk> {
  const res = await post(body, polisher);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const j = (await res.json()) as StarPrepResult;
  assert.equal(j.status, "ok", JSON.stringify(j).slice(0, 400));
  return j as StarPrepOk;
}

const allBullets = (r: ResumeData) => r.workExperience.flatMap((e) => e.bullets.map((b) => b.finalBullet.trim()));
const withoutPrompts = (s: string) => s.replace(CONTEXT_PROMPT_RE, " ");

// ---------------------------------------------------------------------------------------------
// Cards across all four tracks
// ---------------------------------------------------------------------------------------------

test("cards cover all four role tracks with exact resume headlines and track-specific questions", async () => {
  const r = fourTrackProfile();
  const out = await okJson({ resume: r, generatedOn: "2026-12-05" });
  assert.equal(out.mode, "local");
  assert.ok(out.cards.length >= 6 && out.cards.length <= MAX_CARDS, `cards: ${out.cards.length}`);
  assert.deepEqual(new Set(out.cards.map((c) => c.track)), new Set(["ACCOUNT_EXECUTIVE", "CUSTOMER_SUCCESS", "SDR_BDR", "GENERAL"]));
  const per = new Map<string, number>();
  for (const c of out.cards) per.set(c.roleId, (per.get(c.roleId) ?? 0) + 1);
  for (const n of per.values()) assert.ok(n <= MAX_CARDS_PER_ROLE);

  const bullets = allBullets(r);
  for (const c of out.cards) {
    assert.ok(bullets.includes(c.resumeHeadline.text), `headline is an exact resume line: ${c.resumeHeadline.text}`);
    const role = r.workExperience.find((e) => e.id === c.roleId)!;
    assert.equal(role.bullets[c.resumeHeadline.bulletIndex].finalBullet, c.resumeHeadline.text);
    assert.ok(["XYZ", "CAR"].includes(c.resumeHeadline.framework));
    const kinds = new Set<string>([...questionBank(c.track).map((q) => q.kind), "missed_target_recovery"]);
    assert.ok(kinds.has(c.question.kind), `${c.track} question ${c.question.kind}`);
    assert.match(c.question.text, /[?.]$/);
    assert.deepEqual(c.sections.map((s) => s.part), ["situation", "task", "action", "result"]);
    assert.equal(c.spokenWords, countSpokenWords(c.script));
    assert.ok(c.estimatedSeconds > 0);
  }
  // Distinct questions across cards.
  assert.equal(new Set(out.cards.map((c) => c.question.kind)).size, out.cards.length);
  const sdr = out.cards.find((c) => c.resumeHeadline.text.includes("Outreach and Gong"))!;
  assert.equal(sdr.question.kind, "outbound_signal_workflow");
  assert.match(sdr.script, /134% of my Q3 SQO quota/);
  const general = out.cards.find((c) => c.track === "GENERAL")!;
  assert.equal(general.question.kind, "process_improvement");
  assert.match(general.script, /Order cycle time: 18% \(FY18\)/);
});

test("AE: unmasked multi-year attainment, below-quota year kept, missed-target recovery question", async () => {
  const r = fourTrackProfile();
  // Masked on the resume / LinkedIn — still exact and private in Tab 6.
  r.workExperience[0].scopeHeader.confidentialityMode = true;
  const out = await okJson({ resume: r });
  const ae = out.cards.filter((c) => c.roleId === "exp-ae");
  const recovery = ae.find((c) => c.question.kind === "missed_target_recovery");
  assert.ok(recovery, "sub-100% year gets the recovery question");
  assert.match(recovery!.question.text, /missed your number/);
  assert.match(recovery!.script, /In FY23 I finished at 91% \(\$1\.6M closed on a \$1\.75M quota\), below my number\./);
  assert.match(recovery!.script, /from 91% in FY23 to 104% in FY24 and 127% in FY25/);
  assert.match(recovery!.scorecardLine, /\$3\.1M/, "scorecard line is unmasked");
  const rows = out.scorecard.filter((x) => x.roleId === "exp-ae" && x.metric === "Quota attainment");
  assert.deepEqual(
    rows.map((x) => [x.period, x.value]),
    [
      ["FY25", "127% ($3.1M closed on a $2.45M quota)"],
      ["FY24", "104% ($2.3M closed on a $2.2M quota)"],
      ["FY23", "91% ($1.6M closed on a $1.75M quota)"],
    ],
  );
  assert.match(out.bragBook.markdown, /\| FY23 \| 91% \(\$1\.6M closed on a \$1\.75M quota\) \|/);
  // No below-quota year → no recovery question.
  const allAbove = fourTrackProfile();
  allAbove.workExperience[0].scopeHeader.ae.multiYearAttainment = allAbove.workExperience[0].scopeHeader.ae.multiYearAttainment.filter((y) => (y.attainmentPct ?? 0) >= 100);
  const out2 = await okJson({ resume: allAbove });
  assert.ok(!out2.cards.some((c) => c.question.kind === "missed_target_recovery"));
});

test("CS: NRR and GRR stay paired; an unpaired rate asks for its partner instead of inventing it", async () => {
  const out = await okJson({ resume: fourTrackProfile() });
  const cs = out.cards.filter((c) => c.track === "CUSTOMER_SUCCESS");
  assert.ok(cs.length >= 1);
  assert.ok(cs.some((c) => c.script.includes("112% NRR and 94% GRR")));
  for (const c of cs) assert.ok(!/112% NRR(?! and 94% GRR)/.test(c.script), "NRR never appears without GRR");
  assert.ok(out.scorecard.some((x) => x.metric === "NRR / GRR (paired)" && x.value === "112% NRR / 94% GRR"));

  const r = fourTrackProfile();
  r.workExperience[1].scopeHeader.cs.grrPct = null;
  const out2 = await okJson({ resume: r });
  assert.ok(out2.notices.some((n) => n.code === "CS_RATE_UNPAIRED"));
  const first = out2.cards.find((c) => c.roleId === "exp-cs")!;
  assert.match(first.script, /\[Add your real context: your GRR for the same period/);
  assert.ok(out2.scorecard.some((x) => x.value === "112% NRR / — GRR"));
});

// ---------------------------------------------------------------------------------------------
// Zero fabrication
// ---------------------------------------------------------------------------------------------

test("zero fabrication: missing context becomes [Add your real context: …]; every figure and name is the candidate's", async () => {
  const r = fourTrackProfile();
  r.workExperience[0].interviewStarNotes = undefined;
  r.workExperience[0].scopeHeader.ae.methodologies = ["MEDDPICC"];
  r.workExperience[0].scopeHeader.ae.tools = ["Clari"];
  const target: InterviewTarget = {
    targetJobTitle: "Senior Account Executive",
    companyName: "Acme Pay",
    missionStatement: "Our mission is to make payments simple for finance teams.",
    culturalValues: ["Customer obsession"],
    topBusinessProblems: ["Winning multi-stakeholder finance evaluations in mid-market"],
    tier1: [{ term: "MEDDPICC", acronym: "" }],
    tier2: [],
  };
  const out = await okJson({ resume: r, target });
  const corpus = [JSON.stringify(r), JSON.stringify(target), ...buildScorecard(r).map((x) => `${x.period} ${x.value}`), ...r.workExperience.map((e) => unmaskedScorecardLine(r, e))].join(" ");
  const TEMPLATE_CAPS = new Set(["I", "I'm", "I'd", "KPI", "KPIs"]);
  for (const c of out.cards) {
    assert.ok(c.prompts.length > 0, `${c.id} has coaching prompts`);
    assert.equal(c.timing, "needs_context");
    assert.ok(c.sections.find((s) => s.part === "action")!.prompts >= 3, "missing actions are blanks, not invented steps");
    assert.ok(c.sections.find((s) => s.part === "situation")!.text.includes("[Add your real context: the business trigger"));
    const spoken = withoutPrompts(c.script);
    for (const f of figuresIn(spoken)) assert.ok(corpus.includes(f.replace(/^\$/, "")) || corpus.includes(f), `${c.id}: figure ${f} is not from the candidate's data`);
    const words = spoken.split(/\s+/).filter(Boolean);
    words.forEach((w, i) => {
      const clean = w.replace(/^[^\p{L}]+|[^\p{L}\p{N}'’-]+$/gu, "");
      if (!clean || !/^\p{Lu}/u.test(clean) || i === 0 || /[.!?:]$/.test(words[i - 1])) return;
      assert.ok(TEMPLATE_CAPS.has(clean) || corpus.includes(clean), `${c.id}: name "${clean}" is not from the candidate's data or target`);
    });
    // Role-level methods/tools are never attributed to a win; the candidate is asked.
    assert.ok(!spoken.includes("MEDDPICC") && !spoken.includes("Clari"), `${c.id} attributes a role-level tag`);
  }
  const ae = out.cards.find((c) => c.roleId === "exp-ae")!;
  assert.match(ae.script, /\[Add your real context: if MEDDPICC and Clari shaped this specific win, say how in one line — leave it out if not\]/);
  // The only employer sentence is a tie-in to the employer's own stated problem.
  assert.ok(out.cards.some((c) => /winning multi-stakeholder finance evaluations in mid-market at Acme Pay/.test(c.script)));
  // A qualitative CAR line without any figure asks for the measurable result.
  const car = out.cards.find((c) => c.resumeHeadline.text.startsWith("Shortened mid-market cycles"))!;
  assert.match(car.script, /\[Add your real context: the measurable result — a number you can verify, with its period\]/);
});

test("complete private STAR notes produce a 150–210 word, action-heavy script with no blanks", async () => {
  const r = fourTrackProfile();
  r.workExperience[0].interviewStarNotes = {
    situation: "Our mid-market FinTech deals kept stalling once finance and IT joined late, and my pipeline was too dependent on single-threaded champions.",
    task: "I owned turning my number around and proving a multi-threaded motion could work across my whole book.",
    action:
      "First, I mapped every open deal against MEDDPICC and flagged each one that had a single thread. Then I ran joint discovery with the controller and the IT lead on the same call, so security questions surfaced before pricing. I built a mutual close plan in Salesforce that both sides edited weekly, and I reviewed my Gong recordings every Friday to tighten next steps. When procurement pushed back on terms, I brought my VP in early instead of discounting.",
    result: "Three of my four largest deals that year closed on the first proposed date.",
    objectionOrFailureLesson: "I learned to multi-thread in week one, not week six.",
  };
  const out = await okJson({ resume: r });
  const card = out.cards.find((c) => c.roleId === "exp-ae" && c.notes === "matched")!;
  assert.ok(card, "notes attached to the matching resume line");
  // The notes talk about stalled mid-market deals, a mutual close plan and pricing — resume line 2.
  assert.equal(card.resumeHeadline.bulletIndex, 1, "notes attach to the resume line they overlap most");
  assert.equal(card.question.kind, "missed_target_recovery", "the notes' line carries the recovery question");
  assert.equal(card.prompts.length, 0, card.script);
  assert.ok(card.spokenWords >= SCRIPT_MIN_WORDS && card.spokenWords <= SCRIPT_MAX_WORDS, `words ${card.spokenWords}`);
  assert.equal(card.timing, "on_target");
  assert.ok(card.estimatedSeconds >= 60 && card.estimatedSeconds <= 95, `seconds ${card.estimatedSeconds}`);
  const by = Object.fromEntries(card.sections.map((s) => [s.part, s]));
  assert.ok(by.action.words > by.situation.words && by.action.words > by.task.words && by.action.words > by.result.words, JSON.stringify(card.sections.map((s) => [s.part, s.pct])));
  assert.ok(by.action.pct >= 35, `action ${by.action.pct}%`);
  assert.ok(card.script.includes("I brought my VP in early instead of discounting."), "the candidate's own words are kept verbatim");
  assert.equal(card.followUp, "I learned to multi-thread in week one, not week six.");
  assert.ok(by.result.text.includes("127%"), "verified private figure in the result");
});

test("notes that match no resume line are flagged; unfinished resume lines are never used as headlines", async () => {
  const r = fourTrackProfile();
  r.workExperience[2].interviewStarNotes = { situation: "Zebra quantum gardening", task: "", action: "", result: "", objectionOrFailureLesson: "" };
  r.workExperience[1].bullets.push(
    { framework: "XYZ", rawText: "", verifiedMetrics: [], finalBullet: "Grew renewals [YOUR NRR %] across the book." },
    { framework: "XYZ", rawText: "", verifiedMetrics: [], finalBullet: "When I joined, the team was missing renewals, so I rebuilt the QBR cadence." },
  );
  const out = await okJson({ resume: r });
  assert.ok(out.notices.some((n) => n.code === "NOTES_UNMATCHED" && n.message.includes("Ledgerline")));
  assert.ok(out.cards.some((c) => c.roleId === "exp-sdr" && c.notes === "unverified_match"));
  const skipped = out.notices.find((n) => n.code === "BULLETS_SKIPPED")!;
  assert.match(skipped.message, /2 resume lines were skipped/);
  for (const c of out.cards) assert.ok(!c.resumeHeadline.text.includes("[YOUR") && !c.resumeHeadline.text.startsWith("When I joined"));
});

test("fewer than six finished wins: no padding, an honest request for more", async () => {
  const r = fourTrackProfile();
  r.workExperience = r.workExperience.slice(0, 1);
  const out = await okJson({ resume: r });
  assert.equal(out.cards.length, 3);
  assert.ok(out.notices.some((n) => n.code === "FEW_VERIFIED_WINS" && /Only 3 finished resume lines/.test(n.message)));
  assert.equal(out.verifiedWins.length, 3);
});

test("splitBullet separates outcome from approach on the first strong connector", () => {
  assert.deepEqual(splitBullet("Closed $3.1M against a $2.45M quota (127%) in FY25 by running multi-threaded finance-and-IT evaluations."), {
    outcome: "Closed $3.1M against a $2.45M quota (127%) in FY25",
    approach: "running multi-threaded finance-and-IT evaluations",
    connector: "by",
  });
  assert.equal(splitBullet("Built a weekly defect review that gave warehouse leads one shared dashboard.").approach, "");
});

// ---------------------------------------------------------------------------------------------
// Gate
// ---------------------------------------------------------------------------------------------

test("demo profiles and unconfirmed dates are blocked before any generation or provider call", async () => {
  let calls = 0;
  const polisher: QuestionPolisher = async () => {
    calls++;
    return { questions: [] };
  };
  const demo = (await (await post({ resume: makeSampleResume() }, polisher)).json()) as StarPrepResult;
  assert.equal(demo.status, "blocked");
  assert.ok(demo.status === "blocked" && demo.preflight.some((i) => i.code === "DEMO_PROFILE"));

  const legacy = fourTrackProfile();
  legacy.contact.email = "someone@example.com";
  const viaClient = (await (await post(buildStarPrepRequestBody(legacy, null), polisher)).json()) as StarPrepResult;
  assert.equal(viaClient.status, "blocked", "the example.com demo marker survives the contact projection");

  const r = fourTrackProfile();
  r.workExperience[2].datesConfirmed = false;
  const res = await post({ resume: r }, polisher);
  const j = (await res.json()) as StarPrepResult;
  assert.equal(j.status, "blocked");
  assert.ok(j.status === "blocked" && j.preflight.some((i) => i.code === "DATES_UNCONFIRMED" && i.fix.field === "workExperience[2].datesConfirmed" && i.fix.tab === "profile"));
  assert.equal(calls, 0);
  assert.equal((await post({ resume: r, format: "md" })).status, 422, "blocked downloads are refused");
  // STAR prose is NOT a gate here (it belongs in Tab 6), unlike exports/LinkedIn.
  assert.equal((await okJson({ resume: fourTrackProfile() })).status, "ok");
});

test("request contract: 400 bad JSON, 422 schema, 413 too large", async () => {
  assert.equal((await post("{bad")).status, 400);
  assert.equal((await post({ resume: { contact: {} } })).status, 422);
  assert.equal((await post({ resume: fourTrackProfile(), format: "docx" })).status, 422);
  assert.equal((await post("x".repeat(600_001))).status, 413);
});

// ---------------------------------------------------------------------------------------------
// Privacy isolation
// ---------------------------------------------------------------------------------------------

test("Tab 6 request carries STAR notes but no contact channel, draft or JD text; the server discards any that arrive", async () => {
  const r = fourTrackProfile();
  r.workExperience[0].bullets[0].rawText = "DRAFT-CANARY claims 999% attainment";
  const profile = analyzeTargetCompany({
    jobDescriptionText: "Senior Account Executive\nRequired: Salesforce, MEDDPICC and Kubernetes.\nWe are a remote-first team that ships weekly and writes everything down for each other.",
    companyMissionNotes: "Our mission is to make payments simple for finance teams.",
  });
  const body = buildStarPrepRequestBody(r, profile);
  for (const v of [...CONTACT_VALUES, "DRAFT-CANARY", "ships weekly and writes everything down", "extractedJobDescription", "fetchNotes"]) assert.ok(!body.includes(v), `request leaks ${v}`);
  assert.ok(body.includes(SENT), "private notes are sent to this private flow");
  assert.ok(body.includes("Jordan Reyes"), "display name kept for the brag book title");
  assert.deepEqual(Object.keys(toInterviewTarget(profile)!).sort(), ["companyName", "culturalValues", "missionStatement", "targetJobTitle", "tier1", "tier2", "topBusinessProblems"]);

  // A non-browser caller sends everything: contact + drafts are discarded, never echoed.
  const res = await post({ resume: r, format: "json" });
  const text = await res.text();
  for (const v of [...CONTACT_VALUES, "DRAFT-CANARY"]) assert.ok(!text.includes(v), `response echoes ${v}`);
  const j = JSON.parse(text) as StarPrepOk;
  assert.ok(j.notices.some((n) => n.code === "PRIVATE_FIELDS_DISCARDED"));
  const md = await (await post({ resume: r, format: "md" })).text();
  for (const v of [...CONTACT_VALUES, "DRAFT-CANARY"]) assert.ok(!md.includes(v), `brag book leaks ${v}`);
  assert.deepEqual(projectForInterview(r).contact, { fullName: "Jordan Reyes", email: "withheld@privacy.invalid", phone: "", cityState: "", linkedinUrl: "", portfolioUrl: "" });
});

test("mock provider transport: only question text leaves; zero contact, notes, resume lines or figures; demo/unconfirmed make zero calls", async () => {
  const sent: string[] = [];
  const fetchMock: typeof fetch = async (_url, init) => {
    const raw = String(init?.body ?? "");
    sent.push(raw);
    const packet = JSON.parse(JSON.parse(raw).messages[1].content) as { questions: Array<{ id: string; text: string }> };
    const questions = packet.questions.map((q) => ({ id: q.id, text: q.text.replace(/^Tell me about/, "Walk me through") }));
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ questions }) } }] }), { status: 200 });
  };
  assert.equal(configuredQuestionPolisher({}, fetchMock), null, "zero-key deterministic mode by default");
  assert.equal(configuredQuestionPolisher({ TAILOR_OPENAI_API_KEY: "k", TAILOR_OPENAI_MODEL: "m" }, fetchMock), null, "zero-retention attestation required");
  const polisher = configuredQuestionPolisher({ TAILOR_OPENAI_API_KEY: "test-key", TAILOR_OPENAI_MODEL: "test-model", TAILOR_ZERO_RETENTION: "confirmed" }, fetchMock)!;

  const r = fourTrackProfile();
  const out = await okJson({ resume: r }, polisher);
  assert.equal(sent.length, 1);
  assert.equal(out.mode, "model");
  assert.ok(out.cards.some((c) => c.question.text.startsWith("Walk me through")));
  const packet = sent[0];
  for (const v of [...CONTACT_VALUES, "Jordan Reyes", SENT, "$3.1M", "$2.45M", "127%", "112%", "Northwind", "Harbor Analytics", "missed_target_recovery", "missed your number"]) {
    assert.ok(!packet.includes(v), `provider packet leaks ${v}`);
  }
  for (const b of allBullets(r)) assert.ok(!packet.includes(b), "provider packet contains a resume line");
  assert.ok(out.cards.some((c) => c.question.kind === "missed_target_recovery" && c.question.text.startsWith("Tell me about a year")), "recovery question stays local");

  const before = sent.length;
  await post({ resume: makeSampleResume() }, polisher);
  const unconfirmed = fourTrackProfile();
  unconfirmed.workExperience[0].datesConfirmed = false;
  await post({ resume: unconfirmed }, polisher);
  assert.equal(sent.length, before, "no provider call for demo or unconfirmed profiles");

  // Rewording that changes a figure or adds a name is discarded.
  assert.equal(rejectQuestionPolish("Tell me about an expansion you drove?", "Tell me about the 2024 expansion you drove?"), "figures changed");
  assert.equal(rejectQuestionPolish("Tell me about an expansion you drove?", "Tell me about the Salesforce expansion you drove?"), "new names");
  assert.equal(rejectQuestionPolish("Tell me about an expansion you drove?", "Walk me through an expansion you drove?"), null);
  assert.equal(rejectQuestionPolish("Tell me about an expansion you drove.", "Walk me through an expansion you drove."), null);
  assert.equal(rejectQuestionPolish("Tell me about an expansion you drove.", "Tell me about it. Also, what else"), "not one prompt");
  const bad: QuestionPolisher = async (p) => ({ questions: p.questions.map((q) => ({ id: q.id, text: `${q.text.slice(0, -1)} at Globex in 2025?` })) });
  const out2 = await okJson({ resume: r }, bad);
  assert.equal(out2.mode, "local");
  assert.ok(out2.notices.some((n) => n.code === "QUESTION_POLISH_REJECTED"));
});

test("interviewStarNotes never leave through export-docx, export-pdf, tailor-resume, ats-audit or linkedin-sync", async () => {
  const r = fourTrackProfile();
  r.workExperience.forEach((e) => (e.interviewStarNotes = { situation: `${SENT} S`, task: `${SENT} T`, action: `${SENT} A`, result: `${SENT} R`, objectionOrFailureLesson: `${SENT} L` }));

  // Browser-side request builders strip the notes before transport.
  assert.ok(!buildExportRequestBody(r).includes(SENT));
  assert.ok(!buildAuditRequestBody(r, null).includes(SENT));
  assert.ok(!buildLinkedInRequestBody(r, null, { maskCurrentRoles: false }).includes(SENT));
  assert.ok(!JSON.stringify(projectForTailoring(r)).includes(SENT));

  // Server side, even when a caller sends the notes anyway.
  for (const kind of ["docx", "pdf"] as const) {
    const res = await postExport(kind, { resume: r });
    assert.equal(res.status, 200, kind);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const bytes = await bytesOf(res);
    const text = kind === "docx" ? await docxText(bytes) : await pdfText(bytes);
    assert.ok(!text.includes(SENT) && !text.includes("STAR-PRIVATE"), `${kind} export contains STAR notes`);
    assert.ok(text.includes(CONTACT.email), `${kind} still renders the contact block`);
  }

  const audit = await handleAtsAudit(new Request("http://localhost/api/ats-audit", { method: "POST", body: JSON.stringify({ resume: r }) }));
  assert.equal(audit.status, 200);
  assert.match(audit.headers.get("cache-control") ?? "", /no-store/);
  assert.ok(!(await audit.text()).includes(SENT), "ats-audit response contains STAR notes");

  const packets: string[] = [];
  const lp: Polisher = async (p) => {
    packets.push(JSON.stringify(p));
    return { fields: [] };
  };
  const li = await handleLinkedInSync(new Request("http://localhost/api/linkedin-sync", { method: "POST", body: JSON.stringify({ resume: r }) }), lp);
  assert.equal(li.status, 200);
  assert.equal(li.headers.get("cache-control"), "no-store");
  assert.ok(!(await li.text()).includes(SENT), "linkedin-sync response contains STAR notes");
  assert.ok(packets.length > 0 && packets.every((p) => !p.includes(SENT) && !CONTACT_VALUES.some((v) => p.includes(v))));

  const rankPackets: string[] = [];
  const ranker: Ranker = async (p) => {
    rankPackets.push(JSON.stringify(p));
    return p.options.map((o) => o.index);
  };
  const target = TargetJobInputSchema.parse({ description: "Required: Salesforce, MEDDPICC and Gong for mid-market payments.", terms: [{ term: "Salesforce", acronym: "", tier: 1 }] });
  const tailor = await handleTailor(new Request("http://localhost/api/tailor-resume", { method: "POST", body: JSON.stringify({ resume: r, target }) }), ranker);
  assert.equal(tailor.status, 200, await tailor.clone().text());
  assert.match(tailor.headers.get("cache-control") ?? "", /no-store/);
  const tailorText = await tailor.text();
  assert.ok(!tailorText.includes(SENT), "tailor-resume response contains STAR notes");
  assert.ok(rankPackets.every((p) => !p.includes(SENT) && !CONTACT_VALUES.some((v) => p.includes(v))));
});

// ---------------------------------------------------------------------------------------------
// Private brag book
// ---------------------------------------------------------------------------------------------

test("private brag book .md: labelled, unmasked scorecard table, verified wins, scripts; in-memory attachment", async () => {
  const r = fourTrackProfile();
  r.workExperience[0].scopeHeader.confidentialityMode = true;
  const res = await post({ resume: r, format: "md", generatedOn: "2026-12-05" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(res.headers.get("content-type") ?? "", /^text\/markdown; charset=utf-8/);
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="Jordan-Reyes-Private-Interview-Brag-Book.md"');
  const md = await res.text();
  assert.ok(md.startsWith(`# ${BRAG_BOOK_TITLE}`));
  assert.equal(BRAG_BOOK_TITLE, "PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN)");
  assert.match(md, /- Generated: 2026-12-05/);
  assert.match(md, /\| Role \| Company \| Dates \| Metric \| Period \| Value \|/);
  assert.match(md, /\| Account Executive \| Northwind Payments \| 03\/2023 – Present \| Quota attainment \| FY25 \| 127% \(\$3\.1M closed on a \$2\.45M quota\) \|/);
  assert.match(md, /\| NRR \/ GRR \(paired\) \| — \| 112% NRR \/ 94% GRR \|/);
  for (const b of allBullets(r)) assert.ok(md.includes(b), `verified win listed: ${b}`);
  assert.match(md, /## 3\. 60–90 second STAR scripts/);
  assert.match(md, /\*\*Action\*\* \(\d+% · aim 50%\):/);
  // JSON result carries the identical markdown for preview.
  const j = await okJson({ resume: r, generatedOn: "2026-12-05" });
  assert.equal(j.bragBook.markdown, md);
});

test("private brag book .pdf: text layer verified; non-WinAnsi names refused unless accepted (.md keeps them)", async () => {
  const r = fourTrackProfile();
  const res = await post({ resume: r, format: "pdf", generatedOn: "2026-12-05" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "application/pdf");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="Jordan-Reyes-Private-Interview-Brag-Book.pdf"');
  const text = (await pdfText(await bytesOf(res))).replace(/\s+/g, " ");
  assert.ok(text.includes("PRIVATE INTERVIEW BRAG BOOK (DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN)"));
  assert.ok(text.includes("PRIVATE - DO NOT UPLOAD TO ATS OR PUBLIC LINKEDIN"), "every page carries the banner");
  assert.ok(text.includes("127% ($3.1M closed on a $2.45M quota)"));
  assert.ok(text.includes("112% NRR / 94% GRR"));
  assert.ok(text.includes("Add your real context:"));
  assert.ok(text.includes("Sourced $4.2M in qualified pipeline"));
  for (const v of CONTACT_VALUES) assert.ok(!text.includes(v));

  const intl = fourTrackProfile();
  intl.contact.fullName = "Đặng Thị Ngọc";
  const refused = await post({ resume: intl, format: "pdf" });
  assert.equal(refused.status, 409);
  const rj = (await refused.json()) as { error: string; recommendation: string; characters: string[] };
  assert.equal(rj.error, "PDF_UNENCODABLE_CHARACTERS");
  assert.equal(rj.recommendation, "md");
  assert.ok(rj.characters.length > 0);
  const md = await (await post({ resume: intl, format: "md" })).text();
  assert.ok(md.includes("Đặng Thị Ngọc"), ".md keeps every character");
  const accepted = await post({ resume: intl, format: "pdf", options: { acceptPdfCharacterSubstitution: true } });
  assert.equal(accepted.status, 200);
  assert.ok(Number(accepted.headers.get("x-export-substituted-chars")) > 0);
});

test("runStarInterviewPrep is deterministic for the same input", async () => {
  const r = projectForInterview(fourTrackProfile());
  const a = await runStarInterviewPrep({ resume: r, target: null, generatedOn: "2026-12-05", privateFieldsDiscarded: 0 }, null);
  const b = await runStarInterviewPrep({ resume: r, target: null, generatedOn: "2026-12-05", privateFieldsDiscarded: 0 }, null);
  assert.deepEqual(a, b);
  assert.deepEqual(generateStarPrep(r, null).cards.map((c) => c.id), (a as StarPrepOk).cards.map((c) => c.id));
});

// ---------------------------------------------------------------------------------------------
// Tab 6 UI wiring (static source checks; existing tab ids untouched)
// ---------------------------------------------------------------------------------------------

test("Tab 6 is wired alongside Tabs 1/2/4/5 with stale invalidation, copy, blank highlighting and downloads", () => {
  const tab6 = readFileSync(new URL("../src/components/editor/Tab6StarInterviewPrep.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../src/app/preview/page.tsx", import.meta.url), "utf8");
  assert.match(tab6, /id="tab-6-panel"/);
  assert.match(tab6, /useMemo\(\(\) => JSON\.stringify\(\{ resume, targetProfile \}\), \[resume, targetProfile\]\)/, "any resume/target change invalidates scripts");
  for (const hook of ["data-context-blank", "data-copy-script", 'data-testid="star-word-count"', 'data-testid="brag-md"', 'data-testid="brag-pdf"', 'data-testid="star-stale"', "jumpToFix"]) {
    assert.ok(tab6.includes(hook), hook);
  }
  assert.match(page, /<Tab6StarInterviewPrep resume=\{resume\} targetProfile=\{targetProfile\} \/>/);
  assert.match(page, /id="tab-1-panel"/);
  assert.match(page, /<Tab4AtsAuditExport/);
  assert.match(page, /<Tab5LinkedInSync resume=\{resume\} maskCurrent=\{maskCurrent\} targetProfile=\{targetProfile\} \/>/);
  const tab5 = readFileSync(new URL("../src/components/editor/Tab5LinkedInSync.tsx", import.meta.url), "utf8");
  assert.match(tab5, /id="tab-5-panel"/);
});

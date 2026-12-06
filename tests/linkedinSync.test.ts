import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ResumeDataSchema, ScopeHeaderSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { findRawDollarFigures } from "../src/lib/resume/scopeHeader.ts";
import { analyzeTargetCompany } from "../src/lib/target/analyzer.ts";
import { toAuditTarget } from "../src/lib/audit/client.ts";
import { handleLinkedInSync, runLinkedInSync, LINKEDIN_GATE_CODES } from "../src/lib/linkedin/service.ts";
import { projectForLinkedIn } from "../src/lib/linkedin/privacy.ts";
import { generateLinkedInDraft } from "../src/lib/linkedin/generate.ts";
import { scanPublicCopy, publicSurfaces } from "../src/lib/linkedin/confidentiality.ts";
import { compareDates, compareTitles, parseLiveLinkedIn } from "../src/lib/linkedin/parity.ts";
import { adaptBulletToHighlight, isVerbatimCopy, toolsIn } from "../src/lib/linkedin/text.ts";
import { configuredPolisher, rejectPolish, type PolishPacket, type Polisher } from "../src/lib/linkedin/provider.ts";
import { buildLinkedInRequestBody, localPrivateNotesFindings, withLocalFindings, publicTextOf } from "../src/lib/linkedin/client.ts";
import {
  ABOUT_FOLD_CHARS,
  HEADLINE_MAX_CHARS,
  LinkedInTargetSchema,
  type LinkedInSyncOk,
  type LinkedInSyncResult,
  type LinkedInTarget,
  type ParityCheckId,
  type ParityReport,
} from "../src/lib/linkedin/types.ts";
import { bytesOf, docxText, norm, pdfText, postExport, userSample } from "./helpers.ts";

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

const PROFILE = analyzeTargetCompany({
  jobDescriptionText:
    "Senior Account Executive\nRequired: Salesforce, MEDDPICC, Gong, Kubernetes and Clay.\nYou will run full-cycle mid-market payments sales with finance buyers.",
  jobPostingUrl: "https://boards.greenhouse.io/acme/jobs/1",
  companyMissionNotes: "Our mission is to make payments simple for finance teams.",
});
const TARGET: LinkedInTarget = LinkedInTargetSchema.parse(toAuditTarget(PROFILE));

const CONTACT = {
  fullName: "Priya Ramanathan",
  email: "priya.secret@candidate.test",
  phone: "+1 415 555 0199",
  cityState: "Fremont, CA",
  linkedinUrl: "https://linkedin.com/in/priya-secret",
  portfolioUrl: "https://priya-portfolio.test/work",
};

function clone<T>(v: T): T {
  return structuredClone(v);
}

/** The sample as a real profile with full contact + private material that must never leave. */
function privateRich(): ResumeData {
  const r = clone(userSample());
  r.contact = { ...CONTACT };
  r.workExperience[0].interviewStarNotes = {
    situation: "STAR-SECRET-SITUATION the CFO froze every renewal in Q2",
    task: "STAR-SECRET-TASK rebuild the forecast",
    action: "",
    result: "",
    objectionOrFailureLesson: "",
  };
  r.workExperience[0].bullets[1].rawText = "RAW-DRAFT-SECRET brain dump about legal review";
  r.workExperience[0].bullets[2].confirmedWin = {
    outcome: "CONFIRMED-WIN-SECRET win rate 29%",
    coreKpi: "win rate",
    action: "champion test",
    tools: ["Gong"],
    category: "outcome",
  };
  r.workExperience[0].bullets[2].verifiedMetrics = ["VERIFIED-METRIC-SECRET 29%"];
  return r;
}

/** Make exactly one role current (endDate Present); the others keep confirmed past dates. */
function withCurrent(r: ResumeData, id: string): ResumeData {
  const x = clone(r);
  for (const e of x.workExperience) {
    if (e.id === id) {
      e.isCurrentRole = true;
      e.endDate = "Present";
    } else if (e.endDate === "Present" || e.isCurrentRole) {
      e.isCurrentRole = false;
      e.endDate = "11/2026";
    }
  }
  x.workExperience.sort((a, b) => Number(b.id === id) - Number(a.id === id));
  return ResumeDataSchema.parse(x);
}

function generalTrackResume(): ResumeData {
  const r = clone(userSample());
  r.roleTrack = "GENERAL";
  r.workExperience = [
    {
      ...clone(r.workExperience[0]),
      id: "exp-ops",
      company: "Cascade Logistics",
      roleTitle: "Operations Manager",
      location: "Reno, NV",
      startDate: "02/2024",
      endDate: "Present",
      isCurrentRole: true,
      roleTrackOverride: "GENERAL",
      scopeHeader: ScopeHeaderSchema.parse({
        segmentOrTerritory: "Operations",
        targetPersona: "regional warehouse leads",
        dealSizeOrBookSummary: "Order cycle time down 18%",
        general: {
          kpis: [
            { label: "Order cycle time", value: 11, unit: "days", period: "FY25" },
            { label: "Freight budget", value: 1200000, unit: "USD", period: "FY25" },
          ],
        },
      }),
      bullets: [
        { id: "g1", rawText: "", framework: "XYZ", finalBullet: "Cut order cycle time 18% by redesigning pick paths with Tableau dashboards.", verifiedMetrics: [] },
        { id: "g2", rawText: "", framework: "XYZ", finalBullet: "Saved $1.2M in freight spend by consolidating carriers across three regions.", verifiedMetrics: [] },
        { id: "g3", rawText: "", framework: "CAR", finalBullet: "Reduced mis-picks by building a slotting playbook that every shift lead now runs.", verifiedMetrics: [] },
      ],
      interviewStarNotes: undefined,
    },
    ...r.workExperience.slice(1).map((e) => ({ ...e })),
  ];
  return ResumeDataSchema.parse(r);
}

async function sync(resume: ResumeData, opts: { mask?: boolean; target?: LinkedInTarget | null; live?: string; polisher?: Polisher | null } = {}) {
  const body = JSON.stringify({
    resume,
    target: opts.target === undefined ? TARGET : opts.target,
    options: opts.mask === undefined ? undefined : { maskCurrentRoles: opts.mask },
    existingLinkedinText: opts.live,
  });
  const res = await handleLinkedInSync(new Request("http://localhost/api/linkedin-sync", { method: "POST", body }), opts.polisher ?? null);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  return (await res.json()) as LinkedInSyncResult;
}
const okOf = (r: LinkedInSyncResult): LinkedInSyncOk => {
  assert.equal(r.status, "ok", r.status === "blocked" ? JSON.stringify(r.preflight) : "");
  return r as LinkedInSyncOk;
};
const checkOf = (rep: ParityReport, id: ParityCheckId) => rep.checks.find((c) => c.id === id)!;
const bulletsOf = (r: ResumeData) => r.workExperience.flatMap((e) => e.bullets.map((b) => b.finalBullet)).filter(Boolean);

// ---------------------------------------------------------------------------------------------
// 1. Buyer-safe, non-verbatim generation
// ---------------------------------------------------------------------------------------------

test("LI-1 highlights are adapted, never verbatim resume bullets; openings are 1–3 buyer-safe sentences with no internal $", async () => {
  for (const mask of [true, false]) {
    const r = userSample();
    const ok = okOf(await sync(r, { mask }));
    const bullets = bulletsOf(r);
    assert.equal(ok.experience.length, r.workExperience.length);
    for (const x of ok.experience) {
      assert.ok(x.highlights.length >= 1 && x.highlights.length <= 5);
      for (const h of x.highlights) {
        assert.equal(isVerbatimCopy(h.text, bullets), false, `verbatim: ${h.text}`);
        assert.ok(!bullets.some((b) => norm(b).replace(/\.$/, "") === norm(h.text)), h.text);
        assert.ok(["XYZ", "CAR"].includes(h.framework));
      }
      // Buyer-safe: no raw dollar figure in ANY opening, masked or not (bands are allowed).
      assert.deepEqual(findRawDollarFigures(x.opening, null), [], x.opening);
      const sentences = x.opening.split(/(?<=\.)\s+/).filter(Boolean);
      assert.ok(sentences.length >= 1 && sentences.length <= 3, x.opening);
      assert.ok(x.copyText.includes(x.opening));
      assert.ok(!/\bSTAR\b|Situation:|Task:/.test(x.copyText));
    }
    // Every adapted highlight keeps the bullet's own figures — nothing new is introduced.
    const cs = ok.experience.find((x) => x.roleId === "exp-cs")!;
    assert.ok(cs.highlights.some((h) => h.text.startsWith("Grew expansion ARR to $1.1M across 45 accounts — running quarterly business reviews")));
  }
});

test("LI-1b bullet → highlight adaptation swaps the outcome/approach connector and withholds what it cannot adapt", () => {
  assert.equal(
    adaptBulletToHighlight("Closed $3.1M against a $2.45M quota (127%) in FY25 by running multi-threaded evaluations."),
    "Closed $3.1M against a $2.45M quota (127%) in FY25 — running multi-threaded evaluations"
  );
  assert.equal(adaptBulletToHighlight("Grew pipeline 40% using Clay waterfall enrichment and intent triggers."), "Grew pipeline 40% — with Clay waterfall enrichment and intent triggers");
  assert.equal(adaptBulletToHighlight("Raised NPS 12 points through a rebuilt onboarding program."), "Raised NPS 12 points — via a rebuilt onboarding program");
  assert.equal(adaptBulletToHighlight("President's Club winner two consecutive years."), null);
  assert.equal(isVerbatimCopy("Grew pipeline 40% using Clay", ["Grew pipeline 40% using Clay."]), true);
  // Case-sensitive tool detection: the word "outreach" is not the product Outreach.
  assert.deepEqual(toolsIn("sequencing finance-trigger outreach with Outreach and Gong"), ["Outreach", "Gong"]);
  assert.deepEqual(toolsIn("ran outreach to a catalyst group"), []);
});

test("LI-1c a bullet with no outcome/approach split is withheld with a rewrite request, never padded or copied", async () => {
  const r = clone(userSample());
  r.workExperience[1].bullets.push({ id: "cs-3", rawText: "", framework: "CAR", finalBullet: "Named top customer advocate for two consecutive years.", verifiedMetrics: [] });
  const ok = okOf(await sync(ResumeDataSchema.parse(r), { mask: true }));
  assert.ok(ok.notices.some((n) => n.code === "HIGHLIGHT_NEEDS_REWRITE" && n.roleId === "exp-cs"));
  assert.ok(!publicTextOf(ok).includes("Named top customer advocate"));
});

// ---------------------------------------------------------------------------------------------
// 2. Headline ≤ 220 and About fold
// ---------------------------------------------------------------------------------------------

test("LI-2 Headline is ≤ 220 chars, starts with the verified title, and trims lowest-priority keywords first", async () => {
  const ok = okOf(await sync(userSample(), { mask: true }));
  assert.ok(ok.headline.text.length <= HEADLINE_MAX_CHARS);
  assert.equal(ok.headline.length, ok.headline.text.length);
  assert.ok(ok.headline.text.startsWith("Account Executive | Mid-Market FinTech"));
  assert.ok(ok.headline.text.includes("President's Club"), "one buyer-safe credibility anchor");
  // Target title "Senior Account Executive" was never held: no title inflation in the headline.
  assert.ok(!/Senior Account Executive/.test(ok.headline.text));
  assert.ok(ok.notices.some((n) => n.code === "TARGET_TITLE_NOT_HELD"));

  const long = clone(userSample());
  long.workExperience[0].scopeHeader.segmentOrTerritory = "North America Mid-Market and Lower-Enterprise FinTech, Payments and Embedded Finance Platforms";
  long.workExperience[0].scopeHeader.targetPersona = "CFOs, VP Finance, Controllers, Heads of Treasury and Revenue Operations leaders";
  long.workExperience[0].scopeHeader.ae.methodologies = ["MEDDPICC", "Challenger", "Command of the Message", "SPIN"];
  long.workExperience[0].scopeHeader.ae.tools = ["Salesforce", "Gong", "Clari"];
  long.workExperience[0].scopeHeader.ae.rankOrClub = "President's Club 2024 and 2025, #1 of 42 Account Executives in North America";
  const big = okOf(await sync(ResumeDataSchema.parse(long), { mask: true }));
  assert.ok(big.headline.text.length <= HEADLINE_MAX_CHARS, `${big.headline.text.length}`);
  assert.ok(big.headline.text.startsWith("Account Executive"));
  assert.ok(big.notices.some((n) => n.code === "HEADLINE_TRIMMED"));
});

test("LI-2b About: verified Tier-1 terms sit above a ~265-char fold cut at a word boundary", async () => {
  const ok = okOf(await sync(userSample(), { mask: true }));
  const a = ok.about;
  assert.equal(a.foldChars, ABOUT_FOLD_CHARS);
  assert.ok(a.foldIndex <= ABOUT_FOLD_CHARS);
  assert.equal(a.aboveFold + a.belowFold, a.text);
  assert.equal(a.aboveFold.length, a.foldIndex);
  if (a.text.length > ABOUT_FOLD_CHARS) assert.match(a.belowFold, /^\s/, "fold falls on a word boundary");
  for (const t of ["Salesforce", "MEDDPICC", "Gong"]) {
    assert.ok(a.tier1AboveFold.includes(t), `${t} above fold`);
    assert.ok(a.aboveFold.includes(t));
  }
  // JD-only Tier-1 terms are never above (or below) the fold.
  for (const gap of ["Kubernetes", "Clay"]) assert.ok(!a.text.includes(gap));
  assert.ok(a.text.length <= 2600);
});

// ---------------------------------------------------------------------------------------------
// 3. Fail-closed Confidentiality Mode across AE / SDR / CS / GENERAL
// ---------------------------------------------------------------------------------------------

const TRACK_CASES: Array<{ name: string; make: () => ResumeData; roleId: string; keep: string[]; hidden: string[] }> = [
  { name: "AE", make: () => withCurrent(userSample(), "exp-ae"), roleId: "exp-ae", keep: ["127%", "104%", "91%", "$75K–$150K ACV", "29% win rate"], hidden: ["$3.1M", "$2.45M", "$85K"] },
  { name: "SDR", make: () => withCurrent(userSample(), "exp-sdr"), roleId: "exp-sdr", keep: ["134% Q3 SQO Quota"], hidden: ["$4.2M"] },
  { name: "CS", make: () => withCurrent(userSample(), "exp-cs"), roleId: "exp-cs", keep: ["112% NRR", "94% GRR"], hidden: ["$6M", "$1.1M"] },
  { name: "GENERAL", make: generalTrackResume, roleId: "exp-ops", keep: ["Order cycle time: 11 days (FY25)", "18%"], hidden: ["$1.2M", "1,200,000"] },
];

for (const c of TRACK_CASES) {
  test(`LI-3 Confidentiality Mode (${c.name}): zero raw $ in public copy, percentages/bands kept, leaks withheld not rewritten`, async () => {
    const r = c.make();
    const ok = okOf(await sync(r)); // options omitted → Confidentiality Mode defaults ON
    assert.equal(ok.masking.maskCurrentRoles, true);
    assert.ok(ok.masking.maskedRoleIds.includes(c.roleId));
    const role = ok.experience.find((x) => x.roleId === c.roleId)!;
    assert.equal(role.masked, true);
    const docLevel = [ok.headline.text, ok.about.text, ok.pinnedSkills.map((s) => s.skill).join(" ")];
    for (const t of [...docLevel, role.copyText]) {
      assert.deepEqual(findRawDollarFigures(t, r.workExperience.find((e) => e.id === c.roleId)!.scopeHeader.ae.acvBand), [], t);
      for (const h of c.hidden) assert.ok(!t.includes(h), `${c.name}: ${h} leaked in ${t}`);
    }
    const pub = publicTextOf(ok);
    for (const k of c.keep) assert.ok(pub.includes(k), `${c.name}: kept ${k}`);
    assert.ok(ok.notices.some((n) => n.code === "HIGHLIGHT_WITHHELD_MASKED" && n.roleId === c.roleId), "the raw-$ bullet is withheld with a notice");
    assert.equal(checkOf(ok.parity.generated, "confidentiality_leak").status, "pass");
    for (const ch of ok.parity.generated.checks) assert.notEqual(ch.status, "fail", `${c.name} ${ch.id}: ${JSON.stringify(ch.findings)}`);
    // The private source is untouched: the original $ bullet is still in the resume object.
    assert.ok(r.workExperience.find((e) => e.id === c.roleId)!.bullets.some((b) => c.hidden.some((h) => b.finalBullet.includes(h.replace("1,200,000", "$1.2M")))));
  });
}

test("LI-3b masking is additive: per-role flag masks with the global toggle OFF; toggle OFF unmasks nothing else", async () => {
  const off = okOf(await sync(userSample(), { mask: false }));
  assert.deepEqual(off.masking.maskedRoleIds, []);
  assert.ok(publicTextOf(off).includes("$4.2M"), "unmasked roles keep their real dollars");
  assert.equal(checkOf(off.parity.generated, "confidentiality_leak").status, "na");

  const perRole = clone(userSample());
  perRole.workExperience[2].scopeHeader.confidentialityMode = true; // past SDR role, own flag
  const ok = okOf(await sync(ResumeDataSchema.parse(perRole), { mask: false }));
  assert.deepEqual(ok.masking.maskedRoleIds, ["exp-sdr"]);
  const sdr = ok.experience.find((x) => x.roleId === "exp-sdr")!;
  assert.ok(!sdr.copyText.includes("$4.2M"));
  assert.ok(sdr.copyText.includes("134% Q3 SQO Quota"));
  // Document-level fields are dollar-free whenever ANY role is masked.
  assert.deepEqual(findRawDollarFigures(ok.about.text), []);
  assert.deepEqual(findRawDollarFigures(ok.headline.text), []);
});

test("LI-3c free text with a $ figure on a masked role is withheld (segment) and the scan backstop withholds injected leaks", async () => {
  const r = clone(userSample());
  r.workExperience[0].scopeHeader.segmentOrTerritory = "$2.4M Mid-Market Territory";
  const parsed = ResumeDataSchema.parse(r);
  const ok = okOf(await sync(parsed, { mask: true }));
  assert.ok(!publicTextOf(ok).includes("$2.4M"));
  assert.ok(ok.notices.some((n) => n.code === "FREE_TEXT_WITHHELD_MASKED"));

  // Backstop: even if the generator emitted a raw figure, the post-generation scan withholds it.
  const resume = projectForLinkedIn(userSample());
  const { draft, context } = generateLinkedInDraft(resume, TARGET, { maskCurrentRoles: true });
  draft.headline.text += " | $3.1M closed";
  draft.about.text += "\n\nQuota retired: 2,450,000 in FY25";
  draft.experience[0].highlights.push({ text: "Closed 3.1 mil in new ARR — multi-threading", framework: "XYZ", source: "bullet", tools: [] });
  const scanned = scanPublicCopy(draft, resume, true, context);
  assert.equal(scanned.draft.headline.text, "");
  assert.ok(!scanned.draft.about.text.includes("2,450,000"));
  assert.ok(!scanned.draft.experience[0].copyText.includes("3.1 mil"));
  assert.ok(scanned.withheld.length >= 3 && scanned.withheld.every((w) => w.code === "PUBLIC_COPY_WITHHELD" && w.snippet));
  for (const s of publicSurfaces(scanned.draft)) {
    if (s.roleId && s.roleId !== "exp-ae") continue;
    assert.deepEqual(findRawDollarFigures(s.text), [], s.text);
  }
});

// ---------------------------------------------------------------------------------------------
// 4. Workday / Greenhouse parity
// ---------------------------------------------------------------------------------------------

const EXACT_LIVE = `Account Executive | Mid-Market FinTech | President's Club
About
Account Executive selling into Mid-Market FinTech. 127% of FY25 quota.
Experience
Account Executive
Northwind Payments · Full-time
Mar 2023 - Present · 1 yr 10 mos
Remote, CA
Harbor Analytics
Full-time · 1 yr 7 mos
Customer Success Manager
Aug 2021 - Feb 2023
112% NRR and 94% GRR across 45 accounts.
Senior Sales Development Representative
Ledgerline · Full-time
Jun 2019 - Jul 2021
134% Q3 SQO quota.
Education
San Francisco State University`;

const INFLATED_LIVE = `Senior Account Executive | Payments | Closed $3.1M in FY25
About
150% of quota in FY25. Kubernetes and Clay power user.
Experience
Senior Account Executive
Northwind Payments · Full-time
Jan 2023 - Present · 2 yrs
Deals in the $150K–$300K ACV range. Closed $3.1M against a $2.45M quota.
Harbor Analytics
Full-time
Customer Success Manager
Aug 2021 - Feb 2023
Kept 112% NRR and 96% GRR.
Sr. Sales Development Representative
Ledgerline
2019 - Jul 2021
At the time, I was tasked with rebuilding outbound.`;

test("LI-4 live LinkedIn parser reads stacked, multi-position and inline layouts into MM/YYYY entries", () => {
  const r = userSample();
  const entries = parseLiveLinkedIn(EXACT_LIVE, r);
  assert.deepEqual(
    entries.map((e) => [e.title, e.company, e.startDate, e.endDate]),
    [
      ["Account Executive", "Northwind Payments", "03/2023", "Present"],
      ["Customer Success Manager", "Harbor Analytics", "08/2021", "02/2023"],
      ["Senior Sales Development Representative", "Ledgerline", "06/2019", "07/2021"],
    ]
  );
  const inline = parseLiveLinkedIn("Account Executive at Northwind Payments (03/2023 – Present)\nCustomer Success Manager, Harbor Analytics · August 2021 to February 2023", r);
  assert.deepEqual(inline.map((e) => [e.title, e.company, e.startDate, e.endDate]), [
    ["Account Executive", "Northwind Payments", "03/2023", "Present"],
    ["Customer Success Manager", "Harbor Analytics", "08/2021", "02/2023"],
  ]);
  assert.equal(compareTitles("Account Executive", "Senior Account Executive").status, "fail");
  assert.equal(compareTitles("Account Executive", "Strategic Account Executive").status, "fail");
  assert.equal(compareTitles("Senior Sales Development Representative", "Sr. Sales Development Representative").status, "warn");
  assert.equal(compareTitles("Account Executive", "account executive").status, "pass");
  assert.equal(compareDates("03/2023", "Present", "01/2023", "Present").status, "fail");
  assert.equal(compareDates("06/2019", "07/2021", "2019", "07/2021").status, "warn");
});

test("LI-4b an exactly matching live profile passes all five checks (masking on)", async () => {
  const ok = okOf(await sync(userSample(), { mask: true, live: EXACT_LIVE }));
  const live = ok.parity.live!;
  assert.equal(live.surface, "live");
  for (const c of live.checks) assert.equal(c.status, "pass", `${c.id}: ${JSON.stringify(c.findings)}`);
  assert.ok(ok.recruiterView.every((row) => row.liveTitleStatus === "pass" && row.liveDateStatus === "pass" && row.live));
  // Generated copy passes its own side-by-side audit too.
  for (const c of ok.parity.generated.checks) assert.ok(c.status === "pass", `${c.id}: ${JSON.stringify(c.findings)}`);
});

test("LI-4c parity catches title inflation, date drift, inflated/contradicting metrics, wrong ACV band, masked $ leaks and unverified claims", async () => {
  const ok = okOf(await sync(userSample(), { mask: true, live: INFLATED_LIVE }));
  const live = ok.parity.live!;
  const t = checkOf(live, "title_parity");
  assert.equal(t.status, "fail");
  assert.ok(t.findings.some((f) => f.severity === "fail" && /inflation/i.test(f.message) && f.roleId === "exp-ae"));
  assert.ok(t.findings.some((f) => f.severity === "warn" && f.roleId === "exp-sdr"));
  const d = checkOf(live, "date_parity");
  assert.equal(d.status, "fail");
  assert.ok(d.findings.some((f) => f.severity === "fail" && f.roleId === "exp-ae" && /01\/2023/.test(f.message)));
  assert.ok(d.findings.some((f) => f.severity === "warn" && f.roleId === "exp-sdr"));
  const m = checkOf(live, "metric_consistency");
  assert.equal(m.status, "fail");
  assert.ok(m.findings.some((f) => f.snippet === "150%" && /higher/.test(f.message)));
  assert.ok(m.findings.some((f) => f.snippet === "96%" && /grr/.test(f.message)));
  assert.ok(m.findings.some((f) => /\$150K–\$300K/.test(f.snippet ?? "") && /does not contain/.test(f.message)));
  const leak = checkOf(live, "confidentiality_leak");
  assert.equal(leak.status, "fail");
  assert.ok(leak.findings.some((f) => f.snippet === "$3.1M"));
  assert.ok(leak.findings.some((f) => f.snippet === "$2.45M"));
  const gap = checkOf(live, "honest_gap");
  assert.equal(gap.status, "warn");
  assert.ok(gap.findings.some((f) => f.snippet === "Kubernetes"));
  assert.ok(gap.findings.some((f) => f.snippet === "Clay"));
  assert.ok(gap.findings.some((f) => /STAR/.test(f.message)));
  const ae = ok.recruiterView.find((r) => r.roleId === "exp-ae")!;
  assert.equal(ae.titleStatus, "pass");
  assert.equal(ae.liveTitleStatus, "fail");
  assert.equal(ae.liveDateStatus, "fail");
  // The pasted text is never echoed back in full.
  assert.ok(!JSON.stringify(ok).includes("power user"));
});

test("LI-4d unmasked past-role dollars on the live profile are not leaks; masked current-role dollars are", async () => {
  const live = EXACT_LIVE.replace("134% Q3 SQO quota.", "Sourced $4.2M in qualified pipeline.");
  const ok = okOf(await sync(userSample(), { mask: true, live }));
  assert.equal(checkOf(ok.parity.live!, "confidentiality_leak").status, "pass");
  assert.equal(checkOf(ok.parity.live!, "metric_consistency").status, "pass", "$4.2M matches the resume");
});

// ---------------------------------------------------------------------------------------------
// 5. Honest gaps / pinned skills
// ---------------------------------------------------------------------------------------------

test("LI-5 JD-only tools are excluded from Pinned Skills and public copy and listed as honest gaps", async () => {
  const ok = okOf(await sync(userSample(), { mask: true }));
  const pinned = ok.pinnedSkills.map((s) => s.skill);
  assert.ok(pinned.length >= 5 && pinned.length <= 10, pinned.join());
  for (const g of ["Kubernetes", "Clay"]) {
    assert.ok(ok.honestGaps.includes(g), `${g} is an honest gap`);
    assert.ok(!pinned.includes(g));
    assert.ok(!publicTextOf(ok).includes(g));
  }
  // Ranked by the target: Tier-1 verified first.
  const firstNonTier = ok.pinnedSkills.findIndex((s) => s.targetTier === null);
  assert.ok(firstNonTier === -1 || ok.pinnedSkills.slice(firstNonTier).every((s) => s.targetTier === null));
  for (const s of ["Salesforce", "MEDDPICC", "Gong"]) assert.equal(ok.pinnedSkills.find((p) => p.skill === s)?.targetTier, 1);
  // Every pinned skill is on the resume.
  const resumeText = JSON.stringify(userSample());
  for (const s of pinned) assert.ok(resumeText.includes(s), s);
  assert.equal(checkOf(ok.parity.generated, "honest_gap").status, "pass");

  // With no target there are no gaps, and pinned skills are still candidate-only.
  const none = okOf(await sync(userSample(), { mask: true, target: null }));
  assert.deepEqual(none.honestGaps, []);
  assert.ok(none.pinnedSkills.every((s) => s.targetTier === null));
});

// ---------------------------------------------------------------------------------------------
// 6. Preflight gate
// ---------------------------------------------------------------------------------------------

test("LI-6 generation is gated by the canonical preflight (demo, unconfirmed dates, scaffolds, STAR) with zero provider calls", async () => {
  let calls = 0;
  const polisher: Polisher = async () => {
    calls++;
    return { fields: [] };
  };
  const unconfirmed = clone(userSample());
  unconfirmed.workExperience[1].datesConfirmed = false;
  const scaffold = clone(userSample());
  scaffold.workExperience[0].bullets[1].finalBullet = "Grew pipeline [YOUR PIPELINE $] by running events.";
  const star = clone(userSample());
  star.workExperience[0].bullets[1].finalBullet = "When I joined, the team was missing quota, so I rebuilt the process.";
  const cases: Array<[ResumeData, string]> = [
    [makeSampleResume(), "DEMO_PROFILE"],
    [unconfirmed, "DATES_UNCONFIRMED"],
    [scaffold, "UNRESOLVED_PLACEHOLDER"],
    [star, "STAR_NARRATIVE"],
  ];
  for (const [resume, code] of cases) {
    const out = await sync(resume, { mask: true, polisher });
    assert.equal(out.status, "blocked", code);
    if (out.status !== "blocked") continue;
    assert.ok(out.preflight.some((i) => i.code === code), code);
    assert.ok(out.preflight.every((i) => LINKEDIN_GATE_CODES.includes(i.code) && i.fix.tab === "profile"));
    assert.ok(!("headline" in out));
  }
  assert.equal(calls, 0);
  // A masked $ bullet is NOT a gate for LinkedIn (it is withheld per field instead).
  assert.equal((await sync(userSample(), { mask: true })).status, "ok");
});

// ---------------------------------------------------------------------------------------------
// 7. Provider transport
// ---------------------------------------------------------------------------------------------

const FORBIDDEN = [
  CONTACT.fullName, CONTACT.email, CONTACT.phone, CONTACT.cityState, "priya-secret", "priya-portfolio",
  "STAR-SECRET", "RAW-DRAFT-SECRET", "CONFIRMED-WIN-SECRET", "VERIFIED-METRIC-SECRET",
  "Northwind Payments", "Harbor Analytics", "Ledgerline", "interviewStarNotes", "rawText", "confirmedWin",
  // resume bullets / highlights never leave the server
  "mutual close plan", "champion test", "quarterly business reviews", "discovery handoffs",
];

test("LI-7 mock provider transport: zero contact channels, STAR notes, drafts, private evidence, bullets or employer names", async () => {
  const packets: PolishPacket[] = [];
  const polisher: Polisher = async (p) => {
    packets.push(structuredClone(p));
    return { fields: [] };
  };
  // Full private resume posted straight to the server (no browser projection) — the server strips it.
  const ok = okOf(await sync(privateRich(), { mask: true, polisher, live: EXACT_LIVE }));
  assert.equal(packets.length, 1);
  const wire = JSON.stringify(packets[0]);
  for (const f of FORBIDDEN) assert.ok(!wire.includes(f), `packet leaked ${f}`);
  assert.ok(!wire.includes("Remote, CA") && !wire.includes("San Francisco State"), "no live paste / education");
  assert.ok(wire.includes("Company 1"), "employers travel as ordinal tokens");
  assert.ok(packets[0].fields.every((f) => ["headline", "aboutHook", "opening"].includes(f.kind)));
  assert.ok(ok.privateFieldsDiscarded >= 5);
  assert.ok(ok.notices.some((n) => n.code === "PRIVATE_FIELDS_DISCARDED"));
  // No private material in the response either.
  const resp = JSON.stringify(ok);
  for (const f of FORBIDDEN.slice(0, 10)) assert.ok(!resp.includes(f), `response leaked ${f}`);
});

test("LI-7b configured provider sends only the packet over HTTPS with store:false; disabled without zero-retention attestation", async () => {
  assert.equal(configuredPolisher({ TAILOR_OPENAI_API_KEY: "k", TAILOR_OPENAI_MODEL: "m" }), null);
  assert.equal(configuredPolisher({ TAILOR_OPENAI_API_KEY: "k", TAILOR_ZERO_RETENTION: "confirmed" }), null);
  const sent: Array<{ url: string; body: string }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), body: String(init?.body) });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ fields: [] }) } }] }), { status: 200 });
  }) as typeof fetch;
  const polisher = configuredPolisher({ TAILOR_OPENAI_API_KEY: "test-key", TAILOR_OPENAI_MODEL: "gpt-test", TAILOR_ZERO_RETENTION: "confirmed" }, fakeFetch)!;
  assert.ok(polisher);
  const ok = okOf(await sync(privateRich(), { mask: true, polisher }));
  assert.equal(ok.mode, "local");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://api.openai.com/v1/chat/completions");
  const body = JSON.parse(sent[0].body);
  assert.equal(body.store, false);
  for (const f of FORBIDDEN) assert.ok(!sent[0].body.includes(f), `HTTP body leaked ${f}`);
});

test("LI-7c polish is accepted only when it keeps every fact; fabricated numbers, tools, names or titles fall back", async () => {
  const good: Polisher = async (p) => ({
    fields: p.fields.map((f) => ({ id: f.id, text: f.kind === "opening" ? f.text.replace(/^As /, "In my role as ") : f.text })),
  });
  const ok = okOf(await sync(userSample(), { mask: true, polisher: good }));
  assert.equal(ok.mode, "model");
  assert.ok(ok.experience.every((x) => x.opening.startsWith("In my role as ")));
  assert.ok(ok.experience[0].opening.includes("Northwind Payments"), "employer tokens are restored");
  for (const c of ok.parity.generated.checks) assert.notEqual(c.status, "fail");

  const bad: Polisher = async (p) => ({
    fields: p.fields.map((f) => ({ id: f.id, text: `${f.text} Trusted by 40 Fortune 500 teams using Kubernetes and Stripe.` })),
  });
  const fb = okOf(await sync(userSample(), { mask: true, polisher: bad }));
  assert.equal(fb.mode, "local");
  assert.ok(!publicTextOf(fb).includes("Fortune") && !publicTextOf(fb).includes("Stripe"));
  assert.ok(fb.notices.some((n) => n.code === "POLISH_REJECTED"));

  const field = { id: "headline", kind: "headline" as const, text: "Account Executive | Mid-Market FinTech | MEDDPICC · Salesforce | President's Club", maxChars: 220 };
  const guard = { masked: true, titles: ["Account Executive"], gaps: ["Kubernetes"] };
  assert.equal(rejectPolish(field, "Account Executive | Mid-Market FinTech | MEDDPICC · Salesforce | President's Club", guard), null);
  assert.equal(rejectPolish(field, "Senior Executive | Mid-Market FinTech | MEDDPICC · Salesforce | President's Club", guard), "title changed");
  assert.equal(rejectPolish(field, "Account Executive | Mid-Market FinTech | MEDDPICC · Salesforce · Gong | President's Club", guard), "tools changed");
  assert.equal(rejectPolish(field, "Account Executive | Mid-Market FinTech | MEDDPICC · Salesforce | 2x President's Club", guard), "numbers changed");
  assert.equal(rejectPolish(field, "x".repeat(221), guard), "too long");
  assert.equal(rejectPolish({ ...field, text: "Account Executive at Company 1 in FinTech." }, "Account Executive at Company 1 in FinTech for Visa.", guard), "new names");
});

// ---------------------------------------------------------------------------------------------
// 8. Browser client
// ---------------------------------------------------------------------------------------------

test("LI-8 browser request strips contact, STAR notes, drafts, private evidence and JD text; notes are checked locally", () => {
  const r = privateRich();
  const body = buildLinkedInRequestBody(r, PROFILE, { maskCurrentRoles: true, existingLinkedinText: "  " });
  for (const f of [...FORBIDDEN.slice(0, 10), "extractedJobDescription", "missionStatement", "run full-cycle"]) {
    assert.ok(!body.includes(f), `request leaked ${f}`);
  }
  const parsed = JSON.parse(body);
  assert.equal(parsed.resume.contact.email, "withheld@privacy.invalid");
  assert.equal(parsed.options.maskCurrentRoles, true);
  assert.equal(parsed.existingLinkedinText, undefined);
  assert.ok(Array.isArray(parsed.target.tiers.tier1));
  // The demo gate survives the contact substitution.
  assert.equal(JSON.parse(buildLinkedInRequestBody(makeSampleResume(), null, { maskCurrentRoles: true })).resume.profileSource, "demo");

  const live = "About\nAt Northwind, the CFO froze every renewal in Q2 — STAR-SECRET-SITUATION the CFO froze every renewal in Q2.";
  const findings = localPrivateNotesFindings(r, live, "live");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].severity, "warn");
  const report: ParityReport = {
    surface: "live",
    counts: { pass: 1, warn: 0, fail: 0, na: 0 },
    checks: [{ id: "honest_gap", number: 5, title: "x", status: "pass", summary: "ok", findings: [] }],
  };
  const merged = withLocalFindings(report, findings);
  assert.equal(merged.checks[0].status, "warn");
  assert.equal(merged.counts.warn, 1);
  assert.deepEqual(localPrivateNotesFindings(r, "nothing private here", "generated"), []);
});

// ---------------------------------------------------------------------------------------------
// 9. HTTP contract
// ---------------------------------------------------------------------------------------------

test("LI-9 /api/linkedin-sync: 400 bad JSON, 413 oversize, 422 invalid resume/target/live text; no-store", async () => {
  const post = (body: string) => handleLinkedInSync(new Request("http://localhost/api/linkedin-sync", { method: "POST", body }), null);
  assert.equal((await post("{nope")).status, 400);
  assert.equal((await post(JSON.stringify({}))).status, 400);
  assert.equal((await post("x".repeat(1_000_001))).status, 413);
  const bad = await post(JSON.stringify({ resume: { contact: {} } }));
  assert.equal(bad.status, 422);
  assert.equal(bad.headers.get("cache-control"), "no-store");
  assert.equal((await post(JSON.stringify({ resume: userSample(), target: { tiers: "x" } }))).status, 422);
  assert.equal((await post(JSON.stringify({ resume: userSample(), existingLinkedinText: "x".repeat(30_001) }))).status, 422);
  // A real but empty profile generates nothing and says why (never invents a headline).
  const blank = { ...userSample(), workExperience: [], skills: [], certifications: [] };
  const empty = okOf(await sync(ResumeDataSchema.parse(blank), { mask: true }));
  assert.equal(empty.headline.text, "");
  assert.equal(empty.about.text, "");
  assert.deepEqual(empty.pinnedSkills, []);
  assert.ok(empty.notices.some((n) => n.code === "NO_ROLES"));
});

// ---------------------------------------------------------------------------------------------
// 10. Exports unaffected
// ---------------------------------------------------------------------------------------------

test("LI-10 LinkedIn sync never mutates the resume and nothing LinkedIn-only reaches the .docx / .pdf exports", async () => {
  const r = clone(userSample());
  const snapshot = JSON.stringify(r);
  const before = {
    docx: await docxText(await bytesOf(await postExport("docx", { resume: r }))),
    pdf: await pdfText(await bytesOf(await postExport("pdf", { resume: r }))),
  };
  const ok = okOf(
    await runLinkedInSync(
      {
        resume: ResumeDataSchema.parse(projectForLinkedIn(r)),
        target: TARGET,
        maskCurrentRoles: true,
        resumeMaskCurrentRoles: false,
        existingLinkedinText: EXACT_LIVE,
        privateFieldsDiscarded: 0,
      },
      null
    )
  );
  assert.equal(JSON.stringify(r), snapshot, "resume object unchanged");
  // Even if a client accidentally attaches LinkedIn output to the resume, the schema drops it.
  const polluted = { ...r, linkedin: ok, headline: ok.headline.text, about: ok.about.text, pinnedSkills: ok.pinnedSkills };
  assert.equal("linkedin" in ResumeDataSchema.parse(polluted), false);
  const after = {
    docx: await docxText(await bytesOf(await postExport("docx", { resume: polluted }))),
    pdf: await pdfText(await bytesOf(await postExport("pdf", { resume: polluted }))),
  };
  assert.equal(norm(after.docx), norm(before.docx));
  assert.equal(norm(after.pdf), norm(before.pdf));
  const linkedinOnly = [ok.headline.text, ok.experience[0].opening, "Core toolkit", "Proof points", "Tools & methods", "Recruiter", "Attainment —", ...ok.experience.flatMap((x) => x.highlights.filter((h) => h.source === "bullet").map((h) => h.text))];
  for (const s of linkedinOnly) {
    assert.ok(!norm(after.docx).includes(norm(s)), `docx contains LinkedIn text: ${s}`);
    assert.ok(!norm(after.pdf).includes(norm(s)), `pdf contains LinkedIn text: ${s}`);
  }
  // The resume's own content is still there.
  assert.ok(norm(after.docx).includes("Closed $3.1M against a $2.45M quota (127%)"));
});

test("LI-11 Tab 5 UI is wired: panel id, toggle copy, live audit, recruiter view, counters, fold marker, copy buttons, stale invalidation", () => {
  const ui = readFileSync(new URL("../src/components/editor/Tab5LinkedInSync.tsx", import.meta.url), "utf8");
  for (const s of [
    'id="tab-5-panel"',
    "Currently Employed / Actively Prospecting — Mask Internal Dollar Quotas",
    "useState(true)",
    "Audit My Live LinkedIn Profile",
    "Recruiter View (Resume vs. LinkedIn)",
    "{headlineLen}/{HEADLINE_MAX_CHARS}",
    "about-fold-marker",
    "Above the fold",
    'data-copy={id}',
    'id="headline"',
    'id="about"',
    'id="skills"',
    "role-${x.roleId}",
    "linkedin-stale",
    "honest-gaps",
    "localPrivateNotesFindings",
    "jumpToFix",
  ]) {
    assert.ok(ui.includes(s), `Tab 5 must include: ${s}`);
  }
  // Tab 5 has no export path at all.
  assert.ok(!/requestExport|export-docx|export-pdf/.test(ui));
  const page = readFileSync(new URL("../src/app/preview/page.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("<Tab5LinkedInSync"));
  assert.ok(page.includes("<Tab4AtsAuditExport"));
  const panels =
    page +
    readFileSync(new URL("../src/components/editor/TailorPanel.tsx", import.meta.url), "utf8") +
    readFileSync(new URL("../src/components/editor/Tab4AtsAuditExport.tsx", import.meta.url), "utf8") +
    ui;
  for (const id of ["tab-1-panel", "tab-2-panel", "tab-4-panel", "tab-5-panel"]) assert.ok(panels.includes(`id="${id}"`), id);
});

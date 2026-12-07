/**
 * Production smoke for the expanded tool catalog and job-targeted tool selector. Start the built
 * server separately (`next start -p 3100`) and pass BASE_URL if needed. Synthetic QA data created in
 * memory; never loads a candidate profile or API key.
 *
 * Over real HTTP: alias-resolved JD keywords and common-word safety (/api/analyze-target), import
 * normalization (/api/parse-resume), per-role verification, cross-employer and JD-only blocking
 * (/api/tailor-resume), pinned skills and tools lines (/api/linkedin-sync), the STAR scorecard, and
 * the synced Skills line in downloaded .docx / .pdf bytes with no tool in any Scope & Attainment Header.
 */
import assert from "node:assert/strict";
import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { ResumeDataSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";
import { setRoleTool } from "../src/lib/resume/roleTools.ts";
import { applyJobRelevantTools, buildToolSyncPlan, jdToolGaps } from "../src/lib/resume/toolSync.ts";
import type { TargetCompanyProfile } from "../src/lib/target/schema.ts";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const norm = (s: string) => s.replace(/\s+/g, " ").trim();
let checks = 0;
const ok = (name: string) => {
  checks++;
  console.log(`ok ${checks} - ${name}`);
};

function fixture(): ResumeData {
  return ResumeDataSchema.parse({
    roleTrack: "ACCOUNT_EXECUTIVE",
    contact: { fullName: "Tool QA", email: "tool.qa@fixture.test", phone: "415-555-0102", cityState: "Oakland, CA" },
    skills: ["Forecasting", "MEDDPICC", "Obsidian"],
    workExperience: [
      {
        id: "ae",
        company: "Fixture Payments",
        roleTitle: "Account Executive",
        startDate: "03/2022",
        endDate: "Present",
        isCurrentRole: true,
        scopeHeader: {
          segmentOrTerritory: "Mid-Market NA",
          ae: { acv: 80000, winRate: 29, multiYearAttainment: [{ fiscalYear: "FY25", attainmentPct: 118, closedAmount: null, quotaAmount: null }] },
          roleTools: ["Salesforce", "Slack", "Pipedrive", "Obsidian"],
        },
        bullets: [
          {
            id: "win",
            finalBullet: "Improved win rate through weekly deal reviews.",
            confirmedWin: { outcome: "Raised win rate to 29%", coreKpi: "29%", action: "reviewing deals without changing prices", tools: ["Slack"], category: "outcome" },
          },
          {
            id: "custom",
            finalBullet: "Beat the FY25 plan with disciplined pipeline inspection.",
            confirmedWin: { outcome: "Reached 118% of FY25 quota", coreKpi: "118%", action: "inspecting pipeline every week", tools: ["Pipedrive"], category: "outcome" },
          },
        ],
      },
      {
        id: "cs",
        company: "Fixture Cloud",
        roleTitle: "Customer Success Manager",
        startDate: "01/2019",
        endDate: "02/2022",
        roleTrackOverride: "CUSTOMER_SUCCESS",
        scopeHeader: { segmentOrTerritory: "SMB", cs: { accountCount: 45, nrrPct: 112, grrPct: 94 }, roleTools: ["Gainsight"] },
        bullets: [
          {
            id: "leak",
            finalBullet: "Kept renewals healthy with regular account reviews.",
            confirmedWin: { outcome: "Sustained 112% NRR and 94% GRR across 45 accounts", coreKpi: "112% NRR", action: "reviewing renewals in Pipedrive", tools: ["Pipedrive"], category: "outcome" },
          },
          {
            id: "clean",
            finalBullet: "Kept the book healthy with quarterly renewal reviews.",
            confirmedWin: { outcome: "Sustained 112% NRR and 94% GRR across 45 accounts", coreKpi: "112% NRR", action: "reviewing renewals each quarter", tools: [], category: "outcome" },
          },
        ],
      },
    ],
  });
}

const post = (path: string, body: unknown) =>
  fetch(new URL(path, base), { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// 1. /api/analyze-target: alias resolution + common-word safety.
{
  const jd = [
    "Job Title: Senior Account Executive",
    "Required: ZoomInfo, ChiliPiper, SLACK, Sales Nav, Close, Fireflies, Claude and Github.",
    "Preferred: Clay, Loom, Lavender, Wispr Flow, Obsidian, Notion, Superhuman, ChatGPT.",
  ].join("\n");
  const res = await post("/api/analyze-target", { jobDescriptionText: jd });
  assert.equal(res.status, 200, await res.clone().text());
  const profile = (await res.json()) as TargetCompanyProfile;
  const terms = profile.keywords.map((k) => k.term);
  for (const t of ["ZoomInfo", "Chili Piper", "Slack", "LinkedIn Sales Navigator", "Close CRM", "Fireflies.ai", "Claude", "GitHub", "Clay", "Loom", "Lavender", "Wispr Flow", "Obsidian", "Notion", "Superhuman", "ChatGPT"]) {
    assert.ok(terms.includes(t), `${t} missing: ${terms.join(" | ")}`);
  }
  for (const alias of ["ChiliPiper", "SLACK", "Sales Nav", "Close", "Fireflies", "Github"]) assert.ok(!terms.includes(alias), alias);

  const prose = await post("/api/analyze-target", {
    jobDescriptionText: "Job Title: Account Executive\nYou will close deals, pick up the slack, weigh the notion of value and make progress every week with a good flow of pipeline.",
  });
  const proseTerms = ((await prose.json()) as TargetCompanyProfile).keywords.map((k) => k.term);
  for (const t of ["Close CRM", "Slack", "Notion", "Make", "Wispr Flow"]) assert.ok(!proseTerms.includes(t), `${t} read from prose`);
  ok("analyze-target resolves aliases to canonical tools and ignores ordinary prose");

  // Role-specific presets: the new common-word presets match in product context and never in prose.
  const presetJd = await post("/api/analyze-target", {
    jobDescriptionText: [
      "Job Title: Account Executive",
      "Required: LinkedIn Sales Navigator, Nooks, Chorus, Walnut, Trumpet, Fathom, DocuSign, PandaDoc and Calendly.",
      "Preferred: Claude (Anthropic) and OpenAI (ChatGPT).",
      "You will explore nooks and crannies of the territory, join a chorus of voices, sound a trumpet, sit at a walnut desk, and can't fathom a missed number; meet every Monday.",
    ].join("\n"),
  });
  const presetTerms = ((await presetJd.json()) as TargetCompanyProfile).keywords.map((k) => k.term);
  for (const t of ["LinkedIn Sales Navigator", "Nooks", "Chorus", "Walnut", "Trumpet", "Fathom", "DocuSign", "PandaDoc", "Calendly", "Claude", "ChatGPT"]) assert.ok(presetTerms.includes(t), `${t} missing: ${presetTerms.join(" | ")}`);
  assert.ok(!presetTerms.includes("LinkedIn"), "LinkedIn Sales Navigator must not also yield LinkedIn");
  assert.ok(!presetTerms.includes("Monday.com"), "Monday the weekday is not Monday.com");
  assert.equal(new Set(presetTerms.map((t) => t.toLowerCase())).size, presetTerms.length, "no duplicate keyword");
  assert.ok(!presetTerms.includes("Anthropic (Claude)") && !presetTerms.includes("OpenAI (ChatGPT)"), "legacy labels resolve to the canonical names");
  ok("analyze-target recognizes the role-specific presets, disambiguates LinkedIn, and ignores the English words");
}

// 2. /api/parse-resume: alias-normalized Skills and per-role tools.
{
  const text = [
    "Priya Ramanathan",
    "priya.parse@candidate.test | 415-555-0199 | Fremont, CA",
    "",
    "EXPERIENCE",
    "Account Executive | Northwind Payments | Remote | 03/2023 - Present",
    "- Raised win rate to 29% by running pipeline reviews in Close CRM and Slack channels.",
    "- Helped reps close deals and make progress on stalled opportunities.",
    "",
    "SKILLS",
    "ChiliPiper, Chili Piper, SLACK, Sales Nav, Github, Pipedrive",
  ].join("\n");
  const form = new FormData();
  form.append("file", new File([text], "resume.txt", { type: "text/plain" }));
  const res = await fetch(new URL("/api/parse-resume", base), { method: "POST", body: form });
  assert.equal(res.status, 200, await res.clone().text());
  const parsed = (await res.json()) as { resume: ResumeData; warnings: string[] };
  assert.deepEqual(parsed.resume.skills, ["Chili Piper", "Slack", "LinkedIn Sales Navigator", "GitHub", "Pipedrive"]);
  assert.deepEqual(parsed.resume.workExperience[0].scopeHeader.roleTools, ["Close CRM", "Slack"]);
  assert.ok(parsed.warnings.some((w) => /this role only/.test(w)));
  ok("parse-resume dedupes alias skills and selects tools named in a role's own bullets");
}

// 3. /api/tailor-resume: per-role verification, cross-employer + JD-only blocking.
{
  const resume = fixture();
  const res = await post("/api/tailor-resume", {
    resume: projectForTailoring(resume),
    target: { description: "Account Executive. Required: Slack, Pipedrive, Clay and Notion." },
    maskCurrent: false,
  });
  assert.equal(res.status, 200, await res.clone().text());
  const out = (await res.json()) as TailorResult;
  const ae = out.proposals.filter((p) => p.roleId === "ae");
  assert.ok(ae.some((p) => /using Slack\./.test(p.text)), JSON.stringify(out.proposals));
  assert.ok(ae.some((p) => /using Pipedrive\./.test(p.text)), "custom tool verified on its own role");
  const cs = out.proposals.filter((p) => p.roleId === "cs");
  assert.ok(cs.some((p) => p.bulletId === "clean"), "the clean CS win is shown");
  assert.ok(!cs.some((p) => /Pipedrive/.test(p.text)) && !cs.some((p) => p.bulletId === "leak"), "another employer's tool never leaks");
  assert.ok(out.honestGaps.includes("Clay") && out.honestGaps.includes("Notion"), `JD-only tools stay gaps: ${out.honestGaps}`);
  assert.ok(!out.honestGaps.includes("Slack") && !out.honestGaps.includes("Pipedrive"));
  assert.ok(!out.proposals.some((p) => /Clay|Notion/.test(p.text)));
  ok("tailoring: tools verified per role, cross-employer blocked, JD-only tools stay honest gaps");
}

// 4. /api/linkedin-sync: pinned skills + tools line include preset and custom tools.
{
  const res = await post("/api/linkedin-sync", { resume: fixture(), options: { maskCurrentRoles: true } });
  assert.equal(res.status, 200, await res.clone().text());
  const li = (await res.json()) as {
    status: string;
    pinnedSkills: Array<{ skill: string; kind: string }>;
    experience: Array<{ roleId: string; toolsLine: string }>;
  };
  assert.equal(li.status, "ok");
  for (const t of ["Slack", "Pipedrive", "Salesforce"]) assert.ok(li.pinnedSkills.some((s) => s.skill === t && s.kind === "tool"), t);
  assert.match(li.experience.find((e) => e.roleId === "ae")!.toolsLine, /Slack/);
  assert.doesNotMatch(li.experience.find((e) => e.roleId === "cs")!.toolsLine, /Slack|Pipedrive/);
  ok("LinkedIn pinned skills and tools lines carry role tools only on their own role");
}

// 5. /api/star-interview-prep: private scorecard lists each role's tools.
{
  const res = await post("/api/star-interview-prep", { resume: fixture(), format: "json" });
  assert.equal(res.status, 200, await res.clone().text());
  const prep = (await res.json()) as { scorecard: Array<{ roleId: string; metric: string; value: string }> };
  const row = prep.scorecard.find((r) => r.roleId === "ae" && r.metric === "Tools (role-level)");
  assert.ok(row && /Slack/.test(row.value) && /Pipedrive/.test(row.value), JSON.stringify(row));
  ok("STAR scorecard includes role tools on any track");
}

// 6. Skills sync -> real .docx/.pdf bytes; tools stay out of every Scope & Attainment Header.
{
  const profile = (await (await post("/api/analyze-target", { jobDescriptionText: "Job Title: Account Executive\nRequired: Slack and Salesforce." })).json()) as TargetCompanyProfile;
  const base0 = fixture();
  const plan = buildToolSyncPlan(base0, profile);
  const synced = applyJobRelevantTools(base0, plan);
  assert.ok(synced.skills.includes("Slack") && synced.skills.includes("Salesforce"));
  assert.ok(!synced.skills.includes("Obsidian"), "a verified but job-irrelevant tool leaves Skills");
  const skillsLine = synced.skills.join(", ");

  for (const kind of ["docx", "pdf"] as const) {
    const res = await post(`/api/export-${kind}`, { resume: synced });
    assert.equal(res.status, 200, `${kind}: ${await res.clone().text()}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = norm(kind === "docx" ? (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value : (await pdfParse(new Uint8Array(bytes))).text);
    assert.ok(text.includes(norm(skillsLine)), `${kind}: Skills line "${skillsLine}" not in extracted text`);
    // The line right under the role title is the Scope & Attainment Header: it never names a tool.
    const header = /Scope:[^]*?(?=Improved win rate)/.exec(text)?.[0] ?? "";
    assert.ok(header.length > 0, `${kind}: no Scope & Attainment Header found`);
    assert.ok(!/Slack|Pipedrive|Salesforce|Obsidian|Gainsight/.test(header), `${kind}: header leaked a tool: ${header}`);
  }
  ok("synced Skills line is in real .docx/.pdf bytes and the header stays tool-free");
}

// 7. SQL vs Excel/SQL, lower-case "outreach" prose and LinkedIn footers over real /api/analyze-target.
{
  const analyze = async (jd: string) => {
    const res = await post("/api/analyze-target", { jobDescriptionText: jd });
    assert.equal(res.status, 200, await res.clone().text());
    return (await res.json()) as TargetCompanyProfile;
  };
  const revops = fixture();
  revops.workExperience = [revops.workExperience[0]];
  revops.workExperience[0].roleTrackOverride = "REVOPS";
  revops.workExperience[0].scopeHeader.roleTools = [];

  // A JD that requires standalone SQL keeps SQL as an unverified gap next to Snowflake and Looker.
  const sqlJd = await analyze("RevOps Manager\nRequired: SQL, Snowflake, Looker.");
  assert.deepEqual(jdToolGaps(revops, sqlJd).sort(), ["Looker", "SQL", "Snowflake"], JSON.stringify(sqlJd.keywords.map((k) => k.term)));

  // Excel/SQL is one compound requirement: no standalone SQL, Structured Query Language or Excel.
  const compound = await analyze("Sales Operations Manager\nRequired: Excel/SQL and Salesforce.");
  const compoundTerms = compound.keywords.map((k) => k.term);
  assert.ok(compoundTerms.includes("Excel/SQL") && compoundTerms.includes("Salesforce"), compoundTerms.join(" | "));
  for (const t of ["SQL", "Structured Query Language", "Excel"]) assert.ok(!compoundTerms.includes(t), `${t} leaked out of Excel/SQL`);
  const sqlOnly = structuredClone(revops);
  sqlOnly.workExperience[0] = setRoleTool(sqlOnly.workExperience[0], "REVOPS", "SQL", true);
  const sqlItem = buildToolSyncPlan(sqlOnly, compound).items.find((i) => i.tool === "SQL")!;
  assert.equal(sqlItem.relevance, "other", "a SQL-only candidate is not a JD match for Excel/SQL");

  // Lower-case outreach prose and "Follow us on LinkedIn" footers are not tool requirements.
  const prose = await analyze(
    "Account Executive\nYou will own outreach to finance buyers and book meetings via outreach to C-suite leaders.\nFollow us on LinkedIn. Active on LinkedIn.\nRequired: Salesforce.",
  );
  const proseTerms = prose.keywords.map((k) => k.term);
  assert.ok(!proseTerms.includes("Outreach") && !proseTerms.includes("LinkedIn"), proseTerms.join(" | "));
  const real = await analyze("Account Executive\nRequired: Outreach and Salesforce. Sourced enterprise prospects via LinkedIn.");
  const realTerms = real.keywords.map((k) => k.term);
  assert.ok(realTerms.includes("Outreach") && realTerms.includes("LinkedIn"), realTerms.join(" | "));
  ok("analyze-target: SQL gap kept, Excel/SQL is one tool, outreach prose and LinkedIn footers are not tools");
}

// Role-tool helper sanity (module under test, no HTTP): alias select/deselect round trip.
{
  const r = fixture();
  const track = r.workExperience[0].roleTrackOverride ?? r.roleTrack;
  const on = setRoleTool(r.workExperience[0], track, "chilipiper", true);
  assert.ok(on.scopeHeader.roleTools?.includes("Chili Piper"));
  ok("alias select resolves to the canonical tool");
}

console.log(`# ${checks}/9 tool catalog HTTP checks passed against ${base}`);

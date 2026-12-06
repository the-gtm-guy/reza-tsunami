/**
 * Production smoke for the 8 role tracks + Transferable Pivot Mode. Start the built server
 * separately (`next start -p 3100`) and pass BASE_URL if needed. Synthetic QA data created in
 * memory; never loads a candidate profile or API key.
 *
 * Checks over real HTTP: masked/unmasked new-track headers in downloaded .docx and .pdf bytes,
 * the guardrail scan on a mixed history, the tailoring pivot summary + transferable ranking,
 * LinkedIn title parity under pivot framing, and the Tab 6 career-transition question.
 */
import assert from "node:assert/strict";
import mammoth from "mammoth";
import pdfParse from "pdf-parse/lib/pdf-parse.js";
import { ResumeDataSchema, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const norm = (s: string) => s.replace(/\s+/g, " ").trim();

function fixture(target: ResumeData["roleTrack"], masked = false): ResumeData {
  return ResumeDataSchema.parse({
    roleTrack: target,
    contact: { fullName: "Pivot QA", email: "pivot.qa@fixture.test", phone: "415-555-0101", cityState: "Oakland, CA" },
    workExperience: [
      {
        id: "sdm",
        company: "Fixture Software",
        roleTitle: "Sales Development Manager",
        startDate: "03/2022",
        endDate: "Present",
        isCurrentRole: true,
        roleTrackOverride: "SALES_DEVELOPMENT_MANAGER",
        scopeHeader: {
          segmentOrTerritory: "Mid-Market NA",
          confidentialityMode: masked,
          sdm: { teamSize: 12, teamQuotaAttainmentPct: 112, teamPipelineSourced: 4_200_000, avgRampTime: "45 days", tools: ["Outreach", "Salesforce"], programsAndCoaching: ["Call Coaching", "Onboarding"] },
        },
        bullets: [
          {
            id: "ramp",
            finalBullet: "Shortened new-rep ramp to 45 days by launching an onboarding bootcamp with call coaching.",
            confirmedWin: { outcome: "Cut average ramp time to 45 days", coreKpi: "45 days", action: "launching an onboarding bootcamp with call coaching", tools: [], category: "outcome" },
          },
          {
            id: "playbook",
            finalBullet: "Grew team quota attainment to 112% by rolling out a signal-based outbound playbook in Outreach.",
            confirmedWin: { outcome: "Reached 112% team quota attainment", coreKpi: "112% team quota attainment", action: "rolling out a signal-based outbound playbook", tools: ["Outreach"], category: "outcome" },
          },
        ],
      },
      {
        id: "ops",
        company: "Fixture Retail",
        roleTitle: "Store Manager",
        startDate: "01/2018",
        endDate: "02/2022",
        roleTrackOverride: "GENERAL",
        scopeHeader: { segmentOrTerritory: "Retail Operations", general: { kpis: [{ label: "Order cycle time", value: 11, unit: "days" }] } },
        bullets: [{ id: "cycle", finalBullet: "Lowered order cycle time to 11 days by redesigning weekly replenishment with vendors." }],
      },
    ],
  });
}

const post = (path: string, body: unknown) =>
  fetch(new URL(path, base), { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function exportText(kind: "docx" | "pdf", resume: ResumeData): Promise<string> {
  const res = await post(`/api/export-${kind}`, { resume });
  assert.equal(res.status, 200, `${kind}: ${await res.clone().text()}`);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const bytes = new Uint8Array(await res.arrayBuffer());
  return norm(kind === "docx" ? (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value : (await pdfParse(new Uint8Array(bytes))).text);
}

let checks = 0;
const ok = (label: string) => console.log(`ok ${++checks} - ${label}`);

// 1-4. Real downloads: SDM header unmasked + masked in both formats.
for (const masked of [false, true]) {
  for (const kind of ["docx", "pdf"] as const) {
    const text = await exportText(kind, fixture("SDR_BDR", masked));
    assert.ok(text.includes("Scope: Mid-Market NA (12 Reps Managed) | Attainment: 112% Team Quota Attainment"), text);
    assert.equal(text.includes("$4.2M Team Pipeline Sourced"), !masked, `${kind} masked=${masked}`);
    assert.ok(text.includes("Avg Ramp: 45 days") && text.includes("Sales Development Manager") && text.includes("Store Manager"));
    assert.ok(text.includes("pivot.qa@fixture.test"), "contact channels stay in downloads");
    ok(`${kind} ${masked ? "masked" : "unmasked"} SDM header in real bytes`);
  }
}

// 5. Guardrails: SDR target never demands SDR metrics on SDM / General roles.
{
  const r = fixture("SDR_BDR");
  const res = await post("/api/guardrails/commercial-scan", { roleTrack: r.roleTrack, workExperience: r.workExperience });
  assert.equal(res.status, 200);
  const scan = (await res.json()) as { findings: Array<{ ruleCode: string }> };
  assert.ok(!scan.findings.some((f) => f.ruleCode.startsWith("SDR_")), JSON.stringify(scan.findings));
  ok("guardrail scan is role-authentic on a mixed history");
}

// 6. Tailoring: pivot summary + transferable ranking, Enablement tools stay honest gaps.
{
  const res = await post("/api/tailor-resume", {
    resume: projectForTailoring(fixture("SALES_ENABLEMENT")),
    target: { description: "Sales Enablement Manager. Required: Highspot, Seismic. Own onboarding and ramp time." },
    maskCurrent: false,
  });
  assert.equal(res.status, 200);
  const out = (await res.json()) as TailorResult;
  assert.equal(out.pivot?.targetTrack, "SALES_ENABLEMENT");
  assert.equal(out.pivot?.noPriorRoleInTarget, true);
  assert.equal(out.pivot?.recommendedTemplate, "HybridPivot");
  const sdm = out.proposals.filter((p) => p.roleId === "sdm");
  assert.equal(sdm[0]?.bulletId, "ramp", JSON.stringify(out));
  assert.ok(sdm[0].transferable?.includes("Onboarding ramp-time cuts"));
  assert.ok(out.honestGaps.includes("Highspot") && out.honestGaps.includes("Seismic"));
  assert.ok(!out.proposals.some((p) => /Highspot|Seismic|certification/i.test(p.text)));
  ok("tailoring pivot: transferable win first, target tools stay honest gaps");
}

// 7. LinkedIn: pivot framing with identical titles (Workday / Greenhouse parity).
{
  const res = await post("/api/linkedin-sync", {
    resume: fixture("REVOPS"),
    target: { targetJobTitle: "Revenue Operations Manager", tiers: { tier1: [{ term: "LeanData", tier: 1 }], tier2: [], tier3: [] } },
    options: { maskCurrentRoles: true },
  });
  assert.equal(res.status, 200, await res.clone().text());
  const li = (await res.json()) as {
    status: string;
    headline: { text: string };
    about: { text: string };
    experience: Array<{ roleTitle: string }>;
    pivot?: { targetLabel: string };
    honestGaps: string[];
    parity: { generated: { checks: Array<{ id: string; status: string }> } };
  };
  assert.equal(li.status, "ok");
  assert.equal(li.pivot?.targetLabel, "RevOps / Revenue Operations");
  assert.ok(li.headline.text.startsWith("Sales Development Manager | RevOps / Revenue Operations focus: "), li.headline.text);
  assert.deepEqual(li.experience.map((e) => e.roleTitle), ["Sales Development Manager", "Store Manager"]);
  assert.equal(li.parity.generated.checks.find((c) => c.id === "title_parity")?.status, "pass");
  assert.ok(li.honestGaps.includes("LeanData") && !li.headline.text.includes("LeanData") && !li.about.text.includes("LeanData"));
  assert.ok(!li.headline.text.includes("$4.2M") && !li.about.text.includes("$4.2M"), "LinkedIn default masking still hides team pipeline $");
  ok("LinkedIn pivot framing keeps title parity and masks $");
}

// 8. Tab 6: exactly one career-transition question.
{
  const res = await post("/api/star-interview-prep", { resume: fixture("SALES_OPS_MANAGEMENT"), format: "json" });
  assert.equal(res.status, 200, await res.clone().text());
  const prep = (await res.json()) as { cards: Array<{ roleId: string; question: { kind: string; text: string } }> };
  const q = prep.cards.filter((c) => c.question.kind === "career_transition");
  assert.equal(q.length, 1, JSON.stringify(prep.cards.map((c) => c.question.kind)));
  assert.match(q[0].question.text, /Sales Development Manager work, and this is a Sales Operations Management role/);
  ok("Tab 6 career-transition question");
}

console.log(`# ${checks}/8 tracks + pivot HTTP checks passed against ${base}`);

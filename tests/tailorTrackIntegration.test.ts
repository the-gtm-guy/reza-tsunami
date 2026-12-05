import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema } from "../src/lib/schema/resumeSchema.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import type {
  TailorProposal,
  TailorResult,
} from "../src/lib/tailor/contract.ts";
import { buildScopeHeader } from "../src/lib/resume/scopeHeader.ts";

const makeWin = (
  id: string,
  outcome: string,
  coreKpi: string,
  action: string,
  tools: string[] = [],
) => ({
  id,
  finalBullet: "Original " + id + ".",
  confirmedWin: { outcome, coreKpi, action, tools, category: "outcome" },
});
function fixture() {
  return ResumeDataSchema.parse({
    roleTrack: "ACCOUNT_EXECUTIVE",
    contact: { fullName: "QA Person", email: "qa@fixture.test" },
    workExperience: [
      {
        id: "ae",
        company: "Test A",
        roleTitle: "AE",
        startDate: "03/2022",
        endDate: "Present",
        isCurrentRole: true,
        scopeHeader: {
          ae: {
            tools: ["Clari"],
            multiYearAttainment: [
              { fiscalYear: "FY25", attainmentPct: 127 },
              { fiscalYear: "FY24", attainmentPct: 104 },
              { fiscalYear: "FY23", attainmentPct: 91 },
            ],
          },
        },
        bullets: [
          makeWin(
            "top",
            "Reached 127% of FY25 quota",
            "127% of FY25 quota",
            "using Clari to track confirmed contracts",
            ["Clari"],
          ),
          makeWin(
            "middle",
            "Attained 104% of FY24 quota",
            "104% of FY24 quota",
            "reviewing active deals with procurement",
          ),
          makeWin(
            "below",
            "Achieved 91% of FY23 quota",
            "91% of FY23 quota",
            "prioritizing qualified accounts in territory",
          ),
        ],
      },
      {
        id: "cs",
        company: "Test B",
        roleTitle: "CSM",
        startDate: "04/2021",
        endDate: "02/2022",
        roleTrackOverride: "CUSTOMER_SUCCESS",
        scopeHeader: { cs: { accountCount: 45, nrrPct: 112, grrPct: 94 } },
        bullets: [
          makeWin(
            "retention",
            "Maintained 112% NRR and 94% GRR",
            "112% NRR",
            "reviewing renewals with customer sponsors",
          ),
        ],
      },
      {
        id: "sdr",
        company: "Test C",
        roleTitle: "SDR",
        startDate: "04/2020",
        endDate: "02/2021",
        roleTrackOverride: "SDR_BDR",
        scopeHeader: {
          sdr: {
            pipelineSourcedUsd: 250000,
            attainmentPeriodLabel: "Q3",
            quotaMetric: "SQO",
            sqoOrMeetingAttainmentPct: 116,
          },
        },
        bullets: [
          makeWin(
            "pipeline",
            "Sourced $250K in qualified pipeline",
            "$250K in qualified pipeline",
            "qualifying inbound leads with sales",
          ),
          makeWin(
            "sqo",
            "Reached 116% of Q3 SQO quota",
            "116% of Q3 SQO quota",
            "qualifying active prospects during discovery calls",
          ),
        ],
      },
      {
        id: "ops",
        company: "Test D",
        roleTitle: "Ops",
        startDate: "03/2019",
        endDate: "02/2020",
        roleTrackOverride: "GENERAL",
        scopeHeader: {
          segmentOrTerritory: "Operations",
          general: { kpis: [{ label: "Lead time", value: 4, unit: "hours" }] },
        },
        bullets: [
          makeWin(
            "time",
            "Cut lead time to 4 hours",
            "4 hours",
            "prioritizing time sensitive service requests",
          ),
        ],
      },
    ],
  });
}
const target = { description: "Required: Clari, Apollo." };
async function call(
  resume: ReturnType<typeof fixture>,
  maskCurrent: boolean,
  edit?: Record<string, unknown>,
) {
  const out = await handleTailor(
    new Request("http://local/api/tailor-resume", {
      method: "POST",
      body: JSON.stringify({ resume, target, maskCurrent, edit }),
    }),
    null,
  );
  assert.equal(out.status, 200);
  return (await out.json()) as TailorResult;
}
const editOf = (p: TailorProposal, text: string) => ({
  text,
  framework: p.framework,
  sourceVersionHash: p.sourceVersionHash,
  roleId: p.roleId,
  bulletId: p.bulletId,
});

test("four effective tracks: honest AE years, paired CS rates, real pipeline and SQO, operations units, per-role proof and mask", async () => {
  const r = fixture(),
    original = structuredClone(r),
    out = await call(r, false);
  assert.equal(out.proposals.length, 7, JSON.stringify(out));
  const ae = out.proposals
    .filter((x) => x.roleId === "ae")
    .map((x) => x.text)
    .join(";");
  for (const win of ["127% of FY25", "104% of FY24", "91% of FY23"])
    assert.ok(ae.includes(win));
  assert.match(
    out.proposals.find((x) => x.roleId === "cs")!.text,
    /112% NRR and 94% GRR/,
  );
  assert.match(out.proposals.find((x) => x.roleId === "ops")!.text, /4 hours/);
  assert.match(
    buildScopeHeader(r.workExperience[3].scopeHeader, "GENERAL").text,
    /Scope: Operations.*Lead time: 4 hours/,
  );
  assert.deepEqual(out.honestGaps, ["Apollo"]);
  assert.deepEqual(r, original);
  const p = out.proposals.find((x) => x.bulletId === "retention")!;
  for (const wrong of [
    p.text.replace("112% NRR", "45% GRR"),
    p.text.replace("112% NRR", "94% NRR"),
    p.text.replace(" and 94% GRR", ""),
    p.text.replace("reviewing renewals", "using Clari"),
    p.text.replace("customer sponsors", "the CFO"),
  ]) {
    const fail = await call(r, false, editOf(p, wrong));
    assert.deepEqual(fail.proposals, []);
    assert.ok(fail.evidenceRequests.length);
  }
  const fy = out.proposals.find((x) => x.bulletId === "top")!;
  assert.deepEqual(
    (await call(r, false, editOf(fy, fy.text.replace("FY25", "FY23"))))
      .proposals,
    [],
  );
  // A cosmetic edit is a real server verification and the approved text is exactly the edit.
  const cosmetic = await call(r, false, editOf(p, p.text.replace(/\.$/, "")));
  assert.equal(cosmetic.proposals[0].text, p.text.slice(0, -1));
  r.workExperience[2].scopeHeader.confidentialityMode = true;
  const masked = await call(r, true);
  assert.doesNotMatch(JSON.stringify(masked), /\$250K|250000/);
  assert.ok(masked.proposals.some((x) => x.bulletId === "sqo"));
});

/** Production smoke. Start the built server separately and supply BASE_URL if needed.
 * Synthetic QA data created in memory; never loads a candidate profile or API key. */
import assert from "node:assert/strict";
import { ResumeDataSchema } from "../src/lib/schema/resumeSchema.ts";
import {
  projectForTailoring,
  sourceVersionHash,
  type TailorResult,
} from "../src/lib/tailor/contract.ts";
const base = process.env.BASE_URL ?? "http://127.0.0.1:3100";
const resume = ResumeDataSchema.parse({
  roleTrack: "GENERAL",
  contact: { fullName: "Local QA", email: "private@fake.test" },
  workExperience: [
    {
      id: "role",
      roleTitle: "Dispatcher",
      company: "Fixture only",
      startDate: "03/2025",
      endDate: "Present",
      datesConfirmed: true,
      scopeHeader: {
        segmentOrTerritory: "Dispatch",
        general: { kpis: [{ label: "Lead time", value: 4, unit: "hours" }] },
      },
      bullets: [
        {
          id: "win",
          finalBullet: "Tracked delivery times.",
          confirmedWin: {
            category: "outcome",
            outcome: "Cut lead time to 4 hours",
            coreKpi: "4 hours",
            action: "prioritizing time sensitive service requests",
            tools: [],
          },
        },
      ],
    },
  ],
});
const target = {
  description: "Required: Snowflake.",
  jobUrl: "",
  terms: [],
  values: [],
  mission: "",
  businessProblems: [],
};
const body = {
  resume: projectForTailoring(resume),
  target,
  maskCurrent: false,
};
const post = (obj: object) =>
  fetch(new URL("/api/tailor-resume", base), {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(obj),
  });
const res = await post(body);
assert.equal(res.status, 200);
assert.match(res.headers.get("cache-control") ?? "", /no-store/);
const r = (await res.json()) as TailorResult;
assert.equal(r.proposals.length, 1);
assert.deepEqual(r.honestGaps, ["Snowflake"]);
const p = r.proposals[0];
assert.equal(
  p.sourceVersionHash,
  await sourceVersionHash(resume, target, false, "role", "win"),
);
const edit = {
  roleId: "role",
  bulletId: "win",
  framework: p.framework,
  text: p.text,
  sourceVersionHash: p.sourceVersionHash,
};
assert.deepEqual((await (await post({ ...body, edit })).json()).proposals, [p]);
assert.deepEqual(
  (
    await (
      await post({
        ...body,
        edit: { ...edit, text: p.text.replace("4 hours", "4% GRR") },
      })
    ).json()
  ).proposals,
  [],
);
assert.equal((await post({ ...body, maskCurrent: true, edit })).status, 409);
assert.equal(
  (await post({ ...body, resume: { ...body.resume, profileSource: "demo" } }))
    .status,
  422,
);
console.log(
  "PASS: production HTTP generate, honest gap, version, edit, rejection, stale and demo gates.",
);

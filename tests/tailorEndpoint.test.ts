import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema } from "../src/lib/schema/resumeSchema.ts";
import {
  TargetJobInputSchema,
  projectForTailoring,
  sourceVersionHash,
} from "../src/lib/tailor/contract.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { configuredRanker, type Ranker } from "../src/lib/tailor/model.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { atsClue, targetTerms, relevance } from "../src/lib/tailor/target.ts";

const target = TargetJobInputSchema.parse({
  description: "Required: Apollo, AcmeFlow. Preferred: Tableau.",
  mission: "Improve onboarding",
  values: ["accessibility"],
  businessProblems: ["Order cycle time"],
  jobUrl: "https://boards.greenhouse.io/opening?interview=private",
  terms: [{ term: "service level agreement", acronym: "SLA", tier: 2 }],
});
function profile() {
  return ResumeDataSchema.parse({
    roleTrack: "GENERAL",
    contact: {
      fullName: "Candidate Classified",
      email: "private@candidate.test",
      phone: "555-0182",
      cityState: "Quartz Hollow, ME",
      linkedinUrl: "https://linkedin.com/in/canary-juniper",
      portfolioUrl: "https://folio-juniper.test/work",
    },
    workExperience: [
      {
        id: "role-4738",
        company: "Internal Employer",
        roleTitle: "Operations Manager",
        startDate: "02/2022",
        endDate: "Present",
        datesConfirmed: true,
        scopeHeader: {
          segmentOrTerritory: "Operations",
          general: {
            kpis: [
              { label: "Order cycle time", value: 3, unit: "days" },
              { label: "Defects", value: 18, unit: "%" },
            ],
          },
        },
        interviewStarNotes: { situation: "SECRET-ONLY-NOTE 52%" },
        bullets: [
          {
            id: "bullet-937",
            finalBullet: "Tracked order timing.",
            rawText: "Draft alleges 851% NRR",
            confirmedWin: {
              outcome: "Cut order cycle time to 3 days",
              coreKpi: "3 days",
              action: "standardizing order intake",
              tools: [],
              category: "outcome",
            },
          },
          {
            id: "bullet-938",
            finalBullet: "Tracked product quality.",
            confirmedWin: {
              outcome: "Reduced defects to 18%",
              coreKpi: "18% ",
              action: "checking orders before dispatch",
              tools: [],
              category: "outcome",
            },
          },
        ],
      },
    ],
  });
}
const post = (body: unknown, ranker: Ranker | null = null) =>
  handleTailor(
    new Request("http://localhost/api/tailor-resume", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    ranker,
  );

test("projection keeps canonical provenance and never sends private notes, contact values, drafts or profile-wide skills", async () => {
  const r = profile();
  r.skills = ["another employers skill"];
  const p = projectForTailoring(r);
  assert.doesNotMatch(
    JSON.stringify(p),
    /SECRET-ONLY-NOTE|851%|Candidate Classified|private@candidate|555-0182|another employers skill/,
  );
  assert.equal(
    projectForTailoring({
      ...r,
      contact: { ...r.contact, email: "fixture@example.com" },
    }).profileSource,
    "demo",
  );
  assert.equal(
    await sourceVersionHash(r, target, false, "r", "b"),
    await sourceVersionHash(p, target, false, "r", "b"),
  );
});
test("preflight is before any ranker; statuses and errors do not echo candidate input", async () => {
  let calls = 0;
  const rank: Ranker = async () => {
    calls++;
    return [0];
  };
  for (const type of ["demo", "legacy fixture", "unconfirmed"] as const) {
    const r = profile();
    if (type === "demo") r.profileSource = "demo";
    else if (type === "legacy fixture") r.contact.email = "id@example.org";
    else {
      r.workExperience[0].datesConfirmed = false;
      r.workExperience[0].startDate = "01/2024";
    }
    const res = await post({ resume: r, target }, rank);
    assert.equal(res.status, 422);
    assert.match(res.headers.get("cache-control")!, /no-store/);
    assert.doesNotMatch(
      await res.text(),
      /Internal Employer|01\/2024|SECRET|private@/,
    );
  }
  assert.equal(calls, 0);
});
test("target terms, aliases, mission and legitimate hostname clues affect ranking only", () => {
  const ts = targetTerms(target);
  assert.ok(ts.some((t) => t.term === "AcmeFlow" && t.tier === 1));
  assert.equal(ts.find((t) => t.term === "Tableau")?.tier, 3);
  assert.ok(ts.some((t) => t.acronym === "SLA"));
  assert.equal(atsClue(target.jobUrl), "Greenhouse");
  assert.equal(atsClue("https://greenhouse.io.fictional.test/"), null);
  assert.ok(
    relevance("Reduced order cycle time", target, []) >
      relevance("Managed a team", target, []),
  );
});
test("endpoint exposes only independently verified alternatives; optional ranker receives no candidate or verbatim target text", async () => {
  const r = profile();
  const snapshot = structuredClone(r);
  let called = 0;
  const res = await post({ resume: r, target }, async (packet) => {
    called++;
    assert.doesNotMatch(
      JSON.stringify(packet),
      /secret|private|Candidate Classified|Internal Employer|Operations Manager|role-4738|bullet-937|Draft|02\/2022|18%|3 days|AcmeFlow|boards.greenhouse.io|555-0182/i,
    );
    return packet.options.map((x) => x.index).reverse();
  });
  const out = await res.json();
  assert.equal(res.status, 200);
  assert.equal(called, 1);
  assert.equal(out.mode, "model");
  assert.equal(out.proposals.length, 2, JSON.stringify(out));
  assert.ok(
    out.honestGaps.includes("AcmeFlow") && out.honestGaps.includes("Apollo"),
  );
  assert.doesNotMatch(JSON.stringify(out.proposals), /Apollo|Tableau|AcmeFlow/);
  assert.deepEqual(r, snapshot);
  const p = out.proposals[0];
  const edit = {
    roleId: p.roleId,
    bulletId: p.bulletId,
    sourceVersionHash: p.sourceVersionHash,
    text: p.text,
    framework: p.framework,
  };
  const retry = await (await post({ resume: r, target, edit })).json();
  assert.deepEqual(retry.proposals, [p]);
  for (const bad of [
    "Sold 851% NRR via Apollo.",
    p.text + " using Tableau",
    "Reached 45% GRR.",
    "Exceeded quota by 937%.",
  ]) {
    const badResult = await (
      await post({ resume: r, target, edit: { ...edit, text: bad } })
    ).json();
    assert.deepEqual(badResult.proposals, []);
    assert.ok(badResult.evidenceRequests.length);
    assert.ok(!JSON.stringify(badResult).includes(bad));
  }
  for (const change of [
    "evidence",
    "mask",
    "layout",
    "target",
    "sibling",
  ] as const) {
    const c = structuredClone(r);
    if (change === "evidence")
      c.workExperience[0].bullets[0].confirmedWin!.action =
        "changing the workflow";
    if (change === "layout") c.templateSettings.bodyFontSizePt = 12;
    if (change === "sibling")
      c.workExperience[0].bullets[1].finalBullet = "Changed opening verb.";
    assert.equal(
      (
        await post({
          resume: c,
          target:
            change === "target"
              ? { ...target, mission: "new mission" }
              : target,
          maskCurrent: change === "mask",
          edit,
        })
      ).status,
      409,
      change,
    );
  }
  assert.ok(
    out.evidenceRequests.some((x: { message: string }) =>
      x.message.includes("three to five"),
    ),
  );
});
test("ranker outage, invalid indices and provider-written prose cannot become suggestions", async () => {
  const r = profile();
  const baseline = await (await post({ resume: r, target })).json();
  assert.ok(baseline.proposals.length);
  for (const rank of [
    async () => {
      throw Error("SENSITIVE provider response");
    },
    async () => [999],
    async () => [{ text: "Added Apollo" }],
  ]) {
    assert.deepEqual(
      await (await post({ resume: r, target }, rank)).json(),
      baseline,
    );
  }
});
test("reject malformed, oversized and ambiguous input; gaps are not evidence and identical bullet ids in different roles stay scoped", async () => {
  const r = profile();
  const a = r.workExperience[0];
  const bad = { ...r, workExperience: [a, a] };
  assert.equal((await post({ resume: bad, target })).status, 422);
  a.bullets[1].id = a.bullets[0].id;
  assert.equal((await post({ resume: r, target })).status, 422);
  assert.equal(
    (await post({ resume: r, target: { description: "" } })).status,
    422,
  );
  assert.equal((await post({ ignore: "a".repeat(600000) })).status, 413);
  assert.equal(
    (
      await handleTailor(
        new Request("http://local", { method: "POST", body: "{" }),
      )
    ).status,
    400,
  );
  const clean = profile();
  delete clean.workExperience[0].bullets[0].confirmedWin;
  delete clean.workExperience[0].bullets[1].confirmedWin;
  const outcome = await (await post({ resume: clean, target })).json();
  assert.deepEqual(outcome.proposals, []);
});

test("final export preflight uses the same 27-word ceiling even if a bullet was entered manually", async () => {
  const { preflightResume } = await import("../src/lib/export/preflight.ts");
  const r = profile();
  for (const n of [27, 28, 29]) {
    r.workExperience[0].bullets[0].finalBullet = Array(n)
      .fill("word")
      .join(" ");
    assert.equal(
      preflightResume(r).issues.some((i) => i.code === "BULLET_TOO_LONG"),
      n > 27,
    );
  }
});

test("JD headings preserve required vs preferred, dotted tool names, and plural acronyms; tenure is not a tool gap", () => {
  const target = TargetJobInputSchema.parse({
    description:
      "Preferred: Gong.\nRequirements:\n- Salesforce\n- Gong\n- Node.js\n- .NET\n- SQOs\n- 5+ years experience\nPreferred qualifications:\n- Tableau",
  });
  const terms = targetTerms(target);
  for (const term of ["Salesforce", "Gong", "Node.js", ".NET", "SQO"])
    assert.ok(
      terms.some((t) => t.term === term && t.tier === 1),
      JSON.stringify(terms),
    );
  assert.equal(terms.find((t) => t.term === "Tableau")?.tier, 3);
  assert.ok(!terms.some((t) => /years/i.test(t.term)));
  assert.deepEqual(target.terms, []);
});

test("direct callers get the same proposals and version as minimized browser requests; forged role/receipt pairing is stale", async () => {
  const r = profile(),
    duplicate = structuredClone(r.workExperience[0]);
  duplicate.id = "other-role";
  r.workExperience.push(duplicate);
  const a = await (await post({ resume: r, target })).json(),
    b = await (await post({ resume: projectForTailoring(r), target })).json();
  assert.deepEqual(a, b);
  const p = a.proposals[0];
  assert.ok(p);
  assert.equal(
    (
      await post({
        resume: r,
        target,
        edit: {
          roleId: "other-role",
          bulletId: p.bulletId,
          text: p.text,
          framework: p.framework,
          sourceVersionHash: p.sourceVersionHash,
        },
      })
    ).status,
    409,
  );
});

test("endpoint to provider transport: all five contact channels are private and blocked profiles make zero calls", async (t) => {
  const r = profile();
  const ranker = configuredRanker({
    TAILOR_OPENAI_API_KEY: "synthetic-test-key",
    TAILOR_OPENAI_MODEL: "mock-model",
    TAILOR_ZERO_RETENTION: "confirmed",
  });
  assert.ok(ranker);
  // Capture the final serialized HTTP body from the real adapter, not just an intermediate DTO.
  const sent: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ order: [0, 1] }) } }],
      });
    },
  );
  const blocked = structuredClone(r);
  Object.assign(blocked.workExperience[0], {
    startDate: "01/2024",
    endDate: "Present",
    datesConfirmed: false,
  });
  for (const input of [makeSampleResume(), blocked]) {
    assert.equal((await post({ resume: input, target }, ranker)).status, 422);
    assert.equal(sent.length, 0);
  }
  // Cover the minimized browser path AND a direct caller who posts the entire private profile.
  for (const input of [projectForTailoring(r), r]) {
    const response = await post({ resume: input, target }, ranker);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).mode, "model");
  }
  assert.equal(sent.length, 2);
  const canaries = [
    ...Object.values(r.contact),
    "SECRET-ONLY-NOTE",
    "Draft alleges",
    "interviewStarNotes",
    "01/2024",
    "Alex Morgan",
    "Northwind Payments",
  ];
  for (const body of sent) {
    for (const value of canaries)
      assert.ok(
        value && !body.includes(value),
        "candidate or fixture data leaked into provider body",
      );
    const packet = JSON.parse(JSON.parse(body).messages[1].content);
    assert.ok(
      packet.options.length >= 2,
      "test must exercise the provider path",
    );
    assert.doesNotMatch(
      JSON.stringify(packet),
      /"(?:contact|fullName|email|phone|cityState|linkedinUrl|portfolioUrl|rawText|interviewStarNotes)"\s*:/,
    );
  }
});

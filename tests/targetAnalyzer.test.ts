import test from "node:test";
import assert from "node:assert/strict";
import { ResumeDataSchema } from "../src/lib/schema/resumeSchema.ts";
import { detectAtsPlatform } from "../src/lib/target/atsDetect.ts";
import {
  isBlockedIp,
  safeFetchPublicText,
  validatePublicUrl,
} from "../src/lib/target/ssrfFetch.ts";
import {
  analyzeTargetCompany,
  toTargetJobInput,
} from "../src/lib/target/analyzer.ts";
import { handleAnalyzeTarget } from "../src/lib/target/service.ts";
import { handleTailor } from "../src/lib/tailor/service.ts";
import { projectForTailoring, type TailorResult } from "../src/lib/tailor/contract.ts";

test("ATS platform detection covers all 6 vendors + Unknown with format recommendations and rejects spoofed hostnames", () => {
  const cases: Array<[string, string, "DOCX" | "PDF_OR_DOCX"]> = [
    ["https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/AE", "Workday", "DOCX"],
    ["https://acme.myworkdaysite.com/recruiting/acme/jobs", "Workday", "DOCX"],
    ["https://acme.taleo.net/careersection/ex/jobdetail.ftl?job=123", "Taleo", "DOCX"],
    ["https://boards.greenhouse.io/acme/jobs/456", "Greenhouse", "PDF_OR_DOCX"],
    ["https://job-boards.greenhouse.com/acme/jobs/456", "Greenhouse", "PDF_OR_DOCX"],
    ["https://jobs.lever.co/acme/abcd-1234", "Lever", "PDF_OR_DOCX"],
    ["https://careers-acme.icims.com/jobs/789/ae/job", "iCIMS", "DOCX"],
    ["https://jobs.smartrecruiters.com/Acme/743999", "SmartRecruiters", "DOCX"],
    ["https://careers.acme-saas.example/openings/ae", "Unknown", "DOCX"],
    ["", "Unknown", "DOCX"],
    // Spoofed hostname must NOT match Greenhouse
    ["https://greenhouse.io.evil.example/jobs/1", "Unknown", "DOCX"],
  ];

  for (const [url, expectedAts, expectedFormat] of cases) {
    const out = detectAtsPlatform(url);
    assert.equal(out.atsPlatform, expectedAts, `URL ${url}`);
    assert.equal(out.recommendedFormat, expectedFormat, `Format for ${url}`);
    assert.ok(out.formatRationale.length > 10);
  }
});

test("SSRF protection blocks localhost, loopback, link-local, metadata, private IPv4/IPv6, non-HTTP schemes, DNS rebinding, and private redirects", async () => {
  const blockedUrls = [
    "http://localhost:3000/secret",
    "http://sub.localhost/test",
    "http://127.0.0.1/admin",
    "http://127.0.1.1/admin",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/internal",
    "http://172.16.0.5/internal",
    "http://192.168.1.10/router",
    "http://100.64.0.1/cgnat",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fc00::1]/",
    "http://[fe80::1]/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://redis:6379/",
    "file:///etc/passwd",
    "ftp://files.public.example/jd.txt",
    "http://user:pass@public.example/jd",
    "http://2130706433/", // decimal 127.0.0.1
    "http://0x7f000001/", // hex 127.0.0.1
  ];

  for (const url of blockedUrls) {
    const res = await validatePublicUrl(url);
    assert.equal(res.ok, false, `Expected blocked: ${url}`);
    if (!res.ok) {
      assert.equal(res.code, "SSRF_BLOCKED", `Expected SSRF_BLOCKED for ${url}, got ${res.code}`);
    }
  }

  // Public IP passes validation
  assert.equal(isBlockedIp("93.184.216.34"), false);
  assert.equal(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946"), false);

  // DNS resolution pointing to a private IP is blocked
  const dnsRebind = await validatePublicUrl("https://rebind.public.example/job", async () => [
    { address: "10.20.30.40", family: 4 },
  ]);
  assert.equal(dnsRebind.ok, false);
  if (!dnsRebind.ok) assert.equal(dnsRebind.code, "SSRF_BLOCKED");

  // Redirect from a public URL to an internal metadata IP is blocked before fetching target
  const fetchedTargets: string[] = [];
  const redirectRes = await safeFetchPublicText("https://jobs.public.example/start", {
    lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchFn: async (input) => {
      fetchedTargets.push(String(input));
      return new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });
    },
  });
  assert.equal(redirectRes.ok, false);
  if (!redirectRes.ok) assert.equal(redirectRes.code, "SSRF_BLOCKED");
  assert.deepEqual(fetchedTargets, ["https://jobs.public.example/start"]);

  // Endpoint rejects SSRF URLs explicitly with HTTP 400 SSRF_BLOCKED
  const apiRes = await handleAnalyzeTarget(
    new Request("http://localhost/api/analyze-target", {
      method: "POST",
      body: JSON.stringify({
        jobDescriptionText: "Senior Account Executive with Salesforce.",
        jobPostingUrl: "http://169.254.169.254/latest/meta-data/",
      }),
    }),
  );
  assert.equal(apiRes.status, 400);
  const apiBody = await apiRes.json();
  assert.equal(apiBody.code, "SSRF_BLOCKED");
});

test("safeFetchPublicText enforces response byte cap and gracefully falls back on HTTP 403 bot blocks", async () => {
  // Byte cap enforcement
  const hugeBody = "A".repeat(2048);
  const capRes = await safeFetchPublicText("https://jobs.public.example/huge", {
    maxBytes: 512,
    lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchFn: async () => new Response(hugeBody, { status: 200, headers: { "content-type": "text/plain" } }),
  });
  assert.equal(capRes.ok, false);
  if (!capRes.ok) assert.equal(capRes.code, "TOO_LARGE");

  // Graceful fallback to pasted text when site returns 403
  const fallbackRes = await handleAnalyzeTarget(
    new Request("http://localhost/api/analyze-target", {
      method: "POST",
      body: JSON.stringify({
        jobDescriptionText: `
Job Title: Enterprise Account Executive
Required: Salesforce, MEDDPICC, Customer Relationship Management (CRM), Net Revenue Retention (NRR)
Responsibilities:
- Expand enterprise pipeline across FinTech accounts and shorten six-month deal cycles.
- Drive executive discovery and forecasting rigor across North America.
`,
        jobPostingUrl: "https://boards.greenhouse.io/acme/jobs/101",
        companyMissionNotes: `
Mission: Our mission is to make real-time financial infrastructure accessible to every business.
Values: Customer Obsession, Ownership, Radical Candor
`,
      }),
    }),
    {
      provider: null,
      fetchOptions: {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: async () => new Response("Forbidden", { status: 403 }),
      },
    },
  );
  assert.equal(fallbackRes.status, 200);
  const profile = await fallbackRes.json();
  assert.equal(profile.atsPlatform, "Greenhouse");
  assert.equal(profile.recommendedFormat, "PDF_OR_DOCX");
  assert.equal(profile.fetchNotes[0].status, "fallback_blocked");
  assert.equal(profile.targetJobTitle, "Enterprise Account Executive");
});

test("3-tier keyword/acronym extraction and Company Indicators extract exact title, paired acronyms, values, and top 3 business problems", () => {
  const profile = analyzeTargetCompany({
    jobPostingUrl: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Senior-CSM",
    jobDescriptionText: `
Job Title: Senior Customer Success Manager
About Meridian HealthTech
Our mission is to eliminate preventable hospital supply bottlenecks through predictive logistics.

Responsibilities:
- Reduce enterprise logo churn across 40+ strategic health-system accounts.
- Accelerate customer onboarding and shorten Time to First Value (TTFV) from 90 days to 30 days.
- Scale Executive Business Reviews (EBR) and renewal management playbooks across the CS organization.
- Improve cross-functional collaboration with Product and Support on SLA compliance.

Required:
- Gainsight, Salesforce, Net Revenue Retention (NRR), Gross Revenue Retention (GRR), Service Level Agreement (SLA)
- Project Management Professional (PMP) certification

Preferred:
- HIPAA compliance, Enterprise Resource Planning (ERP), HealthTech domain experience
`,
    companyMissionNotes: `
Core Values:
- Customer Obsession: Every workflow starts from clinician outcomes.
- Extreme Ownership: We take responsibility end-to-end.
- Transparency: Share metrics candidly, including misses.
`,
  });

  assert.equal(profile.atsPlatform, "Workday");
  assert.equal(profile.recommendedFormat, "DOCX");
  assert.equal(profile.targetJobTitle, "Senior Customer Success Manager");

  // Tier 1: exact title, must-have tools, certifications, full term + acronym pairs
  assert.ok(
    profile.tiers.tier1.some(
      (k) => k.term === "Senior Customer Success Manager" && k.category === "role_title",
    ),
  );
  assert.ok(profile.tiers.tier1.some((k) => k.term === "Gainsight"));
  assert.ok(
    profile.tiers.tier1.some(
      (k) => k.term === "Net Revenue Retention" && k.acronym === "NRR",
    ),
  );
  assert.ok(
    profile.tiers.tier1.some(
      (k) => k.term === "Gross Revenue Retention" && k.acronym === "GRR",
    ),
  );
  assert.ok(
    profile.tiers.tier1.some(
      (k) => k.term === "Project Management Professional" && k.acronym === "PMP",
    ),
  );

  // Tier 2: core competencies
  assert.ok(
    profile.tiers.tier2.some((k) =>
      ["Onboarding", "Renewal Management", "Time to First Value", "Executive Business Review"].includes(k.term),
    ),
  );

  // Tier 3: domain & preferred terms
  assert.ok(
    profile.tiers.tier3.some((k) => ["HIPAA", "HealthTech"].includes(k.term)),
  );

  // Company indicators: mission, cultural values, top 3 business problems (max 3), tone profile
  assert.match(profile.companyIndicators.missionStatement, /hospital supply bottlenecks/i);
  assert.ok(profile.companyIndicators.culturalValues.includes("Customer Obsession"));
  assert.ok(profile.companyIndicators.culturalValues.includes("Extreme Ownership"));
  assert.equal(profile.companyIndicators.topBusinessProblems.length, 3);
  assert.ok(profile.companyIndicators.toneProfile.length > 0);
});

test("TargetCompanyProfile wired into /api/tailor-resume acts strictly as relevance/gap context — NEVER as candidate evidence", async () => {
  const profile = analyzeTargetCompany({
    jobPostingUrl: "https://jobs.lever.co/meridian/ops-lead",
    jobDescriptionText: `
Job Title: Operations Lead
Required: Snowflake, dbt, Service Level Agreement (SLA)
Responsibilities:
- Reduce order cycle time across regional fulfillment hubs.
- Improve defect tracking and dispatch visibility.
`,
    companyMissionNotes: "Our mission is to shorten order cycle time for independent clinics.",
  });

  const resume = ResumeDataSchema.parse({
    roleTrack: "GENERAL",
    contact: { fullName: "Taylor Ops", email: "taylor@candidate.test" },
    workExperience: [
      {
        id: "ops-1",
        company: "ClinicFlow Logistics",
        roleTitle: "Operations Manager",
        startDate: "04/2023",
        endDate: "Present",
        isCurrentRole: true,
        datesConfirmed: true,
        scopeHeader: {
          segmentOrTerritory: "Regional Fulfillment",
          general: {
            kpis: [
              { label: "Order cycle time", value: 4, unit: "days" },
              { label: "Defects", value: 12, unit: "%" },
            ],
          },
        },
        bullets: [
          {
            id: "w-cycle",
            framework: "XYZ",
            finalBullet: "Managed order fulfillment.",
            confirmedWin: {
              category: "outcome",
              outcome: "Reduced order cycle time to 4 days",
              coreKpi: "4 days",
              action: "standardizing hub dispatch scheduling",
              tools: [],
            },
          },
          {
            id: "w-defects",
            framework: "XYZ",
            finalBullet: "Reviewed dispatch quality.",
            confirmedWin: {
              category: "outcome",
              outcome: "Cut defects to 12%",
              coreKpi: "12%",
              action: "auditing pre-shipment manifests",
              tools: [],
            },
          },
        ],
      },
    ],
  });

  // Pass both mapped TargetJobInput AND raw targetProfile to /api/tailor-resume
  const targetInput = toTargetJobInput(profile, profile.extractedJobDescription, "https://jobs.lever.co/meridian/ops-lead");
  const res = await handleTailor(
    new Request("http://localhost/api/tailor-resume", {
      method: "POST",
      body: JSON.stringify({
        resume: projectForTailoring(resume),
        target: targetInput,
        targetProfile: profile,
        maskCurrent: false,
      }),
    }),
    null,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as TailorResult;

  // Verified wins appear in proposals, with the mission-aligned "order cycle time" win prioritized first
  assert.equal(body.proposals.length, 2);
  assert.equal(body.proposals[0].bulletId, "w-cycle");

  // JD-only terms ("Snowflake", "dbt", "Service Level Agreement") stay strictly in honestGaps
  assert.ok(body.honestGaps.includes("Snowflake"), `Expected Snowflake in honestGaps, got ${body.honestGaps}`);
  assert.ok(body.honestGaps.includes("dbt"), `Expected dbt in honestGaps, got ${body.honestGaps}`);
  assert.ok(
    body.honestGaps.some((g) => /Service Level Agreement|SLA/i.test(g)),
    `Expected SLA in honestGaps, got ${body.honestGaps}`,
  );

  // Proposals NEVER fabricate or inject JD-only tools/terms into candidate bullets
  for (const p of body.proposals) {
    assert.doesNotMatch(p.text, /\b(?:Snowflake|dbt|SLA|Service Level Agreement)\b/i);
  }
});

test("safeFetchPublicText enforces strict timeout and /api/analyze-target returns 422 when URL is blocked and no pasted JD exists", async () => {
  const timeoutRes = await safeFetchPublicText("https://jobs.public.example/slow", {
    timeoutMs: 30,
    lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchFn: async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "TimeoutError";
          reject(err);
        });
      }),
  });
  assert.equal(timeoutRes.ok, false);
  if (!timeoutRes.ok) assert.equal(timeoutRes.code, "TIMEOUT");

  const emptyFallbackRes = await handleAnalyzeTarget(
    new Request("http://localhost/api/analyze-target", {
      method: "POST",
      body: JSON.stringify({
        jobDescriptionText: "",
        jobPostingUrl: "https://jobs.smartrecruiters.com/Acme/999",
      }),
    }),
    {
      provider: null,
      fetchOptions: {
        lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchFn: async () => new Response("Blocked", { status: 403 }),
      },
    },
  );
  assert.equal(emptyFallbackRes.status, 422);
  const body = await emptyFallbackRes.json();
  assert.equal(body.code, "MISSING_JOB_DESCRIPTION");
  assert.equal(body.fetchNotes[0].status, "fallback_blocked");
});

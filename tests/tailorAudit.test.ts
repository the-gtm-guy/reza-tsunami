import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { PDFDocument, PDFRawStream } from "pdf-lib";
import { auditRhythm, type RhythmChoice } from "../src/lib/tailor/audit.ts";
import { scanWorkExperienceFastPass } from "../src/lib/guardrails/commercialScanner.ts";
import { makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { renderResumePdf } from "../src/lib/export/pdf.ts";
import { countBulletWords } from "../src/lib/resume/bulletLength.ts";
import type { ResumeData, RoleTrack } from "../src/lib/schema/resumeSchema.ts";

type Settings = ResumeData["templateSettings"];
const settings: Settings = { templateId: "ClassicExecutive", fontFamily: "Calibri", bodyFontSizePt: 10, marginInches: .5 };
// Hand-written (including adversarial metadata). No dependency on the rewriter or Gate 1.
const xyz = (text: string, coreKpi: string | null, tools: string[] = []): RhythmChoice => ({ text, coreKpi, tools, framework: "XYZ", category: "outcome" });
const car = (text: string, category: RhythmChoice["category"], tools: string[] = []): RhythmChoice => ({ text, coreKpi: null, tools, framework: "CAR", category });
const check = (choice: RhythmChoice, track: RoleTrack = "ACCOUNT_EXECUTIVE", siblings: string[] = []) => auditRhythm(choice, settings, track, siblings);
async function reject(c: RhythmChoice, reason: RegExp, track?: RoleTrack, siblings?: string[]) {
  const report = await check(c, track, siblings);
  assert.equal(report.ok, false, c.text);
  assert.equal(report.badge, null, c.text);
  assert.match(report.reasons.join(" / "), reason, c.text);
}

test("independent gate: true outcome, full KPI, and action/method pair", async () => {
  const c = xyz("Closed $2M in ARR by applying MEDDPICC to qualify expansion opportunities.", "$2M in ARR", ["MEDDPICC"]);
  assert.deepEqual(await check(c), { ok: true, reasons: [], badge: "Outcome Front-Loaded", words: 11, lines: 1 });
  assert.equal((await check(xyz("Reduced latency by 18% by routing cache misses to warm workers.", "18%"), "GENERAL")).badge, "Outcome Front-Loaded");
  assert.equal((await check(xyz("Increased NRR to 110% by triaging renewal risks before procurement.", "110%"), "CUSTOMER_SUCCESS")).badge, "Outcome Front-Loaded");
  assert.equal((await check(xyz("Reached 127% of FY25 quota by qualifying renewal deals with finance early.", "127%"))).badge, "Outcome Front-Loaded");
  assert.equal((await check(xyz("Closed $2M by qualifying enterprise opportunities before procurement.", "$2M"))).badge, "Outcome Front-Loaded");
});

test("finish by word ten (six ideal); badge requires the *end* of the complete span in the first half", async () => {
  const at = (lead: string) => xyz(lead + " by routing at-risk renewals to account owners before procurement reviews opened.", "110% of quota");
  // Ends at word 6, 10, 11 respectively. A KPI starting at 9 does not save an end at 11.
  assert.equal((await check(at("Reached annual enterprise 110% of quota"))).badge, "Outcome Front-Loaded");
  assert.equal((await check(at("Reached annual enterprise renewal bookings equivalent to 110% of quota"))).badge, "Outcome Front-Loaded");
  await reject(at("Reached annual enterprise renewal bookings exactly equivalent to 110% of quota"), /word 10/i);
  const short = await check(xyz("Reached 110% of annual quota by qualifying renewals.", "110% of annual quota"));
  assert.equal(short.ok, true); assert.equal(short.badge, null); // 5/8, within word ten but not first half
  assert.equal((await check(xyz("Reached 110% of quota by qualifying vulnerable renewals.", "110% of quota"))).badge, "Outcome Front-Loaded"); // 4/8, inclusive
  assert.equal((await check(xyz("Reached 110% of quota by qualifying renewals.", "110% of quota"))).badge, null); // 4/7, conservative odd midpoint
});

test("exact contiguous span: no partial numbers, scales, units, qualifiers, years, or phrase fragments", async () => {
  for (const [actual, attested] of [
    ["110% of quota", "10% of quota"], ["$2.1M pipeline", "$2M pipeline"], ["$2M/quarter pipeline", "$2M pipeline"],
    ["18% pipeline growth", "18% quota growth"], ["3.1 days", "1 days"], ["$3.10M revenue", "$3.1M revenue"],
    ["110% of adjusted quota", "110% of quota"], ["120% quota", "quota"], ["FY25", "FY25"], ["2025", "2025"],
    ["110%", "110% of quota"], ["110% of quota", "110% of"], ["110%. Quota", "110% quota"],
  ]) await reject(xyz(`Reached ${actual} by qualifying new enterprise opportunities before review.`, attested), /KPI/);
  await reject(xyz("Reached 120% by qualifying renewal opportunities for enterprise buyers.", "120%"), /KPI/);
  await reject(xyz("Reached 8 renewals by qualifying opportunities with 110% of quota.", "110% of quota"), /KPI/);
  await reject(xyz("Generated presentations showing 110% of quota by compiling account reviews.", "110% of quota"), /KPI/);
  await reject(xyz("Reached 110% of quota by routing renewals ahead of budget reviews.", null), /KPI/);
});

test("XYZ requires an actual outcome opening and concrete, complete method", async () => {
  for (const t of ["Applied MEDDPICC and reached", "Worked toward", "During reviews attained", "Reported"]) {
    await reject(xyz(`${t} 110% of quota by qualifying opportunities before procurement.`, "110% of quota"), /start XYZ/i);
  }
  for (const tail of ["", " by", " by applying", " by the team", " by doing", " by qualifying deals with", " by reviewing renewals and configuring"]) {
    await reject(xyz(`Reached 110% of quota${tail}.`, "110% of quota"), /clause|dangling/);
  }
  await reject(xyz("Reached 110% of by applying MEDDPICC to qualify opportunities.", "110%"), /KPI|complete/);
});

test("each named tool or multiword methodology immediately follows the action, inside Z", async () => {
  const good = xyz("Reached 111% quota by applying Command of the Message and configuring Salesforce to qualify buyers.", "111% quota", ["Salesforce", "Command of the Message"]);
  assert.equal((await check(good)).badge, "Outcome Front-Loaded");
  for (const method of ["by applying discovery workflows in Salesforce", "by applying Gong and Salesforce", "by applying, Salesforce",
    "by applying Gong/Salesforce", "by applying MEDDPICC (Salesforce)"]) {
    await reject(xyz(`Reached 111% quota ${method} to qualify buyers.`, "111% quota", []), /pair Salesforce/i);
  }
  await reject(xyz("Reached 111% quota by applying accounts to downstream rules.", "111% quota", ["Salesforce"]), /missing/i);
  await reject(xyz("Reached Salesforce 111% quota by qualifying opportunities before review.", "111% quota"), /method clause/i);
  await reject(xyz("Reached 111% quota by applying MEDDPICC to qualify buyers.", "111% quota", ["MEDDIC"]), /missing/);
  assert.equal((await check(xyz("Reached 111% quota by rolling out Salesforce to route enterprise opportunities.", "111% quota"))).ok, true);
  // A valid first occurrence must not hide a second detached mention.
  await reject(xyz("Reached 111% quota by configuring Salesforce to qualify buyers across Salesforce.", "111% quota"), /pair Salesforce/i);
});

test("qualitative CAR requires the actual claimed kind, action and result; never grants green", async () => {
  for (const c of [
    car("Built a renewal playbook that flagged budget risk before procurement.", "playbook"),
    car("Shortened approval cycles by redesigning intake workflows that routed exceptions to counsel.", "process"),
    car("Implemented Gainsight health scoring that flagged renewal risk before account review.", "health-system", ["Gainsight"]),
    car("Restored stalled renewals by reopening procurement reviews with account sponsors.", "turnaround"),
  ]) { const r = await check(c); assert.deepEqual([r.ok, r.badge, r.reasons], [true, "Qualitative CAR", []]); }
  for (const c of [
    car("Built a renewal playbook that flagged account risk.", "outcome"),
    car("Built a renewal playbook that flagged account risk.", "health-system"),
    car("Read a renewal playbook that flagged account risk.", "playbook"),
    car("Read a renewal playbook and built a presentation that flagged account risk.", "playbook"),
    car("Built a renewal playbook.", "playbook"),
    car("Grew revenue by qualifying enterprise opportunities.", "process"),
  ]) await reject(c, /actual playbook/i);
  for (const c of [car("Built a renewal playbook that lifted quota attainment to 120%.", "playbook"),
    { ...car("Built a renewal playbook that flagged account risk.", "playbook"), coreKpi: "10%" }]) await reject(c, /standalone KPI|quota claim/i);
});

test("SDR call/email volume plus the word pipeline is not an outcome", async () => {
  for (const [lead, core] of [["Generated 80 calls for pipeline", "80 calls"], ["Delivered 200 outbound emails for pipeline", "200 outbound emails"],
    ["Generated 80 cold calls for $2M pipeline", "$2M pipeline"], ["Reached 18% more calls for pipeline", "18% more calls"], ["Reached 18% SQO conversion by sending 80 emails", "18% SQO conversion"]]) {
    await reject(xyz(`${lead} by sequencing account triggers before renewal.`, core), /SDR activity|verified KPI/, "SDR_BDR");
  }
  for (const c of [xyz("Sourced $2M pipeline by converting 80 cold calls into qualified meetings.", "$2M pipeline"),
    xyz("Reached 110% SQO attainment by converting 200 outbound emails into qualified opportunities.", "110% SQO attainment")]) {
    assert.equal((await check(c, "SDR_BDR")).badge, "Outcome Front-Loaded");
  }
});

test("tagging a story XYZ/CAR does not override prose, fluff, scaffolds or sibling repeats", async () => {
  const base = "Reached 110% quota by qualifying enterprise renewals";
  for (const extra of ["as a team player", "as a relationship-builder", "with a results-driven team"]) await reject(xyz(`${base} ${extra}.`, "110% quota"), /fluff/);
  for (const extra of ["[YOUR MOTION]", "【portfolio】", "[YOUR", "{{tool}}", "<KPI>", "TBD"]) await reject(xyz(`${base} with ${extra}.`, "110% quota"), /scaffold/);
  for (const text of ["The enterprise team lacked qualified pipeline in Q3. I was tasked with qualifying deals.", "While faced with stalled accounts, I built a playbook that flagged risks.", "Task: reduce churn. Built a playbook that flagged cancellation risk."]) {
    for (const c of [car(text, "playbook"), xyz(text, "18% quota")]) await reject(c, /narrative STAR/i);
  }
  await reject(xyz(base, "110% quota"), /opening verb/, "ACCOUNT_EXECUTIVE", ["•   REACHED a separate target."]);
  assert.equal((await check(xyz(base, "110% quota"), "ACCOUNT_EXECUTIVE", ["Closed deals that reached renewal."])).ok, true);
});

test("27 passes, 28 and 29 fail: shared counter, scanner and gate agree", async () => {
  for (const n of [27, 28, 29]) {
    const words = ["Closed", "$2M", "ARR", "by", "qualifying", ...Array(n - 5).fill("IT")];
    const text = " \n" + words.join("  \t") + "  ";
    assert.equal(countBulletWords(text), n);
    const c = xyz(text, "$2M ARR");
    const report = await check(c);
    assert.equal(report.words, n); assert.equal(report.ok, n === 27); assert.ok(report.lines <= 2);
    const exp = makeSampleResume().workExperience[0];
    exp.bullets = [{ ...exp.bullets[0], finalBullet: text }];
    const hit = scanWorkExperienceFastPass(exp, "ACCOUNT_EXECUTIVE").find(f => f.ruleCode === "BULLET_STAR_PROSE_OR_LENGTH");
    assert.equal(!!hit, n > 27);
    if (hit) { assert.match(hit.title, /27-Word/); assert.match(hit.message, /27 words/); }
  }
});

/** Independent cross-check: count actual PDF text draws AFTER the only bullet glyph. The
 * fixture puts the bullet last. No call to the shared metric/wrap code to derive expected. */
async function drawnLines(text: string, settings: Settings) {
  const r = makeSampleResume();
  r.templateSettings = settings;
  r.education = []; r.skills = []; r.certifications = [];
  r.workExperience = r.workExperience.slice(0, 1);
  const exp = r.workExperience[0];
  exp.bullets = [{ ...exp.bullets[0], finalBullet: text }];
  const pdf = await PDFDocument.load((await renderResumePdf(r)).bytes);
  const draws: string[] = [];
  for (const page of pdf.getPages()) {
    const arr = page.node.Contents()!;
    for (let i = 0; i < arr.size(); i++) {
      const stream = pdf.context.lookup(arr.get(i), PDFRawStream);
      const operators = inflateSync(stream.getContents()).toString("latin1");
      draws.push(...Array.from(operators.matchAll(/<([A-F\d]+)> Tj/g), m => m[1]));
    }
  }
  assert.ok(draws.includes("9520"), "expected the WinAnsi bullet and space");
  return draws.length - draws.indexOf("9520") - 1;
}

test("line counts equal drawn PDF lines across faces, margins, sizes, substitutions and mixed whitespace", async () => {
  const tight = { ...settings, bodyFontSizePt: 12, marginInches: 1 };
  const airy = { ...settings, fontFamily: "Georgia" as const };
  const wide = "Built a renewal playbook that flagged risk for " + Array(6).fill("W".repeat(12)).join(" ");
  const narrow = wide.replaceAll("W", "i");
  const edge = "Built a renewal playbook that flagged risk for " + Array(14).fill("aaaaaaa").join(" ");
  assert.equal(wide.length, narrow.length);
  for (const [t, st, expected] of [[wide, tight, 3], [narrow, tight, 1], [wide, airy, 2],
    [edge, tight, 3], [edge, { ...tight, fontFamily: "Georgia" }, 2], [edge, { ...tight, marginInches: .5 }, 2],
    [edge, { ...tight, bodyFontSizePt: 10 }, 2], [wide.replaceAll(" ", "  \n\t"), tight, 3], [narrow.replace("risk", "risk🚀"), tight, 1]] as const) {
    const report = await auditRhythm(car(t, "playbook"), st, "CUSTOMER_SUCCESS", []);
    assert.equal(await drawnLines(t, st), expected);
    assert.equal(report.lines, expected);
    assert.equal(report.ok, expected <= 2, report.reasons.join(" / "));
  }
});

test("physical width: single too-wide word rejected even when it occupies one line", async () => {
  // At 12pt Helvetica: 41 W's fit the *unindented* 468pt content width, not the 454pt bullet width.
  const tight = { ...settings, bodyFontSizePt: 12, marginInches: 1 };
  const text = "W".repeat(41);
  const r = await auditRhythm(xyz(text, null), tight, "GENERAL", []);
  assert.equal(r.lines, 1); assert.equal(await drawnLines(text, tight), 1);
  assert.equal(r.ok, false); assert.match(r.reasons.join(" / "), /unbreakable word/);
});

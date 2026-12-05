import test from "node:test";
import assert from "node:assert/strict";
import { asUserProfile, makeSampleResume } from "../src/lib/sample/sampleResume.ts";
import { ResumeBulletSchema, ResumeDataSchema, toAtsExportPayload, type ResumeBullet, type ResumeData } from "../src/lib/schema/resumeSchema.ts";
import { choicesForWin, verifyClaim } from "../src/lib/tailor/evidence.ts";

type Win = NonNullable<ResumeBullet["confirmedWin"]>;
const fixture = () => {
  const r = asUserProfile(makeSampleResume());
  for (const role of r.workExperience) role.bullets.forEach((b,i) => { b.id = `b${i}`; });
  return r;
};
const win = (outcome: string, coreKpi: string, extra: Partial<Win> = {}): Win =>
  ({ outcome, coreKpi, action:"standardizing handoffs", tools:[], category:"outcome", ...extra });
const tryWin = (r: ResumeData, id: string, w: Win, mask = false) => {
  r.workExperience.find(e => e.id === id)!.bullets[0].confirmedWin = w;
  return choicesForWin(r, id, "b0", mask);
};
const yes = (r: ResumeData, id: string, w: Win) => {
  const cs = tryWin(r,id,w);
  assert.ok(cs.length, `Withheld ${JSON.stringify(w)}`);
  for (const c of cs) assert.deepEqual(verifyClaim(r,id,"b0",false,c.text,c.framework),c);
  return cs;
};
const no = (r: ResumeData, id: string, w: Win) => assert.deepEqual(tryWin(r,id,w),[],`Admitted ${JSON.stringify(w)}`);
const ae = "exp-ae", cs = "exp-cs", sdr = "exp-sdr";
const general = () => {
  const r = fixture(), role = r.workExperience[0]; role.roleTrackOverride = "GENERAL";
  role.scopeHeader.general.kpis = [
    {label:"order cycle time", value:11, unit:"days", period:"H2 2025"},
    {label:"p95 latency", value:28.5, unit:"ms", period:""},
    {label:"throughput", value:12000, unit:"orders/day", period:""},
  ];
  return r;
};

test("confirmedWin is optional, strictly shaped, private and never synthesized during migration", () => {
  const r = fixture();
  assert.equal(ResumeBulletSchema.parse({}).confirmedWin, undefined);
  const confirmedWin = win("HANDOFF-SENTINEL","",{category:"process", action:"PRIVATE-LINK-SENTINEL",tools:["PRIVATE-TOOL"]});
  assert.deepEqual(ResumeBulletSchema.parse({confirmedWin}).confirmedWin, confirmedWin);
  assert.ok(ResumeBulletSchema.safeParse({confirmedWin:{...confirmedWin, action:""}}).success);
  for (const v of [{...confirmedWin, extra:1}, {...confirmedWin, tools:"Gong"}, {...confirmedWin, category:"STAR"}, {outcome:"X"}])
    assert.equal(ResumeBulletSchema.safeParse({confirmedWin:v}).success,false);
  r.workExperience[0].bullets[0].confirmedWin = confirmedWin;
  const copy = ResumeDataSchema.parse(r), payload = JSON.stringify(toAtsExportPayload(copy));
  assert.doesNotMatch(payload,/confirmedWin|HANDOFF-SENTINEL|PRIVATE-LINK|PRIVATE-TOOL|STAR-SECRET/);
  assert.deepEqual(copy.workExperience[0].bullets[0].confirmedWin, confirmedWin);
});

test("role/unique bullet identity, complete per-win attestation and existing tailoring preflight are mandatory", () => {
  const r = fixture(), role = r.workExperience[0], b = role.bullets[0];
  b.id = "quota-425"; b.rawText = "Reached 425% of FY25 quota by running pilots";
  b.verifiedMetrics = ["425", "425%", "Gong"]; r.skills = ["Gong"];
  role.interviewStarNotes!.result = "425% quota"; role.scopeHeader.dealSizeOrBookSummary = "425% of quota";
  assert.deepEqual(choicesForWin(r,ae,b.id,false), []);
  b.id = "b0"; no(r,ae,win("Reached 425% of FY25 quota","425%"));
  const w = win("Reached 127% of FY25 quota","127%");
  no(r,ae,{...w,action:""}); no(r,ae,{...w,outcome:""}); no(r,ae,{...w,coreKpi:""});
  yes(r,ae,w);
  assert.deepEqual(choicesForWin(r,ae,"missing",false),[]);
  assert.deepEqual(choicesForWin(r,"wrong-employer","b0",false),[]);
  role.bullets.push({...b}); assert.deepEqual(choicesForWin(r,ae,"b0",false),[]); role.bullets.pop();
  r.workExperience.push(structuredClone(role)); assert.deepEqual(choicesForWin(r,ae,"b0",false),[]); r.workExperience.pop();
  r.profileSource="demo"; assert.deepEqual(choicesForWin(r,ae,"b0",false),[]); r.profileSource="user";
  r.workExperience[1].datesConfirmed=false; assert.deepEqual(choicesForWin(r,ae,"b0",false),[]); r.workExperience[1].datesConfirmed=true;
  r.contact.email="demo@example.org"; assert.deepEqual(choicesForWin(r,ae,"b0",false),[]);
});

test("closed grammar: safe clause reordering/tool deletion, not token overlap, flipping direction, or deleting a qualifier", () => {
  const r = fixture(); r.workExperience[0].scopeHeader.ae.tools = ["Gong","Clari"];
  const w = win("Raised win rate to 29%","29%",{ action:"reviewing deals without changing prices", tools:["Gong"] });
  const cs = yes(r,ae,w);
  assert.ok(cs.some(c => c.text === "Raised win rate to 29% by reviewing deals without changing prices using Gong." && c.tools[0] === "Gong"));
  assert.ok(cs.some(c => c.text.startsWith("By reviewing") && c.text.endsWith("raised win rate to 29%.")));
  assert.ok(cs.some(c => !c.tools.length && !c.text.includes("Gong")));
  const c = cs[0]; const original = JSON.stringify(r);
  for (const text of [c.text.replace("Raised","Lowered"), c.text.replace("to 29%","by 29%"), c.text.replace("without ",""),
    c.text.replace("without changing prices ",""), c.text.replace("win rate","quota"), c.text.replace("Gong","Clari"),
    c.text.replace("Gong","Snowflake"), c.text + " Largest deal ever.", c.text.replace("29%","٢٩%"), c.text.replace("29%","29\u200b%"),
    "Changed prices without reviewing deals using Gong; raised win rate to 29%.", c.text + "\n"]) {
    assert.equal(verifyClaim(r,ae,"b0",false,text,"XYZ"),null,text);
  }
  assert.equal(verifyClaim(r,ae,"b0",false,c.text,"CAR"),null);
  assert.deepEqual(verifyClaim(r,ae,"b0",false,"  " + c.text.replace(" win ","   win   ").slice(0,-1),"XYZ"),c);
  assert.equal(JSON.stringify(r),original);
  r.workExperience[0].scopeHeader.ae.winRate = 30; assert.equal(verifyClaim(r,ae,"b0",false,c.text,"XYZ"),null);
  r.workExperience[0].scopeHeader.ae.winRate = 29; r.workExperience[0].scopeHeader.ae.tools = ["Clari"];
  assert.equal(verifyClaim(r,ae,"b0",false,c.text,"XYZ"),null);
});

test("AE: each supplied year incl miss stays bound; percentages, closed dollars and quotas cannot be swapped, inferred or rounded", () => {
  const r = fixture(), scope = r.workExperience[0].scopeHeader.ae;
  for (const [p,n] of [["FY25",127],["FY24",104],["FY23",91]] as const) {
    const c = yes(r,ae,win(`Reached ${n}% of ${p} quota`,`${n}%`))[0];
    assert.ok(c.text.includes(`${n}% of ${p} quota`));
    assert.ok(!c.text.includes("years"));
  }
  yes(r,ae,win("Closed $3.1M against a $2.45M quota (127%) in FY25","$3.1M"));
  yes(r,ae,win("Closed $3,100,000 in FY25","$3,100,000"));
  yes(r,ae,win("Maintained $85K ACV","$85K ACV"));
  yes(r,ae,win("Shortened sales cycle to 4-mo","4-mo"));
  for (const [outcome,kpi] of [
    ["Reached 127% of FY24 quota","127%"], ["Reached 127% quota","127%"], ["Reached 127% of FY25 quota","FY25"],
    ["Reached 127% of FY25 quota","27%"], ["Reached 127% of FY25 quota every year","127%"],
    ["Attainment increased by 127% in FY25","127%"], ["Closed $2.45M in FY25","$2.45M"],
    ["Closed $3.1M against a $2.2M quota (127%) in FY25","127%"], ["Closed $3.1M against a $2.45M quota (104%) in FY25","104%"],
    ["Reached 127% of FY25 quota and closed $2.3M in FY24","127%"], ["Reached 127% of FY25 quota and 91% of FY23 quota","127%"],
    ["Maintained $75K–$150K ACV","$75K"], ["Closed €3.1M in FY25","€3.1M"], ["Reached 29% quota in FY25","29%"],
    ["Reached 127% of FY25 quota but not FY23","127%"], ["Raised win rate by 29%","29%"], ["Raised win rate to 29 percentage points","29"],
  ]) no(r,ae,win(outcome,kpi));
  const row = scope.multiYearAttainment[0]; row.attainmentPct=null; no(r,ae,win("Reached 127% of FY25 quota","127%"));
  row.attainmentPct=150; no(r,ae,win("Reached 150% of FY25 quota","150%"));
  row.attainmentPct=127; scope.multiYearAttainment.push({...row,attainmentPct:99}); no(r,ae,win("Reached 127% of FY25 quota","127%"));
  scope.acv=84999; no(r,ae,win("Maintained $85K ACV","$85K")); yes(r,ae,win("Maintained $84,999 ACV","$84,999"));
});

test("SDR: only a named, verified pipeline/window or quota/type/period supports an activity count", () => {
  const r = fixture(), role = r.workExperience[2]; role.scopeHeader.sdr.outboundMotionTags=["Outreach","Intent Triggers"];
  yes(r,sdr,win("Reached 134% of Q3 SQO quota","134% of Q3 SQO quota",{tools:["Outreach"]}));
  const pipe = win("Sourced $4.2M in Annual Qualified Pipeline","$4.2M",{action:"making 60 cold calls per day"});
  role.bullets[0].verifiedMetrics=["60","60%","60 meetings per day"]; no(r,sdr,pipe);
  role.bullets[0].verifiedMetrics=["60 cold calls per day"]; yes(r,sdr,pipe);
  for (const [o,k] of [["Made 60 cold calls per day for pipeline","60"],["Reached 134% of Q3 Meeting quota","134%"],
    ["Reached 134% of Q2 SQO quota","134%"],["Reached 134% of SQO quota","134%"],
    ["Sourced $4.2M in monthly qualified pipeline","$4.2M"],["Sourced $4.2M in qualified pipeline","$4.2M"],
    ["Closed $4.2M in Annual Qualified Pipeline","$4.2M"],["Sourced $4.2M in Annual Qualified Pipeline plus 60 SQOs","$4.2M"]]) no(r,sdr,win(o,k));
  no(r,sdr,{...pipe, action:"making 60 cold calls per hour"});
  no(r,sdr,{...pipe, action:"sending 60 emails per day"});
  no(r,sdr,{...pipe, action:"making 60 cold calls per day and driving 134% conversion"});
});

test("CS: rate labels stay paired, the book is scope not generated expansion, and account count is not GRR", () => {
  const r = fixture(); const w = win("Sustained 112% NRR and 94% GRR across 45 accounts","112% NRR");
  const c = yes(r,cs,w)[0]; assert.equal(verifyClaim(r,cs,"b0",false,c.text.replace(" and 94% GRR",""),"XYZ"),null);
  yes(r,cs,win("Grew expansion ARR to $1.1M across 45 accounts","$1.1M"));
  yes(r,cs,win("Sustained 94% GRR and 112% NRR","94% GRR"));
  for (const [o,k] of [["Sustained 94% NRR and 112% GRR","94%"],["Sustained 112% NRR and 45% GRR","112% NRR"],
    ["Sustained 112% NRR across 94% GRR","112% NRR"],["Sustained 112% NRR","112% NRR"],
    ["Grew expansion ARR to $6M","$6M"],["Sustained 112% NRR and 94% GRR across 46 accounts","94% GRR"],
    ["Reduced logo churn to 6%","6%"],["Generated $6M book of business","$6M"]]) no(r,cs,win(o,k));
  r.workExperience[1].scopeHeader.cs.grrPct=null; no(r,cs,w);
  no(r,cs,win("Sustained 112% NRR","112% NRR"));
});

test("GENERAL: verified domain label, units, precision and period; inactive sales fields cannot substitute", () => {
  const r = general(); const w = win("Reduced order cycle time","11 days",{tools:["Jira"]});
  let options = yes(r,ae,win("Reduced order cycle time to 11 days in H2 2025","11 days",{tools:["Jira"]}));
  assert.ok(options[0].tools.includes("Jira"));
  r.workExperience[0].scopeHeader.general.kpis[0].period="";
  yes(r,ae,win("Reduced order cycle time","order cycle time: 11 days"));
  no(r,ae,win("Reduced order cycle time","Increased order cycle time to 11 days"));
  no(r,ae,win("Reduced order cycle time","throughput: 12,000 orders/day"));
  options = yes(r,ae,w); assert.ok(options[0].text.startsWith("Reduced order cycle time to 11 days"));
  yes(r,ae,win("Reduced p95 latency to 28.5 ms","28.5 ms"));
  yes(r,ae,win("throughput: 12,000 orders/day","12,000 orders/day"));
  for (const [o,k] of [["Reduced shipping time to 11 days","11 days"],["Reduced order cycle time by 11 days","11 days"],
    ["Reduced order cycle time to 11 hours","11 hours"],["Reduced p95 latency to 28.5 Ms","28.5 Ms"],
    ["Reduced p95 latency to 28.5 ms","95"],["Recorded 12,000 orders/hour throughput","12,000 orders/hour"],
    ["Reduced order cycle time to 11 days in H1 2024","11 days"],["Reached 127% of FY25 quota","127%"],
    ["Reduced p95 latency to 29 ms","29 ms"],["Reduced p95 latency to 28.5 ms","28.5 MS"]]) no(r,ae,win(o,k));
  r.workExperience[0].scopeHeader.general.kpis[0].period="H2 2025"; no(r,ae,w);
  assert.ok(tryWin(r,ae,win("throughput: 12,000 orders/day","12,000 orders/day"),true).length);
  r.workExperience[0].scopeHeader.general.kpis=[{label:"pH",value:7.4,unit:"pH units",period:""}];
  no(r,ae,win("PH: 7.4 pH units","7.4 pH units"));
  const ph = yes(r,ae,win("pH: 7.4 pH units","7.4 pH units")); assert.ok(ph[0].text.startsWith("pH:"));
});

test("tool evidence requires per-win confirmation AND the current role/track; never import tools from tags, JD, skills or another role", () => {
  const r = fixture(), role = r.workExperience[0]; const w = win("Reached 127% of FY25 quota","127%");
  role.scopeHeader.sdr.outboundMotionTags=["Apollo"]; role.scopeHeader.cs.tools=["Gainsight"];
  r.workExperience[1].scopeHeader.cs.tools=["Gainsight"]; r.skills.push("Snowflake");
  for (const tool of ["Apollo","Gainsight","Snowflake","Gong","MEDDPICC"]) no(r,ae,{...w,tools:[tool]});
  no(r,ae,{...w,action:"running reviews in Gainsight"});
  no(r,ae,{...w,action:"running reviews using Snowflake"});
  role.scopeHeader.ae.tools=["Gong"]; role.scopeHeader.ae.methodologies=["MEDDPICC"];
  no(r,ae,{...w,action:"running reviews using gong"});
  const cc = yes(r,ae,{...w,action:"running reviews using Gong",tools:["Gong","MEDDPICC"]});
  assert.ok(cc.some(c => c.tools.join("/") === "Gong/MEDDPICC")); assert.ok(cc.some(c => c.tools.join("/") === "Gong"));
  assert.ok(cc.every(c => !c.text.includes("Gong using Gong")));
  role.bullets[1].confirmedWin=win("Improved handoffs","",{category:"process",tools:["Snowflake"]});
  no(r,ae,{...w,action:"running reviews in Snowflake"});
  role.roleTrackOverride="GENERAL";
  no(r,ae,win("Improved handoffs","",{category:"process",tools:["Apollo"]}));
});

test("qualitative CAR: separate action required; no invented metric or casual association, no false positives on ordinary domain language", () => {
  const r = fixture();
  for (const category of ["playbook","process","health-system","turnaround"] as const) {
    const c = yes(r,cs,win("Reduced task backlog","",{category, action:"personalizing outreach to B2B customers"}))[0];
    assert.deepEqual([c.framework,c.coreKpi,c.tools],["CAR",null,[]]);
    assert.equal(verifyClaim(r,cs,"b0",false,c.text,"XYZ"),null);
  }
  for (const o of ["Raised GRR to 199%","Doubled retention","Reached quota","Raised revenue by three million dollars", "Task: improve handoffs", "[Your result]"])
    no(r,cs,win(o,"",{category:"process"}));
  yes(r,cs,win("Shortened time to first value","",{category:"process"}));
  yes(r,cs,win("Simplified quota review handoffs","",{category:"process"}));
  no(r,cs,win("Improved handoffs","",{category:"outcome"}));
  no(r,cs,win("Improved handoffs","",{category:"playbook",action:""}));
  no(r,cs,win("Improved handoffs","",{category:"playbook",action:"reviewing 45 accounts and lifting retention by 94%"}));
});

test("masked alternatives fail closed as a whole win; per-role OR global current, no bands, no substitution from unrelated percentages", () => {
  const r = fixture(), role = r.workExperience[0]; const raw = win("Closed $3.1M against a $2.45M quota (127%) in FY25","127%");
  const c = yes(r,ae,raw)[0]; assert.equal(verifyClaim(r,ae,"b0",true,c.text,c.framework),null);
  const source = JSON.stringify(r); assert.deepEqual(choicesForWin(r,ae,"b0",true),[]); assert.equal(JSON.stringify(r),source);
  role.scopeHeader.confidentialityMode=true; assert.deepEqual(choicesForWin(r,ae,"b0",false),[]);
  const safe = win("Reached 127% of FY25 quota","127%"); yes(r,ae,safe);
  for (const text of ["routing 3.1 М in revenue", "closing USD ３１０００００", "reviewing a $75K–$150K band", "reviewing revenue of three million dollars"]) {
    assert.deepEqual(tryWin(r,ae,{...safe,action:text},true),[]);
  }
  const csWin = win("Grew expansion ARR to $1.1M","$1.1M"); assert.ok(tryWin(r,cs,csWin,true).length); // past, not globally masked
  r.workExperience[1].scopeHeader.confidentialityMode=true; assert.deepEqual(choicesForWin(r,cs,"b0",false),[]);
  const g = general(); g.workExperience[0].scopeHeader.general.kpis=[{label:"budget",value:4.2,unit:"USD M",period:""}];
  yes(g,ae,win("budget: 4.2 USD M","4.2 USD M")); assert.deepEqual(choicesForWin(g,ae,"b0",true),[]);
});

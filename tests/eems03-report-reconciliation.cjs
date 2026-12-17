const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = process.argv[2] || path.join(__dirname, "..", "js");
const engine = fs.readFileSync(path.join(root, "report-engine.js"), "utf8");
const adapter = fs.readFileSync(path.join(root, "monday-integration.js"), "utf8");
function extract(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}
const context = vm.createContext({ Date, Map, WeakMap, Object, String, Number });
const functions = [
  "ownItems", "effectiveIssuedDate", "isCloseOutRevision",
  "itemCompletionDate", "isCompleteItem", "itemStartDate",
  "byRefSorted", "resolveEffectiveLiveItem", "getEffectiveLiveItems",
  "deliverableItemsAsOf", "deliverableItemsAsOfUncached",
  "getWorkStart", "designStreamsClosed"
];
vm.runInContext("var deliverableAsOfCache = new WeakMap();\n" +
  functions.map(n => extract(engine, n)).join("\n") + "\n" +
  ["mSortRevisionHistory", "mApplyEems03SharedTechnicalSubmittals"].map(n => extract(adapter,n)).join("\n"), context);
const d = v => new Date(v + "T00:00:00Z");
const asOf = d("2026-12-17");
const rev = (ref, rc, issued, statusRec = "", planned = null, constructionIssued = null, n = 0) => ({
  ref, rc, rev:n, issued:issued && d(issued), planned:planned && d(planned),
  statusRec, constructionIssued:constructionIssued && d(constructionIssued)
});
let n = 0;
function test(name, fn) { fn(); n++; console.log("PASS " + name); }
const sourceRef = "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-20";
const sealRef = "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-40";
const ceilingRef = "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-10";
const ceilingRef2 = "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-11";
const mesh = (name, projectId = "3293336835", tsItems = [], dwItems = []) => ({
  name, projectId, tsItems, dwItems, calcItems:[], smpItems:[],
  programmePlannedStart:d("2026-08-27"), tsPlanned:d("2026-08-27")
});
test("Revision order is P, C, AB, including repeated P01 ordered by historical issue", () => {
  const input = [
    rev("X","C01",null,"A",null,"2026-09-28",0),
    rev("X","P01","2026-11-18","",null,null,1),
    rev("X","AB01",null,"",null,null,2),
    rev("X","P01","2026-10-31","B",null,null,3),
    rev("X","P02","2026-11-28","",null,null,4)
  ];
  const out = context.mSortRevisionHistory(input);
  assert.equal(out.map(v=>v.rc).join(","), "P01,P01,P02,C01,AB01");
  assert.equal(out[0].issued.toISOString().slice(0,10), "2026-10-31");
});
test("Pending C03 keeps package design open", () => {
  const revs = [rev("W","P01","2026-07-08","B",null,null,0),rev("W","C02",null,"B",null,"2026-09-28",1),rev("W","C03",null,"","2026-10-15",null,2)];
  const p = mesh("Whitewall","3293336835",[],revs);
  assert.equal(context.resolveEffectiveLiveItem(revs).rc,"C03");
  assert.equal(context.designStreamsClosed(p,asOf),false);
  assert.equal(context.getWorkStart(p,asOf).toISOString().slice(0,10),"2026-07-08");
});
test("Unissued as-built placeholder does not reopen approved design; pending C03 still does", () => {
  const c02 = rev("W","C02",null,"B",null,"2026-09-28",0);
  const c03 = rev("W","C03",null,"","2026-10-15",null,1);
  const ab = rev("W","AB01",null,"","2027-01-10",null,2);
  assert.equal(context.resolveEffectiveLiveItem([c02,ab]).rc,"C02");
  assert.equal(context.isCompleteItem(context.resolveEffectiveLiveItem([c02,ab])),true);
  assert.equal(context.resolveEffectiveLiveItem([c02,c03,ab]).rc,"C03");
  assert.equal(context.isCompleteItem(context.resolveEffectiveLiveItem([c02,c03,ab])),false);
});
test("Rejected revision is not completed by a construction issue date", () => {
  assert.equal(context.isCompleteItem(rev("X","C01",null,"C",null,"2026-09-28")),false);
});
test("Shared Security Mesh and Ceilings only inherit verified references, preserve programme dates and are idempotent", () => {
  const source = mesh("2026-001 | EEMS03 - DH3100-Security Mesh","3293336835",[rev(sourceRef,"P01","2026-05-20","B"),rev(sourceRef,"P04","2026-11-04","A",null,null,1),rev(sealRef,"P01","2026-11-26","")]);
  const target = mesh("2026-001 | EEMS03 - DH1100-Security Mesh","3293336835",[],[rev("SHOP","P01","2026-07-16","C")]);
  const ceiling = mesh("2026-001 | EEMS03 - DH3100-Ceilings","3293336835",[rev(ceilingRef,"P01","2026-05-08","B"),rev(ceilingRef2,"P01","2026-06-17","A")]);
  const ceilingTarget = mesh("2026-001 | EEMS03 - DH3200-Ceilings","3293336835",[rev("LOCAL","P01","2026-06-30","A")]);
  const unrelated = mesh("2026-001 | EEMS03 - DH3200-Knauf Plasterboard Toilet Ceiling");
  const otherProject = mesh("2026-001 | EEMS03 - DH3200-Security Mesh","999");
  const data = {pkgs:{source,target,ceiling,ceilingTarget,unrelated,otherProject}};
  context.mApplyEems03SharedTechnicalSubmittals(data);
  context.mApplyEems03SharedTechnicalSubmittals(data);
  assert.equal(target.tsItems.length,3);
  assert.equal(target.tsItems[0].sharedFromPackage,source.name);
  assert.equal(context.getWorkStart(target,asOf).toISOString().slice(0,10),"2026-05-20");
  assert.equal(context.getWorkStart(ceilingTarget,asOf).toISOString().slice(0,10),"2026-05-08");
  assert.equal(ceilingTarget.tsItems.length,3);
  assert.equal(target.programmePlannedStart.toISOString().slice(0,10),"2026-08-27");
  assert.equal(target.tsPlanned.toISOString().slice(0,10),"2026-08-27");
  assert.equal(source.tsItems.length,3);
  assert.equal(otherProject.tsItems.length,0);
  assert.equal(unrelated.tsItems.length,0);
});
test("Closed report uses complete historical chain for actual start", () => {
  assert.ok(engine.includes("var earliestIssue = getWorkStart(p, TODAY);"));
});
console.log(n + " regression tests passed");


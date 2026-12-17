const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..", "js");
const engine = fs.readFileSync(path.join(root, "report-engine.js"), "utf8");
const adapter = fs.readFileSync(path.join(root, "monday-integration.js"), "utf8");
function extract(source, name) {
  const start = source.indexOf("function " + name + "(");
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}
const context = vm.createContext({ Date, Map, Set, WeakMap, Object, String, Number });
const names = ["earliestDate","ownItems","itemPlannedDates","packagePlannedStart",
  "packageEnteredCalloffDate","packagePlannedFinish","packagePlannedCalloff",
  "normaliseDesignToken","tokeniseDesignText","packageNameDesignTokens","extractPackageLevel",
  "effectiveIssuedDate","isCloseOutRevision","itemCompletionDate","isCompleteItem","itemStartDate",
  "byRefSorted","resolveEffectiveLiveItem","getEffectiveLiveItems","deliverableItemsAsOf",
  "deliverableItemsAsOfUncached","getWorkStart","designStreamsClosed"];
vm.runInContext("var deliverableAsOfCache = new WeakMap();\n" +
  names.map(n => extract(engine, n)).join("\n") + "\n" +
  extract(adapter,"mApplyProjectSharedDesignLinks"), context);
const d = v => new Date(v+"T00:00:00Z");
const iso = v => v && v.toISOString().slice(0,10);
const rev = (ref, rc, issued, statusRec, received, idx=0) => ({
  ref, rc, rev:idx, issued:issued && d(issued), statusRec,
  cmtsRec:received && d(received), planned:d("2026-07-29"),
  constructionIssued:null
});
const projectPrefix = "2026-001 | EEMS03 - ";
const pkg = (name, projectId, ts=[], dw=[], tsPlan="2026-07-29", dwPlan="2026-11-16", prefix=projectPrefix) => ({
  name:prefix+name, projectId, programmePlannedStart:d("2026-05-09"),
  tsPlanned:tsPlan && d(tsPlan), dwPlanned:dwPlan && d(dwPlan),
  tsItems:ts, dwItems:dw, calcItems:[], smpItems:[],
  coItems:[{ref:"CO-"+name,issued:d("2026-11-11")}], rfiItems:[{ref:"RFI-"+name}],
  coPlanned:d("2026-12-15"), critCO:d("2027-01-13"), site:d("2027-02-04")
});
let n=0;
function test(name, fn) { fn(); n++; console.log("PASS "+name); }
const today=d("2026-12-17");

test("Chequerplate inherits complete technical history and approval, preserves own drawing and all programme dates", () => {
  const ref="EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-90";
  const owner=pkg("DH3100-Chequerplate","3293336835",[
    rev(ref,"P01","2026-07-16","B","2026-08-06"),
    rev(ref,"P04","2026-11-02","A","2026-11-20",1)
  ]);
  const target=pkg("DH1200-Chequerplate","3293336835",[],
    [rev("LOCAL","P01","2026-08-06","A","2026-08-27")]);
  const data={pkgs:{owner,target}};
  context.mApplyProjectSharedDesignLinks(data);
  context.mApplyProjectSharedDesignLinks(data);
  assert.equal(target.tsItems.length,2);
  assert.equal(target.tsItems[0].sharedFromPackage,owner.name);
  assert.equal(target.dwItems.length,1);
  assert.equal(iso(context.packagePlannedStart(target)),"2026-07-29");
  assert.equal(iso(context.getWorkStart(target,today)),"2026-07-16");
  assert.equal(iso(context.itemCompletionDate(context.resolveEffectiveLiveItem(target.tsItems))),"2026-11-20");
  assert.equal(context.designStreamsClosed(target,today),true);
  assert.equal(iso(context.packagePlannedCalloff(target)),"2026-12-15");
  assert.equal(iso(target.critCO),"2027-01-13");
  assert.equal(iso(target.site),"2027-02-04");
  assert.equal(iso(target.programmePlannedStart),"2026-05-09");
  assert.equal(owner.tsItems.length,2);
  assert.notEqual(target.tsItems[0],owner.tsItems[0]);
  assert.equal(target.coItems.length,1); assert.equal(target.rfiItems.length,1);
});
test("Missing shared approval keeps a package open", () => {
  const owner=pkg("DH3100-Stud Walls","3293336835",
    [rev("COMMON","P01","2026-07-23","C","2026-08-13")],[],"2026-06-25");
  const target=pkg("DH1100-Stud Walls","3293336835",[],[]);
  context.mApplyProjectSharedDesignLinks({pkgs:{owner,target}});
  assert.equal(context.designStreamsClosed(target,today),false);
  assert.equal(iso(context.packagePlannedStart(target)),"2026-06-25");
  assert.equal(iso(context.getWorkStart(target,today)),"2026-07-23");
});
test("No cross-project copying or ambiguous source selection", () => {
  const owner=pkg("DH3100-Security Mesh","11",[rev("COMMON","P01","2026-05-20","A","2026-05-25")]);
  const twin=pkg("DH2100-Security Mesh","11",[rev("DIFFERENT","P01","2026-05-20","A","2026-05-25")]);
  const target=pkg("DH1100-Security Mesh","11");
  const other=pkg("DH1200-Security Mesh","22");
  const unlinked=pkg("DH3200-Security Mesh","");
  context.mApplyProjectSharedDesignLinks({pkgs:{owner,twin,target,other,unlinked}});
  assert.equal(target.tsItems.length,0);
  assert.equal(other.tsItems.length,0);
  assert.equal(unlinked.tsItems.length,0);
});
test("THF-style names preserve levels and room classes; shared source date not guessed", () => {
  const p="2026-003 | THF072 - ";
  const owner=pkg("ROMP1-DH-L0 Security Mesh","22",[rev("THF-TS","P01","2026-07-16","A","2026-08-06")],[],null,null,p);
  const target=pkg("ROMP2-DH-L0 Security Mesh","22",[],[],"2026-09-01",null,p);
  const level=pkg("ROMP1-DH-L1 Security Mesh","22",[],[],null,null,p);
  const area=pkg("ROMP1-FOH-L0 Security Mesh","22",[],[],null,null,p);
  context.mApplyProjectSharedDesignLinks({pkgs:{owner,target,level,area}});
  assert.equal(target.tsItems.length,1);
  assert.equal(target.tsPlanned,null);
  assert.equal(iso(target.programmeTsPlanned),"2026-09-01");
  assert.equal(level.tsItems.length,0);
  assert.equal(area.tsItems.length,0);
});
test("Generic drawing can be shared but hall-specific drawings stay local and existing streams are never overwritten", () => {
  const owner=pkg("DH3200-Knauf Plasterboard Toilet Ceiling","3293336835",[],
    [rev("EEM1-DC03-HOL-ZZZ-ZZ-DR-A-05-95","C01","2026-07-22","A","2026-08-21")]);
  const target=pkg("DH1200-Knauf Plasterboard Toilet Ceiling","3293336835",[],[]);
  const mesh=pkg("DH3100-Security Mesh","3293336835",[],
    [rev("EEM1-DC03-HOL-ZZZ-02-DR-A-01-22","P01","2026-08-10","A","2026-08-15")]);
  const meshTarget=pkg("DH1100-Security Mesh","3293336835",[],[]);
  const wallOwner=pkg("DH3100-Whitewall","3293336835",[rev("COMMON","P01","2026-05-08","A","2026-08-15")]);
  const wallTarget=pkg("DH2200-Whitewall","3293336835",[rev("OWN","P01","2026-05-08","A","2026-08-15")]);
  context.mApplyProjectSharedDesignLinks({pkgs:{owner,target,mesh,meshTarget,wallOwner,wallTarget}});
  assert.equal(target.dwItems.length,1);
  assert.equal(meshTarget.dwItems.length,0);
  assert.equal(wallTarget.tsItems.length,1);
  assert.equal(wallTarget.tsItems[0].ref,"OWN");
});
test("Closed report does not substitute plan date for missing actual start", () => {
  assert.ok(engine.includes("var closedStart = o.earliestIssue || null;"));
  assert.ok(!engine.includes("var closedStart = o.earliestIssue || planStart;"));
});
console.log(n+" shared-design regression tests passed");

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
const context = vm.createContext({ Date, Map, Object, String });
vm.runInContext(
  ["earliestDate", "ownItems", "itemPlannedDates", "packagePlannedStart"]
    .map(n => extract(engine, n)).join("\n") + "\n" +
  ["mApplyEems03SharedTechnicalSubmittals", "mApplyEems03ReportPlannedStarts"]
    .map(n => extract(adapter,n)).join("\n"), context);
const d = v => new Date(v + "T00:00:00Z");
const doc = ref => ({ref});
const meshRef = "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-20";
const sealRef = "EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-40";
const pkg = (name, ts, dw, tsItems, dwItems, projectId = "3293336835") => ({
  name:"2026-001 | EEMS03 - " + name, projectId,
  programmePlannedStart:d("2026-05-09"), tsPlanned:ts && d(ts), dwPlanned:dw && d(dw),
  tsItems, dwItems, coPlanned:d("2026-11-05"), site:d("2027-02-03")
});
const source = pkg("DH3100-Security Mesh","2026-08-11","2026-08-11",[doc(meshRef),doc(sealRef)],[doc("D1")]);
const target = pkg("DH3200-Security Mesh","2026-09-09","2026-09-09",[],[doc("D2")]);
const wall = pkg("DH3200-Whitewall","2026-05-09","2026-09-01",[],[doc("W")]);
const other = pkg("DH3200-Security Mesh","2026-09-09","2026-09-09",[],[doc("D3")],"999");
const stud = pkg("DH1100-Stud Walls","2026-09-25","2026-09-25",[],[doc("S")]);
const blank = pkg("DH2300-Whitewall","2026-05-09",null,[],[doc("B")]);
const data = {pkgs:{source,target,wall,other,stud,blank}};
context.mApplyEems03SharedTechnicalSubmittals(data);
context.mApplyEems03ReportPlannedStarts(data);
context.mApplyEems03ReportPlannedStarts(data);
const date = v => v && v.toISOString().slice(0,10);
assert.equal(date(context.packagePlannedStart(source)), "2026-08-11");
assert.equal(date(context.packagePlannedStart(target)), "2026-08-11");
assert.equal(date(target.tsPlanned), "2026-08-11");
assert.equal(date(target.programmeTsPlanned), "2026-09-09");
assert.equal(date(context.packagePlannedStart(wall)), "2026-09-01");
assert.equal(date(context.packagePlannedStart(other)), "2026-05-09");
assert.equal(date(context.packagePlannedStart(stud)), "2026-05-09");
assert.equal(context.packagePlannedStart(blank), null);
assert.equal(date(target.programmePlannedStart), "2026-05-09");
assert.equal(date(target.coPlanned), "2026-11-05");
assert.equal(date(target.site), "2027-02-03");
assert.equal(target.tsItems.length, 2);
console.log("PASS EEMS03 planned start: applicable drawings, shared T.S., source dates, missing dates, exception, other projects and unchanged installation/call-off");

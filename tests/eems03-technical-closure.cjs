const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const engine = fs.readFileSync(path.join(process.argv[2] || path.join(__dirname, "..", "js"), "report-engine.js"), "utf8");
const symbols = ["ownItems","effectiveIssuedDate","isCloseOutRevision","itemCompletionDate","isCompleteItem","itemStartDate","byRefSorted","resolveEffectiveLiveItem","getEffectiveLiveItems","deliverableItemsAsOf","deliverableItemsAsOfUncached","designStreamsClosed","calloffPlacementState","orderedAtRiskState","isClosedPackage","remainingApprovalForItem","remainingApprovalForItems","remainingApprovalForPackage","deliverableIsClosed","packageActualFinishDate","getRevisionDisplayState","assessDel","laterOf","revisionNumber","isFirstIssue","isReissue","constructionFlagOn"];
const context = vm.createContext({Date, Map, WeakMap, Object, String, Number, Math, FIRST_ISSUE_REVISION:0, mkNote:()=>"closed"});
function extract(name) {
  const pos=engine.indexOf("function "+name+"(");
  assert.notEqual(pos,-1,name);
  return engine.slice(pos,engine.indexOf("\n}",pos)+2);
}
vm.runInContext("var deliverableAsOfCache=new WeakMap();\n"+symbols.map(extract).join("\n"), context);
const d=s=>s?new Date(s+"T00:00:00Z"):null;
const today=d("2026-12-17");
const ref="EEM1-DC03-HOL-ZZZ-ZZ-TS-A-08-60";
const rev=(rc,statusRec,issued,cmtsRec,rev=0)=>({ref,rc,statusRec,issued:d(issued),cmtsRec:d(cmtsRec),rev,planned:d("2026-12-09")});
const p03=rev("P03","A","2026-07-08","2026-07-20");
const c01=rev("C01","",null,null,1);
const abs=rev("AB01","",null,null,2);
const co={ref:"CO",issued:d("2026-11-16")};
const pkg=(tsItems,dwItems=[],coItems=[co])=>({name:"DH3300-Beam Encasements",tsItems,dwItems,calcItems:[],smpItems:[],coItems,approvalPeriod:5,firstRevPeriod:2,chain:12});
let tests=0;
function test(name,fn){fn();console.log("PASS "+name);tests++}
test("Approved technical submission with unissued C01 and completed call-off remains closed",()=>{
 const p=pkg([p03,c01]); assert.equal(context.designStreamsClosed(p,today),true);
 assert.equal(context.isClosedPackage(p,today),true);
 assert.equal(context.remainingApprovalForPackage(p,today),0);
 assert.equal(context.packageActualFinishDate(p,today).toISOString().slice(0,10),"2026-11-16");
 assert.equal(context.orderedAtRiskState(p,today).orderedAtRisk,false);
});
test("Closed assessment keeps the pending revision visible in complete history",()=>{
 const history=[p03,c01,abs].map(x=>({...x}));
 const rs=history.map(x=>({...x,revisionHistory:history}));
 const a=context.assessDel(rs,d("2026-05-29"),null,today,true);
 assert.equal(a.status,"Closed");assert.equal(a.programmeIssue,false);
 assert.equal(a.liveItems[0].rc,"P03");
 assert.ok(a.liveItems[0].revisionHistory.some(x=>x.rc==="C01"&&!x.issued));
 assert.equal(rs.length,3);
});
test("Shared approval works without copying or changing source revisions",()=>{
 const p=pkg([p03,c01].map(x=>({...x,sharedFromPackage:"Source"})));
 assert.equal(context.isClosedPackage(p,today),true);
 assert.equal(p.tsItems[1].rc,"C01");
 assert.equal(p.tsItems[1].issued,null);
});
test("A pending drawing C01, pending P reissue, or pending C02 remains outstanding",()=>{
 assert.equal(context.designStreamsClosed(pkg([p03,c01],[p03,c01]),today),false);
 assert.equal(context.resolveEffectiveLiveItem([p03,{...c01,rc:"P04"}],true).rc,"P04");
 assert.equal(context.resolveEffectiveLiveItem([p03,{...c01,rc:"C02"}],true).rc,"C02");
});
test("Unapproved or rejected prior revision cannot be closed by C01",()=>{
 for (const statusRec of ["B","C",""]) {
   const p=pkg([{...p03,statusRec},c01]);
   assert.equal(context.isClosedPackage(p,today),false);
 }
});
test("Issued rejected C01 remains open and incomplete call-offs cannot close the package",()=>{
 const rejected=rev("C01","C","2026-12-10","2026-12-15",1);
 assert.equal(context.isClosedPackage(pkg([p03,rejected]),today),false);
 assert.equal(context.isClosedPackage(pkg([p03,c01],[],[{...co,issued:null}]),today),false);
});
test("Historical approval is not backdated before receipt of Status A",()=>{
 assert.equal(context.designStreamsClosed(pkg([p03,c01]),d("2026-07-15")),false);
 assert.equal(context.designStreamsClosed(pkg([p03,c01]),d("2026-07-20")),true);
});
console.log(tests+" technical submission closure regression tests passed");

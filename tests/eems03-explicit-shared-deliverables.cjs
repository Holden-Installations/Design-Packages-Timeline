const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..', 'js');
const engine = fs.readFileSync(path.join(root, 'report-engine.js'), 'utf8');
const adapter = fs.readFileSync(path.join(root, 'monday-integration.js'), 'utf8');
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'eems03-shared-live-fixture.json'), 'utf8'));
function extract(source, name) {
  const start = source.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}
const ctx = vm.createContext({ Date, Map, Set, WeakMap, Object, String, Number });
vm.runInContext('var deliverableAsOfCache = new WeakMap();\n' +
  ['earliestDate','ownItems','itemPlannedDates','packagePlannedStart','effectiveIssuedDate','isCloseOutRevision','itemCompletionDate','isCompleteItem','itemStartDate','byRefSorted','resolveEffectiveLiveItem','getEffectiveLiveItems','deliverableItemsAsOf','deliverableItemsAsOfUncached','getWorkStart','designStreamsClosed'].map(n=>extract(engine,n)).join('\n') + '\n' +
  ['mSortRevisionHistory','mApplyExplicitSharedDesignDeliverables','mApplyEems03ReportPlannedStarts'].map(n=>extract(adapter,n)).join('\n'), ctx);
const d = v=>v ? new Date(v+'T00:00:00Z') : null;
const date = v=>v && v.toISOString().slice(0,10);
const chain = new Map(fixture.chains.map(x=>[x.doc,x]));
const pkgs = {};
for (const p of fixture.packages) {
  const pkg = { name:p.name,projectId:p.projectId,mondayId:p.id,sharedDeliverableIds:p.shared,tsItems:[],dwItems:[],calcItems:[],smpItems:[],programmePlannedStart:d(p.planned),tsPlanned:d(p.ts),coPlanned:d(p.co),site:d(p.site) };
  for(const doc of p.docs){
    const source=chain.get(doc.id);
    if (!source) { pkg[doc.store].push({ref:doc.ref,deliverableId:doc.id,rev:0,rc:'P01'}); continue; }
    assert.equal(source.owner,p.id);
    const revisions=ctx.mSortRevisionHistory(source.revs.filter(r=>r.version!=='Void').map((r,i)=>({...r,rev:i,ref:doc.ref,deliverableId:doc.id,issued:d(r.issued),planned:d(r.planned),cmtsRec:d(r.cmtsRec),constructionIssued:d(r.constructionIssued)})));
    revisions.forEach((r,i)=>r.rev=i);
    pkg[doc.store].push(...revisions);
  }
  pkgs[p.name]=pkg;
}
const data={pkgs};
assert.equal(ctx.mApplyExplicitSharedDesignDeliverables(data).length,0);
assert.equal(ctx.mApplyExplicitSharedDesignDeliverables(data).length,0);
ctx.mApplyEems03ReportPlannedStarts(data);
let count=0;
for(const before of fixture.packages) {
  const p=pkgs[before.name];
  const shared=p.tsItems.filter(r=>r.sharedFromPackage);
  assert.deepEqual([...new Set(shared.map(r=>+r.deliverableId))].sort(),before.shared.slice().sort(),before.name);
  count+=new Set(shared.map(r=>r.deliverableId)).size;
  for(const docId of before.shared){
    const source=chain.get(String(docId));
    const rs=shared.filter(r=>r.deliverableId===String(docId));
    assert.equal(rs.length,source.revs.filter(r=>r.version!=='Void').length);
    const live=ctx.resolveEffectiveLiveItem(rs);
    if(source.revs.some(r=>r.rc==='C01' && !r.issued && !r.constructionIssued)){
      assert.equal(live.rc,'C01');
      assert.equal(ctx.isCompleteItem(live),false);
    }
  }
  assert.equal(date(p.programmePlannedStart),before.planned);
  assert.equal(date(p.coPlanned),before.co);
  assert.equal(date(p.site),before.site);
  assert.equal(date(p.programmeTsPlanned),before.ts);
}
assert.equal(count,36);
console.log('PASS 75 live EEMS03 packages: 36 explicit associations, full revision chains, pending construction issues remain open, programme dates unchanged');
const bad = {name:'Not EEMS03',projectId:'999',sharedDeliverableIds:[fixture.chains[0].doc,'missing'],tsItems:[],dwItems:[],calcItems:[],smpItems:[]};
pkgs[bad.name]=bad;
assert.equal(ctx.mApplyExplicitSharedDesignDeliverables(data).length,2);
assert.equal(bad.tsItems.length,0);
console.log('PASS invalid and cross-project relationships are rejected');
const source = {name:'New source',projectId:'123',sharedDeliverableIds:[],tsItems:[{deliverableId:'abc',ref:'REF',rc:'P01',rev:0}],dwItems:[],calcItems:[],smpItems:[]};
const target = {name:'New target',projectId:'123',sharedDeliverableIds:['abc'],tsItems:[],dwItems:[],calcItems:[],smpItems:[]};
const local={...target,name:'Has local',tsItems:[{deliverableId:'local',ref:'REF',rc:'P01',rev:0}]};
const unlinked={...target,name:'Unlinked',sharedDeliverableIds:[],tsItems:[]};
const next={pkgs:{source,target,local,unlinked}};
source.tsItems.push({deliverableId:'abc',ref:'REF',rc:'C01',rev:1});
assert.equal(ctx.mApplyExplicitSharedDesignDeliverables(next).length,0);
assert.equal(target.tsItems.length,2);
assert.equal(local.tsItems.length,1);
assert.equal(unlinked.tsItems.length,0);
console.log('PASS future revisions are read from canonical source; local records preserved; no name-based inference');
assert.ok(adapter.includes('sharedDeliverableIds: L("sharedDeliverables").map(String)'));
assert.ok(adapter.includes('r.deliverableId = String(sub.id)'));
assert.ok(adapter.includes('if (mState.pkgCol.sharedDeliverables)'));
assert.ok(adapter.includes('var M_CACHE_VERSION = 3;'));
console.log('PASS board field, source item identity and cache invalidation integrated');

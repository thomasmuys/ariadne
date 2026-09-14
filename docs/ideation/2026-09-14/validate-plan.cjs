const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8').replace(/^\uFEFF/, ''));
const catalogue = read('../2026-09-11/dist/catalog.json').groups.flatMap(g => g.items);
const plan = read('execution-plan.json');
const mapping = read('github-issues.json');
const byId = new Map(plan.items.map(i => [i.key, i]));
assert.equal(catalogue.length, 233);
assert.equal(new Set(catalogue.map(i => i.id)).size, 233);
assert.deepEqual(catalogue.filter(i => i.stage === 'First').map(i => String(i.id)).sort(), plan.items.filter(i => i.stage === 'First').map(i => i.key).sort());
assert.equal(catalogue.filter(i => i.stage === 'Next').length, 102);
assert.equal(catalogue.filter(i => i.stage === 'Explore').length, 42);
assert.equal(plan.items.length, 93);
assert.equal(Object.keys(mapping).length, 94);
assert.equal(new Set(Object.values(mapping).map(i => i.number)).size, 94);
const seen = new Set();
for (const item of plan.items) {
  assert(!seen.has(item.key));
  for (const d of item.dependencies) assert(seen.has(d), `${item.key} precedes ${d}`);
  seen.add(item.key);
  const published = read(`published/${item.key}.json`);
  assert.equal(published.number, mapping[item.key].number);
  assert.equal(published.title, item.issueTitle);
  assert(published.body.includes(`<!-- ariadne-plan:2026-09-14:${item.key} -->`));
  assert.equal((published.body.match(/^- \[ \]/gm)||[]).length, item.checks.length);
  for (const check of item.checks) assert(published.body.includes(check));
  const blockerNumbers = [...published.body.matchAll(/^- Blocked by #(\d+)/gm)].map(m=>Number(m[1]));
  assert.deepEqual(blockerNumbers, item.dependencies.map(d=>mapping[d].number));
}
const ancestors = key => new Set(byId.get(key).dependencies.flatMap(d => [d,...ancestors(d)]));
assert.equal(ancestors('225').size, 92, 'Every work item must feed the final First gate');
const tracker = fs.readFileSync(path.join(__dirname, 'TRACKER.md'), 'utf8');
assert.equal((tracker.match(/^- \[ \] \d+\. #\d+ — Catalogue/gm)||[]).length, 93);
const remoteIssues = read('remote-issues.json').flat();
for (const item of plan.items) {
  const actual=remoteIssues.find(i=>i.number===mapping[item.key].number);
  const original=read(`published/${item.key}.json`);
  assert(actual, `Missing remote issue ${item.key}`);
  assert.equal(actual.title,item.issueTitle);
  assert(actual.body===original.body, `Published acceptance/body mismatch ${item.key}`);
  assert.equal(actual.state,'open');
}
assert(remoteIssues.find(i=>i.number===mapping.TRACKER.number).body.trimEnd()===tracker.trimEnd(), 'Tracker content mismatch');
for (const stage of ['First','Next','Explore']) {
  const md=fs.readFileSync(path.join(__dirname, `${stage.toUpperCase()}.md`),'utf8');
  const ids=[...md.matchAll(/^- \*\*(\d+)\./gm)].map(m=>Number(m[1]));
  assert.deepEqual(ids,catalogue.filter(i=>i.stage===stage).map(i=>i.id), `Stable rendered IDs in ${stage}`);
}
const edgeCount = plan.items.reduce((n,i)=>n+i.dependencies.length,0);
let nativeVerified=false;
if (process.argv.includes('--published')) {
  const report = read('dependency-verification.json');
  assert.equal(report.length, 93);
  for(const item of plan.items) {
    const actual=report.find(r=>String(r.catalogue)===item.key);
    assert(actual?.verified);
    assert.equal(actual.issue,mapping[item.key].number);
    assert.deepEqual(actual.blockedBy.filter(n=>n!==null).sort((a,b)=>a-b),item.dependencies.map(d=>mapping[d].number).sort((a,b)=>a-b));
  }
  nativeVerified=true;
}
console.log(JSON.stringify({catalogueItems:233,First:89,Next:102,Explore:42,addedPrerequisites:3,bootstrapIssues:1,workIssues:93,trackerIssues:1,hardBlockers:edgeCount,acyclic:true,allItemsReachFinalGate:true,remoteIssueBodiesVerified:true,nativeVerified},null,2));

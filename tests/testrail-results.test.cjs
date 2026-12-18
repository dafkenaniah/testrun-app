'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(process.env.TESTRUN_RESULT_SOURCE ||
    path.join(__dirname, '../frontend/scripts/testrail-results.js'), 'utf8');
const server = 'https://rail.invalid/testrail/';
function links(result, url = server) {
    return JSON.parse(JSON.stringify(vm.runInNewContext(source + '\ntestRailResultLinks(result, server);',
        {URL, result, server:url})));
}
test('regular/RMI imports expose plans, suites and actual run IDs, excluding entry UUIDs', () => {
    const rows = links({data:{plan_id:11, suite_id:12, created_runs:[
        {plan_entry_id:'entry-uuid', run_ids:[13,14], name:'PS5 <b>literal title</b>'},
        {run_ids:[13]}
    ]}});
    assert.deepEqual(rows.map(r=>r.url), [11,12,13,14].map((id,i)=>
        server+'index.php?/'+(i===0?'plans':i===1?'suites':'runs')+'/view/'+id));
    assert(rows[2].label.includes('<b>literal title</b>'));
});
test('smoke camelCase results expose every created plan and run', () => {
    assert.deepEqual(links({planId:11,createdPlans:[{id:11},{id:12}],
        createdRuns:[{id:13},{id:14}]}).map(r=>[r.type,r.id]),
        [['plans','11'],['plans','12'],['runs','13'],['runs','14']]);
});
test('existing plan additions include updated runs and created cases without duplicates', () => {
    assert.deepEqual(links({data:{plan_id:11,suite_id:12,created_runs:[{run_ids:[13]}],
        updated_runs:[{run_ids:[14]}],created_case_ids:[15,15]}}).map(r=>r.type),
        ['plans','suites','runs','runs','cases']);
});
test('case-only imports show the suite without a null plan link', () => {
    assert.deepEqual(links({data:{plan_id:null,suite_id:12,url:server+'index.php?/suites/view/12'}})
        .map(r=>r.url), [server+'index.php?/suites/view/12']);
});
test('Fix List and Test Design preserve section grouping on a direct run link', () => {
    const url=server+'index.php?/runs/view/13&group_by=cases:section_id&group_order=asc';
    const rows=links({data:{plan_id:11,suite_id:12,run_id:13,url}});
    assert.equal(rows.find(r=>r.type==='runs').url,url);
});
test('partial results without a URL still give a review link to the confirmed plan', () => {
    assert.equal(links({success:false,partial:true,data:{plan_id:11}})[0].url,
        server+'index.php?/plans/view/11');
});
test('never offers executable, foreign-server, credential-bearing or invalid-ID links', () => {
    for (const url of ['javascript:alert(1)','https://other.invalid/testrail/index.php?/plans/view/11',
        'https://user:secret@rail.invalid/testrail/index.php?/plans/view/11']) {
        assert.deepEqual(links({url}),[]);
    }
    assert.deepEqual(links({plan_id:'entry-uuid',suite_id:0,run_id:-1}),[]);
    assert.deepEqual(links({plan_id:11},'https://user:secret@rail.invalid/testrail/'),[]);
});
test('server URLs without a trailing slash generate valid destination URLs', () => {
    assert.equal(links({plan_id:11},server.slice(0,-1))[0].url,server+'index.php?/plans/view/11');
});

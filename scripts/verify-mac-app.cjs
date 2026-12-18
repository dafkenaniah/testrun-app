'use strict';
// Run with the matching development Electron executable, passing the .app.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict');
const { app, BrowserWindow, session, ipcMain } = require('electron');
const bundle = path.resolve(process.argv[2]);
const resources = path.join(bundle, 'Contents/Resources');
const archive = path.join(resources, 'app.asar');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'testrun-mac-ui-'));
const resultPath = path.resolve(process.argv[3] || 'build/mac/ui-verification.json');
app.setPath('userData', profile);
Object.defineProperty(app, 'isPackaged', { value: true });
Object.defineProperty(process, 'resourcesPath', { value: resources });
fs.mkdirSync(path.join(profile, 'config'));
fs.writeFileSync(path.join(profile, 'config/userConfig.json'), JSON.stringify({
    roiTelemetry: { enabled: false },
    fieldMappings: { customfield_10011: 'Custom field (Class)', customfield_10933: 'Custom field (Platform)' }
}));
let window;
const errors = [];
const requests = [];
const originalFetch = global.fetch;
global.fetch = (url, options) => {
    const parsed = new URL(String(url));
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) {
        requests.push(parsed.origin);
        return Promise.reject(Error('External request blocked by offline Mac verification'));
    }
    return originalFetch(url, options);
};
app.on('browser-window-created', (_event, created) => {
    window = created;
    created.on('show', () => created.hide());
    created.webContents.on('console-message', event => {
        if (event.level === 'error' || event.level === 3) errors.push(event.message);
    });
    created.webContents.on('render-process-gone', (_event, details) => errors.push('Renderer gone: ' + details.reason));
});
// Attach network boundaries before loading the actual application main module.
app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, done) => {
        const host = new URL(details.url).hostname;
        const local = ['localhost', '127.0.0.1'].includes(host);
        if (!local) requests.push(new URL(details.url).origin);
        done({ cancel: !local });
    });
});
require(path.join(archive, 'electron-src/main.js'));
app.whenReady().then(async () => {
    assert(window, 'Main window created');
    if (window.webContents.isLoading()) {
        await new Promise((resolve, reject) => {
            window.webContents.once('did-finish-load', resolve);
            window.webContents.once('did-fail-load', (_e, code, description) => reject(Error(code + ': ' + description)));
        });
    }
    await new Promise(resolve => setTimeout(resolve, 2500));
    const actual = await window.webContents.executeJavaScript(`({
        title: document.title,
        platform: window.electronAPI.platform,
        currentTab: window.AppState.currentTab,
        tabCount: document.querySelectorAll('.tab-button').length,
        updatesLabel: document.getElementById('patchAppButton').textContent,
        defaultTitle: window.AppState.config.testrail?.projectId,
        nativeReports: typeof window.electronAPI.runPythonScriptWithData,
        bobBridge: typeof window.bobAPI.setupPreview
    })`);
    assert.equal(actual.platform, 'darwin');
    assert.equal(actual.currentTab, 'dashboard');
    assert(actual.tabCount >= 8);
    assert.equal(actual.updatesLabel, 'Mac Updates');
    assert.equal(actual.nativeReports, 'function');
    assert.equal(actual.bobBridge, 'function');
    const mappings = await window.webContents.executeJavaScript(`(() => {
        switchTab('jira-export');
        return Object.fromEntries(Array.from(document.querySelectorAll('#fieldMapping .mapping-row')).map(row => {
            const inputs = row.querySelectorAll('input');
            return [inputs[0].value, inputs[1].value];
        }));
    })()`);
    assert.equal(mappings.customfield_11113, 'Builds Verified');
    assert.equal(mappings.customfield_10608, 'Times in Confirmation');
    // Exercise the actual IPC, Python interpreter and bundled MLB27 context.
    const preview = await window.webContents.executeJavaScript(
        `window.electronAPI.runPythonScriptWithData('test_design_csv_build.py', [], {
            mode: 'preview_prompt', testDesignText: 'Offline Mac packaging verification'
        })`
    );
    assert(preview.success, preview.error || preview.stderr || 'Prompt preview failed');
    const prompt = JSON.parse(preview.output);
    assert.equal(prompt.success, true);
    assert.match(prompt.title_yaml_path, /mlb27\.yaml$/);
    const rmiCsv = 'Key,Summary,Platform,Notes,Builds Verified,Times in Confirmation\n' +
        'CB-1,Fixture,"PS5, Xbox Series X","Jira comments: Please attach a video.",,\n' +
        'CB-1,Fixture,Xbox Series X,,,\n' +
        'CB-2,Fixture,PC,"Jira comments: <b>Keep text safe.</b>",,\n';
    const rmiPreview = await window.webContents.executeJavaScript(
        `window.electronAPI.runPythonScriptWithData('rmi_testrail_import.py', [], {
            mode:'preview', csvContent:${JSON.stringify(rmiCsv)}
        })`);
    assert(rmiPreview.success);
    const rmiRows = JSON.parse(rmiPreview.output.trim().split('\n').at(-1)).rows;
    assert.deepEqual(rmiRows.map(row => row.run), ['PS5', 'PC']);
    assert.equal(rmiRows.length, 2);
    const existingPlanLaunch = await window.webContents.executeJavaScript(
        `window.electronAPI.runPythonScriptWithData('append_testrail_plan.py', [], {
            mode: 'preview', csvContent: ${JSON.stringify(rmiCsv)},
            planUrl: 'https://rail.invalid/testrail/index.php?/plans/view/456306',
            testrailConfig: { url: 'https://rail.invalid/testrail/' }
        })`);
    assert.match(JSON.parse(existingPlanLaunch.output.trim().split('\n').at(-1)).error,
        /Save your TestRail username and password/);
    const smokeLaunch = await window.webContents.executeJavaScript(
        `window.electronAPI.runPythonScriptWithData('build_smoke_checks.py', [], {
            mode:'preview', profile:'tech', projectId:250, suiteId:290299, consoles:['ps5'],
            testRailConfig:{url:'https://rail.invalid/testrail/'}
        })`);
    assert.match(JSON.parse(smokeLaunch.output.trim().split('\n').at(-1)).error,
        /Save your TestRail username and password/);
    let rmiImports = 0;
    ipcMain.removeHandler('select-file');
    ipcMain.handle('select-file', () => '/offline/rmi.csv');
    ipcMain.removeHandler('read-text-file');
    ipcMain.handle('read-text-file', () => ({ success: true, content: rmiCsv }));
    ipcMain.removeHandler('run-python-script-with-data');
    ipcMain.handle('run-python-script-with-data', (_event, script, args, payload) => {
        if (script === 'rmi_export.py') {
            assert.equal(payload.mode, 'upload');
            assert.equal(payload.csvContent, rmiCsv);
            return { success: true, output: JSON.stringify({
                success: true, csvContent: rmiCsv, rows: rmiRows, totalBugs: 2, filePath: '' }) };
        }
        assert.equal(script, 'rmi_testrail_import.py');
        rmiImports += 1;
        assert.equal(payload.csvContent, rmiCsv);
        return { success: true, output: JSON.stringify({ success: true, data: {
            plan_id:400001,suite_id:88,total_cases: 2, run_count: 2, skipped_bugs: 0, created_runs: [
                { platform: 'PS5', case_count: 1, run_ids:[400002] }, { platform: 'PC', case_count: 1, run_ids:[400003] }
            ] } }) };
    });
    const rmiUi = await window.webContents.executeJavaScript(`(async () => {
        switchTab('rmi');
        AppState.config.testrail.url='https://rail.invalid/testrail/';
        const events = [];
        window.trackOperation = async (type, seconds, metadata) => events.push({ type, seconds, metadata });
        await uploadRmiCsv();
        const previewCount = document.querySelectorAll('#rmiPreview tbody tr').length;
        const commentsSafe = document.querySelectorAll('#rmiPreview b').length === 0 &&
            document.querySelector('#rmiPreview').textContent.includes('<b>Keep text safe.</b>');
        const enabled = !document.getElementById('rmiImportButton').disabled;
        await executeRmiImport(rmiImportPayload());
        await executeRmiImport(rmiImportPayload());
        return { previewCount, commentsSafe, enabled,
            status: document.getElementById('rmiStatus').textContent,
            imported: rmiState.imported, tracked: events.map(event => event.type) };
    })()`);
    assert.equal(rmiUi.previewCount, 2);
    assert(rmiUi.commentsSafe && rmiUi.enabled && rmiUi.imported);
    assert.match(rmiUi.status, /Imported 2 bugs into 2 runs/);
    assert.deepEqual(rmiUi.tracked, ['rmiCsvPrepare', 'rmiTestrailImport']);
    assert.equal(rmiImports, 1);
    // The actual helper launch above stopped before external requests.
    ipcMain.removeHandler('run-python-script-with-data');
    let appendPreviews = 0, appendImports = 0;
    ipcMain.handle('run-python-script-with-data', (_event, script, args, payload) => {
        assert.equal(script, 'append_testrail_plan.py');
        assert.equal(payload.planUrl, 'https://rail.invalid/testrail/index.php?/plans/view/456306');
        assert.equal(payload.options.groupByPlatform, true);
        assert.equal(payload.options.nswRunsOnly, false);
        if (payload.mode === 'preview') {
            appendPreviews++;
            return { success: true, output: JSON.stringify({
                success: true, planId: 456306, suiteId: 77, planName: 'Fixture active plan',
                suiteName: 'Fixture existing suite', previewHash: 'fixture-hash',
                counts: { bugsToAdd: 2, newCases: 1, reusedCases: 1, alreadyInPlan: 0, skipped: 0,
                    newRuns: 2, updatedRuns: 1, caseAssignments: 3 },
                rows: [
                    { key: 'CB-1', summary: '<b>Safe fixture title</b>', class: 'A', platform: 'PS5, NSW',
                        section: 'PS5, NS2', action: 'create-case', runs: [
                            { action: 'update', platform: 'PS5', name: 'PS5 Class A Existing plan' },
                            { action: 'create', platform: 'NSW', name: '' }] },
                    { key: 'CB-2', summary: 'Existing fixture case', class: 'B', platform: 'PC',
                        section: 'PC', action: 'reuse-case', runs: [{ action: 'create', platform: 'PC', name: '' }] }
                ]
            }) };
        }
        appendImports++;
        assert.equal(payload.mode, 'append');
        assert.equal(payload.previewHash, 'fixture-hash');
        return { success: true, output: JSON.stringify({ success: true, data: {
            plan_id: 456306, suite_id: 77, total_cases: 1, reused_cases: 1, bugs_added: 2,
            run_count: 2, updated_run_count: 1, case_assignments: 3, already_in_plan: 0, skipped_bugs: 0,
            created_runs: [{ case_count: 1,run_ids:[400012] }, { case_count: 1,run_ids:[400013] }],
            updated_runs: [{ case_count: 1,run_ids:[400011] }],created_case_ids:[900001]
        } }) };
    });
    const appendUi = await window.webContents.executeJavaScript(`(async () => {
        switchTab('testrail-import');
        AppState.selectedFile = new File([${JSON.stringify(rmiCsv)}], 'new-bugs.csv', {type:'text/csv'});
        document.getElementById('existingPlanUrl').value =
            'https://rail.invalid/testrail/index.php?/plans/view/456306';
        const events = [];
        window.trackOperation = async (type, seconds, metadata) => events.push({type, seconds, metadata});
        await previewExistingPlanImport();
        const safe = document.getElementById('modalBody').querySelectorAll('b').length === 0 &&
            document.getElementById('modalBody').textContent.includes('<b>Safe fixture title</b>');
        const groupingShown = document.getElementById('modalBody').textContent.includes('Add to PS5 Class A Existing plan') &&
            document.getElementById('modalBody').textContent.includes('New NSW Class A run') &&
            document.getElementById('modalBody').querySelector('tbody tr').children.length === 6;
        const confirm = [...document.querySelectorAll('#modalFooter button')].find(button =>
            button.textContent === 'Add to Existing Plan');
        const savedConfirm = confirm.onclick;
        document.getElementById('existingPlanUrl').value += '1';
        await savedConfirm();
        const staleBlocked = document.getElementById('modalOverlay').classList.contains('active') === false;
        document.getElementById('existingPlanUrl').value =
            'https://rail.invalid/testrail/index.php?/plans/view/456306';
        await previewExistingPlanImport();
        const filterButton = [...document.querySelectorAll('#modalFooter button')].find(button =>
            button.textContent === 'Add to Existing Plan');
        document.getElementById('nswRunsOnly').checked = true;
        await filterButton.onclick();
        const changedFilterBlocked = !document.getElementById('modalOverlay').classList.contains('active');
        document.getElementById('nswRunsOnly').checked = false;
        await previewExistingPlanImport();
        const button = [...document.querySelectorAll('#modalFooter button')].find(button =>
            button.textContent === 'Add to Existing Plan');
        await button.onclick();
        await button.onclick();
        return { safe, staleBlocked, groupingShown, changedFilterBlocked,
            status: document.getElementById('existingPlanStatus').textContent,
            events: events.map(event => ({ type: event.type, totalCases: event.metadata.totalCases,
                reusedCases: event.metadata.reusedCases, addedBugs: event.metadata.addedBugs,
                caseAssignments: event.metadata.caseAssignments, updatedRuns: event.metadata.updatedRuns,
                estimatedAssignments: event.metadata.roiEstimate.caseAssignments })) };
    })()`);
    assert(appendUi.safe && appendUi.staleBlocked && appendUi.groupingShown && appendUi.changedFilterBlocked);
    assert.equal(appendPreviews, 3);
    assert.equal(appendImports, 1);
    assert.match(appendUi.status, /Added 2 bugs to Plan 456306/);
    assert.deepEqual(appendUi.events, [{ type: 'testrailPlanAppend', totalCases: 1, reusedCases: 1,
        addedBugs: 2, caseAssignments: 3, updatedRuns: 1, estimatedAssignments: 3 }]);
    ipcMain.removeHandler('run-python-script-with-data');
    let smokePreviews = 0, smokeCreates = 0;
    ipcMain.handle('run-python-script-with-data', (_event, script, _args, payload) => {
        assert.equal(script, 'build_smoke_checks.py');
        assert.equal(payload.projectId, '250');
        if (payload.mode === 'preview') {
            smokePreviews++;
            const tech = payload.profile === 'tech';
            if (tech) {
                assert.equal(payload.suiteId, '290299');
                assert.deepEqual(payload.excludedCases, []);
            }
            return {success:true,output:JSON.stringify({success:true,profileLabel:tech?'Tech Test Smoke Checks':'Full Smoke Checks',
                suiteId:tech?290299:262925,suiteName:tech?'MLB 27 Tech Test Smoke Checks':'MLB27 Full Smoke Tests',
                caseCount:tech?15:57,runCount:3,caseAssignments:tech?45:171,
                viewerExcluded:tech?0:5,playgoExcluded:tech?0:1,stadiums:tech?['CLE','LAD','MIL','TB']:[],
                previewHash:'smoke-fixture-hash',rows:[
                    {id:100,title:'<b>Safe smoke title</b>',section:'CLE Stadium Checks',platforms:['PS5','XB2','NSW']}
                ]})};
        }
        assert.equal(payload.mode, 'create');
        assert.equal(payload.profile, 'tech');
        assert.equal(payload.previewHash, 'smoke-fixture-hash');
        smokeCreates++;
        return {success:true,output:JSON.stringify({success:true,planId:700001,profile:'tech',
            createdPlans:[{id:700001,name:'Tech Test fixture',console:'ps5,xb2,nsw',caseCount:15}],
            createdRuns:[{id:700002},{id:700003},{id:700004}],
            totalCases:15,caseAssignments:45,viewerExcluded:0,excludedCount:0,
            stadiums:['CLE','LAD','MIL','TB'],url:'https://rail.invalid/testrail/index.php?/plans/view/700001'})};
    });
    const smokeUi = await window.webContents.executeJavaScript(`(async () => {
        switchTab('smoke-tests');
        document.getElementById('clNumber').value='1371706';
        document.getElementById('consolePS5').checked=true;
        document.getElementById('consoleXB2').checked=true;
        document.getElementById('consoleNSW').checked=true;
        document.getElementById('consolePC').checked=false;
        document.getElementById('smokeProfile').value='full';
        applySmokeProfile(false);
        await previewSmokeTests();
        const fullExcludesViewer=document.getElementById('modalBody').textContent.includes('5 Automation Viewer checks and 1 PlayGo checks excluded') &&
            document.getElementById('modalBody').textContent.includes('57 suite checks');
        const safe=document.getElementById('modalBody').querySelectorAll('b').length===0 &&
            document.getElementById('modalBody').textContent.includes('<b>Safe smoke title</b>');
        closeModal();
        document.getElementById('smokeProfile').value='tech';
        applySmokeProfile(false);
        const configured=document.getElementById('smokeSuiteId').value==='290299' &&
            document.getElementById('excludedCases').disabled &&
            document.getElementById('smokeSuiteId').readOnly;
        const scope=document.getElementById('smokeProfileScope').textContent;
        const fifteenChecks=scope.includes('15 checks') && scope.includes('seven other checks once per platform') &&
            !scope.includes('King of the Hill');
        await createSmokeTests();
        const first=[...document.querySelectorAll('#modalFooter button')].find(b=>b.textContent==='Build Smoke Run');
        document.getElementById('clNumber').value='1371707';
        await first.onclick();
        const staleBlocked=!document.getElementById('modalOverlay').classList.contains('active');
        document.getElementById('clNumber').value='1371706';
        const events=[];
        window.trackOperation=async (type,seconds,metadata)=>events.push({type,seconds,metadata});
        await createSmokeTests();
        const previewText=document.getElementById('modalBody').textContent;
        const fourStadiums=previewText.includes('DD Play vs CPU and DD Play with Friends must be completed in CLE, LAD, MIL, and TB') &&
            previewText.includes('The other seven checks run once per platform') &&
            !previewText.includes('King of the Hill');
        const button=[...document.querySelectorAll('#modalFooter button')].find(b=>b.textContent==='Build Smoke Run');
        await button.onclick();
        await button.onclick();
        return {fullExcludesViewer,safe,configured,fifteenChecks,staleBlocked,fourStadiums,
            tracked:events.map(e=>({type:e.type,caseAssignments:e.metadata.caseAssignments,
                runs:e.metadata.createdRunCount,stadiums:e.metadata.stadiums})),
            progress:document.getElementById('smokeProgressText').textContent};
    })()`);
    assert(smokeUi.fullExcludesViewer && smokeUi.safe && smokeUi.configured && smokeUi.fifteenChecks &&
        smokeUi.staleBlocked && smokeUi.fourStadiums);
    assert.equal(smokePreviews, 3);
    assert.equal(smokeCreates, 1);
    assert.deepEqual(smokeUi.tracked,[{type:'techTestSmokeTests',caseAssignments:45,runs:3,stadiums:['CLE','LAD','MIL','TB']}]);
    ipcMain.removeHandler('run-python-script-with-data');
    const linkImports = [];
    ipcMain.handle('run-python-script-with-data', (_event, script, _args, payload) => {
        linkImports.push(script);
        let data;
        if (script === 'testrail_import.py') {
            data=payload.options.createTestPlan
                ? {plan_id:81001,suite_id:81,created_runs:[{run_ids:[82001,82002],case_count:1,
                    name:'<b>Literal run title</b>'}],total_cases:2}
                : {plan_id:null,suite_id:82,created_runs:[],total_cases:2};
        } else if (script === 'fix_list_testrail_import.py') {
            assert.equal(payload.options.createTestPlan,true);
            data={plan_id:81002,suite_id:83,run_id:82003,total_cases:2,
                url:'https://rail.invalid/testrail/index.php?/runs/view/82003&group_by=cases:section_id&group_order=asc'};
        } else if (script === 'test_design_testrail_import.py') {
            assert.equal(payload.options.createTestPlan,false);
            data={plan_id:null,suite_id:84,run_id:82004,total_cases:2};
        } else if (script === 'rmi_testrail_import.py') {
            return {success:false,output:JSON.stringify({success:false,partial:true,
                error:'Fixture partial creation',data:{plan_id:81009,suite_id:89}})};
        } else if (script === 'append_testrail_plan.py') {
            return {success:false,output:JSON.stringify({success:false,partial:true,
                error:'Fixture partial append',data:{plan_id:456306,suite_id:77,created_case_ids:[900009]}})};
        } else if (script === 'build_smoke_checks.py') {
            return {success:false,output:JSON.stringify({success:false,partial:true,
                error:'Fixture partial smoke',planId:81010,createdRuns:[{id:82010}]})};
        } else { throw new Error('Unexpected link verification script: '+script); }
        return {success:true,output:JSON.stringify({success:true,data})};
    });
    const openedLinks = [];
    ipcMain.removeHandler('open-external');
    ipcMain.handle('open-external', (_event,url) => { openedLinks.push(url);return {success:true}; });
    const testRailLinksUi = await window.webContents.executeJavaScript(`(async () => {
        closeModal();
        const copied=[];
        Object.defineProperty(navigator,'clipboard',{configurable:true,
            value:{writeText:async text=>copied.push(text)}});
        AppState.config.testrail={...AppState.config.testrail,url:'https://rail.invalid/testrail/',
            username:'fixture',password:'fixture',projectId:'250'};
        switchTab('testrail-import');
        await importCsvContentToTestRail(${JSON.stringify(rmiCsv)},{
            filename:'links.csv',options:{createTestPlan:true}});
        const csvPlan=document.querySelector('#importTestRailResults input').value.endsWith('/plans/view/81001');
        const literalTitle=document.getElementById('importTestRailResults').textContent.includes('<b>Literal run title</b>') &&
            !document.querySelector('#importTestRailResults b');
        const rows=[];
        for(const id of ['importTestRailResults','rmiTestRailResults','existingPlanTestRailResults','smokeTestRailResults']){
            const host=document.getElementById(id);
            if(host.hidden||!host.querySelector('input'))throw Error('Missing result card: '+id);
            const controls=host.querySelector('.testrail-result-actions').children;
            await controls[0].onclick();
            await controls[1].onclick();
            rows.push({id,count:host.querySelectorAll('input').length,value:host.querySelector('input').value});
        }
        await importCsvContentToTestRail(${JSON.stringify(rmiCsv)},{
            filename:'cases-only.csv',options:{createTestPlan:false}});
        const suiteOnly=document.querySelectorAll('#importTestRailResults input').length===1 &&
            document.querySelector('#importTestRailResults input').value.endsWith('/suites/view/82');
        for(const [tab,prefix,upload,plan] of [
            ['fix-list-build','fixList',uploadFixListCsvToTestRail,true],
            ['test-design','testDesign',uploadTestDesignCsvToTestRail,false]]){
            switchTab(tab);
            for(const [suffix,value] of Object.entries({TestrailUrl:'https://rail.invalid/testrail/',
                TestrailUsername:'fixture',TestrailPassword:'fixture',ProjectId:'250',OutputCsvPath:'/offline/generated.csv'})){
                document.getElementById(prefix+suffix).value=value;
            }
            document.getElementById(prefix+'CreateTestPlan').checked=plan;
            await upload();
            const host=document.getElementById(prefix+'TestRailResults');
            if(host.hidden||!host.querySelector('input'))throw Error('Missing result card: '+prefix);
            await host.querySelector('.testrail-result-actions').children[0].onclick();
            await host.querySelector('.testrail-result-actions').children[1].onclick();
            rows.push({id:host.id,count:host.querySelectorAll('input').length,value:host.querySelector('input').value});
        }
        const fixRun=[...document.querySelectorAll('#fixListTestRailResults input')].find(e=>e.value.includes('/runs/view/82003'));
        const groupedRun=fixRun.value.includes('group_by=cases:section_id');
        const safe=document.querySelectorAll('.testrail-results script,.testrail-results b').length===0;
        switchTab('rmi');
        rmiState.imported=false;
        await executeRmiImport(rmiImportPayload());
        const partial=document.getElementById('rmiTestRailResults').textContent.includes('Review partial') &&
            document.querySelector('#rmiTestRailResults input').value.endsWith('/plans/view/81009');
        await executeExistingPlanImport(existingPlanPayload(${JSON.stringify(rmiCsv)}),'partial.csv');
        const partialAppend=document.getElementById('existingPlanTestRailResults').textContent.includes('Review partial') &&
            [...document.querySelectorAll('#existingPlanTestRailResults input')].some(e=>e.value.endsWith('/cases/view/900009'));
        await executeSmokeChecks({...smokePayload(),mode:'create',previewHash:'fixture'});
        const partialSmoke=document.getElementById('smokeTestRailResults').textContent.includes('Review partial') &&
            document.querySelector('#smokeTestRailResults input').value.endsWith('/plans/view/81010');
        const host=document.getElementById('rmiTestRailResults'), prior=host.querySelector('input').value;
        renderTestRailResults(host,{success:false},'https://rail.invalid/testrail/');
        const preserved=host.querySelector('input').value===prior;
        Object.defineProperty(navigator,'clipboard',{configurable:true,
            value:{writeText:async()=>{throw Error('Fixture clipboard denied');}}});
        Object.defineProperty(document,'execCommand',{configurable:true,value:()=>false});
        await host.querySelector('.testrail-result-actions').children[0].onclick();
        const input=host.querySelector('input');
        const fallback=document.activeElement===input&&input.selectionEnd===input.value.length;
        return {csvPlan,literalTitle,suiteOnly,rows,copied,groupedRun,safe,partial,partialAppend,partialSmoke,preserved,fallback};
    })()`);
    assert(testRailLinksUi.csvPlan&&testRailLinksUi.literalTitle&&testRailLinksUi.suiteOnly&&testRailLinksUi.groupedRun&&
        testRailLinksUi.safe&&testRailLinksUi.partial&&testRailLinksUi.partialAppend&&testRailLinksUi.partialSmoke&&
        testRailLinksUi.preserved&&testRailLinksUi.fallback);
    assert.equal(testRailLinksUi.rows.length,6);
    assert.deepEqual(testRailLinksUi.rows.map(r=>r.count),[4,4,6,4,3,2]);
    assert.deepEqual(openedLinks,testRailLinksUi.copied);
    assert.equal(linkImports.length,7);
    // Reproduce the real dashboard failure using fractional, nonzero savings.
    await window.webContents.executeJavaScript(`(() => {
        switchTab('dashboard');
        syncWithServer = async () => {};
        AppState.timeSavings = { ...AppState.timeSavings,
            today:1266.307000000000016, week:1266.307000000000016, total:1266.307000000000016,
            operations:{
                jiraExport:{count:1,timeSaved:599},
                testrailPlanAppend:{count:1,timeSaved:667.307000000000016}
            } };
        updateUsageBreakdown();
        return updateTimeSavingsDisplay();
    })()`);
    const dashboardLayouts = [];
    window.webContents.setBackgroundThrottling(false);
    window.removeAllListeners('show');
    window.setMinimumSize(0, 0);
    window.showInactive();
    for (const width of [1400, 1000, 800]) {
        window.setSize(width, 900);
        const layout = await window.webContents.executeJavaScript(`(async () => {
            await new Promise(resolve => setTimeout(resolve, 50));
            const inside = (child, parent) => {
                const a=child.getBoundingClientRect(), b=parent.getBoundingClientRect();
                return a.left >= b.left-1 && a.right <= b.right+1 && a.top >= b.top-1 && a.bottom <= b.bottom+1;
            };
            return {
                width:innerWidth,
                header:document.getElementById('totalTimeSaved').textContent,
                today:document.getElementById('todayTimeSaved').textContent,
                rawTotal:AppState.timeSavings.total,
                statCount:document.querySelectorAll('.savings-stats .stat-item').length,
                statsInsideCard:[...document.querySelectorAll('.savings-stats .stat-item')]
                    .every(item=>inside(item,document.querySelector('.time-savings-card'))),
                valuesInsideTiles:[...document.querySelectorAll('.savings-stats .stat-value')]
                    .every(value=>inside(value,value.closest('.stat-item'))),
                usageInsideCard:[...document.querySelectorAll('#usageBreakdown .breakdown-item')]
                    .every(item=>inside(item,document.querySelector('.usage-breakdown'))),
                usageText:[...document.querySelectorAll('#usageBreakdown .breakdown-value')].map(el=>el.textContent),
                horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1,
                boundaryTimes:[formatTime(59.999),formatTime(3599.999),formatTime(-1),formatTime(Infinity)]
            };
        })()`);
        assert.equal(layout.header, '21m 6s');
        assert.equal(layout.today, '21m 6s');
        assert.equal(layout.rawTotal, 1266.307000000000016);
        assert.equal(layout.statCount, 4);
        assert(layout.statsInsideCard && layout.valuesInsideTiles && layout.usageInsideCard);
        assert.equal(layout.horizontalOverflow, false);
        assert.deepEqual(layout.usageText, ['1 use → 9m 59s', '1 use → 11m 7s']);
        assert.deepEqual(layout.boundaryTimes, ['1m', '1h', '0s', '0s']);
        dashboardLayouts.push(layout);
        const image = await window.webContents.capturePage();
        fs.mkdirSync(path.dirname(resultPath), {recursive:true});
        fs.writeFileSync(resultPath.replace(/\.json$/, '')+`-dashboard-${width}.png`, image.toPNG());
    }
    fs.mkdirSync(path.dirname(resultPath), { recursive: true });
    const result = {
        ...actual, packagedPromptPreview: true,
        requiredJiraFieldsVisible: true,
        rmiWorkflowVerified: true, rmiUi,
        existingPlanWorkflowVerified: true, appendUi,
        smokeWorkflowVerified: true, smokeUi,
        testRailCreationLinksVerified:true,testRailLinksUi,
        dashboardLayouts,
        externalRequestsBlocked: [...new Set(requests)],
        liveWrites: false, errors,
        version: JSON.parse(fs.readFileSync(path.join(resources, 'test-run-version.json'))).runtimeVersion
    };
    fs.writeFileSync(resultPath, JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result));
    app.quit();
}).catch(error => { console.error(error); app.exit(1); });
setTimeout(() => { console.error('Mac verification timed out'); app.exit(1); }, 30000).unref();

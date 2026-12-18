'use strict';
const rmiState = { csvContent: '', rows: [], busy: false, imported: false };
let rmiInitialized = false;
const rmiInput = id => document.getElementById(id)?.value.trim() || '';
const rmiText = (id, text) => { document.getElementById(id).textContent = text; };
const rmiEscape = text => String(text).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function trackRmi(type, seconds, metadata) {
    try { await window.trackOperation?.(type, seconds, metadata); }
    catch { console.warn('RMI time tracking could not be saved.'); }
}

function initializeRmiTab() {
    if (!rmiInitialized) {
        const config = AppState.config.rmi || {};
        document.getElementById('rmiOutputDirectory').value = config.outputDirectory || '';
        document.getElementById('rmiProjectId').value = config.projectId || AppState.config.testrail?.projectId || '';
        document.getElementById('rmiSuiteId').value = config.suiteId || '';
        document.getElementById('rmiRunName').value = config.runName || '';
        for (const id of ['rmiOutputDirectory', 'rmiProjectId', 'rmiSuiteId', 'rmiRunName']) {
            document.getElementById(id).addEventListener('change', saveRmiConfig);
        }
        rmiInitialized = true;
    }
    rmiText('rmiConnection', `Saved TestRail connection: ${AppState.config.testrail?.url || 'Configure in TestRail Settings'}`);
    syncRmiButtons();
}

async function saveRmiConfig() {
    AppState.config.rmi = { outputDirectory: rmiInput('rmiOutputDirectory'),
        projectId: rmiInput('rmiProjectId'), suiteId: rmiInput('rmiSuiteId'), runName: rmiInput('rmiRunName') };
    await window.electronAPI.saveConfig('userConfig', AppState.config);
}

function syncRmiButtons() {
    for (const id of ['rmiBrowseDirectory', 'rmiExportButton', 'rmiUploadButton']) {
        document.getElementById(id).disabled = rmiState.busy;
    }
    document.getElementById('rmiImportButton').disabled = rmiState.busy || rmiState.imported ||
        !rmiState.rows.some(row => row.run);
}

async function selectRmiDirectory() {
    const directory = await window.electronAPI.selectDirectory();
    if (directory) {
        document.getElementById('rmiOutputDirectory').value = directory;
        await saveRmiConfig();
    }
}

function rmiScriptResult(result) {
    const parsed = parseTestRailScriptResult(result.output);
    if (!parsed?.success) {
        const error = new Error(parsed?.error || result.error || 'The RMI operation did not return a verified result.');
        error.partial = parsed?.partial;
        error.data = parsed?.data || {};
        throw error;
    }
    return parsed;
}

function showRmiPreview(rows) {
    const target = document.getElementById('rmiPreview');
    target.replaceChildren();
    const table = document.createElement('table');
    table.className = 'preview-table';
    table.style.width = '100%';
    const header = table.createTHead().insertRow();
    for (const label of ['Bug', 'Summary', 'Affected platforms', 'Single run', 'Notes']) {
        const cell = document.createElement('th');
        cell.textContent = label;
        header.appendChild(cell);
    }
    const body = table.createTBody();
    for (const bug of rows) {
        const row = body.insertRow();
        for (const value of [bug.key, bug.summary, bug.platforms, bug.run || 'Skipped: ' + bug.skipReason]) {
            const cell = row.insertCell();
            cell.textContent = value;
            cell.style.verticalAlign = 'top';
        }
        const details = document.createElement('details'), summary = document.createElement('summary');
        summary.textContent = 'View Notes / Jira comments';
        const notes = document.createElement('pre');
        notes.textContent = bug.notes;
        notes.style.cssText = 'white-space:pre-wrap;max-height:240px;overflow:auto;min-width:220px';
        details.append(summary, notes);
        row.insertCell().appendChild(details);
    }
    target.appendChild(table);
    const eligible = rows.filter(row => row.run);
    rmiText('rmiCounts', `${rows.length} unique bugs; ${eligible.length} eligible cases; ${new Set(eligible.map(row => row.run)).size} runs; ${rows.length - eligible.length} skipped. Each eligible bug is assigned once.`);
}

async function prepareRmi(mode, filePath = '') {
    if (rmiState.busy) return;
    rmiState.busy = true;
    rmiState.csvContent = '';
    rmiState.rows = [];
    rmiState.imported = false;
    document.getElementById('rmiPreview').replaceChildren();
    rmiText('rmiCounts', 'Reading Jira fields and comments…');
    syncRmiButtons();
    const started = Date.now();
    try {
        await saveRmiConfig();
        rmiText('rmiStatus', 'Preparing the RMI CSV and reading all visible Jira comments…');
        const payload = { mode, jiraConfig: AppState.config.jira || {}, outputDirectory: rmiInput('rmiOutputDirectory') };
        if (mode === 'upload') {
            const file = await window.electronAPI.readTextFile(filePath);
            if (!file?.success) throw new Error(file?.error || 'Could not read the RMI CSV.');
            payload.csvContent = file.content;
        }
        const response = rmiScriptResult(await window.electronAPI.runPythonScriptWithData('rmi_export.py', [], payload));
        rmiState.csvContent = response.csvContent;
        rmiState.rows = response.rows;
        showRmiPreview(response.rows);
        rmiText('rmiSource', response.filePath || filePath);
        rmiText('rmiStatus', 'Ready to review and import. No TestRail content has been created.');
        const actual = Math.round((Date.now() - started) / 1000);
        const manual = mode === 'export' ? 26 * 60 : 120 + response.totalBugs * 30;
        await trackRmi(mode === 'export' ? 'rmiExport' : 'rmiCsvPrepare',
            Math.max(0, manual - actual), { totalBugs: response.totalBugs, actualSeconds: actual,
                manualEstimateSeconds: manual, uniqueBugCount: response.totalBugs });
    } catch (error) {
        rmiText('rmiStatus', error.message);
        showToast('error', 'RMI Preparation Failed', error.message);
    } finally {
        rmiState.busy = false;
        syncRmiButtons();
    }
}

function exportRmiBugs() { return prepareRmi('export'); }

async function uploadRmiCsv() {
    if (rmiState.busy) return;
    const selected = await window.electronAPI.selectFile({ filters: [{ name: 'RMI CSV', extensions: ['csv'] }] });
    if (selected) await prepareRmi('upload', selected);
}

function rmiImportPayload() {
    return { csvContent: rmiState.csvContent, testrailConfig: {
        ...AppState.config.testrail, projectId: rmiInput('rmiProjectId'), suiteId: rmiInput('rmiSuiteId')
    }, platformMappings: AppState.config.platformMappings || {}, runName: rmiInput('rmiRunName') };
}

function confirmRmiImport() {
    if (document.getElementById('rmiImportButton').disabled) return;
    const payload = rmiImportPayload();
    const count = rmiState.rows.filter(row => row.run).length;
    showModal('Import RMI Bugs to TestRail',
        `<p>Create ${count} cases with Jira comments in Notes. Each bug appears in one run.</p>` +
        `<p>Project: ${rmiEscape(payload.testrailConfig.projectId)}. Suite: ${rmiEscape(payload.testrailConfig.suiteId || 'Create new RMI suite')}.</p>` +
        `<p>Connection: ${rmiEscape(payload.testrailConfig.url || 'Configure TestRail first')}.</p>`,
        [{ text: 'Cancel', type: 'secondary', onclick: closeModal },
            { text: 'Import to TestRail', type: 'primary', onclick: () => { closeModal(); return executeRmiImport(payload); } }]);
}

async function executeRmiImport(payload) {
    if (rmiState.busy || rmiState.imported) return;
    if (JSON.stringify(payload) !== JSON.stringify(rmiImportPayload())) {
        rmiText('rmiStatus', 'The CSV or destination changed. Review the preview and confirm again.');
        return;
    }
    rmiState.busy = true;
    syncRmiButtons();
    const started = Date.now();
    try {
        await saveRmiConfig();
        rmiText('rmiStatus', 'Creating one RMI case and one run entry per eligible bug…');
        const result = rmiScriptResult(await window.electronAPI.runPythonScriptWithData('rmi_testrail_import.py', [], payload));
        rmiState.imported = true;
        const data = result.data;
        rmiText('rmiStatus', `Imported ${data.total_cases} bugs into ${data.run_count} runs. ${data.skipped_bugs} bugs skipped.`);
        renderTestRailResults('rmiTestRailResults', result, payload.testrailConfig.url);
        const actual = Math.round((Date.now() - started) / 1000);
        const metadata = buildTestRailImportTrackingMetadata(result, 'RMI CSV', actual);
        const estimate = buildTestRailImportRoiEstimate(metadata);
        await trackRmi('rmiTestrailImport', Math.max(0, estimate.manualSeconds - actual),
            { ...metadata, roiEstimate: estimate, manualEstimateSeconds: estimate.manualSeconds });
        showToast('success', 'RMI Import Complete', `${data.total_cases} bugs imported once each.`);
    } catch (error) {
        if (error.partial) rmiState.imported = true;
        if (error.partial) renderTestRailResults('rmiTestRailResults', error.data, payload.testrailConfig.url, {partial:true});
        rmiText('rmiStatus', error.message);
        showToast('error', 'RMI Import Failed', error.message);
    } finally {
        rmiState.busy = false;
        syncRmiButtons();
    }
}

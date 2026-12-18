'use strict';
const planAppendState = { busy: false };
const planAppendEscape = value => String(value ?? '').replace(/[&<>"']/g,
    character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const planAppendStatus = text => { document.getElementById('existingPlanStatus').textContent = text; };

function initializeExistingPlanImport() {
    const input = document.getElementById('existingPlanUrl');
    if (input.dataset.initialized) return;
    input.dataset.initialized = 'true';
    input.value = AppState.config.testrailPlanAppend?.planUrl || '';
    input.addEventListener('change', async () => {
        AppState.config.testrailPlanAppend = { planUrl: input.value.trim() };
        try {
            if (await window.electronAPI.saveConfig('userConfig', AppState.config) === false) {
                throw new Error('The plan link could not be saved. Check free disk space and try again.');
            }
        } catch (error) {
            showToast('error', 'Save Failed', error.message);
        }
    });
}

function existingPlanPayload(csvContent) {
    return {
        testrailConfig: { ...(AppState.config.testrail || {}) },
        platformMappings: { ...(AppState.config.platformMappings || {}) },
        planUrl: document.getElementById('existingPlanUrl').value.trim(),
        runName: document.getElementById('testRunName').value.trim(),
        options: Object.fromEntries(['groupByPlatform', 'ps5RunsOnly', 'nswRunsOnly',
            'xboxNswFallbackRuns', 'excludeXboxRuns', 'excludeNswRuns', 'excludePs5Runs']
            .map(id => [id, Boolean(document.getElementById(id)?.checked)])),
        csvContent
    };
}

async function runExistingPlanHelper(payload) {
    const result = await window.electronAPI.runPythonScriptWithData('append_testrail_plan.py', [], payload);
    const parsed = parseTestRailScriptResult(result.output);
    if (!parsed?.success) {
        const error = new Error(parsed?.error || result.error || 'The existing plan could not be verified.');
        error.partial = Boolean(parsed?.partial);
        error.data = parsed?.data || {};
        throw error;
    }
    return parsed;
}

async function previewExistingPlanImport() {
    if (planAppendState.busy) return;
    if (!AppState.selectedFile) {
        showToast('warning', 'Select a CSV', 'Select the new bug CSV above before adding to an existing plan.');
        return;
    }
    const selectedFile = AppState.selectedFile;
    planAppendState.busy = true;
    try {
        showLoading('Reviewing the existing TestRail plan…');
        planAppendStatus('Reading the plan, existing suite cases, and active run memberships…');
        const csvContent = await readFileAsText(selectedFile);
        const payload = existingPlanPayload(csvContent);
        const review = await runExistingPlanHelper({ ...payload, mode: 'preview' });
        const counts = review.counts;
        planAppendStatus(`${counts.bugsToAdd} bugs to add; ${counts.newCases} new cases; ${counts.reusedCases} existing cases reused; ${counts.alreadyInPlan} already in the plan; ${counts.skipped} skipped.`);
        const actions = {
            'create-case': 'Create case and add to plan',
            'reuse-case': 'Reuse case and add to plan',
            'already-in-plan': 'Already in active plan',
            skipped: 'Skip'
        };
        const table = '<div style="max-height: 340px; overflow: auto;"><table class="ps-table"><thead><tr>' +
            '<th>Bug</th><th>Summary</th><th>Class</th><th>Platform Runs</th><th>Suite Section</th><th>Action</th></tr></thead><tbody>' +
            review.rows.map(row => `<tr><td>${planAppendEscape(row.key)}</td><td>${planAppendEscape(row.summary)}</td>` +
                `<td>${planAppendEscape(row.class)}</td>` +
                `<td>${(row.runs || []).map(run => planAppendEscape(
                    run.action === 'update' ? `Add to ${run.name}` : `New ${run.platform} Class ${row.class} run`)).join('<br>')}` +
                (row.existingPlatforms?.length ? `<br>Already present: ${planAppendEscape(row.existingPlatforms.join(', '))}` : '') +
                `</td><td>${planAppendEscape(row.section)}</td><td>${planAppendEscape(actions[row.action])}` +
                (row.reason ? `<br>${planAppendEscape(row.reason)}` : '') + '</td></tr>').join('') +
            '</tbody></table></div>';
        let started = false;
        showModal('Add CSV Bugs to Existing Plan',
            `<p><strong>${planAppendEscape(review.planName)}</strong> (Plan ${review.planId})</p>` +
            `<p>Suite: ${planAppendEscape(review.suiteName)} (${review.suiteId}).</p>` +
            `<p>Add ${counts.bugsToAdd} bugs to ${counts.updatedRuns} existing runs and ${counts.newRuns} new runs inside this active plan. ` +
            `Create ${counts.newCases} cases and reuse ${counts.reusedCases} existing cases.</p>` +
            `<p>${counts.caseAssignments} new run memberships. The platform grouping, filters, and exclusions below apply. ` +
            'Class A keeps Xbox variants separate; Class B combines them when eligible; Class C uses one run unless filtered. ' +
            'Existing tests and results are preserved, and only missing memberships are added.</p>' +
            table, [
                { text: 'Cancel', type: 'secondary', onclick: closeModal },
                ...(counts.bugsToAdd ? [{ text: 'Add to Existing Plan', type: 'primary', onclick: async () => {
                    if (started || planAppendState.busy) return;
                    if (AppState.selectedFile !== selectedFile ||
                        JSON.stringify(existingPlanPayload(csvContent)) !== JSON.stringify(payload)) {
                        closeModal();
                        showToast('warning', 'Preview Again', 'The CSV or destination changed. Review the plan again.');
                        return;
                    }
                    started = true;
                    closeModal();
                    await executeExistingPlanImport({ ...payload, mode: 'append', previewHash: review.previewHash },
                        selectedFile.name);
                } }] : [])
            ]);
    } catch (error) {
        planAppendStatus(error.message);
        showToast('error', 'Plan Review Failed', error.message);
    } finally {
        hideLoading();
        planAppendState.busy = false;
    }
}

async function executeExistingPlanImport(payload, filename) {
    if (planAppendState.busy) return;
    planAppendState.busy = true;
    const start = Date.now();
    try {
        showLoading('Adding CSV bugs to the existing TestRail plan…');
        const result = await runExistingPlanHelper(payload);
        const data = result.data;
        renderTestRailResults('existingPlanTestRailResults', result, payload.testrailConfig.url,
            {heading:'Existing plan — TestRail links'});
        const elapsed = Math.max(0, (Date.now() - start) / 1000);
        const metadata = buildTestRailImportTrackingMetadata(result, filename, elapsed, payload.options);
        metadata.addedBugs = data.bugs_added;
        metadata.reusedCases = data.reused_cases;
        metadata.alreadyInPlan = data.already_in_plan;
        metadata.skippedBugs = data.skipped_bugs;
        metadata.caseAssignments = data.case_assignments;
        metadata.updatedRuns = data.updated_run_count;
        if (data.bugs_added) {
            const estimate = buildTestRailImportRoiEstimate(metadata);
            metadata.roiEstimate = estimate;
            metadata.manualEstimateSeconds = estimate.manualSeconds;
            try {
                await window.trackOperation?.('testrailPlanAppend', Math.max(0, estimate.manualSeconds - elapsed), metadata);
            } catch (_) { console.warn('Existing-plan time tracking could not be saved.'); }
        }
        planAppendStatus(`Added ${data.bugs_added} bugs to Plan ${data.plan_id}: ${data.total_cases} new cases, ` +
            `${data.reused_cases} reused cases, ${data.updated_run_count} existing runs updated, ${data.run_count} new runs. ` +
            `${data.case_assignments} new run memberships. ` +
            `${data.already_in_plan} already present; ${data.skipped_bugs} skipped.`);
        showToast('success', 'Existing Plan Updated', `${data.bugs_added} bugs added and verified in Plan ${data.plan_id}.`);
    } catch (error) {
        if (error.partial) renderTestRailResults('existingPlanTestRailResults', error.data,
            payload.testrailConfig.url, {partial:true});
        const suffix = error.partial ? ` Created case IDs: ${(error.data.created_case_ids || []).join(', ') || 'none confirmed'}.` : '';
        planAppendStatus(error.message + suffix);
        showToast('error', error.partial ? 'Review Partial Import' : 'Plan Import Failed', error.message);
    } finally {
        hideLoading();
        planAppendState.busy = false;
    }
}

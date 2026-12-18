(function () {
  'use strict';
  const config = Object.assign({ appId: 'unknown-app', appName: 'QA App', appVersion: '', endpoint: '', token: '', allowSessionAuth: false, contextProvider: null }, window.BOB_SUPPORT_CONFIG || {});
  const storageKey = `bob-support-${config.appId}`;
  const saved = (() => { try { return JSON.parse(localStorage.getItem(storageKey) || '{}'); } catch (_) { return {}; } })();
  config.endpoint = config.endpoint || saved.endpoint || 'https://d2g6ecyqtt65xu.cloudfront.net/bob/assist';
  config.token = config.token || saved.token || '';
  let lastPayload = null; let setupPreview = null; const conversationHistory = [];

  const style = document.createElement('style');
  style.textContent = `.bob-fab{position:fixed;right:22px;bottom:22px;z-index:99990;background:#17365d;color:#fff;border:0;border-radius:999px;padding:12px 18px;font:600 14px Segoe UI,sans-serif;box-shadow:0 5px 20px #0004;cursor:pointer}.bob-modal{position:fixed;inset:0;z-index:99999;background:#0009;display:none;align-items:center;justify-content:center;padding:20px}.bob-modal.open{display:flex}.bob-card{box-sizing:border-box;width:min(860px,100%);max-height:92vh;overflow:auto;background:#fff;color:#172033;border-radius:14px;padding:22px;font:14px Segoe UI,sans-serif}.bob-card h2,.bob-card h3{color:#17365d}.bob-card h2{margin:0 0 5px}.bob-card h3{margin:18px 0 6px}.bob-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.bob-card label{display:block;font-weight:600;margin-top:12px}.bob-card input,.bob-card textarea,.bob-card select{box-sizing:border-box;width:100%;padding:9px;border:1px solid #aab5c4;border-radius:6px;font:inherit}.bob-card textarea{min-height:82px;resize:vertical}.bob-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}.bob-actions button{border:0;border-radius:6px;padding:9px 14px;cursor:pointer}.bob-primary{background:#17365d;color:#fff}.bob-result{margin-top:14px;padding:14px;background:#eef3f9;border-radius:8px}.bob-result p{margin:5px 0}.bob-result ol,.bob-result ul{margin:6px 0;padding-left:24px}.bob-result section{padding:10px 0;border-bottom:1px solid #ccd7e5}.bob-result section:last-child{border-bottom:0}.bob-result code{display:block;white-space:pre-wrap;overflow-wrap:anywhere;background:#172033;color:#f5f7fa;padding:10px;border-radius:6px;margin:6px 0}.bob-badge{display:inline-block;padding:3px 8px;border-radius:10px;background:#dce8f7;font-weight:700}.bob-note{color:#58677a;font-size:12px}.bob-hidden{display:none}@media(max-width:650px){.bob-grid{grid-template-columns:1fr}}`;
  document.head.appendChild(style);

  const modal = document.createElement('div');
  modal.className = 'bob-modal';
  modal.innerHTML = `<div class="bob-card" role="dialog" aria-modal="true" aria-labelledby="bobTitle">
    <h2 id="bobTitle">Ask BOB</h2><p>Get troubleshooting help or a guided setup plan. BOB records successful assistance and time saved for the maintenance ROI dashboard.</p>
    <label for="bobMode">What do you need?</label><select id="bobMode"><option value="troubleshoot">Fix a problem</option><option value="insights">Ask about data or insights</option><option value="setup">Set up a title or workflow</option><option value="jql">JQL help</option></select>
    <div id="bobTroubleshoot"><div class="bob-grid"><div><label>What were you trying to do?</label><textarea id="bobDescription"></textarea></div><div><label>Exact error or log</label><textarea id="bobLog" placeholder="Paste the error and nearby log lines. Remove passwords and tokens."></textarea></div></div><div class="bob-grid"><div><label>Steps to reproduce</label><textarea id="bobSteps"></textarea></div><div><label>Expected vs. actual behavior</label><textarea id="bobBehavior"></textarea></div></div></div>
    <div id="bobSetup" class="bob-hidden"><div class="bob-grid"><div><label>Title or team name</label><input id="bobTitleName"><label>App tab or workflow</label><select id="bobWorkflow"></select><label>Other workflow or expected output</label><input id="bobWorkflowOther" placeholder="Describe it if it is not listed"><label>Jira URL</label><input id="bobJiraUrl" placeholder="https://company.atlassian.net"><label>Jira project key</label><input id="bobJiraKey" placeholder="Example: GAME"><label>Issue types</label><input id="bobIssueTypes" placeholder="Bug, Task, Test"><label>Current JQL</label><textarea id="bobCurrentJql" placeholder="Paste the query you want to adjust"></textarea></div><div><label>Custom fields and known values</label><textarea id="bobCustomFields" placeholder="Field names are enough; BOB will explain how to find IDs and valid values."></textarea><label>Time window or date rule</label><input id="bobTimeRule" placeholder="Example: updated in the last 14 days"><label>Location, environment, or other filter</label><input id="bobLocationRule" placeholder="Provide the field name and desired value if known"><label>TestRail URL / project ID</label><input id="bobTestRailUrl"><input id="bobTestRailId"><label>Report, workflow, and JQL goal</label><textarea id="bobReportNeeds"></textarea></div></div></div>
    <details id="bobConnection"><summary>Connection settings</summary><label>BOB endpoint</label><input id="bobEndpoint"><label>Application token</label><input id="bobToken" type="password" autocomplete="off"><p class="bob-note">Browser-only fallback. Desktop applications retrieve their existing protected credentials automatically.</p></details>
    <div id="bobResult" aria-live="polite"></div><div class="bob-actions"><button id="bobClose">Close</button><button id="bobTestWorkflow">Test actual workflow</button><button id="bobPreviewSetup" class="bob-hidden">Preview setup script</button><button id="bobApplySetup" class="bob-hidden bob-primary">Approve and apply</button><button class="bob-primary" id="bobSend">Ask BOB</button></div></div>`;
  document.body.appendChild(modal);
  const launcher = document.createElement('button'); launcher.className = 'bob-fab'; launcher.textContent = 'Ask BOB'; document.body.appendChild(launcher);
  const $ = (id) => modal.querySelector(`#${id}`);
  $('bobEndpoint').value = config.endpoint; $('bobToken').value = config.token;
  const workflowOptions = (() => {
    if (/headcount/i.test(config.appId)) return ['Coverage dashboard', 'Staffing and role view', 'Days-under tracking', 'AI data review', 'Custom notification', 'Other'];
    if (/testrun|automation-suite/i.test(config.appId)) return ['Test run templates', 'Jira export', 'Fix list build', 'TestRail run setup', 'Execution or exclusion workflow', 'Other'];
    return ['Full Cycle report', 'Daily Dashboard', 'Head-to-Head report', 'Live Issue report', 'Priority Bug List', 'Review or email workflow', 'Other'];
  })();
  workflowOptions.forEach((value) => { const option = document.createElement('option'); option.value = value; option.textContent = value; $('bobWorkflow').appendChild(option); });
  const desktopHost = Boolean(window.electronAPI || window.headcountAPI);
  if (desktopHost || config.allowSessionAuth) $('bobConnection').classList.add('bob-hidden');
  launcher.onclick = () => modal.classList.add('open');
  setTimeout(checkForPatchNotice, 1500);
  $('bobClose').onclick = () => modal.classList.remove('open');
  $('bobMode').onchange = () => { const setup = ['setup', 'jql'].includes($('bobMode').value); $('bobSetup').classList.toggle('bob-hidden', !setup); $('bobTroubleshoot').classList.toggle('bob-hidden', setup); $('bobPreviewSetup').classList.toggle('bob-hidden', !setup || !$('bobMode').value.includes('setup')); $('bobApplySetup').classList.add('bob-hidden'); setupPreview = null; };

  function setupPayload() {
    return { titleName: $('bobTitleName').value, appWorkflow: $('bobWorkflow').value, workflowOutcome: $('bobWorkflowOther').value,
      jiraBaseUrl: $('bobJiraUrl').value, jiraProjectKey: $('bobJiraKey').value, jiraIssueTypes: $('bobIssueTypes').value,
      jiraCustomFields: $('bobCustomFields').value, currentJql: $('bobCurrentJql').value, timeRule: $('bobTimeRule').value,
      locationRule: $('bobLocationRule').value, testRailBaseUrl: $('bobTestRailUrl').value,
      testRailProjectId: $('bobTestRailId').value, reportNeeds: $('bobReportNeeds').value };
  }
  $('bobPreviewSetup').onclick = async () => {
    const root = $('bobResult'); const preview = window.bobAPI?.setupPreview;
    if (!preview) { showMessage(root, 'Install the latest BOB patch to use guarded setup execution.'); return; }
    try {
      setupPreview = await preview(setupPayload()); root.className = 'bob-result'; root.replaceChildren();
      addSection(root, 'Setup target', `${setupPreview.profile}: ${setupPreview.configPath}`);
      addSection(root, 'Fields to change', setupPreview.fields); addSection(root, 'Generated Python setup record', setupPreview.script);
      addSection(root, 'Safety check', setupPreview.warning); $('bobApplySetup').classList.remove('bob-hidden');
    } catch (error) { showMessage(root, `Setup preview failed: ${error.message}`); }
  };
  $('bobApplySetup').onclick = async () => {
    const root = $('bobResult'); if (!setupPreview) return; const button = $('bobApplySetup'); button.disabled = true;
    try {
      const result = await window.bobAPI.setupApply({ ...setupPreview, confirmed: true }); root.className = 'bob-result'; root.replaceChildren();
      addSection(root, 'Setup complete', result.message); addSection(root, 'Backup', result.backupPath || 'New configuration; no previous file existed.');
      addSection(root, 'Verification', `Verified configuration hash: ${result.afterHash}`); button.classList.add('bob-hidden'); setupPreview = null;
    } catch (error) { showMessage(root, `Setup was not applied: ${error.message}`); } finally { button.disabled = false; }
  };

  $('bobTestWorkflow').onclick = async () => {
    const root = $('bobResult'); const button = $('bobTestWorkflow');
    const description = `${$('bobDescription').value} ${$('bobBehavior').value}`.toLowerCase();
    const inferred = /head.?to.?head|h2h/.test(description) ? 'Head-to-Head report' : $('bobWorkflow').value;
    if (typeof window.bobRunWorkflowTest !== 'function') { showMessage(root, 'This app version does not expose a deterministic BOB workflow runner. No dashboard event was recorded.'); return; }
    button.disabled = true; showMessage(root, `Running the actual ${inferred} workflow in test-only mode...`);
    window.BOB_WORKFLOW_TEST_MODE = true;
    try {
      const suppliedUrl = [$('bobDescription').value, $('bobLog').value, $('bobSteps').value, $('bobBehavior').value].join('\n').match(/https?:\/\/[^\s]+/i)?.[0];
      const trackerInput = document.getElementById('h2hConfluenceUrl');
      if (suppliedUrl && trackerInput && /head-to-head|h2h/i.test(inferred)) trackerInput.value = suppliedUrl;
      const test = await window.bobRunWorkflowTest(inferred);
      root.className = 'bob-result'; root.replaceChildren();
      const badge = document.createElement('span'); badge.className = 'bob-badge'; badge.textContent = String(test?.status || 'inconclusive'); root.appendChild(badge);
      addSection(root, 'Workflow verification', test?.reason || 'The workflow returned no diagnostic result.');
      addSection(root, 'Dashboard impact', 'Test only. No ROI/time-savings event was submitted; minutes saved is null.');
      if (String(test?.status || 'inconclusive') !== 'passed') addWorkflowFollowUp(root, inferred, test?.reason);
    } catch (error) { showMessage(root, `Workflow test failed: ${error.message}. No dashboard event was recorded.`); }
    finally { window.BOB_WORKFLOW_TEST_MODE = false; button.disabled = false; }
  };

  $('bobSend').onclick = async () => {
    const result = $('bobResult'); const send = $('bobSend'); const endpoint = $('bobEndpoint').value.trim(); const token = $('bobToken').value.trim();
    const nativeAssist = window.bobAPI?.assist || window.electronAPI?.bobAssist || window.headcountAPI?.bobAssist;
    if (desktopHost && !nativeAssist) { showMessage(result, 'BOB needs the latest application patch before it can connect automatically. Run the normal patch check, restart the app, and try again.'); return; }
    if (!nativeAssist && (!endpoint || (!token && !config.allowSessionAuth))) { showMessage(result, 'Enter the BOB endpoint and application token.'); return; }
    localStorage.setItem(storageKey, JSON.stringify({ endpoint, token })); send.disabled = true; showMessage(result, 'BOB is reviewing the information...');
    const behavior = $('bobBehavior').value;
    const selectedMode = $('bobMode').value;
    const payload = { appId: config.appId, appName: config.appName, appVersion: config.appVersion, requestType: selectedMode === 'jql' ? 'setup' : selectedMode, supportMode: selectedMode,
      userDescription: $('bobDescription').value, errorLog: $('bobLog').value, stepsToReproduce: $('bobSteps').value,
      expectedBehavior: behavior, actualBehavior: behavior, titleName: $('bobTitleName').value, jiraBaseUrl: $('bobJiraUrl').value,
      jiraProjectKey: $('bobJiraKey').value, jiraIssueTypes: $('bobIssueTypes').value, jiraCustomFields: $('bobCustomFields').value,
      appWorkflow: $('bobWorkflow').value, workflowOutcome: $('bobWorkflowOther').value,
      currentJql: $('bobCurrentJql').value, timeRule: $('bobTimeRule').value, locationRule: $('bobLocationRule').value,
      testRailBaseUrl: $('bobTestRailUrl').value, testRailProjectId: $('bobTestRailId').value, reportNeeds: $('bobReportNeeds').value,
      appContext: typeof config.contextProvider === 'function' ? config.contextProvider() : config.contextProvider,
      conversationHistory: conversationHistory.slice(-8) };
    lastPayload = payload;
    try {
      let data;
      if (nativeAssist) data = await nativeAssist(payload);
      else {
        const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', ...(token ? { 'x-api-key': token } : {}) }, body: JSON.stringify(payload) });
        data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
      }
      conversationHistory.push({ role: 'user', text: payload.userDescription || payload.reportNeeds || payload.currentJql || 'Setup request' },
        { role: 'assistant', text: `${data.summary || ''}\n${(data.userGuidance || []).join('\n')}` });
      renderResult(result, data);
    } catch (error) { showMessage(result, `BOB could not finish: ${error.message}`); } finally { send.disabled = false; }
  };

  function showMessage(root, message) { root.className = 'bob-result'; root.replaceChildren(document.createTextNode(message)); }
  async function checkForPatchNotice() {
    if (!window.bobAPI?.patchStatus) return;
    try {
      const status = await window.bobAPI.patchStatus(); if (!status?.updateAvailable) return;
      const notice = document.createElement('div'); notice.className = 'bob-result'; notice.style.cssText = 'position:fixed;right:22px;bottom:76px;z-index:99989;width:min(380px,calc(100% - 44px));box-shadow:0 5px 20px #0004';
      const title = document.createElement('strong'); title.textContent = `Update available${status.latestVersion ? `: ${status.latestVersion}` : ''}`; notice.appendChild(title);
      const detail = document.createElement('p'); detail.textContent = status.purpose || `${status.missingCount} verified application update(s) are available.`; notice.appendChild(detail);
      const actions = document.createElement('div'); actions.className = 'bob-actions'; const later = document.createElement('button'); later.textContent = 'Later'; later.onclick = () => notice.remove();
      const install = document.createElement('button'); install.className = 'bob-primary'; install.textContent = 'Install update'; install.onclick = async () => { install.disabled = true; install.textContent = 'Installing...'; try { const run = window.electronAPI?.checkAndInstallPatches || window.headcountAPI?.checkAndInstallPatches; if (!run) throw new Error('Open the app Patch check to install.'); await run(); detail.textContent = 'Update installed. Restart the app to finish.'; install.remove(); } catch (error) { detail.textContent = `Update could not install: ${error.message}`; install.disabled = false; install.textContent = 'Try again'; } };
      actions.append(later, install); notice.appendChild(actions); document.body.appendChild(notice);
    } catch (_) { /* Launch must not fail when the update service is unavailable. */ }
  }
  function addSection(root, title, values, ordered) {
    if (!values || (Array.isArray(values) && !values.length)) return;
    const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = title; section.appendChild(heading);
    if (Array.isArray(values)) { const list = document.createElement(ordered ? 'ol' : 'ul'); values.forEach((value) => { const item = document.createElement('li'); item.textContent = String(value); list.appendChild(item); }); section.appendChild(list); }
    else { const paragraph = document.createElement('p'); paragraph.textContent = String(values); section.appendChild(paragraph); }
    root.appendChild(section);
  }
  function renderObject(root, title, object) {
    if (!object || typeof object !== 'object' || !Object.keys(object).length) return;
    const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = title; section.appendChild(heading);
    Object.entries(object).forEach(([key, value]) => { if (value == null || value === '' || (Array.isArray(value) && !value.length)) return; const sub = document.createElement('p'); const strong = document.createElement('strong'); strong.textContent = `${key.replace(/([A-Z])/g, ' $1')}: `; sub.appendChild(strong); sub.appendChild(document.createTextNode(Array.isArray(value) ? value.join('; ') : typeof value === 'object' ? JSON.stringify(value) : String(value))); section.appendChild(sub); }); root.appendChild(section);
  }
  function renderResult(root, data) {
    root.className = 'bob-result'; root.replaceChildren();
    const badge = document.createElement('span'); badge.className = 'bob-badge'; badge.textContent = String(data.classification || 'uncertain').replace(/_/g, ' '); root.appendChild(badge);
    root.appendChild(document.createTextNode(` ${Math.round(Number(data.confidence || 0) * 100)}% confidence`));
    addSection(root, 'Summary', data.summary); addSection(root, 'What BOB found', data.evidence, false); addSection(root, 'What to do', data.userGuidance, true);
    renderObject(root, 'Configuration plan', data.configurationPlan); renderObject(root, 'Recommended patch plan', data.patchPlan);
    if (Array.isArray(data.jqlSuggestions) && data.jqlSuggestions.length) { const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = 'Suggested JQL'; section.appendChild(heading); data.jqlSuggestions.forEach((row) => { const label = document.createElement('p'); const strong = document.createElement('strong'); strong.textContent = row.label || 'Query'; label.appendChild(strong); section.appendChild(label); const code = document.createElement('code'); code.textContent = row.query || ''; section.appendChild(code); if (row.explanation) { const note = document.createElement('p'); note.textContent = row.explanation; section.appendChild(note); } if (row.placeholders && row.placeholders.length) { const note = document.createElement('p'); note.textContent = `Replace: ${row.placeholders.join(', ')}`; section.appendChild(note); } }); root.appendChild(section); }
    if (data.recommendedPatchId) addSection(root, 'Approved patch match', `${data.recommendedPatchId}. Restart the app so the normal patch client can verify and install it.`);
    if (data.approvalRequested) addSection(root, 'Approval requested', `BOB sent the product-issue recommendation to ${data.approvalRecipient || 'the patch approver'}. The patch remains pending until the signed email link is approved.`);
    addSection(root, 'Reference', `Report ${data.reportId || 'not available'}${data.escalate ? ' - needs review' : ''}`);
    if (data.reportId) addSurvey(root, data.reportId);
    if (data.reportId) addFollowUp(root);
  }
  function addFollowUp(root) {
    const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = 'Continue with BOB'; section.appendChild(heading);
    const input = document.createElement('textarea'); input.placeholder = 'Ask a follow-up, provide a Jira field ID/value, or describe another JQL adjustment.'; section.appendChild(input);
    const actions = document.createElement('div'); actions.className = 'bob-actions'; const button = document.createElement('button'); button.className = 'bob-primary'; button.textContent = 'Send follow-up';
    button.onclick = async () => { const text = input.value.trim(); if (!text || !lastPayload) return; $('bobDescription').value = text; if (lastPayload.requestType === 'setup') $('bobReportNeeds').value = text; $('bobSend').click(); };
    actions.appendChild(button); section.appendChild(actions); root.appendChild(section);
  }
  function addWorkflowFollowUp(root, workflow, reason) {
    const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = 'BOB needs more information'; section.appendChild(heading);
    const note = document.createElement('p'); note.textContent = reason ? `Provide the missing information below so BOB can follow up: ${reason}` : 'Add any missing details, URLs, errors, or expected results below.'; section.appendChild(note);
    const input = document.createElement('textarea'); input.placeholder = 'Paste the requested URL, missing value, error details, or clarification here.'; section.appendChild(input);
    const actions = document.createElement('div'); actions.className = 'bob-actions';
    const ask = document.createElement('button'); ask.className = 'bob-primary'; ask.textContent = 'Send follow-up to BOB'; ask.onclick = () => { const text = input.value.trim(); if (!text) return; $('bobDescription').value = `${$('bobDescription').value.trim()}\n\nAdditional information:\n${text}`.trim(); $('bobSend').click(); };
    const retry = document.createElement('button'); retry.textContent = 'Add info and test again'; retry.onclick = () => { const text = input.value.trim(); if (!text) return; $('bobDescription').value = `${$('bobDescription').value.trim()}\n\nAdditional information:\n${text}`.trim(); const url = text.match(/https?:\/\/[^\s]+/i)?.[0]; const trackerInput = document.getElementById('h2hConfluenceUrl'); if (url && trackerInput && /head-to-head|h2h/i.test(workflow)) trackerInput.value = url; $('bobTestWorkflow').click(); };
    actions.append(retry, ask); section.appendChild(actions); root.appendChild(section); input.focus();
  }
  function addSurvey(root, reportId) {
    const section = document.createElement('section'); const heading = document.createElement('h3'); heading.textContent = 'Did BOB help?'; section.appendChild(heading);
    const note = document.createElement('p'); note.textContent = 'Confirm after you complete the setup or try the recommended fix. Time savings count only when you select Yes.'; section.appendChild(note);
    const actions = document.createElement('div'); actions.className = 'bob-actions';
    [['Yes, it helped', true], ['No, it did not', false]].forEach(([label, helped]) => { const button = document.createElement('button'); button.textContent = label; if (helped) button.className = 'bob-primary'; button.onclick = async () => {
      Array.from(actions.querySelectorAll('button')).forEach((item) => { item.disabled = true; });
      try {
        const nativeFeedback = window.bobAPI?.feedback; let response;
        if (nativeFeedback) response = await nativeFeedback({ reportId, helped });
        else { const endpoint = new URL('/bob/feedback', $('bobEndpoint').value.trim()); const request = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': $('bobToken').value.trim() }, body: JSON.stringify({ reportId, helped }) }); response = await request.json().catch(() => ({})); if (!request.ok) throw new Error(response.error || `Feedback failed (${request.status})`); }
        actions.replaceChildren(document.createTextNode(response.message || 'Your response was recorded.'));
      } catch (error) { actions.replaceChildren(document.createTextNode(`BOB could not record the response: ${error.message}`)); }
    }; actions.appendChild(button); });
    section.appendChild(actions); root.appendChild(section);
  }
})();

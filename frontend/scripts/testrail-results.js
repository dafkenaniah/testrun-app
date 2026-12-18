'use strict';

// All creation helpers report IDs; use the operation's saved server to build links.
function testRailResultLinks(result, serverUrl) {
    const data = result?.data || result || {};
    let base;
    try {
        base = new URL(serverUrl);
        if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return [];
        base.pathname = base.pathname.replace(/\/index\.php$/, '').replace(/\/?$/, '/');
    } catch (_) { return []; }
    const links = [], seen = new Set();
    function add(type, value, name = '') {
        const id = String(value ?? '');
        if (!/^[1-9]\d*$/.test(id) || seen.has(type + ':' + id)) return;
        seen.add(type + ':' + id);
        const label = {plans:'Plan', runs:'Run', suites:'Suite', cases:'Case'}[type];
        links.push({type, id, label: `${label} ${id}` + (name ? ` — ${name}` : ''),
            url: base.href + `index.php?/${type}/view/${id}`});
    }
    add('plans', data.plan_id ?? data.planId);
    for (const plan of data.createdPlans || data.created_plans || []) add('plans', plan.id, plan.name);
    add('suites', data.suite_id ?? data.suiteId ?? data.profile?.suiteId);
    add('runs', data.run_id ?? data.runId);
    for (const run of [...(data.created_runs || data.createdRuns || []),
                       ...(data.updated_runs || data.updatedRuns || [])]) {
        for (const id of run.run_ids || [run.id ?? run.run_id ?? run.runId]) add('runs', id, run.name);
    }
    for (const id of data.created_case_ids || data.createdCaseIds || []) add('cases', id);
    // Preserve useful result URL options such as TestRail's section grouping.
    try {
        const url = new URL(data.url);
        const route = url.pathname === base.pathname + 'index.php'
            ? url.search.slice(1).split('&')[0]
            : url.pathname.slice(base.pathname.length - 1);
        const match = /^\/(plans|runs|suites|cases)\/view\/([1-9]\d*)\/?$/.exec(route);
        if (url.protocol === 'https:' && url.origin === base.origin &&
                !url.username && !url.password && url.pathname.startsWith(base.pathname) && match) {
            add(match[1], match[2]);
            links.find(link => link.type === match[1] && link.id === match[2]).url = url.href;
        }
    } catch (_) { /* IDs still provide links when the helper omits its URL. */ }
    return links;
}

async function copyTestRailResultLink(input, button) {
    let copied = false;
    try {
        await navigator.clipboard.writeText(input.value);
        copied = true;
    } catch (_) {
        input.focus();
        input.select();
        try { copied = document.execCommand('copy'); } catch (_) {}
    }
    if (copied) {
        button.textContent = 'Copied';
        setTimeout(() => { button.textContent = 'Copy'; }, 1500);
        showToast('success', 'Link Copied', 'The TestRail link is ready to paste.');
    } else {
        input.focus();
        input.select();
        showToast('info', 'Link Selected', 'Press Command+C on Mac or Ctrl+C on Windows to copy the link.');
    }
}

function renderTestRailResults(target, result, serverUrl, {partial = false, heading = 'TestRail links'} = {}) {
    const host = typeof target === 'string' ? document.getElementById(target) : target;
    if (!host) return [];
    const links = testRailResultLinks(result, serverUrl);
    if (!links.length) return []; // Keep the last confirmed result after a failed attempt.
    host.replaceChildren();
    host.hidden = false;
    const title = document.createElement('h3');
    title.textContent = partial ? 'Review partial TestRail creation' : heading;
    host.append(title);
    if (partial) {
        const warning = document.createElement('p');
        warning.className = 'testrail-result-warning';
        warning.textContent = 'The operation stopped before completion. Review these links before retrying.';
        host.append(warning);
    }
    for (const link of links) {
        const row = document.createElement('div');
        row.className = 'testrail-result-row';
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.id = `${host.id || 'testrail-modal'}-${link.type}-${link.id}`;
        input.className = 'ps-input testrail-result-url';
        input.type = 'text';
        input.readOnly = true;
        input.value = link.url;
        input.title = 'Select or copy this TestRail link.';
        input.onclick = () => input.select();
        label.htmlFor = input.id;
        label.textContent = link.label;
        const actions = document.createElement('div');
        actions.className = 'testrail-result-actions';
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'ps-button small secondary';
        copy.textContent = 'Copy';
        copy.title = `Copy the ${link.type.slice(0, -1)} link to the clipboard.`;
        copy.onclick = () => copyTestRailResultLink(input, copy);
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'ps-button small secondary';
        open.textContent = 'Open';
        open.title = 'Open this link in TestRail in your browser.';
        open.onclick = async () => {
            try {
                const opened = await window.electronAPI.openExternal(link.url);
                if (opened?.success === false) throw new Error();
            } catch (_) { showToast('error', 'Could Not Open TestRail', 'Copy the link and paste it into your browser.'); }
        };
        actions.append(copy, open);
        row.append(label, input, actions);
        host.append(row);
    }
    return links;
}

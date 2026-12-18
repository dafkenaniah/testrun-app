#!/usr/bin/env node
'use strict';

// Exercise the published 1.0.33 patch client against a loopback patch host.
// The install and all patch-server traffic stay inside this repository.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const AdmZip = require('adm-zip');

const repo = path.resolve(__dirname, '..');
const work = path.join(repo, 'build', 'patch-work', 'testrun-app-1.0.34-builds-verified');
const baseline = path.join(work, 'baseline-1.0.33');
const reportPath = path.join(work, 'patch-install-validation.json');
const zipPath = path.resolve(process.argv[2] || path.join(repo, '..', 'patches', 'testrun-app-1.0.34-builds-verified.patch.zip'));
const oldManifestPath = path.join(repo, 'build', 'patch-work', 'testrun-app-1.0.33-switch-only', 'patch.json');
const oldClientPath = path.join(repo, 'build', 'patch-work', 'testrun-app-1.0.33-switch-only', 'app-asar', 'electron-src', 'patch-client.js');

const appId = 'playstation-qa-automation-suite';
const oldPatchId = 'testrun-app-1.0.33-switch-only';
const patchId = 'testrun-app-1.0.34-builds-verified';
const payloadTargets = [
  'resources/Base/jira_export.py',
  'resources/Base/exe/jira_export.exe',
  'resources/Base/testrail_import.py',
  'resources/Base/exe/testrail_import.exe'
];
const baselineFiles = ['.app-patcher.json', 'resources/app.asar', ...payloadTargets];
const oldJiraHashes = {
  'resources/Base/jira_export.py': '2afe6a395571472978ab8283eb26bcf3919dd5a960d5da1e9292293c397d672f',
  'resources/Base/exe/jira_export.exe': '1aa94f627bdaed2326e191448e6f102c2c4db1e95b57690ed8b5a7c217d95fd5'
};
const oldClientHash = 'de270a7a980cf13bf21ed750829c15c3261f7934720ec5050916388f2106ee82';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function realFile(file) {
  assert(fs.lstatSync(file).isFile(), `Expected a normal file: ${file}`);
  return file;
}

function inside(root, relative) {
  assert(relative && !path.isAbsolute(relative), `Invalid relative path: ${relative}`);
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  assert(resolved.startsWith(resolvedRoot + path.sep), `Path escapes local install: ${relative}`);
  return resolved;
}

function inspectArtifact() {
  realFile(zipPath);
  const zipBuffer = fs.readFileSync(zipPath);
  const zip = new AdmZip(zipBuffer);
  const entries = zip.getEntries();
  assert.equal(new Set(entries.map((entry) => entry.entryName)).size, entries.length, 'Duplicate ZIP entries');
  const manifestEntry = zip.getEntry('patch.json');
  assert(manifestEntry, 'Patch ZIP lacks patch.json');
  const manifest = JSON.parse(manifestEntry.getData().toString('utf8').replace(/^\uFEFF/, ''));
  assert.equal(manifest.patchId, patchId);
  assert.equal(manifest.version, '1.0.34');
  assert.equal(manifest.sequence, 34);
  assert.equal(manifest.target?.appId, appId);
  assert((manifest.requiredPatchIds || []).includes(oldPatchId), '1.0.33 prerequisite missing');
  assert.deepEqual(manifest.supersedesPatchIds || [], [], 'Unexpected superseded history');
  assert.equal(manifest.operations?.length, payloadTargets.length, 'Unexpected number of patch operations');
  const targets = manifest.operations.map((operation) => operation.to).sort();
  assert.deepEqual(targets, [...payloadTargets].sort(), 'Patch does not replace the expected four backend files');
  const payloads = [];
  for (const operation of manifest.operations) {
    assert.equal(operation.type, 'copy', `Unexpected operation for ${operation.to}`);
    assert.equal(operation.from, `payload/${operation.to}`);
    const entry = zip.getEntry(operation.from);
    assert(entry && !entry.isDirectory, `Missing payload: ${operation.from}`);
    const data = entry.getData();
    assert.equal(sha256(data), String(operation.sha256).toLowerCase(), `Payload hash mismatch: ${operation.to}`);
    assert.equal(data.length, operation.size, `Payload size mismatch: ${operation.to}`);
    payloads.push({ path: operation.to, sha256: operation.sha256, size: operation.size });
  }
  assert.deepEqual(entries.map((entry) => entry.entryName).sort(), ['patch.json', ...manifest.operations.map((operation) => operation.from)].sort(), 'Unexpected ZIP entries');
  return { manifest, zipBuffer, zipSha256: sha256(zipBuffer), payloads };
}

function prepareInstall() {
  const oldManifest = readJson(oldManifestPath);
  assert.equal(oldManifest.patchId, oldPatchId);
  assert.equal(sha256File(realFile(oldClientPath)), oldClientHash, 'Staged client differs from published 1.0.33 client');
  const state = readJson(realFile(path.join(baseline, '.app-patcher.json')));
  assert.equal(state.appId, appId);
  assert.equal(state.version, '1.0.33');
  assert.equal(state.lastPatchId, oldPatchId);
  assert(Array.isArray(state.installedPatches) && state.installedPatches.length >= 33, '1.0.33 patch history missing');
  const oldIds = state.installedPatches.map((item) => typeof item === 'string' ? item : item.patchId || item.id);
  assert(oldIds.includes(oldPatchId), '1.0.33 patch absent from history');
  assert(!oldIds.includes(patchId), '1.0.34 already installed in baseline');

  const oldHashes = {};
  for (const relative of baselineFiles) {
    const file = realFile(inside(baseline, relative));
    oldHashes[relative] = sha256File(file);
    const operation = (oldManifest.operations || []).find((item) => item.to === relative);
    const expected = operation?.sha256 || oldJiraHashes[relative];
    if (expected) assert.equal(oldHashes[relative], expected, `Snapshot is not the 1.0.33 file: ${relative}`);
  }

  fs.mkdirSync(work, { recursive: true });
  const install = fs.mkdtempSync(path.join(work, 'local-install-'));
  for (const relative of baselineFiles) {
    const destination = inside(install, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(inside(baseline, relative), destination);
    assert.equal(sha256File(destination), oldHashes[relative], `Baseline copy mismatch: ${relative}`);
  }
  return { install, state, oldIds, oldHashes };
}

function startLoopbackHost(artifact) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const sendJson = (status, value) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(value));
    };
    try {
      if (request.method === 'GET' && url.pathname === '/patches/plan') {
        const requestedAppId = url.searchParams.get('appId');
        const installed = (url.searchParams.get('installed') || '').split(',').filter(Boolean);
        requests.push({ kind: 'plan', appId: requestedAppId, installedCount: installed.length, hadOldPatch: installed.includes(oldPatchId), hadNewPatch: installed.includes(patchId) });
        if (requestedAppId !== appId || !installed.includes(oldPatchId)) return sendJson(409, { error: 'Invalid local baseline' });
        const patches = installed.includes(patchId) ? [] : [{
          appId,
          patchId,
          name: artifact.manifest.name,
          version: artifact.manifest.version,
          sha256: artifact.zipSha256,
          downloadPath: `/patches/download/${appId}/${patchId}`
        }];
        return sendJson(200, { patches });
      }
      if (request.method === 'GET' && url.pathname === `/patches/download/${appId}/${patchId}`) {
        requests.push({ kind: 'download', path: url.pathname });
        response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': artifact.zipBuffer.length });
        return response.end(artifact.zipBuffer);
      }
      if (request.method === 'POST' && url.pathname === '/patches/report') {
        const parts = [];
        for await (const part of request) parts.push(part);
        const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
        requests.push({ kind: 'report', appId: body.appId, patchId: body.patchId, status: body.status, backupPath: body.backupPath });
        return sendJson(200, { success: true });
      }
      requests.push({ kind: 'unexpected', method: request.method, path: url.pathname });
      return sendJson(404, { error: 'Local mock route missing' });
    } catch (error) {
      return sendJson(500, { error: `Local mock error: ${error.message}` });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve({ server, origin: `http://127.0.0.1:${server.address().port}`, requests });
    });
  });
}

function inspectInstalled({ install, state, oldHashes }, artifact, result, mock) {
  assert.equal(result.missingCount, 1);
  assert.equal(result.installed.length, 1);
  assert.equal(result.installed[0].patchId, patchId);

  const after = readJson(realFile(path.join(install, '.app-patcher.json')));
  assert.equal(after.appId, appId);
  assert.equal(after.version, '1.0.34');
  assert.equal(after.lastPatchId, patchId);
  assert.equal(after.installedPatches.length, state.installedPatches.length + 1);
  assert.deepEqual(after.installedPatches.slice(0, state.installedPatches.length), state.installedPatches, 'Old patch history changed');
  assert.equal(after.installedPatches.at(-1).patchId, patchId);
  assert.equal(sha256File(realFile(inside(install, 'resources/app.asar'))), oldHashes['resources/app.asar'], '1.0.33 app.asar changed');

  const backupRoot = result.installed[0].backupPath;
  assert(path.resolve(backupRoot).startsWith(path.resolve(install) + path.sep), 'Backup path outside local install');
  const backupManifest = readJson(realFile(path.join(backupRoot, 'backup-manifest.json')));
  assert.equal(backupManifest.patchId, patchId);
  assert.equal(backupManifest.files.length, payloadTargets.length);
  const backedUp = [];
  for (const operation of artifact.manifest.operations) {
    const installedFile = realFile(inside(install, operation.to));
    assert.equal(sha256File(installedFile), String(operation.sha256).toLowerCase(), `Installed hash mismatch: ${operation.to}`);
    const record = backupManifest.files.find((item) => item.path === operation.to);
    assert(record && record.existed && record.kind === 'file', `Previous file was not backed up: ${operation.to}`);
    assert.equal(record.sha256, oldHashes[operation.to], `Previous hash mismatch: ${operation.to}`);
    const backupFile = realFile(inside(backupRoot, record.backupPath));
    assert.equal(sha256File(backupFile), oldHashes[operation.to], `Backup hash mismatch: ${operation.to}`);
    backedUp.push({ path: operation.to, previousSha256: record.sha256, installedSha256: operation.sha256, backupIsNormalFile: true });
  }
  const reportEvents = mock.requests.filter((item) => item.kind === 'report');
  assert.equal(reportEvents.length, 1);
  assert.equal(reportEvents[0].status, 'success');
  assert.equal(reportEvents[0].patchId, patchId);
  assert.equal(mock.requests.filter((item) => item.kind === 'download').length, 1);
  assert.equal(mock.requests.filter((item) => item.kind === 'unexpected').length, 0);
  return { state: after, backupRoot, backedUp };
}

async function main() {
  const report = {
    patchId,
    validation: 'local-loopback-install',
    checkedAt: new Date().toISOString(),
    artifact: path.relative(repo, zipPath).replace(/\\/g, '/'),
    status: 'running'
  };
  let mock;
  const originalFetch = global.fetch;
  try {
    const artifact = inspectArtifact();
    const prepared = prepareInstall();
    report.artifactSha256 = artifact.zipSha256;
    report.manifestPayloads = artifact.payloads;
    report.baseline = { version: prepared.state.version, lastPatchId: prepared.state.lastPatchId, historyCount: prepared.state.installedPatches.length, hashes: prepared.oldHashes };
    report.installPath = path.relative(repo, prepared.install).replace(/\\/g, '/');

    mock = await startLoopbackHost(artifact);
    global.fetch = (input, options) => {
      const requested = new URL(typeof input === 'string' ? input : input.url);
      assert.equal(requested.origin, mock.origin, `Non-loopback patch request blocked: ${requested.origin}`);
      return originalFetch(input, options);
    };

    const client = require(oldClientPath);
    const result = await client.checkAndInstallPatches({
      serverUrl: mock.origin,
      token: '',
      appId,
      appName: 'TestRun App',
      appVersion: '1.0.33',
      environment: 'local-validation',
      appDir: prepared.install
    });
    const inspected = inspectInstalled(prepared, artifact, result, mock);
    const nextPlan = await client.getPatchPlan({ serverUrl: mock.origin, token: '', appId, appDir: prepared.install });
    assert.deepEqual(nextPlan.patches, [], 'Patch was offered again after installation');
    assert.equal(mock.requests.filter((item) => item.kind === 'plan').length, 2);
    assert.equal(mock.requests[0].hadNewPatch, false);
    assert.equal(mock.requests.at(-1).hadNewPatch, true);

    report.status = 'passed';
    report.installed = { version: inspected.state.version, lastPatchId: inspected.state.lastPatchId, historyCount: inspected.state.installedPatches.length, oldHistoryPreserved: true, files: inspected.backedUp };
    report.backupPath = path.relative(repo, inspected.backupRoot).replace(/\\/g, '/');
    report.mockRequests = mock.requests;
  } catch (error) {
    report.status = 'failed';
    report.error = { name: error.name, message: error.message };
    process.exitCode = 1;
  } finally {
    global.fetch = originalFetch;
    if (mock) await new Promise((resolve) => mock.server.close(resolve));
    fs.mkdirSync(work, { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({ status: report.status, report: reportPath, error: report.error?.message || null }));
  }
}

main().catch((error) => {
  console.error(`Local patch validation failed: ${error.message}`);
  process.exitCode = 1;
});

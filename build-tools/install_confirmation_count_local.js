#!/usr/bin/env node
'use strict';

// Install the tested confirmation-count patch into the local unpacked app.
// Use the published client installer in memory, without patch-server traffic.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { spawnSync } = require('node:child_process');
const AdmZip = require('adm-zip');

const repo = path.resolve(__dirname, '..');
const patchId = 'testrun-app-1.0.35-confirmation-count';
const oldPatchId = 'testrun-app-1.0.34-builds-verified';
const work = path.join(repo, 'build', 'patch-work', patchId);
const appDir = path.join(repo, 'dist', 'win-unpacked');
const reportPath = path.join(work, 'local-runtime-install-validation.json');
const zipPath = path.resolve(repo, '..', 'patches', `${patchId}.patch.zip`);
const clientPath = path.join(work, 'baseline-patch-client.js');
const clientHash = 'de270a7a980cf13bf21ed750829c15c3261f7934720ec5050916388f2106ee82';
const appId = 'playstation-qa-automation-suite';
const targetNames = [
  'resources/Base/jira_export.py',
  'resources/Base/exe/jira_export.exe',
  'resources/Base/testrail_import.py',
  'resources/Base/exe/testrail_import.exe'
];
const sourceNames = ['Base/exe/jira_export.exe', 'Base/exe/testrail_import.exe'];
const report = {
  patchId, checkedAt: new Date().toISOString(),
  validation: 'local-runtime-install-published-client-no-network', status: 'running',
  installPath: appDir, networkCalls: 0
};

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function hashFile(file) {
  assert(fs.lstatSync(file).isFile(), `Expected regular file: ${file}`);
  return hash(fs.readFileSync(file));
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
function inside(root, relative) {
  assert(!path.isAbsolute(relative) && relative && !relative.split(/[\\/]/).includes('..'));
  const target = path.resolve(root, relative);
  assert(target.toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep), `Outside workspace: ${target}`);
  return target;
}
function checkLocks(targets) {
  // Open every file exclusively, together, before releasing the handles.
  // Passing paths through a task-specific environment variable avoids shell interpolation.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$taskHandles = @()',
    '$taskTarget = $null',
    'try {',
    '  $taskTargets = ConvertFrom-Json $env:TESTRUN_CONFIRMATION_PATCH_LOCK_TARGETS',
    '  foreach ($taskTarget in $taskTargets) {',
    '    $taskHandles += [System.IO.File]::Open($taskTarget, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)',
    '  }',
    '  @{ success = $true; checked = @($taskTargets) } | ConvertTo-Json -Compress',
    '} catch {',
    '  @{ success = $false; target = $taskTarget; error = $_.Exception.Message } | ConvertTo-Json -Compress',
    '  exit 1',
    '} finally { foreach ($taskHandle in $taskHandles) { $taskHandle.Dispose() } }'
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, TESTRUN_CONFIRMATION_PATCH_LOCK_TARGETS: JSON.stringify(targets) }
  });
  assert(!result.error, `Lock preflight failed: ${result.error?.message}`);
  const output = result.stdout.trim();
  let lockReport;
  try { lockReport = JSON.parse(output); }
  catch { throw new Error(`Cannot parse lock preflight: ${output || result.stderr}`); }
  report.fileLockPreflight = lockReport;
  assert.equal(result.status, 0, `Target is locked or not writable: ${lockReport.target}: ${lockReport.error}`);
  assert.equal(lockReport.success, true);
}

try {
  assert.equal(hashFile(clientPath), clientHash, 'Published patch-client hash mismatch');
  const oldManifest = readJson(path.join(repo, 'build', 'patch-work', oldPatchId, 'patch.json'));
  const expectedManifest = readJson(path.join(work, 'patch.json'));
  const runtimeReport = readJson(path.join(work, 'runtime-validation.json'));
  const installReport = readJson(path.join(work, 'patch-install-validation.json'));
  assert.equal(runtimeReport.success, true, 'Compiled runtime verification has not passed');
  assert.equal(installReport.status, 'passed', 'Disposable client verification has not passed');
  const buffer = fs.readFileSync(zipPath);
  report.artifactSha256 = hash(buffer);
  assert.equal(report.artifactSha256, installReport.artifactSha256, 'Artifact differs from tested patch');
  const zip = new AdmZip(buffer);
  const entries = zip.getEntries();
  assert.equal(new Set(entries.map(entry => entry.entryName)).size, entries.length);
  const manifest = JSON.parse(zip.getEntry('patch.json').getData().toString('utf8'));
  assert.deepEqual(manifest, expectedManifest);
  assert.equal(manifest.patchId, patchId);
  assert.equal(manifest.version, '1.0.35');
  assert.equal(manifest.sequence, 35);
  assert.equal(manifest.target.appId, appId);
  assert.deepEqual(manifest.requiredPatchIds, [oldPatchId]);
  assert.deepEqual(manifest.operations.map(operation => operation.to).sort(), [...targetNames].sort());
  assert.deepEqual(entries.map(entry => entry.entryName).sort(), ['patch.json', ...manifest.operations.map(operation => operation.from)].sort());
  for (const operation of manifest.operations) {
    assert.equal(operation.type, 'copy');
    assert.equal(operation.from, `payload/${operation.to}`);
    const data = zip.getEntry(operation.from).getData();
    assert.equal(hash(data), operation.sha256);
    assert.equal(data.length, operation.size);
  }

  const statePath = path.join(appDir, '.app-patcher.json');
  const before = readJson(statePath);
  assert.equal(before.appId, appId);
  assert.equal(before.version, '1.0.34');
  assert.equal(before.lastPatchId, oldPatchId);
  assert(Array.isArray(before.installedPatches));
  assert(before.installedPatches.some(item => (typeof item === 'string' ? item : item.patchId || item.id) === oldPatchId));
  assert(!before.installedPatches.some(item => (typeof item === 'string' ? item : item.patchId || item.id) === patchId));
  const oldHashes = {};
  for (const targetName of targetNames) {
    const expected = oldManifest.operations.find(operation => operation.to === targetName);
    assert(expected, `No previous manifest hash for ${targetName}`);
    oldHashes[targetName] = hashFile(inside(appDir, targetName));
    assert.equal(oldHashes[targetName], expected.sha256, `Unexpected local file; refusing overwrite: ${targetName}`);
  }
  const oldSourceHashes = {};
  for (const sourceName of sourceNames) {
    const file = inside(repo, sourceName);
    const targetName = `resources/${sourceName}`;
    oldSourceHashes[sourceName] = hashFile(file);
    assert.equal(oldSourceHashes[sourceName], oldHashes[targetName], `Unexpected source EXE; refusing overwrite: ${sourceName}`);
    const compiled = inside(work, `compiled/${path.basename(sourceName)}`);
    const expected = manifest.operations.find(operation => operation.to === targetName);
    assert.equal(hashFile(compiled), expected.sha256, `Compiled file differs from tested payload: ${sourceName}`);
  }
  const asarPath = inside(appDir, 'resources/app.asar');
  const asarHash = hashFile(asarPath);
  report.before = {
    version: before.version, lastPatchId: before.lastPatchId,
    historyCount: before.installedPatches.length, hashes: oldHashes,
    sourceExeHashes: oldSourceHashes, asarSha256: asarHash
  };
  checkLocks([...targetNames.map(name => inside(appDir, name)), ...sourceNames.map(name => inside(repo, name)), statePath]);

  // Back up the actual local source binaries and state; do not reuse disposable history.
  const sourceBackup = fs.mkdtempSync(path.join(work, 'local-source-exe-backup-'));
  report.sourceBackupPath = sourceBackup;
  fs.copyFileSync(statePath, path.join(sourceBackup, '.app-patcher-before.json'));
  for (const sourceName of sourceNames) {
    const backupFile = inside(sourceBackup, path.basename(sourceName));
    fs.copyFileSync(inside(repo, sourceName), backupFile);
    assert.equal(hashFile(backupFile), oldSourceHashes[sourceName]);
  }

  const loaded = new Module(clientPath, module);
  loaded.filename = clientPath;
  loaded.paths = Module._nodeModulePaths(path.dirname(clientPath));
  loaded._compile(fs.readFileSync(clientPath, 'utf8') + '\nmodule.exports.installPatchBuffer = installPatchBuffer;\n', clientPath);
  const originalFetch = global.fetch;
  global.fetch = () => { report.networkCalls += 1; throw new Error('Network access disabled for local install'); };
  let result;
  try {
    result = loaded.exports.installPatchBuffer({
      appDir, buffer,
      patch: { appId, patchId, version: manifest.version, name: manifest.name }
    });
  } finally { global.fetch = originalFetch; }
  report.backupPath = result.backupPath;
  assert.equal(result.patchId, patchId);
  assert(path.resolve(result.backupPath).toLowerCase().startsWith(appDir.toLowerCase() + path.sep));
  const backupManifest = readJson(path.join(result.backupPath, 'backup-manifest.json'));
  assert.equal(backupManifest.patchId, patchId);
  assert.equal(backupManifest.files.length, targetNames.length);
  const installed = [];
  for (const operation of manifest.operations) {
    const record = backupManifest.files.find(item => item.path === operation.to);
    assert(record && record.existed && record.kind === 'file');
    assert.equal(record.sha256, oldHashes[operation.to]);
    assert.equal(hashFile(inside(result.backupPath, record.backupPath)), oldHashes[operation.to]);
    assert.equal(hashFile(inside(appDir, operation.to)), operation.sha256);
    installed.push({ path: operation.to, previousSha256: oldHashes[operation.to], installedSha256: operation.sha256 });
  }
  const after = readJson(statePath);
  assert.equal(after.version, '1.0.35');
  assert.equal(after.lastPatchId, patchId);
  assert.equal(after.appId, before.appId);
  assert.equal(after.installedPatches.length, before.installedPatches.length + 1);
  assert.deepEqual(after.installedPatches.slice(0, before.installedPatches.length), before.installedPatches);
  assert.equal(after.installedPatches.at(-1).patchId, patchId);
  for (const [key, value] of Object.entries(before)) {
    if (!['version', 'lastPatchId', 'lastPatchedAt', 'installedPatches'].includes(key)) assert.deepEqual(after[key], value);
  }
  assert.equal(hashFile(asarPath), asarHash, 'Local ASAR changed');

  // The unpacked app succeeded; now update the separate source runtime executables.
  report.sourceExeInstalled = [];
  for (const sourceName of sourceNames) {
    const file = inside(repo, sourceName);
    const operation = manifest.operations.find(item => item.to === `resources/${sourceName}`);
    fs.copyFileSync(inside(work, `compiled/${path.basename(sourceName)}`), file);
    assert.equal(hashFile(file), operation.sha256);
    report.sourceExeInstalled.push({ path: sourceName, sha256: operation.sha256 });
  }
  report.installed = {
    version: after.version, lastPatchId: after.lastPatchId,
    historyCount: after.installedPatches.length, oldHistoryPreserved: true,
    asarUnchanged: true, files: installed
  };
  assert.equal(report.networkCalls, 0);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed';
  report.error = error.message;
  process.exitCode = 1;
}
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
process.stdout.write(JSON.stringify({ status: report.status, output: reportPath, error: report.error }) + '\n');

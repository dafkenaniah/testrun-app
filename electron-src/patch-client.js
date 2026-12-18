const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const AdmZip = require('adm-zip');

const STATE_FILE = '.app-patcher.json';
const BACKUP_DIR = '.patcher/backups';
const PATCH_SERVER_OUTAGE_STATUSES = new Set([502, 503, 504, 521, 522, 523, 524]);

class PatchClientError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PatchClientError';
  }
}

function normalizeServerUrl(serverUrl) {
  const url = new URL(String(serverUrl || '').trim());
  url.hash = '';
  url.search = '';
  let pathname = url.pathname.replace(/\/+$/, '') || '/';
  const patchRouteMatch = pathname.match(/^(.*?)(?:\/api)?\/patches(?:\/.*)?$/i);
  if (patchRouteMatch) {
    const prefix = patchRouteMatch[1] || '';
    const apiPrefix = /\/api\/patches(?:\/|$)/i.test(pathname) ? '/api' : '';
    pathname = `${prefix}${apiPrefix}`;
  } else {
    pathname = pathname.replace(/\/(?:events|summary)$/i, '');
  }
  return url.origin + pathname.replace(/\/+$/, '');
}

function normalizeRelPath(value) {
  const raw = String(value || '').replace(/\\/g, '/').trim();
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) throw new PatchClientError(`Invalid patch path: ${raw}`);
  const parts = raw.split('/').filter((part) => part && part !== '.');
  if (!parts.length || parts.includes('..')) throw new PatchClientError(`Invalid patch path: ${raw}`);
  return parts.join('/');
}

function pathFromRel(root, relativePath) {
  const normalized = normalizeRelPath(relativePath);
  const target = path.resolve(root, ...normalized.split('/'));
  const resolvedRoot = path.resolve(root);
  if (target.toLowerCase() !== resolvedRoot.toLowerCase() && !target.toLowerCase().startsWith(resolvedRoot.toLowerCase() + path.sep)) {
    throw new PatchClientError(`Patch path escapes app folder: ${relativePath}`);
  }
  return target;
}

function readJson(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function withAsarDisabled(callback) {
  const previous = process.noAsar;
  process.noAsar = true;
  try {
    return callback();
  } finally {
    process.noAsar = previous;
  }
}

function sha256File(filePath) {
  return withAsarDisabled(() => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'));
}

function removeTarget(target) {
  return withAsarDisabled(() => {
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
  });
}

function copyRecursive(source, destination) {
  return withAsarDisabled(() => {
    const stat = fs.statSync(source);
    if (stat.isDirectory()) {
      fs.mkdirSync(destination, { recursive: true });
      fs.readdirSync(source).forEach((entry) => copyRecursive(path.join(source, entry), path.join(destination, entry)));
    } else {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(source, destination);
    }
  });
}

function backupTarget(appDir, backupRoot, relativePath) {
  return withAsarDisabled(() => {
    const target = pathFromRel(appDir, relativePath);
    const record = { path: relativePath, existed: fs.existsSync(target), kind: 'missing' };
    if (!record.existed) return record;
    const backupPath = pathFromRel(path.join(backupRoot, 'files'), relativePath);
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    if (fs.statSync(target).isDirectory()) {
      copyRecursive(target, backupPath);
      record.kind = 'directory';
    } else {
      fs.copyFileSync(target, backupPath);
      record.kind = 'file';
      record.sha256 = sha256File(target);
    }
    record.backupPath = path.relative(backupRoot, backupPath).replace(/\\/g, '/');
    return record;
  });
}

function restoreBackup(appDir, backupRoot, records) {
  return withAsarDisabled(() => {
    [...records].reverse().forEach((record) => {
      const target = pathFromRel(appDir, record.path);
      removeTarget(target);
      if (!record.existed) return;
      const backupPath = pathFromRel(backupRoot, record.backupPath);
      copyRecursive(backupPath, target);
    });
  });
}

function loadState(appDir) {
  return readJson(path.join(appDir, STATE_FILE), { installedPatches: [] }) || { installedPatches: [] };
}

function installedPatchIds(appDir) {
  const state = loadState(appDir);
  return Array.isArray(state.installedPatches)
    ? state.installedPatches.map((patch) => (typeof patch === 'string' ? patch : patch.patchId || patch.id)).filter(Boolean)
    : [];
}

async function apiJson(url, token, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        ...(options.headers || {})
    };
  // Patch plan/download/report routes are intentionally public for team distribution.
  // Ignore any stale local patch token so a bad config value cannot block patch reads.
  const response = await fetch(url, {
    ...options,
    headers
  });
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }
  if (!response.ok) {
    const message = data.error || `Patch server request failed (${response.status})`;
    const error = new PatchClientError(
      PATCH_SERVER_OUTAGE_STATUSES.has(response.status)
        ? `Patch server unavailable (${response.status}). Try again after the hosted patch service is healthy.`
        : message
    );
    error.status = response.status;
    error.body = text;
    throw error;
  }
  return data;
}

async function getPatchPlan({ serverUrl, token, appId, appDir, stateDir = appDir }) {
  const base = normalizeServerUrl(serverUrl);
  const installed = installedPatchIds(stateDir);
  const query = `?appId=${encodeURIComponent(appId)}&installed=${encodeURIComponent(installed.join(','))}`;
  const routes = [`/patches/plan${query}`, `/api/patches/plan${query}`];
  let lastError = null;
  for (const route of routes) {
    try {
      return await apiJson(`${base}${route}`, token);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new PatchClientError('Patch server request failed.');
}

async function downloadPatch({ serverUrl, token, appId, patch }) {
  const base = normalizeServerUrl(serverUrl);
  const headers = {};
  const patchId = patch.patchId || patch.id || patch.name;
  const fromPlan = patch.downloadPath || patch.downloadUrl || patch.url;
  const candidates = [];
  if (fromPlan) candidates.push(/^https?:\/\//i.test(fromPlan) ? fromPlan : `${base}${fromPlan.startsWith('/') ? '' : '/'}${fromPlan}`);
  if (patchId) {
    candidates.push(`${base}/patches/download/${encodeURIComponent(patch.appId || appId || '')}/${encodeURIComponent(patchId)}`);
    candidates.push(`${base}/patches/download/${encodeURIComponent(patchId)}`);
    candidates.push(`${base}/api/patches/download/${encodeURIComponent(patch.appId || appId || '')}/${encodeURIComponent(patchId)}`);
  }
  let lastError = null;
  for (const url of [...new Set(candidates)]) {
    const response = await fetch(url, { headers });
    if (!response.ok) {
      lastError = new PatchClientError(`Patch download failed (${response.status})`);
      continue;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const expectedSha = patch.sha256 || patch.downloadSha256 || patch.hash;
    if (expectedSha && sha256Buffer(buffer) !== String(expectedSha).toLowerCase()) throw new PatchClientError(`Downloaded patch hash mismatch: ${patchId}`);
    return buffer;
  }
  throw lastError || new PatchClientError(`Patch download failed for ${patchId || '<unknown patch>'}.`);
}

function verifyManifestTarget(manifest = {}, patch = {}) {
  const target = manifest.target || {};
  const ids = [target.appId, ...(Array.isArray(target.aliases) ? target.aliases : [])]
    .filter(Boolean)
    .map((value) => String(value).toLowerCase());
  const appId = String(patch.appId || patch.runtimeAppId || '').toLowerCase();
  if (ids.length && appId && !ids.includes(appId)) {
    throw new PatchClientError(`Patch target ${target.appId || '<missing>'} does not match app ${patch.appId || patch.runtimeAppId}.`);
  }
}

function manifestCoveredPatchIds(manifest = {}, patchId = '') {
  const ids = [
    ...(Array.isArray(manifest.supersedesPatchIds) ? manifest.supersedesPatchIds : []),
    ...(Array.isArray(manifest.includesPatchIds) ? manifest.includesPatchIds : []),
    manifest.patchId || manifest.id || patchId
  ].filter(Boolean);
  return [...new Set(ids)];
}

function installPatchBuffer({ appDir, stateDir = appDir, patch, buffer, validateManifest = () => {}, finalize = () => {} }) {
  const zip = new AdmZip(buffer);
  const manifestEntry = zip.getEntry('patch.json');
  if (!manifestEntry) throw new PatchClientError('Downloaded patch is missing patch.json.');
  const manifest = JSON.parse(manifestEntry.getData().toString('utf8').replace(/^\uFEFF/, ''));
  if ((manifest.patchId || patch.patchId) !== patch.patchId) throw new PatchClientError(`Patch ID mismatch for ${patch.patchId}.`);
  verifyManifestTarget(manifest, patch);
  const runOps = (manifest.operations || []).filter((operation) => operation.type === 'run');
  if (runOps.length) throw new PatchClientError(`Patch ${patch.patchId} contains command operations and was not installed.`);
  validateManifest(manifest, patch);

  const backupRoot = path.join(stateDir, BACKUP_DIR, `${patch.patchId}-${Date.now()}`);
  fs.mkdirSync(backupRoot, { recursive: true });
  const backups = [];
  const changed = new Set();
  try {
    (manifest.operations || []).forEach((operation) => {
      if (operation.type === 'copy') {
        const targetRel = normalizeRelPath(operation.to);
        if (!changed.has(targetRel)) {
          backups.push(backupTarget(appDir, backupRoot, targetRel));
          changed.add(targetRel);
        }
        const entry = zip.getEntry(normalizeRelPath(operation.from));
        if (!entry) throw new PatchClientError(`Patch payload missing: ${operation.from}`);
        const target = pathFromRel(appDir, targetRel);
        withAsarDisabled(() => {
          fs.mkdirSync(path.dirname(target), { recursive: true });
          if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
            removeTarget(target);
          }
          fs.writeFileSync(target, entry.getData());
        });
        if (operation.sha256 && sha256File(target) !== operation.sha256) throw new PatchClientError(`Hash check failed after writing ${targetRel}`);
      } else if (operation.type === 'delete') {
        const targetRel = normalizeRelPath(operation.path);
        if (!changed.has(targetRel)) {
          backups.push(backupTarget(appDir, backupRoot, targetRel));
          changed.add(targetRel);
        }
        removeTarget(pathFromRel(appDir, targetRel));
      } else if (operation.type === 'mkdir') {
        withAsarDisabled(() => fs.mkdirSync(pathFromRel(appDir, operation.path), { recursive: true }));
      }
    });
    finalize();
  } catch (error) {
    restoreBackup(appDir, backupRoot, backups);
    finalize();
    throw error;
  }

  writeJson(path.join(backupRoot, 'backup-manifest.json'), {
    patchId: patch.patchId,
    createdAt: new Date().toISOString(),
    files: backups
  });

  const state = loadState(stateDir);
  state.appId = state.appId || patch.appId || manifest.target?.appId || '';
  state.version = patch.version || state.version || '';
  state.lastPatchedAt = new Date().toISOString();
  state.lastPatchId = patch.patchId;
  state.installedPatches = Array.isArray(state.installedPatches) ? state.installedPatches : [];
  const existing = new Set(state.installedPatches.map((item) => (typeof item === 'string' ? item : item.patchId || item.id)).filter(Boolean));
  manifestCoveredPatchIds(manifest, patch.patchId).forEach((patchId) => {
    if (existing.has(patchId)) return;
    existing.add(patchId);
    state.installedPatches.push({
      patchId,
      name: patch.name || '',
      version: patch.version || '',
      installedAt: state.lastPatchedAt,
      backupPath: path.relative(stateDir, backupRoot).replace(/\\/g, '/')
    });
  });
  writeJson(path.join(stateDir, STATE_FILE), state);
  return { patchId: patch.patchId, backupPath: backupRoot };
}

async function reportPatchStatus({
  serverUrl,
  token,
  appId,
  appName = '',
  appVersion = '',
  environment = '',
  patchId,
  status,
  message = '',
  backupPath = ''
}) {
  const base = normalizeServerUrl(serverUrl);
  return apiJson(`${base}/patches/report`, token, {
    method: 'POST',
    body: JSON.stringify({
      eventId: `${appId}-${patchId}-${status}-${Date.now()}`,
      occurredAt: new Date().toISOString(),
      appId,
      appName,
      appVersion,
      environment,
      patchId,
      status,
      message,
      backupPath,
      userId: os.userInfo().username,
      userLabel: os.userInfo().username,
      machineId: os.hostname()
    })
  }).catch(() => null);
}

async function checkAndInstallPatches({
  serverUrl,
  token,
  appId,
  appName = '',
  appVersion = '',
  environment = '',
  appDir,
  stateDir = appDir,
  validateManifest,
  finalize,
  onProgress = () => {}
}) {
  const plan = await getPatchPlan({ serverUrl, token, appId, appDir, stateDir });
  const installed = [];
  for (const patch of plan.patches || []) {
    onProgress({ status: 'downloading', patch });
    const patchWithRuntime = { ...patch, runtimeAppId: appId };
    const buffer = await downloadPatch({ serverUrl, token, appId, patch: patchWithRuntime });
    try {
      onProgress({ status: 'installing', patch: patchWithRuntime });
      const result = installPatchBuffer({ appDir, stateDir, patch: patchWithRuntime, buffer, validateManifest, finalize });
      installed.push(result);
      await reportPatchStatus({ serverUrl, token, appId, appName, appVersion, environment, patchId: patch.patchId, status: 'success', backupPath: result.backupPath });
      onProgress({ status: 'installed', patch, result });
    } catch (error) {
      await reportPatchStatus({ serverUrl, token, appId, appName, appVersion, environment, patchId: patch.patchId, status: 'failed', message: error.message });
      throw error;
    }
  }
  return { checkedAt: new Date().toISOString(), missingCount: (plan.patches || []).length, installed };
}

module.exports = {
  checkAndInstallPatches,
  getPatchPlan,
  installedPatchIds
};

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const http = require('node:http'), crypto = require('node:crypto');
const Zip = require('adm-zip');
const { checkAndInstallPatches } = require('../electron-src/patch-client');
const { validateMacManifest } = require('../electron-src/mac-patches');

for (const failSigning of [false, true]) {
    test(failSigning ? 'signing failure restores files without changing history' : 'Mac patch keeps state outside the signed app and skips repeat installs', async t => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'testrun-patch-'));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const appDir = path.join(root, 'Contents'), stateDir = path.join(root, 'profile');
        fs.mkdirSync(path.join(appDir, 'Resources/Base'), { recursive: true });
        fs.mkdirSync(stateDir);
        fs.writeFileSync(path.join(appDir, 'Resources/Base/rmi_export.py'), 'old');
        const prior = { appId: 'testrun-app-mac', installedPatches: [{ patchId: 'previous' }] };
        fs.writeFileSync(path.join(stateDir, '.app-patcher.json'), JSON.stringify(prior));
        const bytes = Buffer.from('new'), patchId = 'testrun-app-mac-fixture';
        const manifest = { patchId, target: { appId: 'testrun-app-mac', platform: 'darwin' },
            operations: [{ type: 'copy', from: 'payload/rmi.py', to: 'Resources/Base/rmi_export.py',
                sha256: crypto.createHash('sha256').update(bytes).digest('hex') }] };
        const zip = new Zip();
        zip.addFile('patch.json', Buffer.from(JSON.stringify(manifest)));
        zip.addFile('payload/rmi.py', bytes);
        const server = http.createServer((req, res) => {
            if (req.url.startsWith('/patches/plan')) {
                const installed = new URL(req.url, 'http://localhost').searchParams.get('installed');
                res.end(JSON.stringify({ patches: installed.includes(patchId) ? [] : [{ patchId, version: '1.0.43', downloadPath: '/bundle' }] }));
            } else if (req.url === '/bundle') res.end(zip.toBuffer());
            else res.end('{"ok":true}');
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        t.after(() => new Promise(resolve => server.close(resolve)));
        let signingCalls = 0;
        const options = { serverUrl: `http://127.0.0.1:${server.address().port}`, token: '',
            appId: 'testrun-app-mac', appDir, stateDir, validateManifest: validateMacManifest,
            finalize() { if (++signingCalls === 1 && failSigning) throw Error('Signing failed'); } };
        if (failSigning) {
            await assert.rejects(checkAndInstallPatches(options), /Signing failed/);
            assert.equal(fs.readFileSync(path.join(appDir, 'Resources/Base/rmi_export.py'), 'utf8'), 'old');
            assert.deepEqual(JSON.parse(fs.readFileSync(path.join(stateDir, '.app-patcher.json'))), prior);
            assert.equal(signingCalls, 2);
        } else {
            assert.equal((await checkAndInstallPatches(options)).installed.length, 1);
            assert.equal((await checkAndInstallPatches(options)).installed.length, 0);
            const state = JSON.parse(fs.readFileSync(path.join(stateDir, '.app-patcher.json')));
            assert.deepEqual(state.installedPatches[0], prior.installedPatches[0]);
            assert.equal(state.installedPatches.at(-1).patchId, patchId);
            assert(fs.existsSync(path.join(stateDir, state.installedPatches.at(-1).backupPath, 'backup-manifest.json')));
            assert.equal(fs.existsSync(path.join(appDir, '.app-patcher.json')), false);
        }
    });
}

test('Mac rejects Windows identity, commands, runtime replacement, traversal and missing hashes', () => {
    const base = { target: { appId: 'testrun-app-mac', platform: 'darwin' },
        operations: [{ type: 'copy', to: 'Resources/app.asar', sha256: 'a'.repeat(64) }] };
    validateMacManifest(base);
    for (const manifest of [
        { ...base, target: { appId: 'testrun-app', platform: 'win32' } },
        { ...base, operations: [{ type: 'run', command: 'anything' }] },
        { ...base, operations: [{ ...base.operations[0], to: 'Resources/Base/runtime/python' }] },
        { ...base, operations: [{ ...base.operations[0], to: 'Resources/../secret.py' }] },
        { ...base, operations: [{ ...base.operations[0], sha256: '' }] }
    ]) assert.throws(() => validateMacManifest(manifest));
});

test('BOB checks the Mac profile history and still supports Windows history', async t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'testrun-bob-patch-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const appDir = path.join(root, 'Contents'), stateDir = path.join(root, 'profile/mac-updates');
    fs.mkdirSync(appDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, '.app-patcher.json'), JSON.stringify({
        installedPatches: [{ patchId: 'mac-installed' }]
    }));
    fs.writeFileSync(path.join(appDir, '.app-patcher.json'), JSON.stringify({
        installedPatches: [{ patchId: 'windows-installed' }]
    }));
    const observed = [];
    const server = http.createServer((request, response) => {
        const installed = new URL(request.url, 'http://localhost').searchParams.get('installed');
        observed.push(installed);
        response.end(JSON.stringify({ missingCount: 0, latestPatchId: installed }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    let patch = { serverUrl: `http://127.0.0.1:${server.address().port}`,
        appId: 'testrun-app-mac', appDir, stateDir };
    const handlers = new Map();
    require('../electron-src/bob-native-bridge').registerBobBridge({
        ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
        getSettings: () => ({ patch })
    });
    assert.equal((await handlers.get('bob:patch-status')()).updateAvailable, false);
    patch = { ...patch, appId: 'testrun-app' };
    delete patch.stateDir;
    assert.equal((await handlers.get('bob:patch-status')()).updateAvailable, false);
    assert.deepEqual(observed, ['mac-installed', 'windows-installed']);
});

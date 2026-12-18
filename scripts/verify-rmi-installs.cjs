'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http');
const Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/RMI Release 1.0.43';
const hosted = process.argv.includes('--hosted');
const macOnly = process.argv.includes('--mac-only');
const base = 'https://d2g6ecyqtt65xu.cloudfront.net';
const realFetch = global.fetch;
global.fetch = (url, options) => String(url).includes('/patches/report')
    ? Promise.resolve(new Response('{"ok":true}')) : realFetch(url, options);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

(async () => {
    const results = [];
    for (const identity of macOnly ? ['testrun-app-mac'] :
        ['playstation-qa-automation-suite', 'testrun-app', 'test-run-app', 'testrun-app-mac']) {
        const mac = identity === 'testrun-app-mac';
        const patchIds = mac ? ['testrun-app-mac-1.0.43-rmi-follow-up', 'testrun-app-mac-1.0.43-rmi-history-fix']
            : ['testrun-app-1.0.43-rmi-follow-up'];
        const bundles = patchIds.map(patchId => {
            const bytes = fs.readFileSync(path.join(root, 'dist', patchId + '.patch.zip'));
            const zip = new Zip(bytes), manifest = JSON.parse(zip.readAsText('patch.json'));
            return { patchId, bytes, manifest };
        });
        const patchId = patchIds.at(-1);
        const directory = fs.mkdtempSync(path.join(root, 'build/rmi-install-'));
        const appDir = mac ? path.join(directory, 'app') : directory;
        const stateDir = mac ? path.join(directory, 'profile/mac-updates') : appDir;
        const prefix = mac ? 'Resources' : 'resources';
        fs.mkdirSync(path.join(appDir, prefix), { recursive: true });
        fs.mkdirSync(stateDir, { recursive: true });
        const baseline = mac ? path.join(root, 'build/mac/app.asar') : path.join(release, 'windows-baseline.asar');
        fs.copyFileSync(baseline, path.join(appDir, prefix, 'app.asar'));
        const preflight = JSON.parse(fs.readFileSync(path.join(release,
            (mac ? 'testrun-app-mac' : 'playstation-qa-automation-suite') + '-preflight.json')));
        const history = preflight.allPatches.map(patch => ({ patchId: patch.patchId, version: patch.version }));
        fs.writeFileSync(path.join(stateDir, '.app-patcher.json'), JSON.stringify({ appId: identity, installedPatches: history }));
        if (!mac) {
            fs.mkdirSync(path.join(appDir, 'resources/Base/exe'), { recursive: true });
            fs.writeFileSync(path.join(appDir, 'resources/Base/exe/testrail_import.exe'), 'existing compiled helper');
        }
        const client = mac ? require('../electron-src/patch-client')
            : require(path.join(release, 'windows-baseline/electron-src/patch-client.js'));
        let server, serverUrl = base;
        if (!hosted) {
            server = http.createServer((request, response) => {
                if (request.url.startsWith('/patches/plan')) {
                    const installed = new URL(request.url, 'http://localhost').searchParams.get('installed') || '';
                    response.end(JSON.stringify({ patches: bundles.filter(bundle => !installed.split(',').includes(bundle.patchId))
                        .map(bundle => ({ patchId: bundle.patchId, version: '1.0.43',
                            downloadPath: '/bundle/' + bundle.patchId, sha256: hash(bundle.bytes) })) }));
                } else if (request.url.startsWith('/bundle/')) {
                    const bundle = bundles.find(item => request.url === '/bundle/' + item.patchId);
                    if (bundle) response.end(bundle.bytes);
                    else { response.statusCode = 404; response.end(); }
                }
                else response.end('{"ok":true}');
            });
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
            serverUrl = `http://127.0.0.1:${server.address().port}`;
        } else {
            const plan = await (await realFetch(`${base}/patches/plan?appId=${identity}&nonce=${Date.now()}`)).json();
            assert.equal(plan.latestPatchId, patchId);
        }
        try {
            const options = { serverUrl, token: '', appId: identity, appDir, stateDir,
                ...(mac ? { validateManifest: require('../electron-src/mac-patches').validateMacManifest } : {}) };
            const installed = await client.checkAndInstallPatches(options);
            assert.equal(installed.installed.length, bundles.length);
            const state = JSON.parse(fs.readFileSync(path.join(stateDir, '.app-patcher.json')));
            assert.deepEqual(state.installedPatches.slice(0, history.length), history);
            assert.equal(state.installedPatches.length, history.length + bundles.length);
            assert.equal(state.installedPatches.at(-1).patchId, patchId);
            assert.deepEqual(state.installedPatches.slice(history.length).map(item => item.patchId), patchIds);
            for (const installedPatch of state.installedPatches.slice(history.length)) {
                assert(fs.existsSync(path.join(stateDir, installedPatch.backupPath, 'backup-manifest.json')));
            }
            const finalOperations = new Map();
            for (const bundle of bundles) {
                for (const operation of bundle.manifest.operations) finalOperations.set(operation.to, operation);
            }
            for (const operation of finalOperations.values()) {
                const file = fs.readFileSync(path.join(appDir, operation.to));
                assert.equal(hash(file), operation.sha256);
                assert.equal(file.length, operation.size);
            }
            if (!mac) assert.equal(fs.readFileSync(path.join(appDir, 'resources/Base/exe/testrail_import.exe'), 'utf8'), 'existing compiled helper');
            assert.equal((await client.checkAndInstallPatches(options)).installed.length, 0);
            results.push({ identity, installed: bundles.length, patchIds, repeated: 0, directory, payloadHashesVerified: true,
                historyPreserved: true, backupsVerified: true, existingExecutablesPreserved: true,
                nativeWindowsExecutionVerified: false });
        } finally {
            if (server) await new Promise(resolve => server.close(resolve));
        }
    }
    const result = { hosted, macOnly, productionActivitySuppressed: true, results };
    fs.writeFileSync(path.join(release, (hosted ? 'hosted-installs' : 'local-installs') + (macOnly ? '-mac' : '') + '.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

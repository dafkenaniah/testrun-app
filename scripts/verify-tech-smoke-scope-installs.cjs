'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/Tech Test Smoke Scope Release 1.0.48';
const hosted = process.argv.includes('--hosted');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const realFetch = global.fetch;
global.fetch = (url, options) => String(url).includes('/patches/report')
    ? Promise.resolve(new Response('{"ok":true}')) : realFetch(url, options);

(async () => {
    const results = [];
    for (const identity of ['playstation-qa-automation-suite', 'testrun-app', 'test-run-app', 'testrun-app-mac']) {
        const mac = identity === 'testrun-app-mac';
        const patchId = mac ? 'testrun-app-mac-1.0.48-tech-test-smoke-scope' : 'testrun-app-1.0.48-tech-test-smoke-scope';
        const bytes = fs.readFileSync(path.join(root, 'dist', patchId + '.patch.zip'));
        const zip = new Zip(bytes), manifest = JSON.parse(zip.readAsText('patch.json'));
        const fixture = fs.mkdtempSync(path.join(root, 'build/tech-smoke-install-'));
        const appDir = mac ? path.join(fixture, 'Contents') : fixture;
        const stateDir = mac ? path.join(fixture, 'profile/mac-updates') : appDir;
        fs.mkdirSync(stateDir, { recursive: true });
        const prefix = mac ? 'Resources' : 'resources';
        fs.mkdirSync(path.join(appDir, prefix), { recursive: true });
        fs.copyFileSync(path.join(release, mac ? 'mac-baseline.asar' : 'windows-baseline.asar'), path.join(appDir, prefix, 'app.asar'));
        if (!mac) {
            const prior = new Zip(fs.readFileSync('/Volumes/Extreme SSD/Armored Suits/TestRun-App/Existing Plan Release 1.0.44/windows-1.0.43-baseline.patch.zip'));
            const priorManifest = JSON.parse(prior.readAsText('patch.json'));
            for (const operation of priorManifest.operations.filter(op => op.to.startsWith('resources/Base/'))) {
                const target = path.join(appDir, operation.to);
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.writeFileSync(target, prior.readFile(operation.from));
            }
            const priorHelperPatch = new Zip(fs.readFileSync('/Volumes/Extreme SSD/Armored Suits/TestRun-App/Dashboard Display Release 1.0.46/windows-1.0.45-baseline.patch.zip'));
            const priorHelperManifest = JSON.parse(priorHelperPatch.readAsText('patch.json'));
            for (const operation of priorHelperManifest.operations.filter(op => op.to.startsWith('resources/Base/'))) {
                const target = path.join(appDir, operation.to);
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.writeFileSync(target, priorHelperPatch.readFile(operation.from));
            }
            const smokeBaseline = new Zip(fs.readFileSync(path.join(release, 'windows-1.0.47-baseline.patch.zip')));
            const smokeManifest = JSON.parse(smokeBaseline.readAsText('patch.json'));
            for (const operation of smokeManifest.operations.filter(op => op.to.startsWith('resources/Base/'))) {
                const target = path.join(appDir, operation.to);
                fs.mkdirSync(path.dirname(target), { recursive: true });
                fs.writeFileSync(target, smokeBaseline.readFile(operation.from));
            }
            fs.mkdirSync(path.join(appDir, 'resources/Base/exe'));
            fs.writeFileSync(path.join(appDir, 'resources/Base/exe/testrail_import.exe'), 'preserved compiled helper');
        }
        const preflight = JSON.parse(fs.readFileSync(path.join(release, mac ? 'mac-preflight.json' : 'windows-preflight.json')));
        const priorHistory = preflight.allPatches.map(item => ({ patchId: item.patchId, version: item.version }));
        fs.writeFileSync(path.join(stateDir, '.app-patcher.json'),
            JSON.stringify({ appId: identity, installedPatches: priorHistory }));
        const client = mac ? require('../electron-src/patch-client')
            : require('../build/tech-smoke-scope-windows-stage-1.0.48/electron-src/patch-client.js');
        let server, serverUrl = 'https://d2g6ecyqtt65xu.cloudfront.net';
        if (hosted) {
            const plan = await (await realFetch(`${serverUrl}/patches/plan?appId=${identity}&nonce=${Date.now()}`)).json();
            assert.equal(plan.latestPatchId, patchId);
        } else {
            server = http.createServer((request, response) => {
                if (request.url.startsWith('/patches/plan')) {
                    const installed = new URL(request.url, 'http://localhost').searchParams.get('installed').split(',');
                    response.end(JSON.stringify({ patches: installed.includes(patchId) ? [] : [
                        { patchId, version: '1.0.48', downloadPath: '/bundle', sha256: hash(bytes) }] }));
                } else if (request.url === '/bundle') response.end(bytes);
                else response.end('{"ok":true}');
            });
            await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
            serverUrl = `http://127.0.0.1:${server.address().port}`;
        }
        try {
            const options = { serverUrl, token: '', appId: identity, appDir, stateDir,
                ...(mac ? { validateManifest: require('../electron-src/mac-patches').validateMacManifest } : {}) };
            assert.equal((await client.checkAndInstallPatches(options)).installed.length, 1);
            const state = JSON.parse(fs.readFileSync(path.join(stateDir, '.app-patcher.json')));
            assert.deepEqual(state.installedPatches.slice(0, priorHistory.length), priorHistory);
            assert.equal(state.installedPatches.at(-1).patchId, patchId);
            assert(fs.existsSync(path.join(stateDir, state.installedPatches.at(-1).backupPath, 'backup-manifest.json')));
            for (const operation of manifest.operations) {
                const payload = fs.readFileSync(path.join(appDir, operation.to));
                assert.equal(payload.length, operation.size);
                assert.equal(hash(payload), operation.sha256);
            }
            if (!mac) assert.equal(fs.readFileSync(path.join(appDir, 'resources/Base/exe/testrail_import.exe'), 'utf8'),
                'preserved compiled helper');
            assert.equal((await client.checkAndInstallPatches(options)).installed.length, 0);
            results.push({ identity, patchId, fixture, installed: 1, repeated: 0,
                payloadHashesVerified: true, historyPreserved: true, backupsVerified: true,
                existingCompiledHelpersPreserved: !mac });
        } finally {
            if (server) await new Promise(resolve => server.close(resolve));
        }
    }
    const receipt = { hosted, productionActivitySuppressed: true, results };
    fs.writeFileSync(path.join(release, hosted ? 'hosted-installs.json' : 'local-installs.json'),
        JSON.stringify(receipt, null, 2) + '\n');
    console.log(JSON.stringify(receipt, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

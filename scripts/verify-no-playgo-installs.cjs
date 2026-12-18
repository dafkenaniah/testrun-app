'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), http = require('node:http'), Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/No PlayGo Smoke Release 1.0.50';
const hosted = process.argv.includes('--hosted');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const realFetch = global.fetch;
global.fetch = (url, options) => String(url).includes('/patches/report')
    ? Promise.resolve(new Response('{"ok":true}')) : realFetch(url, options);

(async () => {
    const results = [];
    for (const identity of ['playstation-qa-automation-suite', 'testrun-app', 'test-run-app', 'testrun-app-mac']) {
        const mac = identity === 'testrun-app-mac';
        const patchId = mac ? 'testrun-app-mac-1.0.50-no-playgo' : 'testrun-app-1.0.50-no-playgo';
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
            const earlier = JSON.parse(fs.readFileSync('/Volumes/Extreme SSD/Armored Suits/TestRun-App/Tech Test Smoke Scope Release 1.0.48/local-installs.json'));
            const prior = earlier.results.find(item => item.identity === 'playstation-qa-automation-suite');
            const priorBase = path.join(prior.fixture, 'resources/Base');
            assert(fs.existsSync(path.join(priorBase, 'rmi-runtime-1.0.43/python.exe')));
            fs.cpSync(priorBase, path.join(appDir, 'resources/Base'), {recursive:true});
            fs.mkdirSync(path.join(appDir, 'resources/Base/exe'), {recursive:true});
            fs.writeFileSync(path.join(appDir, 'resources/Base/exe/testrail_import.exe'), 'preserved compiled helper');
        }
        const preflight = JSON.parse(fs.readFileSync(path.join(release, mac ? 'mac-preflight.json' : 'windows-preflight.json')));
        const priorHistory = preflight.allPatches.map(item => ({ patchId: item.patchId, version: item.version }));
        fs.writeFileSync(path.join(stateDir, '.app-patcher.json'),
            JSON.stringify({ appId: identity, installedPatches: priorHistory }));
        const client = mac ? require('../electron-src/patch-client')
            : require('../build/no-playgo-windows-stage-1.0.50/electron-src/patch-client.js');
        let server, serverUrl = 'https://d2g6ecyqtt65xu.cloudfront.net';
        if (hosted) {
            const plan = await (await realFetch(`${serverUrl}/patches/plan?appId=${identity}&nonce=${Date.now()}`)).json();
            assert.equal(plan.latestPatchId, patchId);
        } else {
            server = http.createServer((request, response) => {
                if (request.url.startsWith('/patches/plan')) {
                    const installed = new URL(request.url, 'http://localhost').searchParams.get('installed').split(',');
                    response.end(JSON.stringify({ patches: installed.includes(patchId) ? [] : [
                        { patchId, version: '1.0.50', downloadPath: '/bundle', sha256: hash(bytes) }] }));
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

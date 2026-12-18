'use strict';
// Rebase both channels on their exact published 1.0.48 payloads.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process');
const asar = require('@electron/asar'), Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/TestRail Links Release 1.0.49';
const base = 'https://d2g6ecyqtt65xu.cloudfront.net';
const ui = ['frontend/index.html', 'frontend/styles/main.css', 'frontend/scripts/testrail-results.js',
    'frontend/scripts/testrail-import.js', 'frontend/scripts/rmi.js', 'frontend/scripts/existing-plan.js',
    'frontend/scripts/smoke-tests.js', 'frontend/scripts/fix-list-build.js', 'frontend/scripts/test-design.js',
    'electron-src/bob-knowledge/testrun-user-guide.md'];
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const description = 'Every TestRail creation workflow now displays selectable result links with Copy and Open buttons: regular CSV import, RMI, Add to Existing Plan, Fix List, Create QA Task and full/Tech Test smoke plans. Shows plan, suite, run and new-case links from returned IDs, including partial RMI/existing-plan/smoke creations. Result cards remain available after progress and dialogs close. Existing creation, gateway sign-in and time-tracking rules are preserved. Quit and reopen after patching.';

async function channel(identity) {
    const mac = identity === 'testrun-app-mac', label = mac ? 'mac' : 'windows';
    const predecessor = mac ? 'testrun-app-mac-1.0.48-tech-test-smoke-scope' : 'testrun-app-1.0.48-tech-test-smoke-scope';
    const patchId = mac ? 'testrun-app-mac-1.0.49-testrail-links' : 'testrun-app-1.0.49-testrail-links';
    const response = await fetch(`${base}/patches/plan?appId=${identity}&nonce=${Date.now()}`);
    assert(response.ok);
    const plan = await response.json();
    assert.equal(plan.latestPatchId, predecessor, 'Refresh the release baseline before building');
    const previous = plan.allPatches.at(-1);
    fs.writeFileSync(path.join(release, `${label}-preflight.json`), JSON.stringify(plan, null, 2));
    const download = await fetch(base + previous.downloadPath + '?nonce=' + Date.now());
    assert(download.ok);
    const bytes = Buffer.from(await download.arrayBuffer());
    assert.equal(hash(bytes), previous.sha256);
    fs.writeFileSync(path.join(release, `${label}-1.0.48-baseline.patch.zip`), bytes);
    const zip = new Zip(bytes), manifest = JSON.parse(zip.readAsText('patch.json'));
    const prefix = mac ? 'Resources' : 'resources';
    const baseline = zip.readFile(`payload/${prefix}/app.asar`);
    const baselinePath = path.join(release, `${label}-baseline.asar`);
    fs.writeFileSync(baselinePath, baseline);
    const stage = path.join(root, `build/testrail-links-${label}-stage-1.0.49`);
    assert(!fs.existsSync(stage), 'Preserve existing staging evidence');
    asar.extractAll(baselinePath, stage);
    for (const file of ui) fs.copyFileSync(path.join(root, file), path.join(stage, file));
    const mainPath = path.join(stage, 'electron-src/main.js');
    // Retain the exact platform main/launcher from the hosted predecessor.
    assert(fs.readFileSync(mainPath, 'utf8').includes('build_smoke_checks.py'));
    const metadata = JSON.parse(fs.readFileSync(path.join(stage, 'package.json')));
    metadata.version = '1.0.49';
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(metadata, null, 2));
    for (const file of [...ui.filter(file => file.endsWith('.js')), 'electron-src/main.js']) {
        const check = spawnSync(process.execPath, ['--check', path.join(stage, file)], { encoding: 'utf8' });
        assert.equal(check.status, 0, check.stderr);
    }
    const candidate = path.join(release, `${label}-candidate.asar`);
    const packed = spawnSync(process.execPath, ['-e',
        "require('@electron/asar').createPackage(process.argv[1],process.argv[2]).catch(e=>{console.error(e);process.exitCode=1})",
        stage, candidate], { cwd: root, encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    require('./verify-packed-asar.cjs')(candidate, stage);
    const changed = asar.listPackage(candidate).filter(file => {
        const relative = file.slice(1);
        if (asar.statFile(candidate, relative).files) return false;
        try { return !asar.extractFile(candidate, relative).equals(asar.extractFile(baselinePath, relative)); }
        catch { return true; }
    }).map(file => file.slice(1)).sort();
    assert.deepEqual(changed, [...ui, 'package.json'].sort());
    assert(!asar.listPackage(candidate).some(file => file.split('/').some(part => part.startsWith('._'))));
    const payloads = [[`${prefix}/app.asar`, fs.readFileSync(candidate)]];
    const launcher = spawnSync(process.execPath, ['tests/mac-launcher.test.cjs'], {
        cwd:root, encoding:'utf8', env:{...process.env, TESTRUN_MAIN_SOURCE:mainPath, TESTRUN_TEST_PLATFORM:mac?'darwin':'win32'}
    });
    assert.equal(launcher.status,0,launcher.stdout+launcher.stderr);
    fs.writeFileSync(path.join(release, `${label}-launcher-tests.txt`), launcher.stdout+launcher.stderr);
    if (mac) {
        const marker = JSON.parse(zip.readAsText('payload/Resources/test-run-version.json'));
        marker.runtimeVersion = '1.0.49';
        payloads.push(['Resources/test-run-version.json', Buffer.from(JSON.stringify(marker))]);
    }
    Object.assign(manifest, { patchId, version: '1.0.49', sequence: previous.sequence + 1,
        requiredPatchIds: [predecessor], name: `TestRun ${mac ? 'Mac ' : ''}copyable TestRail creation links`,
        description, createdAt: new Date().toISOString() });
    const output = new Zip();
    manifest.operations = payloads.map(([target, content]) => {
        const operation = { type: 'copy', from: 'payload/' + target, to: target,
            size: content.length, sha256: hash(content) };
        output.addFile(operation.from, content);
        return operation;
    });
    manifest.identifiers = { ...manifest.identifiers, patchId, sequence: manifest.sequence,
        changedRuntimePaths: manifest.operations.map(operation => operation.to) };
    output.addFile('patch.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    const bundle = path.join(root, 'dist', patchId + '.patch.zip');
    assert(!fs.existsSync(bundle), 'Published patches are immutable');
    output.writeZip(bundle);
    fs.writeFileSync(bundle + '.manifest.json', JSON.stringify(manifest, null, 2));
    const digest = hash(fs.readFileSync(bundle));
    fs.writeFileSync(bundle + '.sha256', `${digest}  ${path.basename(bundle)}\n`);
    return { patchId, target: identity, version: manifest.version, sequence: manifest.sequence,
        predecessors: manifest.requiredPatchIds, sha256: digest, bytes: fs.statSync(bundle).size,
        operations: manifest.operations.length, bundle, stage, candidate, changed };
}

(async () => {
    fs.mkdirSync(release, { recursive: true });
    const settled = await Promise.allSettled([
        channel('playstation-qa-automation-suite'), channel('testrun-app-mac')
    ]);
    for (const result of settled) assert.equal(result.status, 'fulfilled', result.reason);
    const results = settled.map(result => result.value);
    fs.writeFileSync(path.join(release, 'builds.json'), JSON.stringify(results, null, 2) + '\n');
    console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

'use strict';
// Rebase both channels on their exact published 1.0.46 payloads.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process');
const asar = require('@electron/asar'), Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/Tech Test Smoke Release 1.0.47';
const base = 'https://d2g6ecyqtt65xu.cloudfront.net';
const ui = ['frontend/index.html', 'frontend/scripts/smoke-tests.js', 'frontend/scripts/tech-test-smoke-profile.js', 'frontend/scripts/time-tracker.js'];
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const description = 'Build Smoke Checks now offers Full Smoke and the dedicated MLB27 Tech Test suite. Full smoke runs exclude Automation Viewer checks on every platform. Tech Test uses nine supported areas with separate CLE, LAD, MIL and TB results (36 checks); no other stadiums and no King of the Hill. Preview exact case/platform coverage and confirm before creating verified plan runs. Required Tech Test coverage cannot be removed through exclusions. Tracks actual plan/run counts, assignments, stadiums and elapsed time. Quit and reopen after patching.';

async function channel(identity) {
    const mac = identity === 'testrun-app-mac', label = mac ? 'mac' : 'windows';
    const predecessor = mac ? 'testrun-app-mac-1.0.46-dashboard-display' : 'testrun-app-1.0.46-dashboard-display';
    const patchId = mac ? 'testrun-app-mac-1.0.47-tech-test-smoke' : 'testrun-app-1.0.47-tech-test-smoke';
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
    fs.writeFileSync(path.join(release, `${label}-1.0.46-baseline.patch.zip`), bytes);
    const zip = new Zip(bytes), manifest = JSON.parse(zip.readAsText('patch.json'));
    const prefix = mac ? 'Resources' : 'resources';
    const baseline = zip.readFile(`payload/${prefix}/app.asar`);
    const baselinePath = path.join(release, `${label}-baseline.asar`);
    fs.writeFileSync(baselinePath, baseline);
    const stage = path.join(root, `build/tech-smoke-${label}-stage-1.0.47`);
    assert(!fs.existsSync(stage), 'Preserve existing staging evidence');
    asar.extractAll(baselinePath, stage);
    for (const file of ui) fs.copyFileSync(path.join(root, file), path.join(stage, file));
    const mainPath = path.join(stage, 'electron-src/main.js');
    if (mac) fs.copyFileSync(path.join(root, 'electron-src/main.js'), mainPath);
    else {
        let main = fs.readFileSync(mainPath, 'utf8');
        const oldRoute = "['rmi_export.py', 'rmi_testrail_import.py', 'append_testrail_plan.py'].includes(scriptName)";
        assert.equal(main.split(oldRoute).length - 1, 2);
        main = main.replaceAll(oldRoute,
            "['rmi_export.py', 'rmi_testrail_import.py', 'append_testrail_plan.py', 'build_smoke_checks.py', 'mlb26smokes.py'].includes(scriptName)");
        fs.writeFileSync(mainPath, main);
    }
    const metadata = JSON.parse(fs.readFileSync(path.join(stage, 'package.json')));
    metadata.version = '1.0.47';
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
    assert.deepEqual(changed, [...ui, 'electron-src/main.js', 'package.json'].sort());
    assert(!asar.listPackage(candidate).some(file => file.split('/').some(part => part.startsWith('._'))));
    const payloads = [[`${prefix}/app.asar`, fs.readFileSync(candidate)]];
    for (const relative of ['build_smoke_checks.py', 'tech_test_suite.py', 'mlb26smokes.py', 'tech_test_smoke_profile.py']) {
        payloads.push([`${prefix}/Base/${relative}`, fs.readFileSync(path.join(root, 'Base', relative))]);
    }
    const launcher = spawnSync(process.execPath, ['tests/mac-launcher.test.cjs'], {
        cwd:root, encoding:'utf8', env:{...process.env, TESTRUN_MAIN_SOURCE:mainPath, TESTRUN_TEST_PLATFORM:mac?'darwin':'win32'}
    });
    assert.equal(launcher.status,0,launcher.stdout+launcher.stderr);
    fs.writeFileSync(path.join(release, `${label}-launcher-tests.txt`), launcher.stdout+launcher.stderr);
    if (mac) {
        const marker = JSON.parse(zip.readAsText('payload/Resources/test-run-version.json'));
        marker.runtimeVersion = '1.0.47';
        payloads.push(['Resources/test-run-version.json', Buffer.from(JSON.stringify(marker))]);
    }
    Object.assign(manifest, { patchId, version: '1.0.47', sequence: previous.sequence + 1,
        requiredPatchIds: [predecessor], name: `TestRun ${mac ? 'Mac ' : ''}Tech Test smoke checks`,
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

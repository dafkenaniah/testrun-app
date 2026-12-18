'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process');
const asar = require('@electron/asar'), Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/Existing Plan Release 1.0.44';
const base = 'https://d2g6ecyqtt65xu.cloudfront.net';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const changedUi = ['frontend/index.html', 'frontend/scripts/main.js', 'frontend/scripts/jira-export.js',
    'frontend/scripts/testrail-import.js', 'frontend/scripts/existing-plan.js', 'frontend/scripts/time-tracker.js'];

async function getPlan(identity) {
    const response = await fetch(`${base}/patches/plan?appId=${identity}&nonce=${Date.now()}`);
    assert(response.ok);
    return response.json();
}

function packagePatch(manifest, payloads) {
    const destination = path.join(root, 'dist', manifest.patchId + '.patch.zip');
    assert(!fs.existsSync(destination), 'Refusing to overwrite a patch release');
    const zip = new Zip();
    manifest.operations = payloads.map(([target, bytes]) => {
        const operation = { type: 'copy', from: 'payload/' + target, to: target,
            size: bytes.length, sha256: hash(bytes) };
        zip.addFile(operation.from, bytes);
        return operation;
    });
    manifest.identifiers = { ...manifest.identifiers, patchId: manifest.patchId,
        sequence: manifest.sequence, requiresRestart: true, safeForInAppButton: true,
        changedRuntimePaths: manifest.operations.map(operation => operation.to) };
    zip.addFile('patch.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    zip.writeZip(destination);
    const digest = hash(fs.readFileSync(destination));
    fs.writeFileSync(destination + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(destination + '.sha256', `${digest}  ${path.basename(destination)}\n`);
    return { patchId: manifest.patchId, target: manifest.target.appId, version: manifest.version,
        sequence: manifest.sequence, predecessors: manifest.requiredPatchIds,
        sha256: digest, bytes: fs.statSync(destination).size, operations: manifest.operations.length,
        bundle: destination };
}

(async () => {
    fs.mkdirSync(release, { recursive: true });
    const plans = await Promise.allSettled([
        getPlan('playstation-qa-automation-suite'), getPlan('testrun-app-mac')
    ]);
    for (const result of plans) assert.equal(result.status, 'fulfilled', result.reason);
    const [windows, mac] = plans.map(result => result.value);
    assert.equal(windows.latestPatchId, 'testrun-app-1.0.43-rmi-follow-up', 'Rebase on the current Windows patch');
    assert.equal(mac.latestPatchId, 'testrun-app-mac-1.0.43-rmi-history-fix', 'Rebase on the current Mac patch');
    fs.writeFileSync(path.join(release, 'windows-preflight.json'), JSON.stringify(windows, null, 2));
    fs.writeFileSync(path.join(release, 'mac-preflight.json'), JSON.stringify(mac, null, 2));
    const winPrevious = windows.allPatches.at(-1), macPrevious = mac.allPatches.at(-1);
    const downloaded = await fetch(base + winPrevious.downloadPath + '?nonce=' + Date.now());
    assert(downloaded.ok);
    const priorBytes = Buffer.from(await downloaded.arrayBuffer());
    assert.equal(hash(priorBytes), winPrevious.sha256);
    const priorZip = new Zip(priorBytes), priorManifest = JSON.parse(priorZip.readAsText('patch.json'));
    fs.writeFileSync(path.join(release, 'windows-1.0.43-baseline.patch.zip'), priorBytes);
    const baseline = path.join(release, 'windows-baseline.asar');
    fs.writeFileSync(baseline, priorZip.readFile('payload/resources/app.asar'));
    const stage = path.join(root, 'build/plan-windows-stage-1.0.44');
    assert(!fs.existsSync(stage), 'Preserve existing staging evidence');
    asar.extractAll(baseline, stage);
    for (const relative of changedUi) fs.copyFileSync(path.join(root, relative), path.join(stage, relative));
    const metadata = JSON.parse(fs.readFileSync(path.join(stage, 'package.json')));
    metadata.version = '1.0.44';
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(metadata, null, 2));
    const mainPath = path.join(stage, 'electron-src/main.js');
    let main = fs.readFileSync(mainPath, 'utf8');
    const runtimeList = "['rmi_export.py', 'rmi_testrail_import.py'].includes(scriptName)";
    assert.equal(main.split(runtimeList).length - 1, 2);
    main = main.replaceAll(runtimeList,
        "['rmi_export.py', 'rmi_testrail_import.py', 'append_testrail_plan.py'].includes(scriptName)");
    const logWrite = "fs.appendFileSync(logFile, JSON.stringify(logEntry) + '\\n');";
    assert.equal(main.split(logWrite).length - 1, 1);
    main = main.replace(logWrite, `try {
            ${logWrite}
        } catch (error) {
            console.warn('The app log could not be saved:', error.code || 'file error');
        }`);
    const configWrite = 'fs.writeFileSync(configFile, JSON.stringify(config, null, 2));';
    assert.equal(main.split(configWrite).length - 1, 1);
    main = main.replace(configWrite, `const temporary = \`\${configFile}.\${crypto.randomUUID()}.tmp\`;
        try {
            fs.writeFileSync(temporary, JSON.stringify(config, null, 2), { mode: 0o600 });
            fs.renameSync(temporary, configFile);
        } finally {
            try { fs.unlinkSync(temporary); } catch (_) {}
        }`);
    fs.writeFileSync(mainPath, main);
    for (const relative of [...changedUi.filter(file => file.endsWith('.js')), 'electron-src/main.js']) {
        const syntax = spawnSync(process.execPath, ['--check', path.join(stage, relative)], { encoding: 'utf8' });
        assert.equal(syntax.status, 0, syntax.stderr);
    }
    const launch = spawnSync(process.execPath, ['tests/mac-launcher.test.cjs'], {
        cwd: root, encoding: 'utf8', env: { ...process.env,
            TESTRUN_MAIN_SOURCE: mainPath, TESTRUN_TEST_PLATFORM: 'win32' } });
    fs.writeFileSync(path.join(release, 'windows-launcher-tests.txt'), launch.stdout + launch.stderr);
    assert.equal(launch.status, 0, launch.stdout + launch.stderr);
    const candidate = path.join(release, 'windows-candidate.asar');
    await asar.createPackage(stage, candidate);
    require('./verify-packed-asar.cjs')(candidate, stage);
    const actualChanges = asar.listPackage(candidate).filter(file => {
        const relative = file.slice(1);
        if (asar.statFile(candidate, relative).files) return false;
        try { return !asar.extractFile(candidate, relative).equals(asar.extractFile(baseline, relative)); }
        catch { return true; }
    }).map(file => file.slice(1)).sort();
    assert.deepEqual(actualChanges, [...changedUi, 'electron-src/main.js', 'package.json'].sort());
    assert(!asar.listPackage(candidate).some(file => file.split('/').some(part => part.startsWith('._'))));
    const description = 'Adds Add to Existing Plan on TestRail Import: paste an active plan link and preview a new CSV, reuse existing suite cases, skip already-active bugs, and add one eligible PS5-first membership per bug in follow-up runs inside that plan. Current runs/results are preserved. Counts and elapsed-time savings are tracked. Settings saves retain prior files on failure, and full-disk logging does not crash the app. Quit and reopen after patching.';
    Object.assign(priorManifest, { patchId: 'testrun-app-1.0.44-existing-plan',
        version: '1.0.44', sequence: winPrevious.sequence + 1,
        requiredPatchIds: [winPrevious.patchId], name: 'TestRun existing plan CSV import',
        description, createdAt: new Date().toISOString() });
    const results = [packagePatch(priorManifest, [
        ['resources/app.asar', fs.readFileSync(candidate)],
        ['resources/Base/append_testrail_plan.py', fs.readFileSync(path.join(root, 'Base/append_testrail_plan.py'))]
    ])];
    const macArchive = path.join(root, 'build/mac/app.asar');
    require('./verify-packed-asar.cjs')(macArchive, path.join(root, 'build/mac/app-source'));
    for (const relative of [...changedUi, 'electron-src/main.js', 'electron-src/bob-native-bridge.js']) {
        assert(asar.extractFile(macArchive, relative).equals(fs.readFileSync(path.join(root, relative))));
    }
    const macManifest = { schemaVersion: 1, patchId: 'testrun-app-mac-1.0.44-existing-plan',
        version: '1.0.44', sequence: macPrevious.sequence + 1,
        name: 'TestRun Mac existing plan CSV import', description, createdAt: new Date().toISOString(),
        requiredPatchIds: [macPrevious.patchId],
        target: { appId: 'testrun-app-mac', name: 'TestRun Mac', platform: 'darwin', aliases: ['TestRun Mac'] },
        identifiers: { appId: 'testrun-app-mac', appFolder: 'TestRun App', channel: 'stable',
            appAliases: ['TestRun Mac'], sourceRepoHint: 'kedavis/TestRun-App' } };
    results.push(packagePatch(macManifest, [
        ['Resources/app.asar', fs.readFileSync(macArchive)],
        ['Resources/Base/append_testrail_plan.py', fs.readFileSync(path.join(root, 'Base/append_testrail_plan.py'))],
        ['Resources/test-run-version.json', Buffer.from(JSON.stringify({
            runtimeVersion: '1.0.44', windowsBaseline: '1.0.41' }))]
    ]));
    fs.writeFileSync(path.join(release, 'builds.json'), JSON.stringify(results, null, 2) + '\n');
    console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

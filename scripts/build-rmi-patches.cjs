'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict'), { spawnSync } = require('node:child_process');
const asar = require('@electron/asar'), Zip = require('adm-zip');
const verify = require('./verify-packed-asar.cjs');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/RMI Release 1.0.43';
const version = '1.0.43', sequence = 43;
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const helpers = ['rmi_export.py', 'rmi_testrail_import.py', 'jira_fields.py', 'testrail_import.py'];
const winFiles = ['frontend/index.html', 'frontend/scripts/main.js',
    'frontend/scripts/rmi.js', 'frontend/scripts/time-tracker.js'];
const results = [];
function filesUnder(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
        ? filesUnder(path.join(directory, entry.name)) : [path.join(directory, entry.name)]);
}
function packagePatch(manifest, payloads) {
    const output = path.join(root, 'dist', manifest.patchId + '.patch.zip');
    assert(!fs.existsSync(output), 'Refusing to overwrite a patch release');
    const zip = new Zip(), operations = [];
    for (const [target, bytes] of payloads) {
        operations.push({ type: 'copy', from: 'payload/' + target, to: target, size: bytes.length, sha256: hash(bytes) });
        zip.addFile('payload/' + target, bytes);
    }
    manifest.operations = operations;
    manifest.identifiers = { ...manifest.identifiers, patchId: manifest.patchId, sequence, requiresRestart: true,
        safeForInAppButton: true, changedRuntimePaths: operations.map(operation => operation.to) };
    zip.addFile('patch.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    zip.writeZip(output);
    fs.writeFileSync(output + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    const digest = hash(fs.readFileSync(output));
    fs.writeFileSync(output + '.sha256', `${digest}  ${path.basename(output)}\n`);
    results.push({ patchId: manifest.patchId, target: manifest.target.appId, version, sequence,
        predecessors: manifest.requiredPatchIds, operations: operations.length, bytes: fs.statSync(output).size,
        sha256: digest, bundle: output });
}
const description = 'Adds RMI export and CSV upload with all visible Jira comments in Notes. Import creates one case and one run membership per bug, selecting eligible PS5 first and one affected console otherwise. Builds Verified and the repeat-confirmation exception are respected. Preview, confirmation, duplicate merging, and measured time savings are included. Quit and reopen after patching.';

const winPlan = JSON.parse(fs.readFileSync(path.join(release, 'playstation-qa-automation-suite-preflight.json')));
const previous = winPlan.allPatches.at(-1);
assert(sequence > previous.sequence);
const baselineBytes = fs.readFileSync(path.join(release, previous.patchId + '.patch.zip'));
assert.equal(hash(baselineBytes), previous.sha256);
const baselineZip = new Zip(baselineBytes);
const stage = path.join(root, 'build/rmi-windows-stage-1.0.43');
assert(!fs.existsSync(stage));
asar.extractAll(path.join(release, 'windows-baseline.asar'), stage);
for (const file of winFiles) fs.copyFileSync(path.join(root, file), path.join(stage, file));
const winPackage = JSON.parse(fs.readFileSync(path.join(stage, 'package.json')));
winPackage.version = version;
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(winPackage, null, 2) + '\n');
const mainPath = path.join(stage, 'electron-src/main.js');
const original = fs.readFileSync(mainPath, 'utf8');
const expression = /(^[ \t]*)const processToSpawn = \(!isDev && exePath && fs\.existsSync\(exePath\)\) \? exePath : 'python';\r?\n[ \t]*const processArgs = processToSpawn === 'python' \? \[scriptPath, \.\.\.args\] : args;/gm;
let replacements = 0;
const changed = original.replace(expression, (_match, indent) => {
    replacements++;
    return [
        "const rmiRuntime = !isDev && ['rmi_export.py', 'rmi_testrail_import.py'].includes(scriptName)",
        "    ? path.join(path.dirname(scriptPath), 'rmi-runtime-1.0.43', 'python.exe') : '';",
        "if (rmiRuntime && !fs.existsSync(rmiRuntime)) throw new Error('The RMI runtime is missing. Patch and restart TestRun.');",
        "const processToSpawn = rmiRuntime || ((!isDev && exePath && fs.existsSync(exePath)) ? exePath : 'python');",
        "const processArgs = rmiRuntime ? ['-B', '-s', scriptPath, ...args]",
        "    : processToSpawn === 'python' ? [scriptPath, ...args] : args;"
    ].map(line => indent + line).join('\n');
});
assert.equal(replacements, 2, 'Published Windows launch path changed');
assert.equal(changed.split("app.on('ready', () => {").length, 2);
assert.equal(changed.split("\n});\n\napp.on('activate'").length, 2);
const windowFixed = changed.replace("app.on('ready', () => {", 'function createWindow() {')
    .replace("\n});\n\napp.on('activate'", "\n}\napp.on('ready', createWindow);\n\napp.on('activate'");
fs.writeFileSync(mainPath, windowFixed);
for (const file of [...winFiles.filter(file => file.endsWith('.js')), 'electron-src/main.js']) {
    const syntax = spawnSync(process.execPath, ['--check', path.join(stage, file)], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
}
const launched = spawnSync(process.execPath, [path.join(root, 'tests/mac-launcher.test.cjs')], {
    cwd: root, encoding: 'utf8', env: { ...process.env, TESTRUN_MAIN_SOURCE: mainPath, TESTRUN_TEST_PLATFORM: 'win32' } });
fs.writeFileSync(path.join(release, 'windows-launcher-tests.txt'), launched.stdout + launched.stderr);
assert.equal(launched.status, 0, launched.stdout + launched.stderr);
const archive = path.join(release, 'windows-candidate.asar');
const packed = spawnSync(process.execPath, ['-e',
    "require('@electron/asar').createPackage(process.argv[1],process.argv[2]).catch(e=>{console.error(e);process.exitCode=1})",
    stage, archive], { cwd: root, encoding: 'utf8' });
assert.equal(packed.status, 0, packed.stderr);
verify(archive, stage);
const baseline = path.join(release, 'windows-baseline.asar');
const actualChanges = asar.listPackage(archive).filter(file => {
    const rel = file.slice(1);
    if (asar.statFile(archive, rel).files) return false;
    try { return !asar.extractFile(archive, rel).equals(asar.extractFile(baseline, rel)); }
    catch { return true; }
}).map(file => file.slice(1)).sort();
assert.deepEqual(actualChanges, [...winFiles, 'electron-src/main.js', 'package.json'].sort());
assert(!asar.listPackage(archive).some(file => file.split('/').some(part => part.startsWith('._'))));
const manifest = JSON.parse(baselineZip.readAsText('patch.json'));
Object.assign(manifest, { patchId: 'testrun-app-1.0.43-rmi-follow-up', version, sequence,
    name: 'TestRun RMI follow-up', description, createdAt: new Date().toISOString(),
    requiredPatchIds: [previous.patchId] });
const winPayload = [['resources/app.asar', fs.readFileSync(archive)]];
for (const helper of helpers) winPayload.push(['resources/Base/' + helper, fs.readFileSync(path.join(root, 'Base', helper))]);
const runtime = path.join(release, 'windows-rmi-runtime');
for (const file of filesUnder(runtime)) {
    const rel = path.relative(runtime, file).split(path.sep).join('/');
    if (!path.basename(file).startsWith('._')) winPayload.push(['resources/Base/rmi-runtime-1.0.43/' + rel, fs.readFileSync(file)]);
}
packagePatch(manifest, winPayload);

const macPlan = JSON.parse(fs.readFileSync(path.join(release, 'testrun-app-mac-preflight.json')));
assert.equal(macPlan.allPatches.length, 0, 'Mac stream needs rebase');
const macArchive = path.join(root, 'build/mac/app.asar');
verify(macArchive, path.join(root, 'build/mac/app-source'));
for (const file of ['electron-src/main.js', 'electron-src/mac-patches.js']) {
    assert(asar.extractFile(macArchive, file).equals(fs.readFileSync(path.join(root, file))), 'Rebuild the Mac ASAR from current source');
}
const macPayload = [['Resources/app.asar', fs.readFileSync(macArchive)]];
for (const helper of helpers) macPayload.push(['Resources/Base/' + helper, fs.readFileSync(path.join(root, 'Base', helper))]);
macPayload.push(['Resources/mac-entitlements.plist', fs.readFileSync(path.join(root, 'scripts/mac-entitlements.plist'))]);
macPayload.push(['Resources/test-run-version.json', Buffer.from(JSON.stringify({ runtimeVersion: version, windowsBaseline: '1.0.41' }))]);
packagePatch({ schemaVersion: 1, patchId: 'testrun-app-mac-1.0.43-rmi-follow-up', version, sequence,
    name: 'TestRun Mac RMI follow-up', description, createdAt: new Date().toISOString(), requiredPatchIds: [],
    target: { appId: 'testrun-app-mac', name: 'TestRun Mac', platform: 'darwin', aliases: ['TestRun Mac'] },
    identifiers: { appId: 'testrun-app-mac', appFolder: 'TestRun App', channel: 'stable',
        appAliases: ['TestRun Mac'], sourceRepoHint: 'kedavis/TestRun-App' } }, macPayload);
fs.writeFileSync(path.join(release, 'builds.json'), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));

'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict'), asar = require('@electron/asar'), Zip = require('adm-zip');
const root = path.resolve(__dirname, '..');
const release = '/Volumes/Extreme SSD/Armored Suits/TestRun-App/RMI Release 1.0.43';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

(async () => {
    const previousId = 'testrun-app-mac-1.0.43-rmi-follow-up';
    const patchId = 'testrun-app-mac-1.0.43-rmi-history-fix';
    const output = path.join(root, 'dist', patchId + '.patch.zip');
    assert(!fs.existsSync(output), 'Refusing to overwrite a patch release');
    const previous = new Zip(fs.readFileSync(path.join(root, 'dist', previousId + '.patch.zip')));
    const manifest = JSON.parse(previous.readAsText('patch.json'));
    const stage = path.join(root, 'build/rmi-mac-history-stage');
    assert(!fs.existsSync(stage), 'Preserve existing build evidence');
    const baseline = path.join(release, 'mac-history-baseline.asar');
    const archive = path.join(release, 'mac-history-candidate.asar');
    fs.writeFileSync(baseline, previous.readFile('payload/Resources/app.asar'));
    asar.extractAll(baseline, stage);
    const changedFile = 'electron-src/bob-native-bridge.js';
    fs.copyFileSync(path.join(root, changedFile), path.join(stage, changedFile));
    await asar.createPackage(stage, archive);
    require('./verify-packed-asar.cjs')(archive, stage);
    const changes = asar.listPackage(archive).filter(file => {
        const relative = file.slice(1);
        return !asar.statFile(archive, relative).files &&
            !asar.extractFile(archive, relative).equals(asar.extractFile(baseline, relative));
    });
    assert.deepEqual(changes, ['/' + changedFile]);
    const bytes = fs.readFileSync(archive);
    const operation = { type: 'copy', from: 'payload/Resources/app.asar',
        to: 'Resources/app.asar', size: bytes.length, sha256: hash(bytes) };
    Object.assign(manifest, { patchId, sequence: 44, name: 'TestRun Mac RMI update status',
        description: 'Keeps BOB update status in sync with the Mac updater profile history. Includes the RMI interface from the required Mac RMI patch. Quit and reopen after patching.',
        createdAt: new Date().toISOString(), requiredPatchIds: [previousId], operations: [operation] });
    Object.assign(manifest.identifiers, { patchId, sequence: 44,
        changedRuntimePaths: [operation.to] });
    const zip = new Zip();
    zip.addFile('patch.json', Buffer.from(JSON.stringify(manifest, null, 2)));
    zip.addFile(operation.from, bytes);
    zip.writeZip(output);
    const digest = hash(fs.readFileSync(output));
    fs.writeFileSync(output + '.manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    fs.writeFileSync(output + '.sha256', `${digest}  ${path.basename(output)}\n`);
    const result = { patchId, target: manifest.target.appId, version: manifest.version,
        sequence: 44, predecessors: manifest.requiredPatchIds, operations: 1,
        bytes: fs.statSync(output).size, sha256: digest, bundle: output };
    const buildsPath = path.join(release, 'builds.json');
    const builds = JSON.parse(fs.readFileSync(buildsPath));
    assert(!builds.some(build => build.patchId === patchId));
    builds.push(result);
    fs.writeFileSync(buildsPath, JSON.stringify(builds, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });

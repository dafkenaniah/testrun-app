#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { downloadArtifact } = require('@electron/get');

const root = path.resolve(__dirname, '..');
const python = process.env.MAC_BUILD_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const requestedArch = process.argv[2] || process.arch;
const architectures = requestedArch === 'both' ? ['arm64', 'x64'] : [requestedArch];
if (architectures.some((arch) => !['arm64', 'x64'].includes(arch))) throw new Error('Use arm64, x64, or both.');

function packageStep(...args) {
    const result = spawnSync(python, [path.join(__dirname, 'package-mac.py'), ...args], { cwd: root, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status) throw new Error(`Mac packaging failed with exit code ${result.status}.`);
}

async function main() {
    packageStep('prepare');
    const stage = path.join(root, 'build', 'mac', 'app-source');
    const appAsar = path.join(root, 'build', 'mac', 'app.asar');
    // ASAR's promise can resolve before its final output stream is flushed.
    const packed = spawnSync(process.execPath, ['-e',
        "require('@electron/asar').createPackage(process.argv[1],process.argv[2]).catch(e=>{console.error(e);process.exitCode=1})",
        stage, appAsar], { cwd: root, stdio: 'inherit' });
    if (packed.error || packed.status !== 0) throw new Error('Mac ASAR packing failed.');
    console.log(JSON.stringify(require('./verify-packed-asar.cjs')(appAsar, stage)));
    const electronVersion = require('electron/package.json').version;
    for (const arch of architectures) {
        console.log(`Downloading verified Electron ${electronVersion} for Mac ${arch}...`);
        const electronZip = await downloadArtifact({ version: electronVersion, artifactName: 'electron', platform: 'darwin', arch });
        packageStep('package', '--arch', arch, '--electron-zip', electronZip, '--asar', appAsar);
    }
    console.log('Mac packages are ready in dist. Extract a ZIP on the matching Mac and open Install TestRun App.command.');
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });

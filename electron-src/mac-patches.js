'use strict';
const fs = require('node:fs'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const MAC_PATCH_APP_ID = 'testrun-app-mac';

function validateMacManifest(manifest) {
    if (manifest.target?.appId !== MAC_PATCH_APP_ID || manifest.target?.platform !== 'darwin') {
        throw new Error('This patch is not for the TestRun Mac app.');
    }
    if (!manifest.operations?.length) throw new Error('Mac patch has no operations.');
    for (const operation of manifest.operations) {
        const target = operation.to;
        if (operation.type !== 'copy' || typeof target !== 'string' || target.includes('\\') ||
            target.split('/').some(part => !part || part === '.' || part === '..') ||
            !(target === 'Resources/app.asar' || target === 'Resources/test-run-version.json' ||
                target === 'Resources/mac-entitlements.plist' ||
                /^Resources\/Base\/[A-Za-z0-9_-]+\.py$/.test(target)) ||
            !/^[a-f0-9]{64}$/i.test(operation.sha256 || '')) {
            throw new Error('Unsupported or unhashed TestRun Mac patch file.');
        }
    }
}

function macPatchOptions(contents) {
    return {
        validateManifest: validateMacManifest,
        finalize() {
            if (path.basename(contents) !== 'Contents') return;
            const entitlements = path.join(contents, 'Resources/mac-entitlements.plist');
            if (!fs.existsSync(entitlements)) throw new Error('Reinstall the TestRun Mac package to enable signed server patches.');
            const signed = spawnSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-',
                '--entitlements', entitlements, path.dirname(contents)], { encoding: 'utf8' });
            if (signed.error || signed.status !== 0) throw new Error('Could not sign the TestRun Mac update.');
        }
    };
}
module.exports = { MAC_PATCH_APP_ID, validateMacManifest, macPatchOptions };

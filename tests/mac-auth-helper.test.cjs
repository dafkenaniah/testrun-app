'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSieGatewayAuth } = require('../electron-src/sie-auth');

test('Mac SIE sign-in uses the native helper and Windows keeps its executable', async () => {
    for (const platform of ['darwin', 'win32']) {
        const helper = platform === 'darwin' ? '/usr/local/bin/gimme-ai-creds' : '/fixture/Tools/gimme-ai-creds.exe';
        let called = '';
        const auth = createSieGatewayAuth({
            platform, resourcesPath: '/fixture',
            app: { getAppPath: () => '/fixture/app.asar' },
            existsSync: candidate => candidate === helper,
            dialog: { showMessageBox: async () => ({ response: 0 }) },
            runHelper: async executable => { called = executable; return { stdout: 'fixture-token-for-offline-test' }; }
        });
        await auth.getEnvironment({}, { interactive: true });
        assert.equal(called, helper);
        assert.equal(auth.getStatus().signedIn, true);
    }
});

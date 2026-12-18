'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const verify = require('../scripts/verify-packed-asar.cjs');

test('packing verifies complete files and rejects truncation or omitted sources', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'testrun-asar-qc-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const stage = path.join(root, 'stage'), archive = path.join(root, 'app.asar');
    fs.mkdirSync(stage);
    fs.writeFileSync(path.join(stage, 'main.js'), 'module.exports = 42;');
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name: 'fixture', main: 'main.js' }));
    const result = spawnSync(process.execPath, ['-e',
        "require('@electron/asar').createPackage(process.argv[1],process.argv[2]).catch(e=>{console.error(e);process.exitCode=1})",
        stage, archive], { cwd: path.resolve(__dirname, '..'), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(verify(archive, stage), { files: 2, allFilesVerified: true });
    fs.writeFileSync(path.join(stage, 'omitted.js'), 'not packed');
    assert.throws(() => verify(archive, stage), /Missing ASAR entries/);
    fs.unlinkSync(path.join(stage, 'omitted.js'));
    fs.truncateSync(archive, fs.statSync(archive).size - 1);
    assert.throws(() => verify(archive, stage), /Incomplete.*package.json/);
});

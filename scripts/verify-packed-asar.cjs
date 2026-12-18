'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const asar = require('@electron/asar');

module.exports = function verifyPackedAsar(archive, stage) {
    const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
    const sources = new Set();
    function walk(directory, prefix = '') {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const relative = prefix + entry.name;
            if (entry.isDirectory()) walk(path.join(directory, entry.name), relative + '/');
            else if (entry.isFile()) sources.add(relative);
            else throw Error('Unexpected staging entry: ' + relative);
        }
    }
    walk(stage);
    let files = 0;
    for (const name of asar.listPackage(archive)) {
        const relative = name.replace(/^\//, '');
        const stat = asar.statFile(archive, relative);
        if (stat.files) continue;
        if (stat.link || stat.unpacked || !sources.has(relative)) throw Error('Unexpected ASAR entry: ' + relative);
        const source = fs.readFileSync(path.join(stage, relative));
        const actual = asar.extractFile(archive, relative);
        if (actual.length !== source.length || hash(actual) !== hash(source)) {
            throw Error('Incomplete or mismatched ASAR entry: ' + relative);
        }
        sources.delete(relative);
        files++;
    }
    if (sources.size) throw Error('Missing ASAR entries: ' + [...sources].join(', '));
    return { files, allFilesVerified: true };
};

'use strict';
const fs = require('node:fs');
const path = require('node:path');

function reportCommand({ basePath, scriptName, args = [], packaged, platform = process.platform, versionedHelpers = {} }) {
    if (!/^[A-Za-z0-9_]+\.py$/.test(scriptName)) throw new Error('Invalid report script name.');
    const scriptPath = path.join(basePath, scriptName);
    const scriptBaseName = scriptName.slice(0, -3);
    if (packaged && platform === 'darwin') {
        const command = path.join(basePath, 'runtime', 'bin', 'python3');
        if (!fs.existsSync(command) || !fs.existsSync(scriptPath)) {
            throw new Error('The bundled Mac report runtime is missing. Reinstall the Mac package from GitHub Releases.');
        }
        return { command, args: ['-B', '-s', scriptPath, ...args] };
    }
    if (!packaged && fs.existsSync(scriptPath)) {
        return { command: platform === 'win32' ? 'python' : 'python3', args: [scriptPath, ...args] };
    }
    const executable = path.join(basePath, 'exe', versionedHelpers[scriptBaseName] || `${scriptBaseName}.exe`);
    if (!fs.existsSync(executable)) throw new Error(`Compiled executable not found: ${executable}. Reinstall the app package.`);
    return { command: executable, args };
}

module.exports = { reportCommand };

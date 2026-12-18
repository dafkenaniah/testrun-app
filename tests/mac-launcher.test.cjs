'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(process.env.TESTRUN_MAIN_SOURCE || path.join(root, 'electron-src/main.js'), 'utf8');
const runtimeModule = require('../electron-src/report-runtime');

function harness(platform) {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'testrun-launcher-'));
    const resources = path.join(fixture, 'resources');
    const base = path.join(resources, 'Base');
    const userData = path.join(fixture, 'user-data');
    fs.mkdirSync(path.join(base, 'runtime', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(base, 'exe'));
    fs.mkdirSync(userData);
    for (const name of ['jira_export.py', 'testrail_import.py', 'rmi_export.py', 'rmi_testrail_import.py', 'append_testrail_plan.py', 'build_smoke_checks.py', 'usage_server.py', 'bob_setup_runner.py']) {
        fs.writeFileSync(path.join(base, name), '');
        fs.writeFileSync(path.join(base, 'exe', name.replace('.py', '.exe')), '');
    }
    fs.writeFileSync(path.join(base, 'runtime', 'bin', 'python3'), '');
    fs.mkdirSync(path.join(base, 'rmi-runtime-1.0.43'));
    fs.writeFileSync(path.join(base, 'rmi-runtime-1.0.43', 'python.exe'), '');
    const ipc = {}, lifecycle = {}, calls = [], windows = [];
    const faults = { config: false, logs: false };
    const guardedFs = new Proxy(fs, { get(target, property) {
        if (property === 'writeFileSync') return (file, ...args) => {
            if (faults.config && String(file).includes('userConfig.json.') && String(file).endsWith('.tmp')) {
                throw Object.assign(new Error('Fixture disk full'), { code: 'ENOSPC' });
            }
            return target.writeFileSync(file, ...args);
        };
        if (property === 'appendFileSync') return (file, ...args) => {
            if (faults.logs) throw Object.assign(new Error('Fixture disk full'), { code: 'ENOSPC' });
            return target.appendFileSync(file, ...args);
        };
        return target[property];
    } });
    let bobSettings;
    const app = {
        isPackaged: true,
        getPath: (name) => name === 'userData' ? userData : fixture,
        getVersion: () => '1.0.41',
        on: (name, fn) => { lifecycle[name] = fn; },
        quit: () => {},
    };
    class Window {
        constructor() {
            windows.push(this);
            this.webContents = { send() {}, openDevTools() {} };
        }
        static getAllWindows() { return windows; }
        loadFile() {}
        once() {}
        on() {}
        isDestroyed() { return false; }
        show() {}
    }
    function spawn(command, args, options) {
        calls.push({ command, args: [...args], options });
        const child = new EventEmitter();
        child.stdout = new EventEmitter();
        child.stderr = new EventEmitter();
        child.killed = false;
        child.kill = () => { child.killed = true; };
        if (!args.some((arg) => String(arg).endsWith('usage_server.py')) && !String(command).endsWith('usage_server.exe')) {
            queueMicrotask(() => { child.stdout.emit('data', Buffer.from('fixture result')); child.emit('close', 0); });
        }
        return child;
    }
    const sandbox = {
        require(name) {
            if (['fs', 'node:fs'].includes(name)) return guardedFs;
            if (name === 'electron') return { app, BrowserWindow: Window, ipcMain: { handle: (channel, fn) => { ipc[channel] = fn; } }, dialog: {}, shell: {} };
            if (name === 'child_process') return { spawn };
            if (name === './report-runtime') return { reportCommand: (options) => runtimeModule.reportCommand({ ...options, platform }) };
            if (name === './bob-native-bridge') return { registerBobBridge: ({ getSettings }) => { bobSettings = getSettings; } };
            if (name.startsWith('./')) return require(path.join(root, 'electron-src', name));
            return require(name);
        },
        process: { platform, env: {}, resourcesPath: resources, execPath: path.join(fixture, 'app.exe'), cwd: () => fixture, on() {} },
        __dirname: path.join(root, 'electron-src'),
        console: { log() {}, warn() {} },
        setTimeout: () => 1, clearTimeout() {}, AbortController, fetch: () => { throw new Error('Network is forbidden in launcher tests.'); },
        Buffer, URL, module: { exports: {} },
    };
    vm.runInNewContext(source, sandbox, { filename: 'main.js' });
    return { fixture, resources, base, userData, ipc, lifecycle, calls, windows, faults, bobSettings: () => bobSettings() };
}

async function main() {
    for (const platform of process.env.TESTRUN_TEST_PLATFORM ? [process.env.TESTRUN_TEST_PLATFORM] : ['darwin', 'win32']) {
        const h = harness(platform);
        try {
            const ordinary = await h.ipc['run-python-script']({}, 'jira_export.py', ['fixture']);
            assert.equal(ordinary.success, true, ordinary.error);
            const first = h.calls[0];
            if (platform === 'darwin') {
                assert.equal(first.command, path.join(h.base, 'runtime', 'bin', 'python3'));
                assert.equal(first.options.cwd, h.userData);
                assert.equal(first.options.env.PYTHONHOME, path.join(h.base, 'runtime'));
                assert.equal(first.options.env.PYTHONPATH, '');
                assert.deepEqual(first.args, ['-B', '-s', path.join(h.base, 'jira_export.py'), 'fixture']);
            } else {
                assert.equal(first.command, path.join(h.base, 'exe', 'jira_export.exe'));
                assert.deepEqual(first.args, ['fixture']);
            }
            const result = await h.ipc['run-python-script-with-data']({}, 'testrail_import.py', [], { csvContent: 'fixture' });
            assert.equal(result.success, true);
            const inputPath = h.calls[1].args.at(-1);
            assert.equal(fs.existsSync(inputPath), false, 'temporary workflow input is cleaned up');
            const rmi = await h.ipc['run-python-script-with-data']({}, 'rmi_export.py', [], { mode: 'export' });
            assert.equal(rmi.success, true);
            if (platform === 'win32') {
                assert.equal(h.calls[2].command, path.join(h.base, 'rmi-runtime-1.0.43', 'python.exe'));
                assert.deepEqual(h.calls[2].args.slice(0, 3), ['-B', '-s', path.join(h.base, 'rmi_export.py')]);
            }
            const append = await h.ipc['run-python-script-with-data']({}, 'append_testrail_plan.py', [], { mode: 'preview' });
            assert.equal(append.success, true);
            if (platform === 'win32') {
                assert.equal(h.calls[3].command, path.join(h.base, 'rmi-runtime-1.0.43', 'python.exe'));
            }
            const smoke = await h.ipc['run-python-script-with-data']({}, 'build_smoke_checks.py', [], { mode: 'preview' });
            assert.equal(smoke.success, true);
            if (platform === 'win32') {
                assert.equal(h.calls[4].command, path.join(h.base, 'rmi-runtime-1.0.43', 'python.exe'));
                assert.deepEqual(h.calls[4].args.slice(0, 3), ['-B', '-s', path.join(h.base, 'build_smoke_checks.py')]);
            }
            assert.equal(await h.ipc['save-config']({}, 'userConfig', { retained: true }), true);
            h.faults.config = h.faults.logs = true;
            assert.equal(await h.ipc['save-config']({}, 'userConfig', { retained: false }), false);
            assert.equal(JSON.parse(fs.readFileSync(path.join(h.userData, 'config/userConfig.json'))).retained, true,
                'A failed settings save retains the previous file');
            const settings = h.bobSettings().setup;
            if (platform === 'darwin') {
                assert.equal(settings.runnerPath, path.join(h.base, 'runtime', 'bin', 'python3'));
                assert.deepEqual(Array.from(settings.runnerArgs), ['-B', '-s', path.join(h.base, 'bob_setup_runner.py')]);
                assert.equal(h.bobSettings().patch.appId, 'testrun-app-mac', 'Mac uses its own patch channel');
                assert.equal(h.bobSettings().patch.stateDir, path.join(h.userData, 'mac-updates'), 'BOB reads the same Mac history as the updater');
            } else {
                assert.equal(settings.runnerPath, path.join(h.base, 'exe', 'bob_setup_runner.exe'));
            }
            h.lifecycle.ready();
            assert.equal(h.windows.length, 1);
            assert(h.calls.some((call) => call.args.some((arg) => String(arg).endsWith('usage_server.py')) || call.command.endsWith('usage_server.exe')));
            h.lifecycle['window-all-closed']();
            h.windows.length = 0;
            h.lifecycle.activate();
            assert.equal(h.windows.length, 1, 'Mac Dock activation recreates the window');
            h.faults.logs = false;
            console.log(`PASS ${platform}: report launch, data workflow, setup runner, analytics startup, and window reopening`);
        } finally {
            assert(path.resolve(h.fixture).startsWith(path.resolve(os.tmpdir()) + path.sep));
            fs.rmSync(h.fixture, { recursive: true, force: true });
        }
    }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });

'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..');
const work = path.resolve(repo, '../build/gateway-update-20261027/testrun');
const stage = path.join(work, 'stage/app-asar');
const baseline = path.join(work, 'baseline-asar');

function browserContext(relative) {
    const context = { window: {}, document: { addEventListener() {} }, console: { log() {}, error() {}, warn() {} }, URL };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(stage, relative), 'utf8'), context);
    return context;
}

test('old saved gateway/model settings migrate without needing a stored API key', () => {
    const context = browserContext('frontend/scripts/main.js');
    const migrated = context.normalizeSieAiConfig({ provider: 'pss-ai-gateway', model: 'claude-sonnet-4-5-20250929', gatewayUrl: 'https://gateway.ai.studios.playstation.com/anthropic-oai/v1/messages', apiKey: '' });
    assert.equal(migrated.model, 'claude-sonnet-5');
    assert.equal(migrated.provider, 'sie-ai-gateway');
    assert.equal(migrated.gatewayUrl, 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages');
    assert.equal(migrated.authMode, 'okta');
    assert.equal(migrated.apiKey, '');
});

test('explicit valid custom providers and models keep their settings', () => {
    const context = browserContext('frontend/scripts/main.js');
    const custom = { provider: 'google-gemini', model: 'gemini-2.5-flash', gatewayUrl: 'https://custom.invalid/v1' };
    assert.equal(JSON.stringify(context.normalizeSieAiConfig(custom)), JSON.stringify(custom));
    const valid = context.normalizeSieAiConfig({ provider: 'sie-ai-gateway', model: 'claude-sonnet-4-6', gatewayUrl: 'http://127.0.0.1:1234/custom/messages' });
    assert.equal(valid.model, 'claude-sonnet-4-6');
    assert.equal(valid.gatewayUrl, 'http://127.0.0.1:1234/custom/messages');
});

test('measured Claude5 tokens/cost flow into the existing ROI event and manual-time calculation', () => {
    const context = browserContext('frontend/scripts/time-tracker.js');
    const usage = { usedAi: true, provider: 'sie-ai-gateway', model: 'claude-sonnet-5', input_tokens: 1000, output_tokens: 500, total_tokens: 1500, estimated_cost_usd: 0.007, estimated: false, calculationSource: 'provider-token-usage' };
    const event = context.buildRoiEvent('testDesignCsvBuild', 1680, 120, { aiUsage: usage });
    assert.equal(event.minutesSaved, 28);
    assert.equal(event.details.manualMinutes, 30);
    assert.equal(event.details.actualSeconds, 120);
    assert.equal(event.details.aiUsage.inputTokens, 1000);
    assert.equal(event.details.aiUsage.outputTokens, 500);
    assert.equal(event.details.aiUsage.totalTokens, 1500);
    assert.equal(event.details.aiUsage.estimatedCostUsd, 0.007);
    assert.equal(event.details.aiUsage.model, 'claude-sonnet-5');
    assert.equal(event.details.aiUsage.estimated, false);
    assert.equal(event.details.aiUsage.calculationSource, 'provider-token-usage');
});

test('auth is acquired only for actual gateway AI work and can operate with no personal keys', async () => {
    const main = fs.readFileSync(path.join(stage, 'electron-src/main.js'), 'utf8');
    const start = main.indexOf('async function buildPythonEnvForScript(');
    const end = main.indexOf('\nfunction getPackagedScriptExecutableName(', start);
    assert(start > 0 && end > start);
    let authCalls = 0;
    const context = {
        path, URL, app: {}, dialog: {},
        buildPythonEnv: () => ({ AI_PROVIDER: 'sie-ai-gateway', AI_GATEWAY_URL: 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages' }),
        createSieGatewayAuth: () => ({ getEnvironment: async (env, options) => { authCalls += 1; assert.equal(options.interactive, true); return { ...env, SBG_TOKEN: 'synthetic-jwt' }; } })
    };
    vm.createContext(context);
    vm.runInContext('let sieGatewayAuth = null;\n' + main.slice(start, end), context);
    for (const script of ['jira_export.py', 'testrail_import.py', 'usage_client.py']) await context.buildPythonEnvForScript(script);
    await context.buildPythonEnvForScript('fix_list_build.py', { mode: 'preview_prompt' });
    assert.equal(authCalls, 0);
    for (const script of ['fix_list_build.py', 'test_design_csv_build.py', 'google_ai.py']) {
        const env = await context.buildPythonEnvForScript(script, { mode: 'build' });
        assert.equal(env.SBG_TOKEN, 'synthetic-jwt');
    }
    assert.equal(authCalls, 3);
    context.buildPythonEnv = () => ({ AI_PROVIDER: 'sie-ai-gateway', AI_GATEWAY_URL: 'https://custom.invalid/v1/messages' });
    await assert.rejects(context.buildPythonEnvForScript('test_design_csv_build.py', { mode: 'build' }), /official SIE AI Gateway/);
    assert.equal(authCalls, 3);
    context.buildPythonEnv = () => ({ AI_PROVIDER: 'google-gemini' });
    await context.buildPythonEnvForScript('test_design_csv_build.py', { mode: 'build' });
    assert.equal(authCalls, 3);
});

test('audited AI usage fallback labels and costs reflect Sonnet5 without changing time estimates', () => {
    const context = browserContext('frontend/scripts/time-tracker.js');
    const usage = context.normalizeRoiAiUsage({}, 'testDesignCsvBuild');
    assert.equal(usage.model, 'claude-sonnet-5');
    assert.equal(usage.provider, 'sie-ai-gateway');
    assert.equal(usage.inputTokens, 6500);
    assert.equal(usage.outputTokens, 3200);
    assert.equal(usage.estimatedCostUsd, 0.045);
    assert.equal(usage.inputCostPerMillionTokens, 2);
    assert.equal(usage.outputCostPerMillionTokens, 10);
    assert.equal(usage.estimated, true);
    assert.equal(context.buildRoiEvent('testDesignCsvBuild', 1680, 120).details.manualMinutes, 30);
});

test('versioned AI helpers avoid replacing running legacy executable files', () => {
    const main = fs.readFileSync(path.join(stage, 'electron-src/main.js'), 'utf8');
    const start = main.indexOf('function getPackagedScriptExecutableName(');
    const end = main.indexOf('\nfunction ', start + 1);
    const context = { process: { platform: 'win32' } };
    vm.createContext(context);
    vm.runInContext(main.slice(start, end), context);
    assert.equal(context.getPackagedScriptExecutableName('fix_list_build.py'), 'fix_list_build_sie39.exe');
    assert.equal(context.getPackagedScriptExecutableName('test_design_csv_build.py'), 'test_design_csv_build_sie39.exe');
    assert.equal(context.getPackagedScriptExecutableName('google_ai.py'), 'google_ai_sie39.exe');
    assert.equal(context.getPackagedScriptExecutableName('testrail_import.py'), 'testrail_import.exe');
});

test('published markup, styling, and template formatting remain byte-for-byte unchanged', () => {
    const files = ['frontend/index.html', 'frontend/scripts/templates.js'];
    function collect(directory) {
        for (const entry of fs.readdirSync(path.join(baseline, directory), { withFileTypes: true })) {
            const relative = `${directory}/${entry.name}`;
            if (entry.isDirectory()) collect(relative);
            else files.push(relative);
        }
    }
    collect('frontend/styles');
    for (const relative of files) assert(fs.readFileSync(path.join(stage, relative)).equals(fs.readFileSync(path.join(baseline, relative))), relative);
});

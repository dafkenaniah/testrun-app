const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { reportCommand } = require('./report-runtime');
const { checkAndInstallPatches } = require('./patch-client');
const { macPatchOptions, MAC_PATCH_APP_ID } = require('./mac-patches');
const { createSieGatewayAuth } = require('./sie-auth');
const { normalizeGatewayUrl, resolveGatewayModel, resolveGatewayServiceKey } = require('./sie-gateway');
const { resolveWorkflowTitleContext } = require('./workflow-title-context');

let mainWindow = null;
let analyticsServerProcess = null;
let backgroundPatchCheckPromise = null;
let lastBackgroundPatchCheckAt = 0;
let sieGatewayAuth = null;

const BACKGROUND_PATCH_CHECK_INTERVAL_MS = 30 * 60 * 1000;

// Handle both development and packaged app paths for config and logs
let configPath, logsPath;

if (app.isPackaged) {
    // In packaged app, store config and logs in user data directory
    const userDataPath = app.getPath('userData');
    configPath = path.join(userDataPath, 'config');
    logsPath = path.join(userDataPath, 'logs');
} else {
    // Development mode
    configPath = path.join(__dirname, '..', 'config');
    logsPath = path.join(__dirname, '..', 'logs');
}

// Ensure config and logs directories exist
if (!fs.existsSync(configPath)) {
    fs.mkdirSync(configPath, { recursive: true });
}
if (!fs.existsSync(logsPath)) {
    fs.mkdirSync(logsPath, { recursive: true });
}

// Logging system
const logger = {
    log: (level, message, data = null) => {
        const timestamp = new Date().toISOString();
        const logEntry = {
            timestamp,
            level,
            message,
            data
        };
        
        // Write to log file
        const logFile = path.join(logsPath, `app-${new Date().toISOString().split('T')[0]}.log`);
        try {
            fs.appendFileSync(logFile, JSON.stringify(logEntry) + '\n');
        } catch (error) {
            // Disk exhaustion must not crash startup or a failed settings save.
            console.warn('The app log could not be saved:', error.code || 'file error');
        }
        
        // Send to renderer if window exists
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('log-entry', logEntry);
        }
        
        console.log(`[${level}] ${message}`, data || '');
    },
    
    info: (message, data) => logger.log('INFO', message, data),
    warn: (message, data) => logger.log('WARN', message, data),
    error: (message, data) => logger.log('ERROR', message, data),
    debug: (message, data) => logger.log('DEBUG', message, data)
};

const DEFAULT_ROI_TELEMETRY = {
    enabled: true,
    appId: 'testrun-app',
    appName: 'TestRun App',
    environment: 'mlb27-cycle',
    endpointUrl: 'https://d2g6ecyqtt65xu.cloudfront.net/events',
    dashboardUrl: 'https://d2g6ecyqtt65xu.cloudfront.net/',
    token: '',
    patchToken: ''
};

function redactLogArgs(args = []) {
    return args.map((arg, index) => {
        const value = String(arg || '');
        if (index === 2 && args.length >= 3) return '[redacted]';
        if (/password|api[_-]?key|token|secret/i.test(value)) return '[redacted]';
        if (/^[A-Za-z0-9+/=_-]{20,}$/.test(value)) return '[redacted]';
        return value.length > 100 ? `${value.substring(0, 100)}...` : value;
    });
}

function sanitizeString(value, maxLength = 1000) {
    return String(value || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

function sanitizePayload(value) {
    if (Array.isArray(value)) {
        return value.slice(0, 200).map(sanitizePayload);
    }
    if (value && typeof value === 'object') {
        const next = {};
        Object.entries(value).slice(0, 200).forEach(([key, item]) => {
            next[sanitizeString(key, 120)] = sanitizePayload(item);
        });
        return next;
    }
    if (typeof value === 'string') return sanitizeString(value, 4000);
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'boolean' || value === null) return value;
    return value == null ? '' : sanitizeString(value, 1000);
}

function loadJsonConfig(configName) {
    const configFile = path.join(configPath, `${configName}.json`);
    if (!fs.existsSync(configFile)) return null;
    try {
        const raw = fs.readFileSync(configFile, 'utf8').replace(/^[\s\uFEFF]+/, '');
        return JSON.parse(raw);
    } catch (error) {
        logger.warn(`Failed to parse config: ${configName}`, error.message);
        return null;
    }
}

function readLegacyAiApiKey(aiConfig = {}) {
    const baseDirectory = app.isPackaged
        ? path.join(process.resourcesPath, 'Base')
        : path.join(__dirname, '..', 'Base');
    const directories = [process.cwd(), baseDirectory, path.join(baseDirectory, 'exe')];
    let ancestor = baseDirectory;
    for (let level = 0; level < 4; level += 1) {
        directories.push(ancestor);
        const parent = path.dirname(ancestor);
        if (parent === ancestor) break;
        ancestor = parent;
    }
    const configured = sanitizeString(aiConfig.apiKeyEnvVar || '', 64).replace(/[^A-Za-z0-9_]/g, '').toUpperCase();
    const values = {};
    for (const directory of [...new Set(directories)]) {
        for (const name of ['.env', 'credentials.env']) {
            try {
                const file = path.join(directory, name);
                const info = fs.statSync(file);
                if (!info.isFile() || info.size > 1024 * 1024) continue;
                for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
                    const line = raw.trim();
                    if (!line || line.startsWith('#')) continue;
                    const separator = line.indexOf('=');
                    if (separator < 1) continue;
                    const key = line.slice(0, separator).trim();
                    const value = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
                    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !(key in values)) values[key] = value;
                }
            } catch (_) {
                // Missing legacy credential files are normal; never log their contents.
            }
        }
    }
    const preferred = configured || values.AI_API_KEY_ENV_VAR || 'PSSAI_API_KEY';
    const userTokens = [values.SBG_TOKEN, values.SIE_GATEWAY_TOKEN].filter(Boolean);
    return resolveGatewayServiceKey({ ...values, AI_API_KEY_ENV_VAR: preferred })
        || [values.GEMINI_API_KEY, values.GOOGLE_API_KEY].find(value => value && !userTokens.includes(value)) || '';
}

function resolveAiApiKey(aiConfig = {}) {
    const configuredEnvVar = sanitizeString(aiConfig.apiKeyEnvVar || 'PSSAI_API_KEY', 64).replace(/[^A-Za-z0-9_]/g, '').toUpperCase();
    const envKeyValue = !['SBG_TOKEN', 'SIE_GATEWAY_TOKEN'].includes(configuredEnvVar) ? process.env[configuredEnvVar] : '';
    const userTokens = [process.env.SBG_TOKEN, process.env.SIE_GATEWAY_TOKEN].filter(Boolean);
    const key = [aiConfig.apiKey, process.env.SIE_GATEWAY_SERVICE_KEY, envKeyValue,
        process.env.PSSAI_API_KEY, process.env.AI_GATEWAY_API_KEY, process.env.AI_API_KEY,
        process.env.GEMINI_API_KEY, process.env.GOOGLE_API_KEY]
        .map(value => String(value || '').trim()).find(value => value && !userTokens.includes(value));
    return key || readLegacyAiApiKey(aiConfig);
}

function buildPythonEnv() {
    const userConfig = loadJsonConfig('userConfig') || {};
    const aiConfig = userConfig.ai || {};
    const apiKeyEnvVar = sanitizeString(aiConfig.apiKeyEnvVar || 'PSSAI_API_KEY', 64).replace(/[^A-Za-z0-9_]/g, '').toUpperCase() || 'PSSAI_API_KEY';
    const resolvedAiApiKey = resolveAiApiKey(aiConfig);
    const model = resolveGatewayModel(aiConfig.model || process.env.AI_MODEL || process.env.AI_GATEWAY_MODEL);
    return {
        ...process.env,
        ...(app.isPackaged && process.platform === 'darwin' ? {
            PYTHONHOME: path.join(process.resourcesPath, 'Base', 'runtime'),
            PYTHONPATH: '',
            PYTHONNOUSERSITE: '1',
            PYTHONDONTWRITEBYTECODE: '1'
        } : {}),
        AI_PROVIDER: String(aiConfig.provider || process.env.AI_PROVIDER || 'sie-ai-gateway'),
        AI_MODEL: model,
        AI_GATEWAY_MODEL: model,
        AI_GATEWAY_URL: normalizeGatewayUrl(aiConfig.gatewayUrl || process.env.AI_GATEWAY_URL, model),
        AI_GATEWAY_TIMEOUT_SECONDS: String(aiConfig.timeoutSeconds || process.env.AI_GATEWAY_TIMEOUT_SECONDS || '180'),
        AI_GATEWAY_ATTEMPTS: String(aiConfig.attempts || process.env.AI_GATEWAY_ATTEMPTS || '3'),
        AI_API_KEY_ENV_VAR: apiKeyEnvVar,
        SIE_GATEWAY_SERVICE_KEY: resolvedAiApiKey,
        SIE_DESKTOP_AI_APP_ID: 'testrun-app',
        PSSAI_API_KEY: resolvedAiApiKey,
        AI_GATEWAY_API_KEY: resolvedAiApiKey,
        AI_API_KEY: resolvedAiApiKey,
        GEMINI_API_KEY: resolvedAiApiKey,
        GOOGLE_API_KEY: resolvedAiApiKey,
    };
}

async function buildPythonEnvForScript(scriptName, dataObject = null) {
    const env = buildPythonEnv();
    const script = path.basename(String(scriptName || '')).replace(/\.(?:py|exe)$/i, '').toLowerCase();
    const needsAi = ['fix_list_build', 'test_design_csv_build', 'google_ai'].includes(script)
        && dataObject?.mode !== 'preview_prompt';
    const usesGateway = ['sie-ai-gateway', 'sbg-ai-gateway', 'sbg', 'pss-ai-gateway', 'ai-gateway', 'anthropic-oai', 'playstation-ai']
        .includes(env.AI_PROVIDER.toLowerCase());
    if (!needsAi || !usesGateway) return env;
    if (resolveGatewayServiceKey(env)) return env;
    if (env.SIE_GATEWAY_AUTH_MODE !== 'okta') {
        throw new Error('The configured AI application key is missing and the shared connector connection is unavailable. Check the team AI settings and retry.');
    }
    const endpoint = new URL(env.AI_GATEWAY_URL);
    if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'ai-gateway.dspprod.bis.sie.sony.com' || endpoint.port || endpoint.username || endpoint.password) {
        throw new Error('SIE AI sign-in can only be used with the official SIE AI Gateway endpoint.');
    }
    if (!sieGatewayAuth) sieGatewayAuth = createSieGatewayAuth({ app, dialog });
    return sieGatewayAuth.getEnvironment(env, { interactive: true });
}

function getPackagedScriptExecutableName(scriptName) {
    const scriptBase = scriptName.replace(/\.py$/i, '');
    const baseName = {
        fix_list_build: 'fix_list_build_shared_ai41',
        test_design_csv_build: 'test_design_csv_build_shared_ai41',
        google_ai: 'google_ai_shared_ai41'
    }[scriptBase] || scriptBase;
    return process.platform === 'win32' ? `${baseName}.exe` : baseName;
}

function getBasePath() {
    return app.isPackaged ? path.join(process.resourcesPath, 'Base') : path.join(__dirname, '..', 'Base');
}

function resolveReportLaunch(scriptName, args, scriptPath, exePath, isDev) {
    if (process.platform === 'darwin') {
        return reportCommand({ basePath: getBasePath(), scriptName, args, packaged: app.isPackaged });
    }
    if (app.isPackaged && process.platform === 'win32' &&
        ['rmi_export.py', 'rmi_testrail_import.py', 'append_testrail_plan.py', 'build_smoke_checks.py', 'mlb26smokes.py'].includes(scriptName)) {
        const command = path.join(getBasePath(), 'rmi-runtime-1.0.43', 'python.exe');
        if (!fs.existsSync(command)) throw new Error('The RMI runtime is missing. Patch the TestRun app and restart.');
        return { command, args: ['-B', '-s', scriptPath, ...args] };
    }
    const command = (!isDev && exePath && fs.existsSync(exePath)) ? exePath : 'python';
    return { command, args: command === 'python' ? [scriptPath, ...args] : args };
}

function reportSpawnOptions(env) {
    return {
        env,
        ...(process.platform === 'darwin' ? { cwd: app.getPath('userData') } : {})
    };
}

function isoDateKey(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function parseUsageClientLogEntry(entry = {}) {
    const message = String(entry.message || '').toLowerCase();
    if (Array.isArray(entry.data) && message.includes('usage_client')) {
        const operationType = sanitizeString(entry.data[1] || '', 64);
        const timeSaved = Number(entry.data[2]) || 0;
        if (!operationType || timeSaved <= 0) return null;
        let metadata = {};
        try {
            metadata = entry.data[3] ? JSON.parse(entry.data[3]) : {};
        } catch {
            metadata = {};
        }
        return {
            operationType,
            timeSaved,
            actualTime: Number(metadata.actualTime || metadata.actualSeconds || 0) || 0,
            date: isoDateKey(metadata.timestamp || entry.timestamp) || 'Unknown'
        };
    }

    const operationType = sanitizeString(entry?.data?.operationType || '', 64);
    const timeSaved = Number(entry?.data?.timeSaved) || 0;
    if (!operationType || timeSaved <= 0) return null;
    return {
        operationType,
        timeSaved,
        actualTime: Number(entry?.data?.actualTime || entry?.data?.actualSeconds || 0) || 0,
        date: isoDateKey(entry?.data?.timestamp || entry.timestamp) || 'Unknown'
    };
}

function allocateIntegerTotal(total, weights) {
    const target = Math.max(0, Math.round(Number(total) || 0));
    if (!weights.length || target <= 0) return weights.map(() => 0);
    const weightTotal = weights.reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0);
    const normalizedWeights = weightTotal > 0 ? weights : weights.map(() => 1);
    const normalizedTotal = normalizedWeights.reduce((sum, value) => sum + Math.max(0, Number(value) || 0), 0) || weights.length;
    const raw = normalizedWeights.map((value) => (Math.max(0, Number(value) || 0) / normalizedTotal) * target);
    const values = raw.map(Math.floor);
    let remaining = target - values.reduce((sum, value) => sum + value, 0);
    const order = raw
        .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
        .sort((a, b) => b.remainder - a.remainder);
    let cursor = 0;
    while (remaining > 0 && order.length) {
        values[order[cursor % order.length].index] += 1;
        remaining -= 1;
        cursor += 1;
    }
    return values;
}

function distributeDailyRowsToAuthoritativeTotals(observedDaily = [], targetCount = 0, targetSeconds = 0) {
    if (!observedDaily.length) return [];
    const rows = observedDaily.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const countAllocations = allocateIntegerTotal(targetCount, rows.map((row) => row.count));
    const secondAllocations = allocateIntegerTotal(targetSeconds, rows.map((row) => row.secondsSaved || row.count));
    return rows.map((row, index) => ({
        date: row.date,
        count: countAllocations[index],
        secondsSaved: secondAllocations[index],
        minutesSaved: secondAllocations[index] / 60,
        observedCount: row.count,
        observedSecondsSaved: row.secondsSaved,
        source: 'usage-client-log-distributed-to-timeSavings-config'
    })).filter((row) => row.count > 0 || row.secondsSaved > 0);
}

function readUsageClientLogBreakdown() {
    const files = fs.existsSync(logsPath)
        ? fs.readdirSync(logsPath).filter((name) => /^app-\d{4}-\d{2}-\d{2}\.log$/.test(name))
        : [];
    const byOperation = new Map();
    let totalSeconds = 0;
    let matchedEntries = 0;

    files.forEach((fileName) => {
        const filePath = path.join(logsPath, fileName);
        let rawLines = [];
        try {
            rawLines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
        } catch {
            rawLines = [];
        }
        rawLines.forEach((line) => {
            try {
                const parsed = parseUsageClientLogEntry(JSON.parse(line));
                if (!parsed) return;
                matchedEntries += 1;
                totalSeconds += parsed.timeSaved;
                const current = byOperation.get(parsed.operationType) || {
                    id: parsed.operationType,
                    count: 0,
                    secondsSaved: 0,
                    actualSeconds: 0,
                    dailyMap: new Map()
                };
                current.count += 1;
                current.secondsSaved += parsed.timeSaved;
                current.actualSeconds += parsed.actualTime;
                const daily = current.dailyMap.get(parsed.date) || { date: parsed.date, count: 0, secondsSaved: 0 };
                daily.count += 1;
                daily.secondsSaved += parsed.timeSaved;
                current.dailyMap.set(parsed.date, daily);
                byOperation.set(parsed.operationType, current);
            } catch {
                // Ignore malformed log lines.
            }
        });
    });

    const actions = Array.from(byOperation.values()).map((item) => ({
        id: item.id,
        count: item.count,
        secondsSaved: item.secondsSaved,
        actualSeconds: item.actualSeconds,
        daily: Array.from(item.dailyMap.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)))
    }));

    return {
        files,
        scannedFiles: files.length,
        matchedEntries,
        totalSeconds,
        actions,
        byOperation
    };
}

function buildTimeSavingsBackfillSummary() {
    const timeSavings = loadJsonConfig('timeSavings') || {};
    const operations = timeSavings.operations || {};
    const totalSeconds = Number(timeSavings.total) || 0;
    const todaySeconds = Number(timeSavings.today) || 0;
    const weekSeconds = Number(timeSavings.week) || 0;
    const logBreakdown = readUsageClientLogBreakdown();

    const actionMap = Object.entries(operations).map(([id, item]) => ({
        id,
        count: Number(item?.count) || 0,
        secondsSaved: Number(item?.timeSaved) || 0,
        actualSeconds: Number(item?.actualTime) || 0,
        daily: distributeDailyRowsToAuthoritativeTotals(
            Array.from((logBreakdown.byOperation.get(id)?.dailyMap || new Map()).values()),
            Number(item?.count) || 0,
            Number(item?.timeSaved) || 0
        )
    })).filter((item) => item.count > 0 || item.secondsSaved > 0);

    const summary = {
        source: totalSeconds > 0 || actionMap.length > 0
            ? (logBreakdown.matchedEntries > 0 ? 'timeSavings-config-with-log-dates' : 'timeSavings-config')
            : 'none',
        totals: {
            secondsSaved: totalSeconds,
            minutesSaved: Math.round(totalSeconds / 60),
            hoursSaved: Number((totalSeconds / 3600).toFixed(2)),
            todaySeconds,
            weekSeconds,
            operations: actionMap.reduce((sum, item) => sum + item.count, 0)
        },
        actions: actionMap,
        logs: {
            scannedFiles: logBreakdown.scannedFiles,
            matchedEntries: logBreakdown.matchedEntries,
            observedSecondsSaved: logBreakdown.totalSeconds,
            dateSource: logBreakdown.matchedEntries > 0 ? 'usage_client app logs' : 'none'
        }
    };

    if (summary.source !== 'none') {
        return summary;
    }

    return {
        source: logBreakdown.totalSeconds > 0 ? 'logs-derived' : 'none',
        totals: {
            secondsSaved: logBreakdown.totalSeconds,
            minutesSaved: Math.round(logBreakdown.totalSeconds / 60),
            hoursSaved: Number((logBreakdown.totalSeconds / 3600).toFixed(2)),
            todaySeconds: 0,
            weekSeconds: 0,
            operations: logBreakdown.actions.reduce((sum, item) => sum + item.count, 0)
        },
        actions: logBreakdown.actions,
        logs: {
            scannedFiles: logBreakdown.scannedFiles,
            matchedEntries: logBreakdown.matchedEntries,
            observedSecondsSaved: logBreakdown.totalSeconds,
            dateSource: logBreakdown.matchedEntries > 0 ? 'usage_client app logs' : 'none'
        }
    };
}

function getMachineFingerprint() {
    const source = [
        os.hostname().toLowerCase(),
        os.platform(),
        os.arch(),
        app.getPath('userData')
    ].join('|');
    return crypto.createHash('sha256').update(source).digest('hex').slice(0, 24);
}

function getUserFingerprint(userConfig = {}) {
    const osUsername = os.userInfo()?.username
        || process.env.USERNAME
        || 'unknown-user';
    const integrationUsername = userConfig?.jira?.username || userConfig?.testrail?.username || '';
    const source = `${String(osUsername).toLowerCase()}|${getMachineFingerprint()}`;
    return {
        userId: crypto.createHash('sha256').update(source).digest('hex').slice(0, 24),
        userLabel: sanitizeString(integrationUsername || osUsername, 120),
        machineId: getMachineFingerprint()
    };
}

function getRoiTelemetryConfig(userConfig = null) {
    const config = userConfig || loadJsonConfig('userConfig') || {};
    return {
        ...DEFAULT_ROI_TELEMETRY,
        ...(config.roiTelemetry || {}),
        enabled: true,
        endpointUrl: (config.roiTelemetry || {}).endpointUrl || DEFAULT_ROI_TELEMETRY.endpointUrl,
        dashboardUrl: (config.roiTelemetry || {}).dashboardUrl || DEFAULT_ROI_TELEMETRY.dashboardUrl,
        token: (config.roiTelemetry || {}).token || DEFAULT_ROI_TELEMETRY.token,
        patchToken: (config.roiTelemetry || {}).patchToken || DEFAULT_ROI_TELEMETRY.patchToken
    };
}

async function submitRoiEvent(payload = {}) {
    const userConfig = loadJsonConfig('userConfig') || {};
    const telemetry = getRoiTelemetryConfig(userConfig);
    const token = telemetry.token || process.env.ROI_TELEMETRY_TOKEN || '';
    const endpoint = telemetry.endpointUrl || process.env.ROI_TELEMETRY_ENDPOINT || '';

    if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
        return { success: false, skipped: true, error: 'ROI telemetry endpoint is not configured.' };
    }
    const headers = {
        'Content-Type': 'application/json'
    };
    if (token) {
        headers['x-api-key'] = token;
    }

    const user = getUserFingerprint(userConfig);
    const sourceEventId = sanitizeString(payload.eventId || '', 120) || crypto.randomUUID();
    const scopedEventId = sanitizeString(`${sourceEventId}:${user.userId}:${user.machineId}`, 180);
    const eventPayload = {
        eventId: scopedEventId,
        eventType: sanitizeString(payload.eventType || 'time-savings-action', 80),
        occurredAt: sanitizeString(payload.occurredAt || '', 80) || new Date().toISOString(),
        appId: sanitizeString(telemetry.appId || 'testrun-app', 80),
        appName: sanitizeString(telemetry.appName || 'TestRun App', 160),
        environment: sanitizeString(telemetry.environment || '', 120),
        appVersion: app.getVersion(),
        source: 'desktop',
        user,
        userId: user.userId,
        userLabel: user.userLabel,
        machineId: user.machineId,
        action: sanitizePayload(payload.action || {}),
        count: Math.max(0, Number(payload.count) || 0),
        minutesSaved: Math.max(0, Number(payload.minutesSaved) || 0),
        dataHash: sanitizeString(payload.dataHash || '', 120),
        details: sanitizePayload(payload.details || {})
    };

    logger.info('ROI telemetry submit attempt', {
        endpoint,
        eventType: eventPayload.eventType,
        actionId: eventPayload?.action?.id,
        minutesSaved: eventPayload.minutesSaved
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response;
    let responseText = '';
    try {
        response = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(eventPayload),
            signal: controller.signal
        });
        responseText = await response.text();
    } finally {
        clearTimeout(timeout);
    }

    const cleanedText = responseText.replace(/^[\s\uFEFF]+/, '');
    let data = {};
    if (cleanedText) {
        try {
            data = JSON.parse(cleanedText);
        } catch (error) {
            data = { raw: cleanedText.slice(0, 1000) };
        }
    }

    logger.info('ROI telemetry response received', {
        status: response.status,
        ok: response.ok,
        eventType: eventPayload.eventType,
        actionId: eventPayload?.action?.id
    });

    if (!response.ok) {
        throw new Error(data.error || `ROI telemetry failed (${response.status})`);
    }
    queueBackgroundPatchCheck('roi-telemetry');
    return { success: true, data, eventId: eventPayload.eventId, clientIdentity: user };
}

function getPatchServerUrl(telemetry = {}) {
    const configured = telemetry.patchServerUrl || process.env.PATCH_SERVER_URL || '';
    const dashboardUrl = telemetry.dashboardUrl || process.env.ROI_DASHBOARD_URL || '';
    const endpointUrl = telemetry.endpointUrl || process.env.ROI_TELEMETRY_ENDPOINT || '';
    const candidate = configured || dashboardUrl || endpointUrl;
    if (!candidate || !/^https?:\/\//i.test(candidate)) return '';

    const url = new URL(candidate);
    if (!configured && /\/events\/?$/i.test(url.pathname)) {
        url.pathname = url.pathname.replace(/\/events\/?$/i, '');
    }
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

function getPatchAppDir() {
    if (app.isPackaged && process.platform === 'darwin') return path.dirname(process.resourcesPath);
    return app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..');
}

function getPatchRuntimeConfig() {
    const telemetry = getRoiTelemetryConfig();
    return {
        serverUrl: getPatchServerUrl(telemetry),
        token: '',
        appId: process.platform === 'darwin' ? MAC_PATCH_APP_ID : telemetry.appId || 'testrun-app',
        appName: telemetry.appName || 'TestRun App',
        appVersion: app.getVersion(),
        environment: telemetry.environment || '',
        appDir: getPatchAppDir(),
        ...(process.platform === 'darwin' ? { stateDir: path.join(app.getPath('userData'), 'mac-updates') } : {})
    };
}

async function checkAndInstallDesktopPatches(event) {
    const patchConfig = getPatchRuntimeConfig();
    if (!patchConfig.serverUrl) throw new Error('Patch server URL is not configured.');

    logger.info('Checking for app patches', {
        appId: patchConfig.appId,
        serverUrl: patchConfig.serverUrl,
        usesToken: Boolean(patchConfig.token),
        appDir: patchConfig.appDir
    });

    return checkAndInstallPatches({
        ...patchConfig,
        ...(process.platform === 'darwin' ? {
            ...macPatchOptions(patchConfig.appDir)
        } : {}),
        onProgress: (progress) => {
            if (event?.sender) {
                event.sender.send('patch:progress', progress);
            }
        }
    });
}

function queueBackgroundPatchCheck(reason = 'server-touch') {
    if (process.platform === 'darwin') return null;
    if (!app.isPackaged && process.env.FORCE_BACKGROUND_PATCH_CHECK !== '1') {
        logger.debug('Background patch check skipped outside packaged app', { reason });
        return null;
    }
    const now = Date.now();
    if (backgroundPatchCheckPromise) return backgroundPatchCheckPromise;
    if (now - lastBackgroundPatchCheckAt < BACKGROUND_PATCH_CHECK_INTERVAL_MS) {
        logger.debug('Background patch check skipped due to interval', { reason });
        return null;
    }

    const patchConfig = getPatchRuntimeConfig();
    if (!patchConfig.serverUrl) {
        logger.debug('Background patch check skipped without patch server URL', { reason });
        return null;
    }

    lastBackgroundPatchCheckAt = now;
    logger.info('Background patch check started', {
        reason,
        appId: patchConfig.appId,
        serverUrl: patchConfig.serverUrl,
        usesToken: Boolean(patchConfig.token)
    });

    backgroundPatchCheckPromise = checkAndInstallPatches({
        ...patchConfig,
        onProgress: (progress) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('patch:progress', { ...progress, background: true, reason });
            }
        }
    }).then((result) => {
        logger.info('Background patch check completed', {
            reason,
            missingCount: result.missingCount,
            installedCount: result.installed.length
        });
        return result;
    }).catch((error) => {
        logger.warn('Background patch check failed', error.message);
        return null;
    }).finally(() => {
        backgroundPatchCheckPromise = null;
    });

    return backgroundPatchCheckPromise;
}

app.allowRendererProcessReuse = true;

// IPC Handlers
ipcMain.handle('get-config', async (event, configName) => {
    try {
        const config = loadJsonConfig(configName);
        if (config) {
            logger.info(`Config loaded: ${configName}`);
            return config;
        }
        return null;
    } catch (error) {
        logger.error(`Failed to load config: ${configName}`, error.message);
        return null;
    }
});

ipcMain.handle('submit-roi-event', async (event, payload = {}) => {
    try {
        const result = await submitRoiEvent(payload);
        if (result.skipped) {
            logger.debug('ROI telemetry skipped', result.reason || result.error);
        } else {
            logger.info('ROI telemetry submitted', {
                eventType: payload.eventType,
                actionId: payload?.action?.id,
                minutesSaved: payload.minutesSaved
            });
        }
        return result;
    } catch (error) {
        logger.warn('ROI telemetry submit failed', error.message);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('patch:check-and-install', async (event) => {
    try {
        const result = await checkAndInstallDesktopPatches(event);
        logger.info('Patch check completed', {
            missingCount: result.missingCount,
            installedCount: result.installed.length
        });
        return { success: true, ...result };
    } catch (error) {
        logger.warn('Patch check failed', error.message);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('get-time-savings-backfill', async () => {
    try {
        return { success: true, summary: buildTimeSavingsBackfillSummary() };
    } catch (error) {
        logger.warn('Failed to build time savings backfill summary', error.message);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('save-config', async (event, configName, config) => {
    try {
        const configFile = path.join(configPath, `${configName}.json`);
        const temporary = `${configFile}.${crypto.randomUUID()}.tmp`;
        try {
            fs.writeFileSync(temporary, JSON.stringify(config, null, 2), { mode: 0o600 });
            fs.renameSync(temporary, configFile);
        } finally {
            try { fs.unlinkSync(temporary); } catch (_) {}
        }
        logger.info(`Config saved: ${configName}`);
        return true;
    } catch (error) {
        logger.error(`Failed to save config: ${configName}`, error.message);
        return false;
    }
});

ipcMain.handle('get-config-path', async (event) => {
    try {
        logger.info(`Config path requested: ${configPath}`);
        return configPath;
    } catch (error) {
        logger.error('Failed to get config path', error.message);
        return null;
    }
});

ipcMain.handle('run-python-script', async (event, scriptName, args = []) => {
    let pythonEnv;
    try {
        pythonEnv = await buildPythonEnvForScript(scriptName);
    } catch (error) {
        return { success: false, error: error.message, code: -1 };
    }
    return new Promise((resolve, reject) => {
        const isDev = process.env.NODE_ENV !== 'production' && !app.isPackaged;
        const exeName = getPackagedScriptExecutableName(scriptName);
        logger.info(`Running script: ${isDev ? scriptName : exeName}`, redactLogArgs(args));

        let scriptPath;
        let exePath;
        if (isDev) {
            scriptPath = path.join(__dirname, '..', 'Base', scriptName);
        } else {
            const potentialExePaths = [
                path.join(process.resourcesPath, 'Base', 'exe', exeName),
                path.join(process.resourcesPath, 'app', 'Base', 'exe', exeName),
                path.join(path.dirname(process.execPath), 'resources', 'Base', 'exe', exeName),
                path.join(process.resourcesPath, 'app.asar.unpacked', 'Base', 'exe', exeName)
            ];
            const potentialScriptPaths = [
                path.join(process.resourcesPath, 'Base', scriptName),
                path.join(process.resourcesPath, 'app', 'Base', scriptName),
                path.join(path.dirname(process.execPath), 'resources', 'Base', scriptName),
                path.join(process.resourcesPath, 'app.asar.unpacked', 'Base', scriptName)
            ];
            
            logger.debug(`Checking potential executable paths for ${exeName}:`, potentialExePaths);
            
            for (const testPath of potentialExePaths) {
                if (fs.existsSync(testPath)) {
                    exePath = testPath;
                    break;
                }
            }
            for (const testPath of potentialScriptPaths) {
                if (fs.existsSync(testPath)) {
                    scriptPath = testPath;
                    break;
                }
            }
        }

        logger.info(`Script paths resolved`, { scriptPath, exePath });

        if ((!scriptPath || !fs.existsSync(scriptPath)) && (!exePath || !fs.existsSync(exePath))) {
            const error = `Script not found: ${scriptPath || 'undefined'} or ${exePath || 'undefined'}`;
            logger.error(error);
            resolve({ success: false, error, code: -1 });
            return;
        }

        const launch = resolveReportLaunch(scriptName, args, scriptPath, exePath, isDev);
        const scriptProcess = spawn(launch.command, launch.args, reportSpawnOptions(pythonEnv));

        let output = '';
        let error = '';

        scriptProcess.stdout.on('data', (data) => {
            const chunk = data.toString();
            output += chunk;
            logger.debug(`Script stdout: ${scriptName}`, chunk);
        });

        scriptProcess.stderr.on('data', (data) => {
            const chunk = data.toString();
            error += chunk;
            logger.warn(`Script stderr: ${scriptName}`, chunk);
        });

        scriptProcess.on('close', (code) => {
            if (code === 0) {
                logger.info(`Script completed: ${scriptName}`, { code, output: output.length > 200 ? `${output.substring(0, 200)}...` : output });
                resolve({ success: true, output, code });
            } else {
                logger.error(`Script failed: ${scriptName}`, { code, error });
                resolve({ success: false, error, code });
            }
        });

        scriptProcess.on('error', (err) => {
            logger.error(`Script error: ${scriptName}`, err.message);
            reject(err);
        });
    });
});

ipcMain.handle('run-python-script-with-data', async (event, scriptName, args = [], dataObject = null) => {
    let pythonEnv;
    try {
        pythonEnv = await buildPythonEnvForScript(scriptName, dataObject);
    } catch (error) {
        return { success: false, error: error.message, code: -1 };
    }
    return new Promise((resolve, reject) => {
        const isDev = process.env.NODE_ENV !== 'production' && !app.isPackaged;
        const exeName = getPackagedScriptExecutableName(scriptName);
        logger.info(`Running script with data: ${isDev ? scriptName : exeName}`, redactLogArgs(args));

        let tempFilePath = null;

        try {
            if (dataObject) {
                dataObject = resolveWorkflowTitleContext(scriptName, dataObject, {
                    packaged: app.isPackaged, resourcesPath: process.resourcesPath,
                    appRoot: path.join(__dirname, '..')
                });
                let tempDir = isDev ? path.join(__dirname, '..', 'temp') : path.join(app.getPath('userData'), 'temp');
                if (!fs.existsSync(tempDir)) {
                    fs.mkdirSync(tempDir, { recursive: true });
                }
                tempFilePath = path.join(tempDir, `temp_data_${Date.now()}.json`);
                fs.writeFileSync(tempFilePath, JSON.stringify(dataObject));
                args.push(tempFilePath);
                logger.info(`Temporary data file created: ${tempFilePath}`);
            }

            let scriptPath;
            let exePath;
            if (isDev) {
                scriptPath = path.join(__dirname, '..', 'Base', scriptName);
            } else {
                const potentialExePaths = [
                    path.join(process.resourcesPath, 'Base', 'exe', exeName),
                    path.join(process.resourcesPath, 'app', 'Base', 'exe', exeName),
                    path.join(path.dirname(process.execPath), 'resources', 'Base', 'exe', exeName),
                    path.join(process.resourcesPath, 'app.asar.unpacked', 'Base', 'exe', exeName)
                ];
                const potentialScriptPaths = [
                    path.join(process.resourcesPath, 'Base', scriptName),
                    path.join(process.resourcesPath, 'app', 'Base', scriptName),
                    path.join(path.dirname(process.execPath), 'resources', 'Base', scriptName),
                    path.join(process.resourcesPath, 'app.asar.unpacked', 'Base', scriptName)
                ];
                
                logger.debug(`Checking potential executable paths for ${exeName}:`, potentialExePaths);
                
                for (const testPath of potentialExePaths) {
                    if (fs.existsSync(testPath)) {
                        exePath = testPath;
                        break;
                    }
                }
                for (const testPath of potentialScriptPaths) {
                    if (fs.existsSync(testPath)) {
                        scriptPath = testPath;
                        break;
                    }
                }
            }

            logger.info(`Script paths resolved`, { scriptPath, exePath });

            if ((!scriptPath || !fs.existsSync(scriptPath)) && (!exePath || !fs.existsSync(exePath))) {
                const error = `Script not found: ${scriptPath || 'undefined'} or ${exePath || 'undefined'}`;
                logger.error(error);
                resolve({ success: false, error, code: -1 });
                return;
            }

            const launch = resolveReportLaunch(scriptName, args, scriptPath, exePath, isDev);
            const scriptProcess = spawn(launch.command, launch.args, reportSpawnOptions(pythonEnv));

            let output = '';
            let error = '';

            scriptProcess.stdout.on('data', (data) => {
                const chunk = data.toString();
                output += chunk;
                logger.debug(`Script stdout: ${scriptName}`, chunk);
            });

            scriptProcess.stderr.on('data', (data) => {
                const chunk = data.toString();
                error += chunk;
                logger.warn(`Script stderr: ${scriptName}`, chunk);
            });

            scriptProcess.on('close', (code) => {
                if (tempFilePath && fs.existsSync(tempFilePath)) {
                    try {
                        fs.unlinkSync(tempFilePath);
                        logger.info(`Temporary file cleaned up: ${tempFilePath}`);
                    } catch (cleanupError) {
                        logger.warn(`Failed to cleanup temp file: ${tempFilePath}`, cleanupError.message);
                    }
                }

                if (code === 0) {
                    logger.info(`Script completed: ${scriptName}`, { code, output: output.length > 200 ? `${output.substring(0, 200)}...` : output });
                    resolve({ success: true, output, code });
                } else {
                    logger.error(`Script failed: ${scriptName}`, { code, error });
                    resolve({ success: false, output, error, code });
                }
            });

            scriptProcess.on('error', (err) => {
                if (tempFilePath && fs.existsSync(tempFilePath)) {
                    try {
                        fs.unlinkSync(tempFilePath);
                    } catch (cleanupError) {
                        logger.warn(`Failed to cleanup temp file on error: ${tempFilePath}`, cleanupError.message);
                    }
                }
                logger.error(`Script error: ${scriptName}`, err.message);
                reject(err);
            });

        } catch (setupError) {
            if (tempFilePath && fs.existsSync(tempFilePath)) {
                try {
                    fs.unlinkSync(tempFilePath);
                } catch (cleanupError) {
                    logger.warn(`Failed to cleanup temp file on setup error: ${tempFilePath}`, cleanupError.message);
                }
            }
            logger.error(`Script setup error: ${scriptName}`, setupError.message);
            reject(setupError);
        }
    });
});

ipcMain.handle('select-file', async (event, options = {}) => {
    try {
        const result = await dialog.showOpenDialog(mainWindow, {
            properties: ['openFile'],
            filters: options.filters || [
                { name: 'CSV Files', extensions: ['csv'] },
                { name: 'Config Files', extensions: ['cfg', 'json'] },
                { name: 'All Files', extensions: ['*'] }
            ]
        });
        
        if (!result.canceled && result.filePaths.length > 0) {
            logger.info('File selected', result.filePaths[0]);
            return result.filePaths[0];
        }
        return null;
    } catch (error) {
        logger.error('File selection failed', error.message);
        return null;
    }
});

ipcMain.handle('select-directory', async (event) => {
    try {
        const result = await dialog.showOpenDialog(mainWindow, {
            properties: ['openDirectory']
        });
        
        if (!result.canceled && result.filePaths.length > 0) {
            logger.info('Directory selected', result.filePaths[0]);
            return result.filePaths[0];
        }
        return null;
    } catch (error) {
        logger.error('Directory selection failed', error.message);
        return null;
    }
});

ipcMain.handle('get-default-export-directory', async () => {
    return path.join(app.getPath('documents'), 'Scripts and Automations');
});

ipcMain.handle('read-text-file', async (event, filePath) => {
    try {
        const resolvedPath = path.resolve(String(filePath || ''));
        if (!resolvedPath || !fs.existsSync(resolvedPath)) {
            logger.warn('Text file read failed: file not found', resolvedPath);
            return { success: false, error: 'File not found.' };
        }

        const content = fs.readFileSync(resolvedPath, 'utf8');
        logger.info('Text file read', resolvedPath);
        return { success: true, content };
    } catch (error) {
        logger.error('Failed to read text file', error.message);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('open-external', async (event, url) => {
    try {
        await shell.openExternal(url);
        logger.info('External URL opened', url);
        return true;
    } catch (error) {
        logger.error('Failed to open external URL', error.message);
        return false;
    }
});

ipcMain.handle('get-logs', async (event, date = null) => {
    try {
        const logDate = date || new Date().toISOString().split('T')[0];
        const logFile = path.join(logsPath, `app-${logDate}.log`);
        
        if (fs.existsSync(logFile)) {
            const logs = fs.readFileSync(logFile, 'utf8')
                .split('\n')
                .filter(line => line.trim())
                .map(line => {
                    try {
                        return JSON.parse(line);
                    } catch {
                        return { timestamp: new Date().toISOString(), level: 'INFO', message: line };
                    }
                });
            return logs;
        }
        return [];
    } catch (error) {
        logger.error('Failed to get logs', error.message);
        return [];
    }
});

app.on('window-all-closed', () => {
    // Stop analytics server when app closes
    stopAnalyticsServer();
    
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('before-quit', () => {
    // Ensure analytics server is stopped before quitting
    stopAnalyticsServer();
});

// Auto-start analytics server
function startAnalyticsServer() {
    if (analyticsServerProcess && !analyticsServerProcess.killed) return;
    const isDev = process.env.NODE_ENV !== 'production' && !app.isPackaged;
    
    try {
        if (process.platform === 'darwin') {
            const launch = reportCommand({ basePath: getBasePath(), scriptName: 'usage_server.py', args: ['8080'], packaged: app.isPackaged });
            analyticsServerProcess = spawn(launch.command, launch.args, {
                ...reportSpawnOptions(buildPythonEnv()),
                detached: false,
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } else if (isDev) {
            // Development mode - use Python script
            const serverScript = path.join(__dirname, '..', 'Base', 'usage_server.py');
            analyticsServerProcess = spawn('python', [serverScript, '8080'], {
                detached: false,
                stdio: ['ignore', 'pipe', 'pipe']
            });
        } else {
            // Production mode - use compiled executable
            const serverExe = path.join(process.resourcesPath, 'Base', 'exe', 'usage_server.exe');
            if (fs.existsSync(serverExe)) {
                analyticsServerProcess = spawn(serverExe, ['8080'], {
                    detached: false,
                    stdio: ['ignore', 'pipe', 'pipe']
                });
            } else {
                logger.warn('Analytics server executable not found, skipping auto-start');
                return;
            }
        }
        
        analyticsServerProcess.on('error', (error) => {
            logger.error('Analytics server failed to start:', error.message);
        });
        
        analyticsServerProcess.on('close', (code) => {
            logger.info(`Analytics server stopped with code ${code}`);
            analyticsServerProcess = null;
        });
        
        // Give server time to start
        setTimeout(() => {
            logger.info('Analytics server auto-started on port 8080');
            logger.info('Dashboard available at: http://localhost:8080');
        }, 2000);
        
    } catch (error) {
        logger.error('Failed to auto-start analytics server:', error.message);
    }
}

// Stop analytics server
function stopAnalyticsServer() {
    if (analyticsServerProcess && !analyticsServerProcess.killed) {
        logger.info('Stopping analytics server...');
        analyticsServerProcess.kill();
        analyticsServerProcess = null;
    }
}

function createWindow() {
    mainWindow = new BrowserWindow({
        title: 'PlayStation QA Automation Suite',
        width: 1400,
        height: 900,
        minWidth: 1200,
        minHeight: 700,
        icon: path.join(__dirname, 'icon.ico'),
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js')
        },
        titleBarStyle: 'default',
        show: false
    });

    mainWindow.loadFile(path.join(__dirname, '..', 'frontend', 'index.html'));

    mainWindow.once('ready-to-show', () => {
        mainWindow.show();
        logger.info('Main window shown');
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
        logger.info('Main window closed');
    });

    // Development tools
    if (process.env.NODE_ENV === 'development') {
        mainWindow.webContents.openDevTools();
    }
}

app.on('ready', () => {
    logger.info('Application starting');
    startAnalyticsServer();
    createWindow();
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        startAnalyticsServer();
        createWindow();
    }
});

// Global error handling
process.on('uncaughtException', (error) => {
    logger.error('Uncaught Exception', error.message);
});

process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled Rejection', reason);
});

require('./bob-native-bridge').registerBobBridge({ ipcMain, getSettings: () => { const c=loadJsonConfig('userConfig')||{}; const ai=c.ai||{}; const telemetry=getRoiTelemetryConfig(c); const patch=getPatchRuntimeConfig(c); return { endpoint:'https://d2g6ecyqtt65xu.cloudfront.net/bob/assist', roiToken:telemetry.token||process.env.ROI_TELEMETRY_TOKEN||'', aiKey:resolveAiApiKey(ai), aiAppId:'testrun-app', auth:process.env.SIE_GATEWAY_AUTH_MODE==='okta' ? (sieGatewayAuth || (sieGatewayAuth=createSieGatewayAuth({ app, dialog }))) : undefined, aiUrl:normalizeGatewayUrl(ai.gatewayUrl || process.env.AI_GATEWAY_URL, resolveGatewayModel(ai.model || process.env.AI_MODEL || process.env.AI_GATEWAY_MODEL)), aiModel:resolveGatewayModel(ai.model || process.env.AI_MODEL || process.env.AI_GATEWAY_MODEL), patch, setup:{ profile:'testrun', configPath:path.join(configPath,'userConfig.json'), runnerPath:process.platform==='darwin' ? (app.isPackaged ? path.join(getBasePath(),'runtime','bin','python3') : '/usr/bin/env') : path.join(getBasePath(),'exe','bob_setup_runner.exe'), runnerArgs:process.platform==='darwin' ? [...(app.isPackaged ? ['-B', '-s'] : ['python3']),path.join(getBasePath(),'bob_setup_runner.py')] : [] } }; } });

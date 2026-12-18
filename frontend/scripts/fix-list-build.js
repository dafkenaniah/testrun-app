// Fix List Build - Creates TestRail-ready CSV files from build workbooks

let fixListBuildListenersBound = false;

function initializeFixListBuildTab() {
    loadFixListBuildConfiguration();
    if (!fixListBuildListenersBound) {
        setupFixListBuildEventListeners();
        fixListBuildListenersBound = true;
    }
    console.log('Fix List Build tab initialized');
}

function loadFixListBuildConfiguration() {
    const buildConfig = AppState.config.fixListBuild || {};
    const aiConfig = normalizeSieAiConfig(AppState.config.ai || {});
    AppState.config.ai = aiConfig;
    const testrailConfig = AppState.config.testrail || {};

    setInputValue('fixListWorkbookPath', buildConfig.sourcePath || '');
    setInputValue('fixListOutputDirectory', buildConfig.outputDirectory || '');
    setInputValue('fixListYamlPath', buildConfig.titleYamlPath || '');
    setInputValue('fixListPromptTemplatePath', buildConfig.promptTemplatePath || '');
    setCheckboxValue('fixListExcludeCbRows', true);

    setInputValue('fixListAiProvider', aiConfig.provider || 'sie-ai-gateway');
    setInputValue('fixListAiModel', aiConfig.model || 'claude-sonnet-5');
    setInputValue('fixListGatewayUrl', aiConfig.gatewayUrl || 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages');
    setInputValue('fixListApiKey', aiConfig.apiKey || '');

    setInputValue('fixListTestrailUrl', testrailConfig.url || '');
    setInputValue('fixListTestrailUsername', testrailConfig.username || '');
    setInputValue('fixListTestrailPassword', testrailConfig.password || '');
    setInputValue('fixListProjectId', testrailConfig.projectId || '');
    setInputValue('fixListSuiteId', testrailConfig.suiteId || '');
    setInputValue('fixListTestRunName', buildConfig.customTestRunName || '');
    setCheckboxValue('fixListCreateTestPlan', buildConfig.createTestPlan !== false);
    setCheckboxValue('fixListGroupByPlatform', buildConfig.groupByPlatform !== false);
}

function setupFixListBuildEventListeners() {
    [
        'fixListWorkbookPath',
        'fixListOutputDirectory',
        'fixListYamlPath',
        'fixListPromptTemplatePath',
        'fixListAiProvider',
        'fixListAiModel',
        'fixListGatewayUrl',
        'fixListApiKey',
        'fixListTestrailUrl',
        'fixListTestrailUsername',
        'fixListTestrailPassword',
        'fixListProjectId',
        'fixListSuiteId',
        'fixListTestRunName'
    ].forEach((id) => {
        const element = document.getElementById(id);
        if (!element) return;
        element.addEventListener('change', saveFixListBuildConfig);
        element.addEventListener('input', saveFixListBuildConfig);
    });

    const excludeCb = document.getElementById('fixListExcludeCbRows');
    if (excludeCb) {
        excludeCb.addEventListener('change', saveFixListBuildConfig);
    }

    ['fixListCreateTestPlan', 'fixListGroupByPlatform'].forEach((id) => {
        const element = document.getElementById(id);
        if (!element) return;
        element.addEventListener('change', saveFixListBuildConfig);
    });
}

function setInputValue(id, value) {
    const element = document.getElementById(id);
    if (element) {
        element.value = value || '';
    }
}

function setCheckboxValue(id, value) {
    const element = document.getElementById(id);
    if (element) {
        element.checked = !!value;
    }
}

async function saveFixListBuildConfig() {
    AppState.config.fixListBuild = {
        ...(AppState.config.fixListBuild || {}),
        sourcePath: getValue('fixListWorkbookPath'),
        outputDirectory: getValue('fixListOutputDirectory'),
        titleYamlPath: getValue('fixListYamlPath'),
        promptTemplatePath: getValue('fixListPromptTemplatePath'),
        excludeCbRows: true,
        createTestPlan: document.getElementById('fixListCreateTestPlan')?.checked !== false,
        groupByPlatform: document.getElementById('fixListGroupByPlatform')?.checked !== false,
        customTestRunName: getValue('fixListTestRunName')
    };

    AppState.config.ai = normalizeSieAiConfig({
        ...(AppState.config.ai || {}),
        provider: getValue('fixListAiProvider') || 'sie-ai-gateway',
        model: getValue('fixListAiModel') || 'claude-sonnet-5',
        gatewayUrl: getValue('fixListGatewayUrl') || 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages',
        apiKey: getValue('fixListApiKey'),
        apiKeyEnvVar: (AppState.config.ai?.apiKeyEnvVar || 'SBG_TOKEN'),
        timeoutSeconds: AppState.config.ai?.timeoutSeconds || 180,
        attempts: AppState.config.ai?.attempts || 3
    });

    AppState.config.testrail = {
        ...(AppState.config.testrail || {}),
        url: getValue('fixListTestrailUrl'),
        username: getValue('fixListTestrailUsername'),
        password: getValue('fixListTestrailPassword'),
        projectId: getValue('fixListProjectId'),
        suiteId: getValue('fixListSuiteId')
    };

    await window.electronAPI.saveConfig('userConfig', AppState.config);
}

function getValue(id) {
    return document.getElementById(id)?.value?.trim() || '';
}

function getSelectedPath(result) {
    if (!result) {
        return '';
    }
    if (typeof result === 'string') {
        return result;
    }
    if (!result.canceled && Array.isArray(result.filePaths) && result.filePaths[0]) {
        return result.filePaths[0];
    }
    return '';
}

function buildFixListPayload(mode = 'build') {
    return {
        mode,
        sourcePath: getValue('fixListWorkbookPath'),
        outputDirectory: getValue('fixListOutputDirectory'),
        titleYamlPath: getValue('fixListYamlPath'),
        promptTemplatePath: getValue('fixListPromptTemplatePath'),
        excludeCbRows: true
    };
}

function ensureFixListWorkbookSelected() {
    const sourcePath = getValue('fixListWorkbookPath');
    if (!sourcePath) {
        showToast('warning', 'Workbook Required', 'Select the build workbook before running Fix List Build.');
        return false;
    }
    return true;
}

async function selectFixListWorkbook() {
    const result = await window.electronAPI.selectFile({
        title: 'Select Build Workbook',
        filters: [{ name: 'Excel Files', extensions: ['xlsx', 'xlsm', 'xls'] }]
    });
    const selectedPath = getSelectedPath(result);

    if (selectedPath) {
        setInputValue('fixListWorkbookPath', selectedPath);
        await saveFixListBuildConfig();
    }
}

async function selectFixListOutputDirectory() {
    const result = await window.electronAPI.selectDirectory();
    const selectedPath = getSelectedPath(result);

    if (selectedPath) {
        setInputValue('fixListOutputDirectory', selectedPath);
        await saveFixListBuildConfig();
    }
}

async function selectFixListYamlOverride() {
    const result = await window.electronAPI.selectFile({
        title: 'Select Title YAML Override',
        filters: [{ name: 'YAML Files', extensions: ['yaml', 'yml'] }]
    });
    const selectedPath = getSelectedPath(result);

    if (selectedPath) {
        setInputValue('fixListYamlPath', selectedPath);
        await saveFixListBuildConfig();
    }
}

async function selectFixListPromptOverride() {
    const result = await window.electronAPI.selectFile({
        title: 'Select Prompt Template Override',
        filters: [{ name: 'Prompt Files', extensions: ['txt', 'md'] }]
    });
    const selectedPath = getSelectedPath(result);

    if (selectedPath) {
        setInputValue('fixListPromptTemplatePath', selectedPath);
        await saveFixListBuildConfig();
    }
}

async function buildFixListCsv() {
    const startTime = Date.now();
    if (!ensureFixListWorkbookSelected()) {
        return;
    }

    await saveFixListBuildConfig();
    setFixListBuildProgress({
        visible: true,
        text: 'Building TestRail CSV...',
        percent: 20,
        clearLog: true
    });
    appendFixListBuildLog('Starting Fix List Build.');

    try {
        const result = await window.electronAPI.runPythonScriptWithData(
            'fix_list_build.py',
            [],
            buildFixListPayload('build')
        );

        if (!result.success) {
            throw new Error(result.error || 'Fix List Build failed before returning output.');
        }

        const data = parseJsonOutput(result.output);
        if (!data.success) {
            throw new Error(data.error || 'Fix List Build did not report success.');
        }

        setInputValue('fixListOutputCsvPath', data.csv_path || '');
        setFixListBuildProgress({
            visible: true,
            text: `Build complete. ${data.row_count || 0} rows generated.`,
            percent: 100
        });
        appendFixListBuildLog(`CSV created: ${data.csv_path}`);
        appendFixListBuildLog(`Rows generated: ${data.row_count || 0}`);
        const ignoredCbRows = Number(data.ignored_cb_source_row_count || 0) + Number(data.ignored_cb_output_row_count || 0);
        if (ignoredCbRows > 0) {
            appendFixListBuildLog(`CB-tracked rows excluded: ${ignoredCbRows}`);
        }
        appendFixListBuildLog(`Title YAML: ${data.title_yaml_path}`);
        appendFixListBuildLog(`Prompt template: ${data.prompt_template_path}`);
        if (data.ai_usage?.usedAi) {
            const totalTokens = data.ai_usage.totalTokens || data.ai_usage.total_tokens || 0;
            const estimatedCost = data.ai_usage.estimatedCostUsd || data.ai_usage.estimated_cost_usd || 0;
            appendFixListBuildLog(`AI usage: ${totalTokens} tokens, estimated cost $${Number(estimatedCost || 0).toFixed(4)}`);
        }

        if (data.used_fallback) {
            appendFixListBuildLog(`Fallback mode used: ${data.llm_error || 'Unknown LLM error.'}`);
            showToast('warning', 'Built With Fallback', 'CSV was generated with fallback logic because the AI response could not be used.');
        } else {
            showToast('success', 'Fix List CSV Built', `Generated ${data.row_count || 0} TestRail rows.`);
        }

        if (typeof window.trackOperation === 'function') {
            const actualTime = Math.floor((Date.now() - startTime) / 1000);
            const manualSeconds = 900;
            const timeSaved = Math.max(0, manualSeconds - actualTime);
            window.trackOperation('fixListBuild', timeSaved, {
                rowCount: data.row_count || 0,
                usedFallback: !!data.used_fallback,
                csvPath: data.csv_path || '',
                sourcePath: getValue('fixListWorkbookPath'),
                manualEstimateSeconds: manualSeconds,
                actualSeconds: actualTime,
                aiUsage: data.ai_usage || { usedAi: false },
                tokenCount: data.ai_usage?.totalTokens || data.ai_usage?.total_tokens || 0,
                estimatedCostUsd: data.ai_usage?.estimatedCostUsd || data.ai_usage?.estimated_cost_usd || 0
            });
        }
    } catch (error) {
        console.error('Fix List Build failed:', error);
        setFixListBuildProgress({
            visible: true,
            text: 'Build failed.',
            percent: 100
        });
        appendFixListBuildLog(`Error: ${error.message}`);
        showToast('error', 'Fix List Build Failed', error.message || 'The CSV build failed.');
    }
}

async function previewFixListPrompt() {
    if (!ensureFixListWorkbookSelected()) {
        return;
    }

    await saveFixListBuildConfig();
    setFixListBuildProgress({
        visible: true,
        text: 'Generating prompt preview...',
        percent: 35,
        clearLog: false
    });
    appendFixListBuildLog('Generating prompt preview.');

    try {
        const result = await window.electronAPI.runPythonScriptWithData(
            'fix_list_build.py',
            [],
            buildFixListPayload('preview_prompt')
        );

        if (!result.success) {
            throw new Error(result.error || 'Prompt preview failed before returning output.');
        }

        const data = parseJsonOutput(result.output);
        if (!data.success) {
            throw new Error(data.error || 'Prompt preview did not report success.');
        }

        setFixListBuildProgress({
            visible: true,
            text: 'Prompt preview ready.',
            percent: 100
        });
        appendFixListBuildLog('Prompt preview created.');
        showPromptPreviewModal(data.prompt || '');
    } catch (error) {
        console.error('Prompt preview failed:', error);
        appendFixListBuildLog(`Prompt preview error: ${error.message}`);
        showToast('error', 'Prompt Preview Failed', error.message || 'Could not preview the prompt.');
    }
}

async function uploadFixListCsvToTestRail() {
    const startTime = Date.now();
    const csvPath = getValue('fixListOutputCsvPath');
    if (!csvPath) {
        showToast('warning', 'CSV Required', 'Build the Fix List CSV before uploading to TestRail.');
        return;
    }

    await saveFixListBuildConfig();
    setFixListBuildProgress({
        visible: true,
        text: 'Uploading Fix List CSV to TestRail...',
        percent: 10,
        clearLog: false
    });
    appendFixListBuildLog(`Preparing TestRail upload from ${csvPath}`);

    try {
        const readResult = await window.electronAPI.readTextFile(csvPath);
        if (!readResult?.success) {
            throw new Error(readResult?.error || 'Could not read the generated CSV.');
        }
        const csvContent = typeof cleanCSVContent === 'function'
            ? cleanCSVContent(String(readResult.content || '').replace(/^\uFEFF/, ''))
            : String(readResult.content || '').replace(/^\uFEFF/, '');
        const importData = {
            testrailConfig: {
                url: getValue('fixListTestrailUrl'),
                username: getValue('fixListTestrailUsername'),
                password: getValue('fixListTestrailPassword'),
                projectId: getValue('fixListProjectId'),
                suiteId: getValue('fixListSuiteId') || ''
            },
            csvContent,
            options: {
                createTestPlan: document.getElementById('fixListCreateTestPlan')?.checked !== false,
                customTestRunName: getValue('fixListTestRunName') || null
            }
        };

        if (!importData.testrailConfig.url || !importData.testrailConfig.username || !importData.testrailConfig.password || !importData.testrailConfig.projectId) {
            throw new Error('Fill in the Fix List TestRail URL, username, password, and project ID before uploading.');
        }

        appendFixListBuildLog('Starting Fix List-specific TestRail import.');
        setFixListBuildProgress({
            visible: true,
            text: 'Creating Fix List sections and run in TestRail...',
            percent: 35
        });

        const result = await window.electronAPI.runPythonScriptWithData(
            'fix_list_testrail_import.py',
            [],
            importData
        );

        if (!result.success) {
            throw new Error(result.error || 'Fix List TestRail import failed before returning output.');
        }

        const scriptResult = parseJsonOutput(result.output);
        if (!scriptResult.success) {
            throw new Error(scriptResult.error || 'Fix List TestRail import did not report success.');
        }

        const data = scriptResult.data || {};
        renderTestRailResults('fixListTestRailResults', scriptResult, importData.testrailConfig.url);
        setFixListBuildProgress({
            visible: true,
            text: `Upload complete. ${data.total_cases || 0} cases created.`,
            percent: 100
        });
        appendFixListBuildLog(`Cases created: ${data.total_cases || 0}`);
        appendFixListBuildLog(`Suite ID: ${data.suite_id || 'n/a'}`);
        appendFixListBuildLog(`Run ID: ${data.run_id || 'n/a'}`);
        if (data.url) {
            appendFixListBuildLog(`Run URL: ${data.url}`);
        }
        if (typeof window.trackOperation === 'function') {
            const actualTime = Math.floor((Date.now() - startTime) / 1000);
            const manualSeconds = 2700;
            const timeSaved = Math.max(0, manualSeconds - actualTime);
            window.trackOperation('fixListTestrailImport', timeSaved, {
                totalCases: data.total_cases || 0,
                suiteId: data.suite_id || null,
                runId: data.run_id || null,
                planId: data.plan_id || null,
                manualEstimateSeconds: manualSeconds,
                actualSeconds: actualTime,
                csvPath
            });
        }
        showToast('success', 'Fix List Uploaded', `Created ${data.total_cases || 0} Fix List cases in TestRail.`);
    } catch (error) {
        console.error('Fix List TestRail upload failed:', error);
        setFixListBuildProgress({
            visible: true,
            text: 'TestRail upload failed.',
            percent: 100
        });
        appendFixListBuildLog(`Upload error: ${error.message}`);
        showToast('error', 'Fix List Upload Failed', error.message || 'The TestRail upload failed.');
    }
}

function parseJsonOutput(output) {
    const trimmed = String(output || '').trim();
    if (!trimmed) {
        throw new Error('The Python script returned no output.');
    }

    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
            return JSON.parse(lines[index]);
        } catch (error) {
            // Ignore non-JSON lines and continue scanning upward.
        }
    }

    return JSON.parse(trimmed);
}

function showPromptPreviewModal(promptText) {
    const modalContent = `
        <div class="fix-list-preview">
            <p>Prompt preview for the current workbook and bundled MLB27 context.</p>
            <textarea id="fixListPromptPreviewText" class="ps-textarea" style="min-height: 420px;"></textarea>
        </div>
    `;

    showModal('Fix List Prompt Preview', modalContent, [
        {
            text: 'Close',
            type: 'secondary',
            onclick: closeModal
        }
    ]);

    const textarea = document.getElementById('fixListPromptPreviewText');
    if (textarea) {
        textarea.value = promptText;
    }
}

function clearFixListOutput() {
    setInputValue('fixListOutputCsvPath', '');
    setFixListBuildProgress({
        visible: false,
        text: 'Waiting to start...',
        percent: 0,
        clearLog: true
    });
}

function setFixListBuildProgress({ visible, text, percent, clearLog = false }) {
    const container = document.getElementById('fixListBuildProgress');
    const textElement = document.getElementById('fixListBuildProgressText');
    const progressBar = document.getElementById('fixListBuildProgressBar');
    const logElement = document.getElementById('fixListBuildLog');

    if (container) {
        container.style.display = visible ? 'block' : 'none';
    }
    if (textElement) {
        textElement.textContent = text || 'Waiting to start...';
    }
    if (progressBar) {
        progressBar.style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
    }
    if (clearLog && logElement) {
        logElement.innerHTML = '';
    }
}

function appendFixListBuildLog(message) {
    const logElement = document.getElementById('fixListBuildLog');
    if (!logElement) {
        return;
    }

    const timestamp = new Date().toLocaleTimeString();
    const line = document.createElement('div');
    line.textContent = `[${timestamp}] ${message}`;
    logElement.appendChild(line);
    logElement.scrollTop = logElement.scrollHeight;
}

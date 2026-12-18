// Test Design - Creates 5-column TestRail CSV files from QA notes, feedback, or Jira issues.

let testDesignListenersBound = false;

function initializeTestDesignTab() {
    loadTestDesignConfiguration();
    if (!testDesignListenersBound) {
        setupTestDesignEventListeners();
        testDesignListenersBound = true;
    }
    console.log('Test Design tab initialized');
}

function loadTestDesignConfiguration() {
    const designConfig = AppState.config.testDesign || {};
    const aiConfig = normalizeSieAiConfig(AppState.config.ai || {});
    AppState.config.ai = aiConfig;
    const testrailConfig = AppState.config.testrail || {};

    setTestDesignInputValue('testDesignTaskName', designConfig.taskName || '');
    setTestDesignInputValue('testDesignJiraReference', designConfig.jiraReference || '');
    setTestDesignInputValue('testDesignInput', designConfig.testDesignText || '');
    setTestDesignInputValue('testDesignTaskLinks', designConfig.taskLinks || '');
    setTestDesignInputValue('testDesignFeedbackNotes', designConfig.feedbackNotes || '');
    setTestDesignInputValue('testDesignOutputDirectory', designConfig.outputDirectory || '');
    setTestDesignInputValue('testDesignYamlPath', designConfig.titleYamlPath || '');
    setTestDesignInputValue('testDesignGeneratorYamlPath', designConfig.generatorYamlPath || '');
    setTestDesignInputValue('testDesignOutputCsvPath', designConfig.outputCsvPath || '');

    setTestDesignInputValue('testDesignAiProvider', aiConfig.provider || 'sie-ai-gateway');
    setTestDesignInputValue('testDesignAiModel', aiConfig.model || 'claude-sonnet-5');
    setTestDesignInputValue('testDesignGatewayUrl', aiConfig.gatewayUrl || 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages');
    setTestDesignInputValue('testDesignApiKey', aiConfig.apiKey || '');

    setTestDesignInputValue('testDesignTestrailUrl', testrailConfig.url || '');
    setTestDesignInputValue('testDesignTestrailUsername', testrailConfig.username || '');
    setTestDesignInputValue('testDesignTestrailPassword', testrailConfig.password || '');
    setTestDesignInputValue('testDesignProjectId', testrailConfig.projectId || '');
    setTestDesignInputValue('testDesignSuiteId', testrailConfig.suiteId || '');
    setTestDesignInputValue('testDesignTestRunName', designConfig.customTestRunName || '');
    setTestDesignCheckboxValue('testDesignCreateTestPlan', designConfig.createTestPlan !== false);
}

function setupTestDesignEventListeners() {
    [
        'testDesignTaskName',
        'testDesignJiraReference',
        'testDesignInput',
        'testDesignTaskLinks',
        'testDesignFeedbackNotes',
        'testDesignOutputDirectory',
        'testDesignYamlPath',
        'testDesignGeneratorYamlPath',
        'testDesignAiProvider',
        'testDesignAiModel',
        'testDesignGatewayUrl',
        'testDesignApiKey',
        'testDesignTestrailUrl',
        'testDesignTestrailUsername',
        'testDesignTestrailPassword',
        'testDesignProjectId',
        'testDesignSuiteId',
        'testDesignTestRunName'
    ].forEach((id) => {
        const element = document.getElementById(id);
        if (!element) return;
        element.addEventListener('change', saveTestDesignConfig);
        element.addEventListener('input', saveTestDesignConfig);
    });

    document.getElementById('testDesignCreateTestPlan')?.addEventListener('change', saveTestDesignConfig);
}

function setTestDesignInputValue(id, value) {
    const element = document.getElementById(id);
    if (element) element.value = value || '';
}

function setTestDesignCheckboxValue(id, value) {
    const element = document.getElementById(id);
    if (element) element.checked = !!value;
}

function getTestDesignValue(id) {
    return document.getElementById(id)?.value?.trim() || '';
}

async function saveTestDesignConfig() {
    AppState.config.testDesign = {
        ...(AppState.config.testDesign || {}),
        taskName: getTestDesignValue('testDesignTaskName'),
        jiraReference: getTestDesignValue('testDesignJiraReference'),
        testDesignText: getTestDesignValue('testDesignInput'),
        taskLinks: getTestDesignValue('testDesignTaskLinks'),
        feedbackNotes: getTestDesignValue('testDesignFeedbackNotes'),
        outputDirectory: getTestDesignValue('testDesignOutputDirectory'),
        titleYamlPath: getTestDesignValue('testDesignYamlPath'),
        generatorYamlPath: getTestDesignValue('testDesignGeneratorYamlPath'),
        outputCsvPath: getTestDesignValue('testDesignOutputCsvPath'),
        createTestPlan: document.getElementById('testDesignCreateTestPlan')?.checked !== false,
        customTestRunName: getTestDesignValue('testDesignTestRunName')
    };

    AppState.config.ai = normalizeSieAiConfig({
        ...(AppState.config.ai || {}),
        provider: getTestDesignValue('testDesignAiProvider') || 'sie-ai-gateway',
        model: getTestDesignValue('testDesignAiModel') || 'claude-sonnet-5',
        gatewayUrl: getTestDesignValue('testDesignGatewayUrl') || 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages',
        apiKey: getTestDesignValue('testDesignApiKey'),
        apiKeyEnvVar: (AppState.config.ai?.apiKeyEnvVar || 'SBG_TOKEN'),
        timeoutSeconds: AppState.config.ai?.timeoutSeconds || 180,
        attempts: AppState.config.ai?.attempts || 3
    });

    AppState.config.testrail = {
        ...(AppState.config.testrail || {}),
        url: getTestDesignValue('testDesignTestrailUrl'),
        username: getTestDesignValue('testDesignTestrailUsername'),
        password: getTestDesignValue('testDesignTestrailPassword'),
        projectId: getTestDesignValue('testDesignProjectId'),
        suiteId: getTestDesignValue('testDesignSuiteId')
    };

    await window.electronAPI.saveConfig('userConfig', AppState.config);
}

function getTestDesignSelectedPath(result) {
    if (!result) return '';
    if (typeof result === 'string') return result;
    if (!result.canceled && Array.isArray(result.filePaths) && result.filePaths[0]) return result.filePaths[0];
    return '';
}

async function selectTestDesignOutputDirectory() {
    const result = await window.electronAPI.selectDirectory();
    const selectedPath = getTestDesignSelectedPath(result);
    if (selectedPath) {
        setTestDesignInputValue('testDesignOutputDirectory', selectedPath);
        await saveTestDesignConfig();
    }
}

async function selectTestDesignYamlOverride() {
    const result = await window.electronAPI.selectFile({
        title: 'Select Title YAML Override',
        filters: [{ name: 'YAML Files', extensions: ['yaml', 'yml'] }]
    });
    const selectedPath = getTestDesignSelectedPath(result);
    if (selectedPath) {
        setTestDesignInputValue('testDesignYamlPath', selectedPath);
        await saveTestDesignConfig();
    }
}

async function selectTestDesignGeneratorYamlOverride() {
    const result = await window.electronAPI.selectFile({
        title: 'Select Test Design Generator YAML Override',
        filters: [{ name: 'YAML Files', extensions: ['yaml', 'yml'] }]
    });
    const selectedPath = getTestDesignSelectedPath(result);
    if (selectedPath) {
        setTestDesignInputValue('testDesignGeneratorYamlPath', selectedPath);
        await saveTestDesignConfig();
    }
}

async function buildTestDesignPayload(mode = 'build', includeFeedback = false) {
    const existingCsvContent = includeFeedback ? await readCurrentTestDesignCsvContent() : '';
    return {
        mode,
        taskName: getTestDesignValue('testDesignTaskName') || 'Test Design',
        testDesignText: getTestDesignValue('testDesignInput'),
        jiraReference: getTestDesignValue('testDesignJiraReference'),
        taskLinks: getTestDesignValue('testDesignTaskLinks'),
        feedbackNotes: includeFeedback ? getTestDesignValue('testDesignFeedbackNotes') : '',
        existingCsvContent,
        outputDirectory: getTestDesignValue('testDesignOutputDirectory'),
        titleYamlPath: getTestDesignValue('testDesignYamlPath'),
        generatorYamlPath: getTestDesignValue('testDesignGeneratorYamlPath'),
        jiraConfig: AppState.config.jira || {},
        fieldMappings: AppState.config.fieldMappings || {}
    };
}

function ensureTestDesignSourceSelected() {
    if (!getTestDesignValue('testDesignInput') && !getTestDesignValue('testDesignJiraReference')) {
        showToast('warning', 'Source Required', 'Enter QA notes or a Jira bug/link before generating Test Design cases.');
        return false;
    }
    return true;
}

async function readCurrentTestDesignCsvContent() {
    const csvPath = getTestDesignValue('testDesignOutputCsvPath');
    if (!csvPath) return '';
    const readResult = await window.electronAPI.readTextFile(csvPath);
    if (!readResult?.success) {
        appendTestDesignLog(`Current CSV could not be read for feedback: ${readResult?.error || 'Unknown error'}`);
        return '';
    }
    return String(readResult.content || '').replace(/^\uFEFF/, '');
}

async function buildTestDesignCsv() {
    await runTestDesignBuild(false);
}

async function applyTestDesignFeedback() {
    if (!getTestDesignValue('testDesignFeedbackNotes')) {
        showToast('warning', 'Feedback Required', 'Enter adjustment notes before applying feedback.');
        return;
    }
    await runTestDesignBuild(true);
}

async function runTestDesignBuild(includeFeedback) {
    const startTime = Date.now();
    if (!ensureTestDesignSourceSelected()) return;

    await saveTestDesignConfig();
    setTestDesignProgress({
        visible: true,
        text: includeFeedback ? 'Applying Test Design feedback...' : 'Generating Test Design CSV...',
        percent: 20,
        clearLog: !includeFeedback
    });
    appendTestDesignLog(includeFeedback ? 'Starting feedback adjustment pass.' : 'Starting Test Design CSV generation.');

    try {
        const result = await window.electronAPI.runPythonScriptWithData(
            'test_design_csv_build.py',
            [],
            await buildTestDesignPayload('build', includeFeedback)
        );

        if (!result.success) {
            throw new Error(result.error || 'Test Design build failed before returning output.');
        }

        const data = parseTestDesignJsonOutput(result.output);
        if (!data.success) {
            throw new Error(data.error || 'Test Design build did not report success.');
        }

        setTestDesignInputValue('testDesignOutputCsvPath', data.csv_path || '');
        await saveTestDesignConfig();
        updateTestDesignAiUsage(data.ai_usage);
        updateTestDesignJiraStatus(data.jira_context);

        setTestDesignProgress({
            visible: true,
            text: `Build complete. ${data.row_count || 0} rows generated.`,
            percent: 100
        });
        appendTestDesignLog(`CSV created: ${data.csv_path}`);
        appendTestDesignLog(`Rows generated: ${data.row_count || 0}`);
        appendTestDesignLog(`Title YAML: ${data.title_yaml_path}`);
        appendTestDesignLog(`Generator YAML: ${data.generator_yaml_path}`);
        appendTestDesignAiUsageLog(data.ai_usage);
        if (data.jira_context?.provided) {
            appendTestDesignLog(data.jira_context.resolved
                ? `Jira issue resolved: ${data.jira_context.issue_key}`
                : `Jira issue not resolved: ${data.jira_context.error || 'Unknown error'}`);
        }

        if (data.used_fallback) {
            appendTestDesignLog(`Fallback mode used: ${data.llm_error || 'Unknown AI error.'}`);
            showToast('warning', 'Built With Fallback', 'CSV was generated with fallback logic because the AI response could not be used.');
        } else {
            showToast('success', includeFeedback ? 'Feedback Applied' : 'Test Design CSV Built', `Generated ${data.row_count || 0} TestRail rows.`);
        }

        if (typeof window.trackOperation === 'function') {
            const actualTime = Math.floor((Date.now() - startTime) / 1000);
            const manualSeconds = includeFeedback ? 900 : 1800;
            const operationType = includeFeedback ? 'testDesignFeedback' : 'testDesignCsvBuild';
            const aiUsage = normalizeTestDesignAiUsage(data.ai_usage);
            window.trackOperation(operationType, Math.max(0, manualSeconds - actualTime), {
                action: includeFeedback ? 'Apply Test Design Feedback' : 'Generate Test Design CSV',
                timeSavingsBasis: includeFeedback
                    ? 'Manual feedback pass estimated at 15 minutes for CSV review, edits, and formatting.'
                    : 'Manual test design estimated at 30 minutes for notes review, case breakdown, sectioning, and CSV formatting.',
                manualEstimateSeconds: manualSeconds,
                actualSeconds: actualTime,
                rowCount: data.row_count || 0,
                usedFallback: !!data.used_fallback,
                csvPath: data.csv_path || '',
                jiraIssueKey: data.jira_context?.issue_key || '',
                aiUsage,
                tokenCount: aiUsage.totalTokens || aiUsage.total_tokens || 0,
                estimatedCostUsd: aiUsage.estimatedCostUsd || aiUsage.estimated_cost_usd || 0
            });
        }
    } catch (error) {
        console.error('Test Design build failed:', error);
        setTestDesignProgress({ visible: true, text: 'Build failed.', percent: 100 });
        appendTestDesignLog(`Error: ${error.message}`);
        showToast('error', 'Test Design Build Failed', error.message || 'The CSV build failed.');
    }
}

async function previewTestDesignPrompt() {
    if (!ensureTestDesignSourceSelected()) return;

    await saveTestDesignConfig();
    setTestDesignProgress({ visible: true, text: 'Generating prompt preview...', percent: 35 });
    appendTestDesignLog('Generating prompt preview.');

    try {
        const result = await window.electronAPI.runPythonScriptWithData(
            'test_design_csv_build.py',
            [],
            await buildTestDesignPayload('preview_prompt', !!getTestDesignValue('testDesignFeedbackNotes'))
        );
        if (!result.success) {
            throw new Error(result.error || 'Prompt preview failed before returning output.');
        }
        const data = parseTestDesignJsonOutput(result.output);
        if (!data.success) {
            throw new Error(data.error || 'Prompt preview did not report success.');
        }
        updateTestDesignJiraStatus(data.jira_context);
        setTestDesignProgress({ visible: true, text: 'Prompt preview ready.', percent: 100 });
        showTestDesignPromptPreviewModal(data.prompt || '');
    } catch (error) {
        console.error('Test Design prompt preview failed:', error);
        appendTestDesignLog(`Prompt preview error: ${error.message}`);
        showToast('error', 'Prompt Preview Failed', error.message || 'Could not preview the prompt.');
    }
}

async function uploadTestDesignCsvToTestRail() {
    const startTime = Date.now();
    const csvPath = getTestDesignValue('testDesignOutputCsvPath');
    if (!csvPath) {
        showToast('warning', 'CSV Required', 'Generate the Test Design CSV before uploading to TestRail.');
        return;
    }

    await saveTestDesignConfig();
    setTestDesignProgress({ visible: true, text: 'Uploading Test Design CSV to TestRail...', percent: 10 });
    appendTestDesignLog(`Preparing TestRail upload from ${csvPath}`);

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
                url: getTestDesignValue('testDesignTestrailUrl'),
                username: getTestDesignValue('testDesignTestrailUsername'),
                password: getTestDesignValue('testDesignTestrailPassword'),
                projectId: getTestDesignValue('testDesignProjectId'),
                suiteId: getTestDesignValue('testDesignSuiteId') || ''
            },
            csvContent,
            options: {
                createTestPlan: document.getElementById('testDesignCreateTestPlan')?.checked !== false,
                customTestRunName: getTestDesignValue('testDesignTestRunName') || null,
                taskLinks: getTestDesignValue('testDesignTaskLinks')
            }
        };

        if (!importData.testrailConfig.url || !importData.testrailConfig.username || !importData.testrailConfig.password || !importData.testrailConfig.projectId) {
            throw new Error('Fill in the Test Design TestRail URL, username, password, and project ID before uploading.');
        }

        const result = await window.electronAPI.runPythonScriptWithData('test_design_testrail_import.py', [], importData);
        if (!result.success) {
            throw new Error(result.error || 'Test Design TestRail import failed before returning output.');
        }

        const scriptResult = parseTestDesignJsonOutput(result.output);
        if (!scriptResult.success) {
            throw new Error(scriptResult.error || 'Test Design TestRail import did not report success.');
        }

        const data = scriptResult.data || {};
        renderTestRailResults('testDesignTestRailResults', scriptResult, importData.testrailConfig.url);
        setTestDesignProgress({ visible: true, text: `Upload complete. ${data.total_cases || 0} cases created.`, percent: 100 });
        appendTestDesignLog(`Cases created: ${data.total_cases || 0}`);
        appendTestDesignLog(`Suite ID: ${data.suite_id || 'n/a'}`);
        appendTestDesignLog(`Run ID: ${data.run_id || 'n/a'}`);
        if (data.url) appendTestDesignLog(`Run URL: ${data.url}`);

        if (typeof window.trackOperation === 'function') {
            const actualTime = Math.floor((Date.now() - startTime) / 1000);
            window.trackOperation('testDesignTestrailImport', Math.max(0, 2700 - actualTime), {
                action: 'Upload Test Design CSV to TestRail',
                timeSavingsBasis: 'Manual TestRail case creation and run setup estimated at 45 minutes.',
                manualEstimateSeconds: 2700,
                actualSeconds: actualTime,
                totalCases: data.total_cases || 0,
                suiteId: data.suite_id || null,
                runId: data.run_id || null,
                planId: data.plan_id || null,
                csvPath,
                aiUsage: { usedAi: false }
            });
        }
        showToast('success', 'Test Design Uploaded', `Created ${data.total_cases || 0} Test Design cases in TestRail.`);
    } catch (error) {
        console.error('Test Design TestRail upload failed:', error);
        setTestDesignProgress({ visible: true, text: 'TestRail upload failed.', percent: 100 });
        appendTestDesignLog(`Upload error: ${error.message}`);
        showToast('error', 'Test Design Upload Failed', error.message || 'The TestRail upload failed.');
    }
}

function parseTestDesignJsonOutput(output) {
    const trimmed = String(output || '').trim();
    if (!trimmed) throw new Error('The Python script returned no output.');
    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
            return JSON.parse(lines[index]);
        } catch (error) {
            // Continue scanning for the final JSON line.
        }
    }
    return JSON.parse(trimmed);
}

function normalizeTestDesignAiUsage(aiUsage) {
    if (!aiUsage || typeof aiUsage !== 'object') return { usedAi: false };
    const inputTokens = Number(aiUsage.inputTokens || aiUsage.input_tokens || 0) || 0;
    const outputTokens = Number(aiUsage.outputTokens || aiUsage.output_tokens || 0) || 0;
    const totalTokens = Number(aiUsage.totalTokens || aiUsage.total_tokens || aiUsage.tokens || 0) || inputTokens + outputTokens;
    const explicitlyEstimated = aiUsage.estimated === true || aiUsage.estimated_tokens === true || aiUsage.estimatedTokens === true;
    const explicitlyMeasured = aiUsage.estimated === false || aiUsage.estimated_tokens === false || aiUsage.estimatedTokens === false;
    const estimated = explicitlyEstimated ? true : (explicitlyMeasured ? false : !totalTokens);
    return {
        ...aiUsage,
        usedAi: aiUsage.usedAi !== false,
        inputTokens,
        outputTokens,
        totalTokens,
        estimatedCostUsd: aiUsage.estimatedCostUsd || aiUsage.estimated_cost_usd || 0,
        pricingSource: aiUsage.pricingSource || aiUsage.pricing_source || '',
        calculationSource: aiUsage.calculationSource || (estimated ? 'app-token-estimate' : 'provider-token-usage'),
        tokenBasis: aiUsage.tokenBasis || aiUsage.token_basis || (estimated
            ? 'Token counts estimated from prompt and response length because the provider response did not include complete usage.'
            : 'Token counts returned by the AI provider response.'),
        estimated,
        estimatedTokens: estimated
    };
}

function updateTestDesignAiUsage(aiUsage) {
    const usage = normalizeTestDesignAiUsage(aiUsage);
    const element = document.getElementById('testDesignAiUsage');
    if (!element) return;
    if (!usage.usedAi) {
        element.value = 'No AI usage captured';
        return;
    }
    element.value = `${usage.totalTokens || 0} tokens, $${Number(usage.estimatedCostUsd || 0).toFixed(4)} estimated`;
}

function updateTestDesignJiraStatus(jiraContext) {
    const element = document.getElementById('testDesignJiraStatus');
    if (!element) return;
    if (!jiraContext?.provided) {
        element.value = 'No Jira reference provided';
    } else if (jiraContext.resolved) {
        element.value = `Resolved ${jiraContext.issue_key}`;
    } else {
        element.value = `Not resolved: ${jiraContext.error || 'missing Jira config or issue access'}`;
    }
}

function appendTestDesignAiUsageLog(aiUsage) {
    const usage = normalizeTestDesignAiUsage(aiUsage);
    if (!usage.usedAi) return;
    appendTestDesignLog(`AI usage: ${usage.totalTokens || 0} tokens, estimated cost $${Number(usage.estimatedCostUsd || 0).toFixed(4)}`);
}

function showTestDesignPromptPreviewModal(promptText) {
    const modalContent = `
        <div class="fix-list-preview">
            <p>Prompt preview for the current Test Design source, feedback notes, Jira context, and bundled YAML files.</p>
            <textarea id="testDesignPromptPreviewText" class="ps-textarea" style="min-height: 420px;"></textarea>
        </div>
    `;

    showModal('Test Design Prompt Preview', modalContent, [
        { text: 'Close', type: 'secondary', onclick: closeModal }
    ]);

    const textarea = document.getElementById('testDesignPromptPreviewText');
    if (textarea) textarea.value = promptText;
}

function clearTestDesignOutput() {
    setTestDesignInputValue('testDesignOutputCsvPath', '');
    setTestDesignInputValue('testDesignAiUsage', '');
    setTestDesignInputValue('testDesignJiraStatus', '');
    setTestDesignProgress({ visible: false, text: 'Waiting to start...', percent: 0, clearLog: true });
    saveTestDesignConfig();
}

function setTestDesignProgress({ visible, text, percent, clearLog = false }) {
    const container = document.getElementById('testDesignProgress');
    const textElement = document.getElementById('testDesignProgressText');
    const progressBar = document.getElementById('testDesignProgressBar');
    const logElement = document.getElementById('testDesignLog');
    if (container) container.style.display = visible ? 'block' : 'none';
    if (textElement) textElement.textContent = text || 'Waiting to start...';
    if (progressBar) progressBar.style.width = `${Math.max(0, Math.min(100, percent || 0))}%`;
    if (clearLog && logElement) logElement.innerHTML = '';
}

function appendTestDesignLog(message) {
    const logElement = document.getElementById('testDesignLog');
    if (!logElement) return;
    const timestamp = new Date().toLocaleTimeString();
    const line = document.createElement('div');
    line.textContent = `[${timestamp}] ${message}`;
    logElement.appendChild(line);
    logElement.scrollTop = logElement.scrollHeight;
}

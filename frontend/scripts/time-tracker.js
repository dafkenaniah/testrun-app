// Time Tracker JavaScript - Handles time tracking and savings calculations

// Time tracking constants (in seconds)
const TIME_ESTIMATES = {
    // Manual process times
    manual: {
        jiraExport: 600,        // 10 minutes
        rmiExport: 1560,
        rmiCsvPrepare: 120,
        rmiTestrailImport: 1600,
        testrailImport: 1600,   // TestRail workload baseline: 16 cases, 6 runs, 16 assignments
        fixListBuild: 900,      // 15 minutes
        fixListTestrailImport: 2700, // 45 minutes
        testDesignCsvBuild: 1800, // 30 minutes
        testDesignFeedback: 900,  // 15 minutes
        testDesignTestrailImport: 2700, // 45 minutes
        smokeTests: 480,        // 8 minutes
        techTestSmokeTests: 480,
        templateLoad: 1800,     // 30 minutes
        csvProcessing: 600,     // 10 minutes
        fieldMapping: 300,      // 5 minutes
        queryCreation: 480      // 8 minutes
    },
    
    // Automated process times (typical)
    automated: {
        jiraExport: 120,        // 2 minutes
        rmiExport: 120,
        rmiCsvPrepare: 60,
        rmiTestrailImport: 180,
        testrailImport: 180,    // 3 minutes
        fixListBuild: 120,      // 2 minutes
        fixListTestrailImport: 180, // 3 minutes
        testDesignCsvBuild: 150, // 2.5 minutes
        testDesignFeedback: 90,  // 1.5 minutes
        testDesignTestrailImport: 180, // 3 minutes
        smokeTests: 60,         // 1 minute
        techTestSmokeTests: 60,
        templateLoad: 10,       // 10 seconds
        csvProcessing: 30,      // 30 seconds
        fieldMapping: 5,        // 5 seconds
        queryCreation: 15       // 15 seconds
    }
};

// Server sync configuration
const SERVER_CONFIG = {
    enabled: false, // Can be enabled in settings
    endpoint: 'https://your-server.com/api/time-savings', // Configurable
    syncInterval: 300000, // 5 minutes
    retryAttempts: 3,
    timeout: 10000 // 10 seconds
};

const ROI_TELEMETRY_DEFAULTS = {
    enabled: true,
    appId: 'testrun-app',
    appName: 'TestRun App',
    environment: 'mlb27-cycle',
    endpointUrl: 'https://d2g6ecyqtt65xu.cloudfront.net/events',
    dashboardUrl: 'https://d2g6ecyqtt65xu.cloudfront.net/',
    token: '',
    patchToken: ''
};

const ROI_SNAPSHOT_KEY = 'testrunRoiTelemetrySnapshotHash';
const ROI_BACKFILL_ACTIONS_KEY = 'testrunRoiTelemetryBackfillActionsSentV4';
const ROI_PENDING_EVENTS_KEY = 'testrunRoiTelemetryPendingEventsV1';
const ROI_MAX_PENDING_EVENTS = 250;
let roiLaunchSnapshotStarted = false;
let roiLaunchHeartbeatSent = false;

const ROI_AI_ACTION_ESTIMATES = {
    fixListBuild: aiEstimate('Fix List Build', 8000, 2500, 2.00, 10.00, 'sie-gateway-catalog-claude-sonnet-5-audited-estimate'),
    testDesignCsvBuild: aiEstimate('Test Design CSV Build', 6500, 3200, 2.00, 10.00, 'sie-gateway-catalog-claude-sonnet-5-audited-estimate'),
    testDesignFeedback: aiEstimate('Test Design Feedback Pass', 4500, 1800, 2.00, 10.00, 'sie-gateway-catalog-claude-sonnet-5-audited-estimate')
};

function aiEstimate(label, inputTokens, outputTokens, inputRate, outputRate, pricingSource) {
    const estimatedCostUsd = Number((((inputTokens / 1000000) * inputRate) + ((outputTokens / 1000000) * outputRate)).toFixed(6));
    return {
        usedAi: true,
        estimated: true,
        label,
        provider: 'sie-ai-gateway',
        model: 'claude-sonnet-5',
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        estimatedCostUsd,
        inputCostPerMillionTokens: inputRate,
        outputCostPerMillionTokens: outputRate,
        pricingSource
    };
}

const ROI_ACTION_DETAILS = {
    techTestSmokeTests: {
        label: 'Tech Test Smoke Run',
        manualMinutes: 8,
        collects: 'Reviewed MLB27 Tech Test suite, selected platforms, and CL number.',
        output: 'A verified Tech Test plan with separate CLE, LAD, MIL, and TB checks for each selected platform.',
        estimateComponents: 'Sign in and find the smoke suite 2m; select cases and start run 1m; name plan/platform runs 4m; verify memberships 1m.',
        defensibility: 'Uses the existing smoke run setup workload. Records actual elapsed time, verified run/case counts, stadiums, and destination suite; it does not credit manual execution of the smoke tests.'
    },
    testrailPlanAppend: {
        label: 'Add CSV to Existing Test Plan', manualMinutes: 3,
        collects: 'New CSV bugs and a reviewed active TestRail plan.',
        output: 'New suite cases, reused existing cases, and verified follow-up run memberships in the existing plan.',
        estimateComponents: 'Setup 3m + 45s per new case + 90s per new run + 10s per added bug assignment.',
        defensibility: 'Uses actual successful counts. Existing cases and already-present bugs receive no new-case credit; actual elapsed time is subtracted.'
    },
    rmiExport: {
        label: 'RMI CSV Export', manualMinutes: 26,
        collects: 'Requires More Info bugs, all visible Jira comments, affected platforms, and verification fields.',
        output: 'RMI CSV and a preview with one eligible run per bug.',
        estimateComponents: 'RMI query 7m; field cleanup 6m; CSV formatting 6m; saved-file handoff 7m.',
        defensibility: 'Uses the Reports app RMI export estimate. Actual elapsed time is subtracted.'
    },
    rmiCsvPrepare: {
        label: 'RMI CSV Preparation', manualMinutes: 2,
        collects: 'Unique uploaded Jira keys and refreshed comments and platform verification.',
        output: 'Deduplicated RMI import preview with Jira comments in Notes.',
        estimateComponents: 'Setup 2m + 30s per unique bug to review and copy follow-up comments and fields.',
        defensibility: 'Stores the actual unique bug count and elapsed time; browsing and previewing add no separate credit.'
    },
    rmiTestrailImport: {
        label: 'RMI TestRail Import', manualMinutes: 27,
        collects: 'Prepared RMI CSV and confirmed TestRail destination.',
        output: 'One TestRail case and one run membership per eligible bug, with comments in Notes.',
        estimateComponents: 'Setup 3m + 45s per case + 90s per run + 10s per run-case assignment.',
        defensibility: 'Uses actual successfully created counts and the existing TestRail workload model.'
    },
    jiraExport: {
        label: 'Jira Export',
        manualMinutes: 10,
        collects: 'Jira bugs from configured JQL and selected field mappings.',
        output: 'Formatted CSV prepared for TestRail import.',
        estimateComponents: 'JQL run 3m; export cleanup 2m; field mapping and CSV formatting 4m; file handoff 1m.',
        defensibility: 'Matches the manual steps needed to pull issues, normalize fields, and prepare a clean import file.'
    },
    testrailImport: {
        label: 'TestRail Import',
        manualMinutes: 27,
        collects: 'CSV rows, TestRail project/suite settings, platform mapping, and import options.',
        output: 'TestRail plans, suites, sections, test runs, and test cases created from the source CSV.',
        estimateComponents: 'Dynamic model: setup 3m + 45s per case + 90s per run + 10s per run-case assignment. Events store the exact counts used.',
        defensibility: 'Uses a moderate TestRail user workload model instead of a flat 45-minute estimate.'
    },
    fixListBuild: {
        label: 'Fix List Build',
        manualMinutes: 15,
        collects: 'MLB build workbook rows, bundled MLB27 YAML context, prompt settings, and Fix List output rules.',
        output: 'TestRail-ready Fix List CSV with section, title, steps, expected result, preconditions, notes, and owner columns.',
        estimateComponents: 'Workbook review 4m; tester-note conversion 5m; section/context cleanup 4m; CSV formatting 2m.',
        defensibility: 'Covers the manual work avoided when turning build-row descriptions into tester-ready TestRail import rows.'
    },
    fixListTestrailImport: {
        label: 'Fix List TestRail Upload',
        manualMinutes: 45,
        collects: 'Generated Fix List CSV, TestRail project/suite settings, run name, section names, and case metadata.',
        output: 'Fix List TestRail suite sections, cases, and grouped run or plan entry.',
        estimateComponents: 'Manual case entry 25m; section setup 8m; run/plan setup 7m; validation cleanup 5m.',
        defensibility: 'Reflects the time avoided by creating Fix List sections, cases, and a grouped TestRail run from the CSV.'
    },
    testDesignCsvBuild: {
        label: 'Test Design CSV Build',
        manualMinutes: 30,
        collects: 'QA task notes, optional Jira issue details, feedback context when supplied, bundled MLB27 YAML, and Test Design generator YAML.',
        output: 'Five-column TestRail CSV with flat section names and one case per distinct check.',
        estimateComponents: 'Source review 8m; case breakdown 10m; area coverage pass 7m; CSV formatting 5m.',
        defensibility: 'Covers the manual test-design work avoided when turning notes or a Jira issue into tester-ready CSV cases.'
    },
    testDesignFeedback: {
        label: 'Test Design Feedback Pass',
        manualMinutes: 15,
        collects: 'Current generated CSV, user feedback notes, bundled MLB27 YAML, and Test Design generator YAML.',
        output: 'Adjusted replacement Test Design CSV reflecting the feedback.',
        estimateComponents: 'CSV review 5m; feedback application 6m; cleanup and reformatting 4m.',
        defensibility: 'Counts the manual review and edit pass avoided when revising generated cases from follow-up tester feedback.'
    },
    testDesignTestrailImport: {
        label: 'Test Design TestRail Upload',
        manualMinutes: 45,
        collects: 'Generated Test Design CSV, TestRail project/suite settings, run name, and flat section names.',
        output: 'TestRail sections, cases, and a run or plan entry created from the Test Design CSV.',
        estimateComponents: 'Manual case entry 25m; section setup 8m; run/plan setup 7m; validation cleanup 5m.',
        defensibility: 'Reflects the time avoided by creating TestRail cases and grouped runs from the generated Test Design CSV.'
    },
    smokeTests: {
        label: 'Smoke Test Plan',
        manualMinutes: 8,
        collects: 'Selected consoles, CL number, suite/project IDs, and excluded case list.',
        output: 'Daily smoke test plans/runs created in TestRail.',
        estimateComponents: 'Sign in and find the latest smoke plan 2m; start rerun 1m; rename the plan and platform runs with CL/date 4m; verify 1m.',
        defensibility: 'Matches the normal TestRail rerun workflow that the automated smoke action replaces.'
    },
    templateLoad: {
        label: 'Template Load',
        manualMinutes: 30,
        collects: 'Saved workflow templates and user configuration values.',
        output: 'App fields populated from a reusable template.',
        estimateComponents: 'Manual config lookup 10m; field entry 12m; validation 8m.',
        defensibility: 'Counts repeated setup work avoided by loading saved workflow settings.'
    },
    csvProcessing: {
        label: 'CSV Processing',
        manualMinutes: 10,
        collects: 'Imported CSV content and cleanup rules.',
        output: 'Normalized CSV content ready for downstream app workflows.',
        estimateComponents: 'CSV review 4m; cleanup 4m; save/handoff 2m.',
        defensibility: 'Covers manual cleanup and formatting usually needed before import.'
    },
    fieldMapping: {
        label: 'Field Mapping',
        manualMinutes: 5,
        collects: 'Configured source fields and destination columns.',
        output: 'Reusable field map applied to exported or imported data.',
        estimateComponents: 'Field lookup 2m; mapping entry 2m; validation 1m.',
        defensibility: 'Counts small but repeated mapping setup work avoided by automation.'
    },
    queryCreation: {
        label: 'Query Creation',
        manualMinutes: 8,
        collects: 'Jira query criteria and saved query settings.',
        output: 'Reusable query prepared for export workflows.',
        estimateComponents: 'Criteria setup 3m; query syntax cleanup 3m; validation 2m.',
        defensibility: 'Reflects time avoided by storing and reusing query setup.'
    }
};

// Initialize time tracker
function initializeTimeTracker() {
    setupTimeTrackingEvents();
    loadTimeTrackingData();
    startTimeTrackingUpdates();
    sendLaunchRoiSnapshotOnce();
    console.log('Time tracker initialized');
}

// Set up time tracking events
function setupTimeTrackingEvents() {
    // Listen for operation start/end events
    document.addEventListener('operation-start', handleOperationStart);
    document.addEventListener('operation-end', handleOperationEnd);
    
    // Track page visibility for accurate timing
    document.addEventListener('visibilitychange', handleVisibilityChange);
}

// Load time tracking data
async function loadTimeTrackingData() {
    try {
        const data = await window.electronAPI.getConfig('timeSavings');
        if (data) {
            AppState.timeSavings = { ...AppState.timeSavings, ...data };
            updateTimeSavingsDisplay();
        }
    } catch (error) {
        console.error('Failed to load time tracking data:', error);
    }
}

// Start time tracking updates
function startTimeTrackingUpdates() {
    // Update daily/weekly counters at midnight
    setInterval(checkDateRollover, 60000); // Check every minute
    
    // Save data periodically
    setInterval(saveTimeTrackingData, 300000); // Save every 5 minutes
}

// Handle operation start
function handleOperationStart(event) {
    const { operationType, metadata } = event.detail;
    
    // Store operation start time
    if (!AppState.activeOperations) {
        AppState.activeOperations = {};
    }
    
    AppState.activeOperations[operationType] = {
        startTime: Date.now(),
        metadata: metadata || {}
    };
    
    console.log(`Operation started: ${operationType}`);
}

// Handle operation end
async function handleOperationEnd(event) {
    const { operationType, success, metadata } = event.detail;
    
    if (!AppState.activeOperations || !AppState.activeOperations[operationType]) {
        console.warn(`Operation end without start: ${operationType}`);
        return;
    }
    
    const operation = AppState.activeOperations[operationType];
    const endTime = Date.now();
    const actualTime = Math.floor((endTime - operation.startTime) / 1000);
    
    if (success) {
        // Calculate time saved
        const manualEstimateSeconds = Math.max(0, Number(
            metadata?.roiEstimate?.manualSeconds
            || metadata?.manualEstimateSeconds
            || metadata?.manualSeconds
            || 0
        ) || 0);
        const manualTime = manualEstimateSeconds || TIME_ESTIMATES.manual[operationType] || 900; // Default 15 minutes
        const timeSaved = Math.max(0, manualTime - actualTime);
        
        // Track the operation
        await recordTimeSavedOperation(operationType, timeSaved, actualTime, metadata);
        
        // Show achievement if applicable
        checkForAchievements(operationType, timeSaved);
    }
    
    // Clean up active operation
    delete AppState.activeOperations[operationType];
    
    console.log(`Operation completed: ${operationType}, success: ${success}`);
}

// Track operation with time savings
async function recordTimeSavedOperation(operationType, timeSaved, actualTime, metadata = {}) {
    // Initialize operation tracking if needed
    if (!AppState.timeSavings.operations[operationType]) {
        AppState.timeSavings.operations[operationType] = {
            count: 0,
            timeSaved: 0,
            actualTime: 0,
            averageTime: 0
        };
    }
    
    const operation = AppState.timeSavings.operations[operationType];
    
    // Update operation statistics
    operation.count++;
    operation.timeSaved += timeSaved;
    operation.actualTime += actualTime;
    operation.averageTime = Math.round(operation.actualTime / operation.count);
    
    // Update totals
    AppState.timeSavings.total += timeSaved;
    
    // Update daily savings
    updateDailySavings(timeSaved);
    
    // Update weekly savings
    updateWeeklySavings(timeSaved);
    
    // Update displays
    updateTimeSavingsDisplay();
    updateUsageBreakdown();
    
    // Save data
    saveTimeTrackingData();
    
    // Log the operation
    logOperation(operationType, timeSaved, actualTime, metadata);
    
    console.log(`Tracked operation: ${operationType}, saved: ${formatTime(timeSaved)}`);
    
    // Send to centralized server if configured
    sendUsageToServer(operationType, timeSaved, metadata);

    await submitRoiTelemetryAction(operationType, timeSaved, actualTime, metadata);
}

// Send usage data to centralized server
async function sendUsageToServer(operationType, timeSaved, metadata = {}) {
    try {
        // Use localhost server by default
        const serverUrl = 'http://localhost:8080';
        
        // Prepare details for server
        const details = {
            metadata: metadata,
            timestamp: new Date().toISOString(),
            app_version: '1.0.0'
        };
        
        // Send to server using usage_client.py
        const result = await window.electronAPI.runPythonScript('usage_client.py', [
            serverUrl,
            operationType,
            timeSaved.toString(),
            JSON.stringify(details)
        ]);
        
        if (result.success) {
            console.log('Usage data sent to server successfully');
        } else {
            console.warn('Failed to send usage data to server:', result.error);
        }
    } catch (error) {
        console.warn('Server sync error (non-critical):', error);
        // Don't show error to user - server sync is optional
    }
}

function getRoiTelemetryConfig() {
    return {
        ...ROI_TELEMETRY_DEFAULTS,
        ...(AppState.config?.roiTelemetry || {}),
        enabled: true,
        endpointUrl: AppState.config?.roiTelemetry?.endpointUrl || ROI_TELEMETRY_DEFAULTS.endpointUrl,
        dashboardUrl: AppState.config?.roiTelemetry?.dashboardUrl || ROI_TELEMETRY_DEFAULTS.dashboardUrl,
        token: AppState.config?.roiTelemetry?.token || ROI_TELEMETRY_DEFAULTS.token,
        patchToken: AppState.config?.roiTelemetry?.patchToken || ROI_TELEMETRY_DEFAULTS.patchToken
    };
}

function normalizeRoiAiUsage(metadata = {}, operationType = '') {
    const raw = metadata.aiUsage || metadata.ai_usage || {};
    const inputTokens = Number(raw.inputTokens || raw.input_tokens || raw.promptTokens || raw.prompt_tokens || 0) || 0;
    const outputTokens = Number(raw.outputTokens || raw.output_tokens || raw.completionTokens || raw.completion_tokens || 0) || 0;
    const tokenCount = Number(metadata.tokenCount || raw.totalTokens || raw.total_tokens || raw.total_tokens_count || raw.tokens || 0) || inputTokens + outputTokens;
    const estimatedCostUsd = Number(metadata.estimatedCostUsd || raw.estimatedCostUsd || raw.estimated_cost_usd || 0) || 0;
    if (!raw.usedAi && !tokenCount && !estimatedCostUsd) {
        const audited = ROI_AI_ACTION_ESTIMATES[operationType];
        return audited ? { ...audited, costBasis: 'audited fallback; measured tokens were not reported by this run' } : { usedAi: false };
    }
    const explicitlyEstimated = raw.estimated === true || raw.estimated_tokens === true || raw.estimatedTokens === true;
    const explicitlyMeasured = raw.estimated === false || raw.estimated_tokens === false || raw.estimatedTokens === false;
    const estimated = explicitlyEstimated ? true : (explicitlyMeasured ? false : !tokenCount);
    return {
        ...raw,
        usedAi: raw.usedAi !== false,
        inputTokens,
        outputTokens,
        totalTokens: tokenCount,
        estimatedCostUsd,
        provider: raw.provider || metadata.aiProvider || '',
        model: raw.model || metadata.aiModel || '',
        pricingSource: raw.pricingSource || raw.pricing_source || '',
        calculationSource: raw.calculationSource || (estimated ? 'app-token-estimate' : 'provider-token-usage'),
        tokenBasis: raw.tokenBasis || raw.token_basis || (estimated
            ? 'Token counts estimated from prompt and response length because the provider response did not include complete usage.'
            : 'Token counts returned by the AI provider response.'),
        estimated,
        estimatedTokens: estimated
    };
}

function buildRoiEvent(operationType, timeSavedSeconds, actualTimeSeconds = 0, metadata = {}) {
    const details = ROI_ACTION_DETAILS[operationType] || {
        label: formatOperationName(operationType),
        manualMinutes: Math.round((Number(timeSavedSeconds) || 0) / 60),
        collects: 'TestRun app usage action.',
        output: 'Completed TestRun workflow.',
        estimateComponents: 'Manual workflow time avoided by automation.',
        defensibility: 'Uses the app action count and configured manual estimate for this workflow.'
    };
    const roiEstimate = metadata && typeof metadata.roiEstimate === 'object' ? metadata.roiEstimate : {};
    const manualEstimateSeconds = Math.max(0, Number(
        roiEstimate.manualSeconds
        || metadata.manualEstimateSeconds
        || metadata.manualSeconds
        || 0
    ) || 0);
    const manualMinutes = Math.max(0, Number(
        roiEstimate.manualMinutes
        || metadata.manualEstimateMinutes
        || 0
    ) || 0) || (manualEstimateSeconds > 0 ? Math.round(manualEstimateSeconds / 60) : details.manualMinutes);
    const estimateComponents = roiEstimate.estimateComponents
        || metadata.estimateComponents
        || metadata.timeSavingsBasis
        || details.estimateComponents;
    const defensibility = roiEstimate.defensibility
        || metadata.defensibility
        || details.defensibility;
    const actualSeconds = Math.max(0, Number(metadata.actualSeconds || metadata.actualTime || actualTimeSeconds) || 0);
    return {
        eventId: `testrun-${operationType}-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        eventType: 'time-savings-action',
        occurredAt: new Date().toISOString(),
        action: {
            id: operationType,
            label: details.label,
            minutes: Math.round((Number(timeSavedSeconds) || 0) / 60)
        },
        count: 1,
        minutesSaved: Math.round((Number(timeSavedSeconds) || 0) / 60),
        details: {
            collects: details.collects,
            output: details.output,
            estimateComponents,
            defensibility,
            aiUsage: normalizeRoiAiUsage(metadata, operationType),
            tokenCount: Number(metadata.tokenCount || metadata.aiUsage?.totalTokens || metadata.aiUsage?.total_tokens || 0) || 0,
            estimatedCostUsd: Number(metadata.estimatedCostUsd || metadata.aiUsage?.estimatedCostUsd || metadata.aiUsage?.estimated_cost_usd || 0) || 0,
            actualSeconds,
            manualMinutes,
            metadata
        }
    };
}

function buildSnapshotHash(snapshot) {
    const source = JSON.stringify(snapshot);
    let hash = 0;
    for (let i = 0; i < source.length; i += 1) {
        hash = ((hash << 5) - hash) + source.charCodeAt(i);
        hash |= 0;
    }
    return Math.abs(hash).toString(16);
}

function buildRoiSnapshot() {
    const operations = AppState.timeSavings.operations || {};
    const actions = Object.entries(operations).map(([id, item]) => {
        const details = ROI_ACTION_DETAILS[id] || {};
        return {
            id,
            label: details.label || formatOperationName(id),
            count: Number(item.count) || 0,
            minutesSaved: Math.round((Number(item.timeSaved) || 0) / 60),
            secondsSaved: Number(item.timeSaved) || 0,
            actualSeconds: Number(item.actualTime) || 0,
            collects: details.collects || '',
            output: details.output || '',
            estimateComponents: details.estimateComponents || '',
            defensibility: details.defensibility || ''
        };
    }).sort((a, b) => a.id.localeCompare(b.id));
    return {
        actions,
        totals: {
            operations: actions.reduce((sum, item) => sum + item.count, 0),
            secondsSaved: Number(AppState.timeSavings.total) || 0,
            minutesSaved: Math.round((Number(AppState.timeSavings.total) || 0) / 60),
            todaySeconds: Number(AppState.timeSavings.today) || 0,
            weekSeconds: Number(AppState.timeSavings.week) || 0
        }
    };
}

function buildCumulativeRoiSnapshot(summary, rendererSnapshot) {
    const useHistorical = Array.isArray(summary?.actions) && (
        summary.actions.length > 0 || (summary?.source && summary.source !== 'none')
    );
    const sourceActions = useHistorical ? summary.actions : (rendererSnapshot.actions || []);
    const valueBreakdown = sourceActions.map((item) => {
        const actionDetails = ROI_ACTION_DETAILS[item.id] || {};
        const trackedCount = Math.max(0, Number(item.count) || 0);
        const secondsSaved = Math.max(0, Number(item.secondsSaved) || 0);
        const trackedMinutesSaved = Number.isFinite(Number(item.minutesSaved))
            ? Math.max(0, Number(item.minutesSaved))
            : Math.round(secondsSaved / 60);
        const minutesPerAction = trackedCount > 0
            ? Number((trackedMinutesSaved / trackedCount).toFixed(2))
            : Math.max(0, Number(actionDetails.manualMinutes) || 0);
        return {
            actionId: item.id,
            actionName: actionDetails.label || item.label || formatOperationName(item.id),
            trackedCount,
            trackedMinutesSaved,
            minutesPerAction,
            standardMinutesPerAction: Math.max(0, Number(actionDetails.manualMinutes) || minutesPerAction),
            secondsSaved,
            actualSeconds: Math.max(0, Number(item.actualSeconds) || 0),
            collects: actionDetails.collects || item.collects || '',
            output: actionDetails.output || item.output || '',
            estimateComponents: actionDetails.estimateComponents || item.estimateComponents || '',
            defensibility: actionDetails.defensibility || item.defensibility || '',
            dailyBreakdown: Array.isArray(item.daily) ? item.daily : []
        };
    }).sort((left, right) => left.actionId.localeCompare(right.actionId));
    const trackedActions = valueBreakdown.reduce((sum, item) => sum + item.trackedCount, 0);
    const fallbackMinutes = valueBreakdown.reduce((sum, item) => sum + item.trackedMinutesSaved, 0);
    const sourceMinutes = useHistorical
        ? Number(summary?.totals?.minutesSaved)
        : Number(rendererSnapshot?.totals?.minutesSaved);
    const minutesSaved = Number.isFinite(sourceMinutes) ? Math.max(0, sourceMinutes) : fallbackMinutes;
    const totals = {
        trackedActions,
        operations: trackedActions,
        minutesSaved,
        secondsSaved: useHistorical
            ? Math.max(0, Number(summary?.totals?.secondsSaved) || 0)
            : Math.max(0, Number(rendererSnapshot?.totals?.secondsSaved) || 0)
    };
    const dataHash = buildSnapshotHash({
        appId: getRoiTelemetryConfig().appId,
        totals,
        valueBreakdown: valueBreakdown.map((item) => ({
            actionId: item.actionId,
            trackedCount: item.trackedCount,
            trackedMinutesSaved: item.trackedMinutesSaved,
            minutesPerAction: item.minutesPerAction
        }))
    });
    return { dataHash, totals, valueBreakdown };
}

function buildBackfillActionEvent(action, hash) {
    const details = ROI_ACTION_DETAILS[action.id] || {
        label: action.label || formatOperationName(action.id),
        manualMinutes: action.minutesSaved,
        collects: 'TestRun app usage action.',
        output: 'Completed TestRun workflow.',
        estimateComponents: 'Manual workflow time avoided by automation.',
        defensibility: 'Uses locally stored TestRun action count and time-savings totals.'
    };
    const minutesPerAction = action.count > 0 ? Math.round((Number(action.minutesSaved) || 0) / action.count) : Number(details.manualMinutes) || 0;
    return {
        eventId: `testrun-backfill-${action.id}-${hash}`,
        eventType: 'time-savings-action',
        occurredAt: new Date().toISOString(),
        dataHash: hash,
        action: {
            id: action.id,
            label: details.label || action.label || formatOperationName(action.id),
            minutes: minutesPerAction,
            standardMinutes: details.manualMinutes || minutesPerAction,
            previousMinutes: details.manualMinutes || minutesPerAction
        },
        count: Math.max(1, Number(action.count) || 1),
        minutesSaved: Math.max(0, Number(action.minutesSaved) || 0),
        details: {
            collects: details.collects,
            output: details.output,
            estimateComponents: details.estimateComponents,
            defensibility: details.defensibility,
            aiUsage: normalizeRoiAiUsage({}, action.id),
            source: 'timeSavings backfill',
            secondsSaved: Number(action.secondsSaved) || 0,
            actualSeconds: Number(action.actualSeconds) || 0,
            dailyBreakdown: Array.isArray(action.daily) ? action.daily : []
        }
    };
}

function loadBackfillActionState() {
    try {
        return JSON.parse(localStorage.getItem(ROI_BACKFILL_ACTIONS_KEY) || 'null');
    } catch (error) {
        return null;
    }
}

function loadPendingRoiEvents() {
    try {
        const events = JSON.parse(localStorage.getItem(ROI_PENDING_EVENTS_KEY) || '[]');
        return Array.isArray(events) ? events : [];
    } catch (error) {
        return [];
    }
}

function savePendingRoiEvents(events) {
    localStorage.setItem(ROI_PENDING_EVENTS_KEY, JSON.stringify(events.slice(-ROI_MAX_PENDING_EVENTS)));
}

function queuePendingRoiEvent(payload) {
    if (!payload?.eventId) return;
    const pending = loadPendingRoiEvents().filter((item) => item?.eventId !== payload.eventId);
    pending.push(payload);
    savePendingRoiEvents(pending);
}

async function retryPendingRoiEvents() {
    if (!window.electronAPI?.submitRoiEvent) return;
    const pending = loadPendingRoiEvents();
    if (!pending.length) return;
    const successfulIds = new Set();
    for (const payload of pending) {
        try {
            const result = await window.electronAPI.submitRoiEvent(payload);
            if (result?.success) successfulIds.add(payload.eventId);
        } catch (error) {}
    }
    // Re-read after awaits so newly queued actions cannot be overwritten by a
    // stale retry batch. Remove only events the server confirmed.
    savePendingRoiEvents(loadPendingRoiEvents().filter((payload) => !successfulIds.has(payload?.eventId)));
}

async function getHistoricalTimeSavingsSummary() {
    try {
        const result = await window.electronAPI.getTimeSavingsBackfill();
        if (result?.success && result.summary) {
            return result.summary;
        }
    } catch (error) {
        console.warn('Historical time savings summary failed:', error);
    }

    const fallback = buildRoiSnapshot();
    return {
        source: 'renderer-fallback',
        totals: {
            secondsSaved: fallback.totals.secondsSaved,
            minutesSaved: fallback.totals.minutesSaved,
            hoursSaved: Number((fallback.totals.secondsSaved / 3600).toFixed(2)),
            todaySeconds: fallback.totals.todaySeconds,
            weekSeconds: fallback.totals.weekSeconds,
            operations: fallback.totals.operations
        },
        actions: fallback.actions.map((item) => ({
            id: item.id,
            count: item.count,
            secondsSaved: item.secondsSaved,
            actualSeconds: item.actualSeconds,
            daily: Array.isArray(item.daily) ? item.daily : []
        })),
        logs: {
            scannedFiles: 0,
            matchedEntries: 0
        }
    };
}

async function submitRoiTelemetryAction(operationType, timeSavedSeconds, actualTimeSeconds, metadata = {}) {
    const payload = buildRoiEvent(operationType, timeSavedSeconds, actualTimeSeconds, metadata);
    try {
        const result = await window.electronAPI.submitRoiEvent(payload);
        if (!result?.success) {
            queuePendingRoiEvent(payload);
            if (!result?.skipped) console.warn('ROI telemetry action failed:', result?.error);
        }
        return result;
    } catch (error) {
        queuePendingRoiEvent(payload);
        console.warn('ROI telemetry action error:', error);
        return { success: false, error: String(error.message || error) };
    }
}

async function sendTestrunLaunchHeartbeatOnce() {
    if (roiLaunchHeartbeatSent || !window.electronAPI?.submitRoiEvent) return;
    roiLaunchHeartbeatSent = true;
    const occurredAt = new Date().toISOString();
    const payload = {
        eventId: `testrun-launch-${occurredAt}-${Math.random().toString(16).slice(2)}`,
        eventType: 'app-launch',
        occurredAt,
        action: {
            id: 'testrun-app-run',
            label: 'TestRun App Run',
            minutes: 0
        },
        count: 0,
        minutesSaved: 0,
        details: {
            source: 'app launch',
            totals: {
                trackedActions: 0,
                operations: 0,
                minutesSaved: 0
            },
            collects: 'TestRun App opened and connected to ROI telemetry.',
            output: 'Usage/adoption heartbeat in the ROI dashboard.',
            estimateComponents: 'No saved-time value is assigned to launch telemetry.',
            defensibility: 'Counts app usage without inflating saved hours or labor value.',
            aiUsage: { usedAi: false }
        }
    };
    try {
        const result = await window.electronAPI.submitRoiEvent(payload);
        if (!result?.success) queuePendingRoiEvent(payload);
    } catch (error) {
        queuePendingRoiEvent(payload);
        console.warn('ROI launch heartbeat failed:', error);
    }
}

async function sendLaunchRoiSnapshotOnce() {
    if (roiLaunchSnapshotStarted) return;
    roiLaunchSnapshotStarted = true;
    try {
        await retryPendingRoiEvents();
        await sendTestrunLaunchHeartbeatOnce();
        const summary = await getHistoricalTimeSavingsSummary();
        const snapshot = buildRoiSnapshot();
        const backfillActions = (summary?.actions?.length ? summary.actions : snapshot.actions)
            .map((item) => ({
                id: item.id,
                label: ROI_ACTION_DETAILS[item.id]?.label || formatOperationName(item.id),
                count: Number(item.count) || 0,
                secondsSaved: Number(item.secondsSaved) || 0,
                minutesSaved: Math.round((Number(item.secondsSaved) || 0) / 60),
                actualSeconds: Number(item.actualSeconds) || 0,
                daily: Array.isArray(item.daily) ? item.daily : []
            }))
            .filter((item) => item.count > 0 && item.minutesSaved > 0)
            .sort((a, b) => a.id.localeCompare(b.id));
        const backfillHash = buildSnapshotHash({
            type: 'action-backfill-v1',
            actions: backfillActions.map((item) => ({
                id: item.id,
                count: item.count,
                secondsSaved: item.secondsSaved,
                actualSeconds: item.actualSeconds,
                daily: item.daily
            }))
        });
        const backfillState = loadBackfillActionState();
        if (backfillActions.length && !backfillState?.completed) {
            let submittedCount = 0;
            for (const action of backfillActions) {
                const result = await window.electronAPI.submitRoiEvent(buildBackfillActionEvent(action, backfillHash));
                if (result.success) {
                    submittedCount += 1;
                } else if (!result.skipped) {
                    console.warn('ROI action backfill failed:', action.id, result.error);
                }
            }
            if (submittedCount === backfillActions.length) {
                localStorage.setItem(ROI_BACKFILL_ACTIONS_KEY, JSON.stringify({
                    completed: true,
                    dataHash: backfillHash,
                    sentAt: new Date().toISOString(),
                    actionCount: backfillActions.length
                }));
            }
        }
        const cumulative = buildCumulativeRoiSnapshot(summary, snapshot);
        const hash = cumulative.dataHash;
        const result = await window.electronAPI.submitRoiEvent({
            eventId: `testrun-snapshot-${hash}`,
            eventType: 'roi-snapshot',
            occurredAt: new Date().toISOString(),
            action: {
                id: 'roi-snapshot',
                label: 'TestRun Cumulative ROI Snapshot',
                minutes: 0
            },
            count: 0,
            minutesSaved: 0,
            dataHash: hash,
            details: {
                reason: 'launch',
                totals: cumulative.totals,
                valueBreakdown: cumulative.valueBreakdown,
                historicalSource: summary?.source || 'unknown',
                historicalSummary: summary,
                rendererSnapshot: snapshot
            }
        });
        if (result.success) {
            localStorage.setItem(ROI_SNAPSHOT_KEY, hash);
        }
    } catch (error) {
        console.warn('ROI launch snapshot failed:', error);
    }
}

// Update daily savings
function updateDailySavings(timeSaved) {
    const today = new Date().toDateString();
    
    if (!AppState.timeSavings.todayDate || AppState.timeSavings.todayDate !== today) {
        AppState.timeSavings.todayDate = today;
        AppState.timeSavings.today = 0;
    }
    
    AppState.timeSavings.today += timeSaved;
}

// Update weekly savings
function updateWeeklySavings(timeSaved) {
    const weekStart = getWeekStart();
    
    if (!AppState.timeSavings.weekStart || AppState.timeSavings.weekStart !== weekStart) {
        AppState.timeSavings.weekStart = weekStart;
        AppState.timeSavings.week = 0;
    }
    
    AppState.timeSavings.week += timeSaved;
}

// Get start of current week (Sunday)
function getWeekStart() {
    const now = new Date();
    const day = now.getDay();
    const diff = now.getDate() - day;
    return new Date(now.setDate(diff)).toDateString();
}

// Check date rollover for daily/weekly counters
function checkDateRollover() {
    const now = new Date();
    const today = now.toDateString();
    const weekStart = getWeekStart();
    
    // Reset daily counter if new day
    if (AppState.timeSavings.todayDate && AppState.timeSavings.todayDate !== today) {
        AppState.timeSavings.todayDate = today;
        AppState.timeSavings.today = 0;
        updateTimeSavingsDisplay();
    }
    
    // Reset weekly counter if new week
    if (AppState.timeSavings.weekStart && AppState.timeSavings.weekStart !== weekStart) {
        AppState.timeSavings.weekStart = weekStart;
        AppState.timeSavings.week = 0;
        updateTimeSavingsDisplay();
    }
}

// Save time tracking data
async function saveTimeTrackingData() {
    try {
        await window.electronAPI.saveConfig('timeSavings', AppState.timeSavings);
        
        // Sync to server if enabled
        if (SERVER_CONFIG.enabled) {
            syncToServer();
        }
    } catch (error) {
        console.error('Failed to save time tracking data:', error);
    }
}

// Sync time savings to server
async function syncToServer() {
    if (!SERVER_CONFIG.enabled || !SERVER_CONFIG.endpoint) {
        return;
    }
    
    try {
        const userData = await getUserIdentifier();
        const syncData = {
            userId: userData.userId,
            username: userData.username,
            timeSavings: AppState.timeSavings,
            achievements: AppState.achievements,
            timestamp: new Date().toISOString(),
            version: '1.0.2'
        };
        
        const response = await fetch(SERVER_CONFIG.endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'PlayStation-QA-Suite/1.0.2'
            },
            body: JSON.stringify(syncData),
            timeout: SERVER_CONFIG.timeout
        });
        
        if (response.ok) {
            const result = await response.json();
            
            // Update global stats if provided
            if (result.globalStats) {
                AppState.globalStats = result.globalStats;
                updateGlobalStatsDisplay();
            }
            
            console.log('Time savings synced to server successfully');
        } else {
            console.warn('Server sync failed:', response.status, response.statusText);
        }
    } catch (error) {
        console.error('Server sync error:', error);
        // Don't show error to user - sync is optional
    }
}

// Get user identifier for server sync
async function getUserIdentifier() {
    try {
        const config = await window.electronAPI.getConfig('userConfig');
        const username = config?.jira?.username || config?.testrail?.username || 'anonymous';
        
        // Create a consistent user ID based on username and machine
        const machineId = await getMachineId();
        const userId = btoa(`${username}-${machineId}`).replace(/[^a-zA-Z0-9]/g, '').substring(0, 16);
        
        return {
            userId,
            username: username !== 'anonymous' ? username : `User-${userId.substring(0, 8)}`
        };
    } catch (error) {
        console.error('Failed to get user identifier:', error);
        return {
            userId: 'anonymous',
            username: 'Anonymous User'
        };
    }
}

// Get machine identifier
async function getMachineId() {
    try {
        // Use a combination of screen resolution, timezone, and language as machine fingerprint
        const screen = `${window.screen.width}x${window.screen.height}`;
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const language = navigator.language;
        const platform = navigator.platform;
        
        const fingerprint = `${screen}-${timezone}-${language}-${platform}`;
        
        // Create a simple hash
        let hash = 0;
        for (let i = 0; i < fingerprint.length; i++) {
            const char = fingerprint.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        
        return Math.abs(hash).toString(16);
    } catch (error) {
        return 'unknown';
    }
}

// Fetch global statistics from server
async function fetchGlobalStats() {
    if (!SERVER_CONFIG.enabled || !SERVER_CONFIG.endpoint) {
        return null;
    }
    
    try {
        const response = await fetch(`${SERVER_CONFIG.endpoint}/global-stats`, {
            method: 'GET',
            headers: {
                'User-Agent': 'PlayStation-QA-Suite/1.0.2'
            },
            timeout: SERVER_CONFIG.timeout
        });
        
        if (response.ok) {
            const globalStats = await response.json();
            AppState.globalStats = globalStats;
            updateGlobalStatsDisplay();
            return globalStats;
        }
    } catch (error) {
        console.error('Failed to fetch global stats:', error);
    }
    
    return null;
}

// Update global stats display
function updateGlobalStatsDisplay() {
    const globalStatsElement = document.getElementById('globalStats');
    if (!globalStatsElement || !AppState.globalStats) return;
    
    const stats = AppState.globalStats;
    
    globalStatsElement.innerHTML = `
        <div class="global-stats-header">
            <h4>🌍 Global Efficiency Impact</h4>
            <p>Combined savings from all PlayStation QA Suite users</p>
        </div>
        <div class="global-stats-grid">
            <div class="global-stat-item">
                <div class="global-stat-value">${formatTime(stats.totalTimeSaved || 0)}</div>
                <div class="global-stat-label">Total Time Saved</div>
            </div>
            <div class="global-stat-item">
                <div class="global-stat-value">${(stats.totalUsers || 0).toLocaleString()}</div>
                <div class="global-stat-label">Active Users</div>
            </div>
            <div class="global-stat-item">
                <div class="global-stat-value">${(stats.totalOperations || 0).toLocaleString()}</div>
                <div class="global-stat-label">Operations Completed</div>
            </div>
            <div class="global-stat-item">
                <div class="global-stat-value">${Math.round(stats.averageEfficiency || 0)}%</div>
                <div class="global-stat-label">Average Efficiency</div>
            </div>
        </div>
        <div class="global-stats-footer">
            <p>Your contribution: ${formatTime(AppState.timeSavings.total)} saved</p>
            <p>Last updated: ${new Date(stats.lastUpdated || Date.now()).toLocaleString()}</p>
        </div>
    `;
}

// Configure server sync
function configureServerSync(enabled, endpoint) {
    SERVER_CONFIG.enabled = enabled;
    SERVER_CONFIG.endpoint = endpoint;
    
    // Save server config
    const config = {
        serverSync: {
            enabled,
            endpoint
        }
    };
    
    window.electronAPI.saveConfig('serverConfig', config);
    
    if (enabled && endpoint) {
        // Initial sync
        syncToServer();
        
        // Fetch global stats
        fetchGlobalStats();
        
        // Set up periodic sync
        if (window.serverSyncInterval) {
            clearInterval(window.serverSyncInterval);
        }
        
        window.serverSyncInterval = setInterval(() => {
            syncToServer();
            fetchGlobalStats();
        }, SERVER_CONFIG.syncInterval);
        
        showToast('success', 'Server Sync Enabled', 'Time savings will now sync to server');
    } else {
        // Clear periodic sync
        if (window.serverSyncInterval) {
            clearInterval(window.serverSyncInterval);
            window.serverSyncInterval = null;
        }
        
        showToast('info', 'Server Sync Disabled', 'Time savings will only be stored locally');
    }
}

// Log operation for history
function logOperation(operationType, timeSaved, actualTime, metadata) {
    const logEntry = {
        timestamp: new Date().toISOString(),
        level: 'INFO',
        message: `${formatOperationName(operationType)} completed`,
        data: {
            operationType,
            timeSaved,
            actualTime,
            metadata
        }
    };
    
    addLogEntry(logEntry);
}

// Format operation name for display
function formatOperationName(operationType) {
    const names = {
        jiraExport: 'Jira Export',
        rmiExport: 'RMI CSV Export',
        rmiCsvPrepare: 'RMI CSV Preparation',
        rmiTestrailImport: 'RMI TestRail Import',
        testrailPlanAppend: 'Add CSV to Existing Test Plan',
        testrailImport: 'TestRail Import',
        fixListBuild: 'Fix List Build',
        fixListTestrailImport: 'Fix List TestRail Upload',
        testDesignCsvBuild: 'Test Design CSV Build',
        testDesignFeedback: 'Test Design Feedback Pass',
        testDesignTestrailImport: 'Test Design TestRail Upload',
        smokeTests: 'Smoke Tests',
        templateLoad: 'Template Load',
        csvProcessing: 'CSV Processing',
        fieldMapping: 'Field Mapping',
        queryCreation: 'Query Creation'
    };
    
    return names[operationType] || operationType.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
}

// Check for achievements
function checkForAchievements(operationType, timeSaved) {
    const total = AppState.timeSavings.total;
    const operationCount = AppState.timeSavings.operations[operationType]?.count || 0;
    
    // Time-based achievements
    const timeAchievements = [
        { threshold: 3600, title: 'Time Saver', description: 'Saved your first hour!' },
        { threshold: 36000, title: 'Efficiency Expert', description: 'Saved 10 hours total!' },
        { threshold: 180000, title: 'Automation Master', description: 'Saved 50 hours total!' },
        { threshold: 360000, title: 'PlayStation Pro', description: 'Saved 100 hours total!' }
    ];
    
    // Usage-based achievements
    const usageAchievements = [
        { threshold: 10, title: 'Getting Started', description: 'Completed 10 operations!' },
        { threshold: 50, title: 'Power User', description: 'Completed 50 operations!' },
        { threshold: 100, title: 'Automation Expert', description: 'Completed 100 operations!' }
    ];
    
    // Daily achievements
    const dailyAchievements = [
        { threshold: 7200, title: 'Daily Efficiency', description: 'Saved 2+ hours in one day!' },
        { threshold: 14400, title: 'Super Productive', description: 'Saved 4+ hours in one day!' }
    ];
    
    // Check achievements
    checkAchievementList(timeAchievements, total, 'time');
    
    const totalOperations = Object.values(AppState.timeSavings.operations).reduce((sum, op) => sum + op.count, 0);
    checkAchievementList(usageAchievements, totalOperations, 'usage');
    
    checkAchievementList(dailyAchievements, AppState.timeSavings.today, 'daily');
}

// Check achievement list
function checkAchievementList(achievements, value, category) {
    if (!AppState.achievements) {
        AppState.achievements = [];
    }
    
    achievements.forEach(achievement => {
        const achievementId = `${category}_${achievement.threshold}`;
        
        if (value >= achievement.threshold && !AppState.achievements.includes(achievementId)) {
            AppState.achievements.push(achievementId);
            showAchievement(achievement);
            saveTimeTrackingData(); // Save achievements
        }
    });
}

// Show achievement notification
function showAchievement(achievement) {
    // Create achievement toast
    const container = document.getElementById('toastContainer');
    if (!container) return;
    
    const toast = document.createElement('div');
    toast.className = 'ps-achievement';
    
    toast.innerHTML = `
        <div class="ps-achievement-icon">🏆</div>
        <div class="ps-achievement-text">
            <div class="ps-achievement-title">Achievement Unlocked!</div>
            <div class="ps-achievement-description">${achievement.title}: ${achievement.description}</div>
        </div>
    `;
    
    container.appendChild(toast);
    
    // Play achievement sound (if available)
    playAchievementSound();
    
    // Auto remove after 8 seconds
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 500);
    }, 8000);
    
    console.log(`Achievement unlocked: ${achievement.title}`);
}

// Play achievement sound
function playAchievementSound() {
    try {
        // Create a simple achievement sound using Web Audio API
        const audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();
        
        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);
        
        oscillator.frequency.setValueAtTime(523.25, audioContext.currentTime); // C5
        oscillator.frequency.setValueAtTime(659.25, audioContext.currentTime + 0.1); // E5
        oscillator.frequency.setValueAtTime(783.99, audioContext.currentTime + 0.2); // G5
        
        gainNode.gain.setValueAtTime(0.1, audioContext.currentTime);
        gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.5);
        
        oscillator.start(audioContext.currentTime);
        oscillator.stop(audioContext.currentTime + 0.5);
    } catch (error) {
        // Ignore audio errors
        console.debug('Achievement sound failed:', error);
    }
}

// Handle visibility change
function handleVisibilityChange() {
    if (document.hidden) {
        // Page is hidden, pause active operations
        pauseActiveOperations();
    } else {
        // Page is visible, resume active operations
        resumeActiveOperations();
    }
}

// Pause active operations
function pauseActiveOperations() {
    if (!AppState.activeOperations) return;
    
    Object.keys(AppState.activeOperations).forEach(operationType => {
        const operation = AppState.activeOperations[operationType];
        if (!operation.pausedTime) {
            operation.pausedTime = Date.now();
        }
    });
}

// Resume active operations
function resumeActiveOperations() {
    if (!AppState.activeOperations) return;
    
    Object.keys(AppState.activeOperations).forEach(operationType => {
        const operation = AppState.activeOperations[operationType];
        if (operation.pausedTime) {
            const pauseDuration = Date.now() - operation.pausedTime;
            operation.startTime += pauseDuration; // Adjust start time to exclude pause
            delete operation.pausedTime;
        }
    });
}

// Get time savings statistics
function getTimeSavingsStats() {
    const operations = AppState.timeSavings.operations;
    const totalOperations = Object.values(operations).reduce((sum, op) => sum + op.count, 0);
    const totalTimeSaved = AppState.timeSavings.total;
    
    return {
        totalOperations,
        totalTimeSaved,
        averageTimeSavedPerOperation: totalOperations > 0 ? Math.round(totalTimeSaved / totalOperations) : 0,
        efficiency: totalOperations > 0 ? Math.round((totalTimeSaved / (totalOperations * 900)) * 100) : 0,
        mostUsedOperation: getMostUsedOperation(),
        mostValuableOperation: getMostValuableOperation(),
        todaysSavings: AppState.timeSavings.today,
        weeksSavings: AppState.timeSavings.week,
        achievements: AppState.achievements?.length || 0
    };
}

// Get most used operation
function getMostUsedOperation() {
    const operations = AppState.timeSavings.operations;
    let mostUsed = null;
    let maxCount = 0;
    
    for (const [operation, data] of Object.entries(operations)) {
        if (data.count > maxCount) {
            maxCount = data.count;
            mostUsed = operation;
        }
    }
    
    return mostUsed ? {
        operation: mostUsed,
        count: maxCount,
        name: formatOperationName(mostUsed)
    } : null;
}

// Get most valuable operation
function getMostValuableOperation() {
    const operations = AppState.timeSavings.operations;
    let mostValuable = null;
    let maxTimeSaved = 0;
    
    for (const [operation, data] of Object.entries(operations)) {
        if (data.timeSaved > maxTimeSaved) {
            maxTimeSaved = data.timeSaved;
            mostValuable = operation;
        }
    }
    
    return mostValuable ? {
        operation: mostValuable,
        timeSaved: maxTimeSaved,
        name: formatOperationName(mostValuable)
    } : null;
}

// Export time tracking data
function exportTimeTrackingData() {
    const data = {
        timeSavings: AppState.timeSavings,
        achievements: AppState.achievements,
        statistics: getTimeSavingsStats(),
        exportDate: new Date().toISOString()
    };
    
    const dataStr = JSON.stringify(data, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = `time-tracking-data-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    showToast('success', 'Data Exported', 'Time tracking data has been exported');
}

// Utility functions for external use
window.TimeTracker = {
    startOperation: (operationType, metadata = {}) => {
        document.dispatchEvent(new CustomEvent('operation-start', {
            detail: { operationType, metadata }
        }));
    },
    
    endOperation: (operationType, success = true, metadata = {}) => {
        document.dispatchEvent(new CustomEvent('operation-end', {
            detail: { operationType, success, metadata }
        }));
    },
    
    getStats: getTimeSavingsStats,
    exportData: exportTimeTrackingData,
    
    // Direct tracking function (legacy support)
    track: async (operationType, timeSaved, actualTime, metadata) => {
        await recordTimeSavedOperation(operationType, timeSaved, actualTime, metadata);
    }
};

window.trackOperation = async function(operationType, timeSaved, metadata = {}) {
    const actualTime = Math.max(0, Number(metadata.actualSeconds || metadata.actualTime || 0) || (TIME_ESTIMATES.automated[operationType] || 0));
    await recordTimeSavedOperation(operationType, Number(timeSaved) || 0, actualTime, metadata);
};

console.log('Time Tracker module loaded');

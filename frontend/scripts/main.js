// Main JavaScript - Core application functionality and initialization

// Global application state
window.AppState = {
    currentTab: 'dashboard',
    config: {},
    timeSavings: {
        today: 0,
        week: 0,
        total: 0,
        operations: {}
    },
    savedQueries: [],
    templates: [],
    logs: [],
    isLoading: false
};

// Initialize application when DOM is loaded
document.addEventListener('DOMContentLoaded', async () => {
    console.log('PlayStation QA Automation Suite initializing...');
    
    // Initialize core systems
    await initializeApp();
    
    // Set up event listeners
    setupEventListeners();
    
    // Load saved data
    await loadApplicationData();
    
    
    // Initialize time tracker
    initializeTimeTracker();
    
    // Initialize suite manager
    initializeSuiteManager();
    
    // Initialize email reports
    if (typeof initializeEmailReports === 'function') {
        initializeEmailReports();
    }
    
    // Initialize tooltips system
    if (typeof initializeTooltips === 'function') {
        initializeTooltips();
        console.log('Tooltips system initialized');
    }
    
    // Show initial tab
    switchTab('dashboard');
    
    console.log('Application initialized successfully');
});

// Initialize core application systems
async function initializeApp() {
    try {
        // Check if Electron API is available
        if (!window.electronAPI) {
            console.error('Electron API not available');
            showToast('error', 'System Error', 'Application not running in Electron environment');
            return;
        }

        if (window.electronAPI.platform === 'darwin') {
            const updatesButton = document.getElementById('patchAppButton');
            if (updatesButton) {
                updatesButton.textContent = 'Mac Updates';
                updatesButton.dataset.tooltipDynamic = 'Install verified TestRun Mac patches from the server. Quit and reopen after updating.';
            }
        }
        
        // Set up log listener
        window.electronAPI.onLogEntry((event, logEntry) => {
            addLogEntry(logEntry);
        });

        if (window.electronAPI.onPatchProgress) {
            window.electronAPI.onPatchProgress((progress) => {
                const label = progress?.patch?.name || progress?.patch?.patchId || 'patch';
                const text = {
                    downloading: `Downloading ${label}...`,
                    installing: `Installing ${label}...`,
                    installed: `Installed ${label}.`
                }[progress?.status];
                if (text) updateLoadingText(text);
            });
        }
        
        // Initialize default configuration
        AppState.config = await getDefaultConfig();
        
        console.log('Core systems initialized');
    } catch (error) {
        console.error('Failed to initialize application:', error);
        showToast('error', 'Initialization Error', 'Failed to initialize application systems');
    }
}

// Set up global event listeners
function setupEventListeners() {
    // Tab navigation
    document.querySelectorAll('.tab-button').forEach(button => {
        button.addEventListener('click', (e) => {
            const tabId = e.currentTarget.dataset.tab;
            switchTab(tabId);
        });
    });
    
    // Modal close handlers
    document.addEventListener('click', (e) => {
        if (e.target.classList.contains('modal-overlay')) {
            closeModal();
        }
    });
    
    // Keyboard shortcuts
    document.addEventListener('keydown', handleKeyboardShortcuts);
    
    // Window resize handler
    window.addEventListener('resize', handleWindowResize);
    
    // Before unload handler
    window.addEventListener('beforeunload', handleBeforeUnload);

    document.getElementById('patchAppButton')?.addEventListener('click', patchApp);
    
    console.log('Event listeners set up');
}

// Load application data from storage
async function loadApplicationData() {
    try {
        // Load user configuration FIRST - this should override defaults
        const userConfig = await window.electronAPI.getConfig('userConfig');
        if (userConfig) {
            // Deep merge user config with defaults, giving priority to user config
            AppState.config = deepMerge(AppState.config, userConfig);
            console.log('User configuration loaded and merged');
        }
        AppState.config.ai = normalizeSieAiConfig(AppState.config.ai);
        
        // Load time savings data
        const timeSavingsData = await window.electronAPI.getConfig('timeSavings');
        if (timeSavingsData) {
            AppState.timeSavings = { ...AppState.timeSavings, ...timeSavingsData };
        }
        
        // Load saved queries
        const queriesData = await window.electronAPI.getConfig('savedQueries');
        if (queriesData) {
            AppState.savedQueries = queriesData;
        }
        
        // Load templates
        const templatesData = await window.electronAPI.getConfig('templates');
        if (templatesData) {
            AppState.templates = templatesData;
        }
        
        // Update UI with loaded data
        updateTimeSavingsDisplay();
        updateSavedQueriesDisplay();
        loadTemplates();
        
        console.log('Application data loaded successfully');
    } catch (error) {
        console.error('Failed to load application data:', error);
        showToast('warning', 'Data Loading', 'Some saved data could not be loaded');
    }
}

function normalizeSieAiConfig(config = {}) {
    const next = { ...config };
    const provider = String(next.provider || 'sie-ai-gateway').toLowerCase();
    if (!['sie-ai-gateway', 'sbg-ai-gateway', 'sbg', 'pss-ai-gateway', 'ai-gateway', 'anthropic-oai', 'playstation-ai'].includes(provider)) return next;
    next.provider = 'sie-ai-gateway';
    if (!next.model || ['claude-sonnet-4-5-20250929', 'claude-sonnet-4-5'].includes(next.model)) next.model = 'claude-sonnet-5';
    const current = next.gatewayUrl || 'https://ai-gateway.dspprod.bis.sie.sony.com';
    try {
        const url = new URL(current);
        if (['gateway.ai.studios.playstation.com', 'ai-gateway.dspprod.bis.sie.sony.com'].includes(url.hostname)) {
            const root = 'https://ai-gateway.dspprod.bis.sie.sony.com';
            if (/gemini/i.test(next.model)) {
                const project = url.pathname.match(/\/projects\/([^/]+)\//)?.[1] || 'sie-gcp-pss-ai-prod';
                next.gatewayUrl = `${root}/sbg/gemini/v1/projects/${project}/locations/global/publishers/google/models/${encodeURIComponent(next.model)}:generateContent`;
            } else {
                next.gatewayUrl = /^(?:gpt-|chatgpt-|o\d(?:-|$))/i.test(next.model) ? `${root}/sbg/openai/v1/responses` : `${root}/sbg/anthropic/v1/messages`;
            }
        }
    } catch { /* Preserve custom settings; the backend reports invalid endpoints. */ }
    if (!next.apiKeyEnvVar || ['SBG_TOKEN', 'SIE_GATEWAY_TOKEN'].includes(next.apiKeyEnvVar)) next.apiKeyEnvVar = 'SIE_GATEWAY_SERVICE_KEY';
    next.authMode = 'application-key';
    return next;
}

// Get default configuration
async function getDefaultConfig() {
    return {
        jira: {
            baseUrl: 'https://jira.sds.ship.scea.com/jira',
            username: 'Kdavis',
            apiKey: ''
        },
        testrail: {
            url: 'https://wwsqatestrail.wws.sony.com/testrail/',
            username: 'Kenneth.Davis@sony.com',
            password: '',
            projectId: 250
        },
        fieldMappings: {
            'customfield_10011': 'Custom field (Class)',
            'customfield_10933': 'Custom field (Platform)',
            'customfield_11113': 'Builds Verified',
            'customfield_10608': 'Times in Confirmation'
        },
        platformMappings: {
            'nintendo switch': '124',
            'ps5': '119',
            'xb2': '123',
            'xbox series s': '121',
            'xbox series x': '125',
            'pc': '126'
        },
        smokeTests: {
            suiteId: 262925,
            projectId: 250,
            excludedCases: [14339496, 14339497, 14339498, 14339499, 14339500, 14339491, 14339492, 14339493, 14339494, 14339495]
        },
        fixListBuild: {
            titleYamlPath: '',
            promptTemplatePath: '',
            excludeCbRows: true
        },
        testDesign: {
            titleYamlPath: '',
            generatorYamlPath: '',
            createTestPlan: true
        },
        ai: {
            provider: 'sie-ai-gateway',
            model: 'claude-sonnet-5',
            gatewayUrl: 'https://ai-gateway.dspprod.bis.sie.sony.com/sbg/anthropic/v1/messages',
            apiKey: '',
            apiKeyEnvVar: 'SIE_GATEWAY_SERVICE_KEY',
            authMode: 'application-key',
            timeoutSeconds: 180,
            attempts: 3
        },
        roiTelemetry: {
            enabled: true,
            appId: 'testrun-app',
            appName: 'TestRun App',
            environment: 'mlb27-cycle',
            endpointUrl: 'https://d2g6ecyqtt65xu.cloudfront.net/events',
            dashboardUrl: 'https://d2g6ecyqtt65xu.cloudfront.net/',
            token: '',
            patchToken: ''
        }
    };
}

// Tab switching functionality
function switchTab(tabId) {
    // Update tab buttons
    document.querySelectorAll('.tab-button').forEach(button => {
        button.classList.remove('active');
        if (button.dataset.tab === tabId) {
            button.classList.add('active');
        }
    });
    
    // Update tab content
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
    });
    
    const targetTab = document.getElementById(`${tabId}-tab`);
    if (targetTab) {
        targetTab.classList.add('active');
        AppState.currentTab = tabId;
        
        // Initialize tab-specific functionality
        initializeTabContent(tabId);
    }
}

// Initialize tab-specific content
function initializeTabContent(tabId) {
    switch (tabId) {
        case 'dashboard':
            updateDashboard();
            break;
        case 'jira-export':
            if (typeof initializeJiraExportTab === 'function') {
                initializeJiraExportTab();
            }
            break;
        case 'testrail-import':
            if (typeof initializeTestRailImportTab === 'function') {
                initializeTestRailImportTab();
            }
            break;
        case 'rmi':
            if (typeof initializeRmiTab === 'function') initializeRmiTab();
            break;
        case 'fix-list-build':
            if (typeof initializeFixListBuildTab === 'function') {
                initializeFixListBuildTab();
            }
            break;
        case 'test-design':
            if (typeof initializeTestDesignTab === 'function') {
                initializeTestDesignTab();
            }
            break;
        case 'smoke-tests':
            if (typeof initializeSmokeTestsTab === 'function') {
                initializeSmokeTestsTab();
            }
            break;
        case 'templates':
            initializeTemplatesTab();
            break;
        case 'logs':
            initializeLogsTab();
            break;
        case 'email-reports':
            if (typeof initializeEmailReports === 'function') {
                initializeEmailReports();
            }
            break;
        case 'help':
            initializeHelpTab();
            break;
        case 'user-guide':
            if (typeof initializeUserGuideTab === 'function') {
                initializeUserGuideTab();
            }
            break;
    }
}

// Update dashboard with current data
function updateDashboard() {
    updateTimeSavingsDisplay();
    updateUsageBreakdown();
    updateRecentActivity();
}

// Update time savings display with server sync
async function updateTimeSavingsDisplay() {
    // First try to get data from server
    await syncWithServer();
    
    const { today, week, total } = AppState.timeSavings;
    
    // Update header widget
    const totalElement = document.getElementById('totalTimeSaved');
    if (totalElement) {
        totalElement.textContent = formatTime(total);
    }
    
    // Update dashboard stats
    const todayElement = document.getElementById('todayTimeSaved');
    if (todayElement) {
        todayElement.textContent = formatTime(today);
    }
    
    const weekElement = document.getElementById('weekTimeSaved');
    if (weekElement) {
        weekElement.textContent = formatTime(week);
    }
    
    const totalDetailElement = document.getElementById('totalTimeSavedDetail');
    if (totalDetailElement) {
        totalDetailElement.textContent = formatTime(total);
    }
    
    // Calculate efficiency percentage with more realistic methodology
    const totalOperations = Object.values(AppState.timeSavings.operations).reduce((sum, op) => sum + op.count, 0);
    let efficiency = 0;
    
    if (totalOperations > 0) {
        // Conservative efficiency calculation based on actual manual process
        // Base assumption: Each complete workflow takes 15 minutes manually (5 min export + 5 min field renaming + 5 min import)
        const estimatedManualTime = totalOperations * 900; // 15 minutes = 900 seconds
        const actualTimeSaved = total;
        
        // Efficiency = (Time Saved / Estimated Manual Time) * 100
        // Cap at 95% to be realistic (no process is 100% efficient)
        efficiency = Math.min(95, Math.round((actualTimeSaved / estimatedManualTime) * 100));
    }
    
    const efficiencyElement = document.getElementById('efficiencyPercent');
    if (efficiencyElement) {
        efficiencyElement.textContent = `${efficiency}%`;
    }
}

// Sync with analytics server to get latest data
async function syncWithServer() {
    try {
        // Try to fetch data from the analytics server
        const response = await fetch('http://localhost:8080/api/user-stats', {
            method: 'GET',
            headers: {
                'Content-Type': 'application/json'
            },
            timeout: 5000 // 5 second timeout
        });
        
        if (response.ok) {
            const serverData = await response.json();
            console.log('Server data received:', serverData);
            
            // Update local data with server data if server has more recent/complete data
            if (serverData.total_time_saved > AppState.timeSavings.total) {
                console.log('Updating local data with server data');
                
                // Update totals
                AppState.timeSavings.total = serverData.total_time_saved;
                
                // Update operations breakdown if available
                if (serverData.operations) {
                    for (const [operation, data] of Object.entries(serverData.operations)) {
                        if (!AppState.timeSavings.operations[operation]) {
                            AppState.timeSavings.operations[operation] = {
                                count: 0,
                                timeSaved: 0
                            };
                        }
                        
                        // Use server data if it's higher (more complete)
                        if (data.time_saved > AppState.timeSavings.operations[operation].timeSaved) {
                            AppState.timeSavings.operations[operation].timeSaved = data.time_saved;
                            AppState.timeSavings.operations[operation].count = data.count;
                        }
                    }
                }
                
                // Save updated data locally
                await window.electronAPI.saveConfig('timeSavings', AppState.timeSavings);
                console.log('Local data updated and saved');
            }
        }
    } catch (error) {
        // Server sync is optional - don't show errors to user
        console.debug('Server sync failed (non-critical):', error.message);
    }
}

// Update usage breakdown - OPTIMIZED: O(k) → O(k) but with caching and minimal DOM manipulation
function updateUsageBreakdown() {
    const breakdownContainer = document.getElementById('usageBreakdown');
    if (!breakdownContainer) return;
    
    const operations = AppState.timeSavings.operations;
    
    // OPTIMIZATION 1: Cache DOM elements and reuse them instead of innerHTML
    if (!breakdownContainer._cachedItems) {
        breakdownContainer._cachedItems = new Map();
    }
    
    const cachedItems = breakdownContainer._cachedItems;
    const currentOperations = new Set(Object.keys(operations));
    
    // OPTIMIZATION 2: Remove items that no longer exist - O(c) where c = cached items
    for (const [operation, element] of cachedItems) {
        if (!currentOperations.has(operation)) {
            element.remove();
            cachedItems.delete(operation);
        }
    }
    
    // OPTIMIZATION 3: Update existing items and add new ones - O(k) where k = operations
    for (const [operation, data] of Object.entries(operations)) {
        let item = cachedItems.get(operation);
        
        if (!item) {
            // Create new item only if it doesn't exist
            item = document.createElement('div');
            item.className = 'breakdown-item';
            item.innerHTML = `
                <span class="breakdown-label"></span>
                <span class="breakdown-value"></span>
            `;
            breakdownContainer.appendChild(item);
            cachedItems.set(operation, item);
        }
        
        // Update content only if changed (avoid unnecessary DOM writes)
        const operationName = (typeof ROI_ACTION_DETAILS !== 'undefined' && ROI_ACTION_DETAILS[operation]?.label) ||
            operation.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());
        const valueText = `${data.count} ${Number(data.count) === 1 ? 'use' : 'uses'} → ${formatTime(data.timeSaved)}`;
        
        const labelSpan = item.querySelector('.breakdown-label');
        const valueSpan = item.querySelector('.breakdown-value');
        
        if (labelSpan.textContent !== operationName) {
            labelSpan.textContent = operationName;
        }
        if (valueSpan.textContent !== valueText) {
            valueSpan.textContent = valueText;
        }
    }
    
    // Handle empty state
    if (Object.keys(operations).length === 0 && !cachedItems.has('_empty')) {
        const emptyItem = document.createElement('div');
        emptyItem.className = 'breakdown-item empty-state';
        emptyItem.innerHTML = `
            <span class="breakdown-label">No operations yet</span>
            <span class="breakdown-value">Start using the app to see savings!</span>
        `;
        breakdownContainer.appendChild(emptyItem);
        cachedItems.set('_empty', emptyItem);
    } else if (Object.keys(operations).length > 0 && cachedItems.has('_empty')) {
        cachedItems.get('_empty').remove();
        cachedItems.delete('_empty');
    }
}

// Update recent activity
function updateRecentActivity() {
    const activityContainer = document.getElementById('recentActivity');
    if (!activityContainer) return;
    
    // Get recent log entries
    const recentLogs = AppState.logs
        .filter(log => log.level === 'INFO' && log.message.includes('completed'))
        .slice(-5)
        .reverse();
    
    let html = '';
    
    recentLogs.forEach(log => {
        const time = new Date(log.timestamp).toLocaleTimeString();
        html += `
            <div class="activity-item">
                <div>${log.message}</div>
                <div class="activity-time">${time}</div>
            </div>
        `;
    });
    
    if (html === '') {
        html = '<div class="activity-item">No recent activity</div>';
    }
    
    activityContainer.innerHTML = html;
}

// Format time in seconds to human readable format
function formatTime(seconds) {
    const value = Number(seconds);
    seconds = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
    if (seconds < 60) {
        return `${seconds}s`;
    } else if (seconds < 3600) {
        const minutes = Math.floor(seconds / 60);
        const remainingSeconds = seconds % 60;
        return remainingSeconds > 0 ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
    } else {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
}

// Show loading overlay
function showLoading(message = 'Loading...') {
    const overlay = document.getElementById('loadingOverlay');
    const text = document.getElementById('loadingText');
    
    if (overlay && text) {
        text.textContent = message;
        overlay.style.display = 'flex';
        AppState.isLoading = true;
    }
}

// Hide loading overlay
function hideLoading() {
    const overlay = document.getElementById('loadingOverlay');
    if (overlay) {
        overlay.style.display = 'none';
        AppState.isLoading = false;
    }
}

function updateLoadingText(message) {
    const text = document.getElementById('loadingText');
    if (text) text.textContent = message;
}

async function patchApp() {
    const button = document.getElementById('patchAppButton');
    try {
        if (button) button.disabled = true;
        showLoading('Checking for patches...');
        const result = await window.electronAPI.checkAndInstallPatches();
        hideLoading();
        if (!result.success) {
            showToast('error', 'Patch Failed', result.error || 'Could not install patches.');
            return;
        }
        if (!result.missingCount) {
            showToast('success', 'Up To Date', 'No patches are missing.');
            return;
        }
        const count = result.installed?.length || 0;
        showToast('success', 'Patch Installed', `Installed ${count} patch${count === 1 ? '' : 'es'}. Restart the app to use the update.`);
    } catch (error) {
        hideLoading();
        showToast('error', 'Patch Failed', error.message || String(error));
    } finally {
        if (button) button.disabled = false;
    }
}

// Show toast notification
function showToast(type, title, message, duration = 5000) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icons = {
        success: '✅',
        error: '❌',
        warning: '⚠️',
        info: 'ℹ️'
    };
    
    toast.innerHTML = `
        <div class="toast-icon">${icons[type] || icons.info}</div>
        <div class="toast-content">
            <div class="toast-title">${title}</div>
            <div class="toast-message">${message}</div>
        </div>
        <button class="toast-close" onclick="this.parentElement.remove()">×</button>
    `;
    
    container.appendChild(toast);
    
    // Trigger animation
    setTimeout(() => toast.classList.add('show'), 100);
    
    // Auto remove
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

// Show modal dialog
function showModal(title, content, buttons = []) {
    const overlay = document.getElementById('modalOverlay');
    const titleElement = document.getElementById('modalTitle');
    const bodyElement = document.getElementById('modalBody');
    const footerElement = document.getElementById('modalFooter');
    
    if (!overlay || !titleElement || !bodyElement || !footerElement) return;
    
    titleElement.textContent = title;
    bodyElement.innerHTML = content;
    
    // Add buttons
    footerElement.innerHTML = '';
    buttons.forEach(button => {
        const btn = document.createElement('button');
        btn.className = `ps-button ${button.type || 'secondary'}`;
        btn.textContent = button.text;
        btn.onclick = button.onclick;
        footerElement.appendChild(btn);
    });
    
    overlay.classList.add('active');
}

// Close modal dialog
function closeModal() {
    const overlay = document.getElementById('modalOverlay');
    if (overlay) {
        overlay.classList.remove('active');
    }
}

// Handle keyboard shortcuts
function handleKeyboardShortcuts(e) {
    // Ctrl/Cmd + S to save current configuration
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        saveCurrentConfiguration();
    }
    
    // Escape to close modal
    if (e.key === 'Escape') {
        closeModal();
    }
    
    // Tab navigation with Ctrl/Cmd + number
    if ((e.ctrlKey || e.metaKey) && e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const tabs = ['dashboard', 'jira-export', 'testrail-import', 'fix-list-build', 'test-design', 'smoke-tests', 'templates', 'logs', 'help'];
        const tabIndex = parseInt(e.key) - 1;
        if (tabs[tabIndex]) {
            switchTab(tabs[tabIndex]);
        }
    }
}

// Handle window resize
function handleWindowResize() {
    // Update any responsive elements if needed
    updateTimeSavingsDisplay();
}

// Handle before unload
function handleBeforeUnload(e) {
    if (AppState.isLoading) {
        e.preventDefault();
        e.returnValue = 'An operation is in progress. Are you sure you want to close?';
        return e.returnValue;
    }
}

// Save current configuration
async function saveCurrentConfiguration() {
    try {
        showLoading('Saving configuration...');
        
        // Save time savings data
        if (await window.electronAPI.saveConfig('timeSavings', AppState.timeSavings) === false) {
            throw new Error('Time savings could not be saved. Check free disk space and try again.');
        }
        
        // Save queries
        if (await window.electronAPI.saveConfig('savedQueries', AppState.savedQueries) === false) {
            throw new Error('Queries could not be saved. Check free disk space and try again.');
        }
        
        // Save templates
        if (await window.electronAPI.saveConfig('templates', AppState.templates) === false) {
            throw new Error('Templates could not be saved. Check free disk space and try again.');
        }
        
        // Save user config
        if (await window.electronAPI.saveConfig('userConfig', AppState.config) === false) {
            throw new Error('Settings could not be saved. Check free disk space and try again.');
        }
        
        showToast('success', 'Configuration Saved', 'All settings have been saved successfully');
    } catch (error) {
        console.error('Failed to save configuration:', error);
        showToast('error', 'Save Failed', error.message);
    } finally {
        hideLoading();
    }
}

// Add log entry to application logs
function addLogEntry(logEntry) {
    AppState.logs.unshift(logEntry);
    
    // Keep only last 1000 entries
    if (AppState.logs.length > 1000) {
        AppState.logs = AppState.logs.slice(0, 1000);
    }
    
    // Update logs display if on logs tab
    if (AppState.currentTab === 'logs') {
        updateLogsDisplay();
    }
    
    // Update recent activity if it's an important log
    if (logEntry.level === 'INFO' && logEntry.message.includes('completed')) {
        updateRecentActivity();
    }
}


// Initialize time tracker
function initializeTimeTracker() {
    // Set up time tracking for operations
    const fallbackRoiDetails = {
        jiraExport: {
            label: 'Jira Export',
            manualMinutes: 10,
            output: 'Formatted CSV prepared for TestRail import.'
        },
        testrailImport: {
            label: 'TestRail Import',
            manualMinutes: 27,
            output: 'TestRail plans, suites, sections, test runs, and test cases created from the source CSV.',
            estimateComponents: 'Dynamic model: setup 3m + 45s per case + 90s per run + 10s per run-case assignment. Events store the exact counts used.',
            defensibility: 'Uses a moderate TestRail user workload model instead of a flat 45-minute estimate.'
        },
        fixListBuild: {
            label: 'Fix List Build',
            manualMinutes: 15,
            output: 'TestRail-ready Fix List CSV.'
        },
        fixListTestrailImport: {
            label: 'Fix List TestRail Upload',
            manualMinutes: 45,
            output: 'Fix List TestRail suite sections, cases, and grouped run or plan entry.'
        },
        testDesignCsvBuild: {
            label: 'Test Design CSV Build',
            manualMinutes: 30,
            output: 'TestRail-ready Test Design CSV.'
        },
        testDesignFeedback: {
            label: 'Test Design Feedback Pass',
            manualMinutes: 15,
            output: 'Adjusted replacement Test Design CSV.'
        },
        testDesignTestrailImport: {
            label: 'Test Design TestRail Upload',
            manualMinutes: 45,
            output: 'Test Design TestRail suite, cases, and run or plan entry.'
        },
        smokeTests: {
            label: 'Smoke Test Rerun',
            manualMinutes: 8,
            output: 'Fresh dated smoke plan and platform runs created from the configured TestRail suite.',
            estimateComponents: 'Sign in/find latest plan 2m; start rerun 1m; rename plan and runs 4m; verify 1m.',
            defensibility: 'Matches the normal TestRail rerun workflow replaced by the automation.'
        }
    };

    const fallbackAutomatedEstimates = {
        jiraExport: 120,
        testrailImport: 180,
        fixListBuild: 120,
        fixListTestrailImport: 180,
        testDesignCsvBuild: 150,
        testDesignFeedback: 90,
        testDesignTestrailImport: 180,
        smokeTests: 60,
        templateLoad: 10,
        csvProcessing: 30,
        fieldMapping: 5,
        queryCreation: 15
    };

    async function submitFallbackRoiTelemetry(operationType, timeSaved, metadata = {}) {
        if (!window.electronAPI?.submitRoiEvent) {
            return { success: false, skipped: true, error: 'ROI telemetry API is unavailable.' };
        }

        const details = fallbackRoiDetails[operationType] || {
            label: operationType.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
            manualMinutes: Math.round((Number(timeSaved) || 0) / 60),
            output: 'Completed TestRun workflow.'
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
        const actualSeconds = Math.max(0, Number(
            metadata.actualSeconds
            || metadata.actualTime
            || fallbackAutomatedEstimates[operationType]
            || 0
        ) || 0);
        const minutesSaved = Math.max(0, Math.round((Number(timeSaved) || 0) / 60));
        const payload = {
            eventId: `testrun-${operationType}-fallback-${Date.now()}-${Math.random().toString(16).slice(2)}`,
            eventType: 'time-savings-action',
            occurredAt: new Date().toISOString(),
            action: {
                id: operationType,
                label: details.label,
                minutes: minutesSaved
            },
            count: 1,
            minutesSaved,
            details: {
                output: details.output,
                estimateComponents: roiEstimate.estimateComponents || metadata.estimateComponents || metadata.timeSavingsBasis || details.estimateComponents,
                defensibility: roiEstimate.defensibility || metadata.defensibility || details.defensibility,
                manualMinutes,
                actualSeconds,
                fallbackTracker: true,
                metadata
            }
        };

        try {
            const result = await window.electronAPI.submitRoiEvent(payload);
            if (!result.success && !result.skipped) {
                console.warn('Fallback ROI telemetry failed:', result.error);
            }
            return result;
        } catch (error) {
            console.warn('Fallback ROI telemetry error:', error);
            return { success: false, error: String(error.message || error) };
        }
    }

    window.trackOperation = async function(operationType, timeSaved, metadata = {}) {
        if (window.TimeTracker?.track) {
            const automatedEstimates = {
                jiraExport: 120,
                testrailImport: 180,
                fixListBuild: 120,
                fixListTestrailImport: 180,
                testDesignCsvBuild: 150,
                testDesignFeedback: 90,
                testDesignTestrailImport: 180,
                smokeTests: 60,
                templateLoad: 10,
                csvProcessing: 30,
                fieldMapping: 5,
                queryCreation: 15
            };
            const actualTime = Math.max(0, Number(metadata.actualSeconds || metadata.actualTime || 0) || (automatedEstimates[operationType] || 0));
            await window.TimeTracker.track(operationType, Number(timeSaved) || 0, actualTime, metadata);
            return;
        }

        if (!AppState.timeSavings.operations[operationType]) {
            AppState.timeSavings.operations[operationType] = {
                count: 0,
                timeSaved: 0
            };
        }
        
        AppState.timeSavings.operations[operationType].count++;
        AppState.timeSavings.operations[operationType].timeSaved += timeSaved;
        
        // Update totals
        AppState.timeSavings.total += timeSaved;
        
        // Update today's savings
        const today = new Date().toDateString();
        if (!AppState.timeSavings.todayDate || AppState.timeSavings.todayDate !== today) {
            AppState.timeSavings.todayDate = today;
            AppState.timeSavings.today = 0;
        }
        AppState.timeSavings.today += timeSaved;
        
        // Update week's savings
        const weekStart = getWeekStart();
        if (!AppState.timeSavings.weekStart || AppState.timeSavings.weekStart !== weekStart) {
            AppState.timeSavings.weekStart = weekStart;
            AppState.timeSavings.week = 0;
        }
        AppState.timeSavings.week += timeSaved;
        
        // Update display
        updateTimeSavingsDisplay();
        updateUsageBreakdown();
        
        // Save data
        saveCurrentConfiguration();
        
        // Show achievement if milestone reached
        checkAchievements();

        await submitFallbackRoiTelemetry(operationType, timeSaved, metadata);
    };
}

// Get start of current week
function getWeekStart() {
    const now = new Date();
    const day = now.getDay();
    const diff = now.getDate() - day;
    return new Date(now.setDate(diff)).toDateString();
}

// Check for achievements
function checkAchievements() {
    const total = AppState.timeSavings.total;
    const achievements = [
        { threshold: 3600, title: 'Time Saver', description: 'Saved your first hour!' },
        { threshold: 36000, title: 'Efficiency Expert', description: 'Saved 10 hours total!' },
        { threshold: 180000, title: 'Automation Master', description: 'Saved 50 hours total!' },
        { threshold: 360000, title: 'PlayStation Pro', description: 'Saved 100 hours total!' }
    ];
    
    achievements.forEach(achievement => {
        if (total >= achievement.threshold && !AppState.achievements?.includes(achievement.title)) {
            if (!AppState.achievements) AppState.achievements = [];
            AppState.achievements.push(achievement.title);
            showAchievement(achievement);
        }
    });
}

// Show achievement notification
function showAchievement(achievement) {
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
    
    // Auto remove after 8 seconds
    setTimeout(() => {
        toast.style.opacity = '0';
        setTimeout(() => toast.remove(), 500);
    }, 8000);
}

// Utility function to validate email
function isValidEmail(email) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
}

// Utility function to validate URL
function isValidUrl(url) {
    try {
        new URL(url);
        return true;
    } catch {
        return false;
    }
}

// Utility function to sanitize HTML
function sanitizeHtml(html) {
    const div = document.createElement('div');
    div.textContent = html;
    return div.innerHTML;
}

// Deep merge utility function
function deepMerge(target, source) {
    const result = { ...target };
    
    for (const key in source) {
        if (source.hasOwnProperty(key)) {
            if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
                result[key] = deepMerge(result[key] || {}, source[key]);
            } else {
                result[key] = source[key];
            }
        }
    }
    
    return result;
}

// Export global functions for use in other modules
window.AppUtils = {
    switchTab,
    showToast,
    showModal,
    closeModal,
    showLoading,
    hideLoading,
    formatTime,
    isValidEmail,
    isValidUrl,
    sanitizeHtml,
    trackOperation: window.trackOperation
};

console.log('Main application script loaded');

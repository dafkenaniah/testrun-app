// Jira Export JavaScript - Handles Jira export functionality

// Initialize Jira Export tab
function initializeJiraExportTab() {
    loadJiraConfiguration();
    updateSavedQueriesDisplay();
    setupJiraEventListeners();
    populateFieldMappings();
    console.log('Jira Export tab initialized');
}

// Load Jira configuration from app state
async function loadJiraConfiguration() {
    const config = AppState.config.jira || {};
    
    // Populate form fields
    document.getElementById('jiraBaseUrl').value = config.baseUrl || '';
    document.getElementById('jiraUsername').value = config.username || '';
    document.getElementById('jiraApiKey').value = config.apiKey || '';
    
    // Set default export path
    const exportPath = document.getElementById('exportPath');
    if (exportPath && !exportPath.value) {
        try {
            const defaultPath = await window.electronAPI.getDefaultExportDirectory();
            if (!exportPath.value) exportPath.value = defaultPath;
        } catch (error) {
            console.error('Failed to load the default export directory:', error);
        }
    }
}

// Set up event listeners for Jira Export tab
function setupJiraEventListeners() {
    // Configuration change handlers
    document.getElementById('jiraBaseUrl').addEventListener('change', saveJiraConfig);
    document.getElementById('jiraUsername').addEventListener('change', saveJiraConfig);
    document.getElementById('jiraApiKey').addEventListener('change', saveJiraConfig);
    
    // JQL query change handler
    document.getElementById('jqlQuery').addEventListener('input', handleJQLChange);
    
    // Query history handler
    document.getElementById('queryHistory').addEventListener('change', loadQueryFromHistory);
    
    // File name auto-generation
    document.getElementById('jqlQuery').addEventListener('change', generateFileName);
}

// Save Jira configuration
async function saveJiraConfig() {
    const baseUrl = document.getElementById('jiraBaseUrl').value.trim();
    const username = document.getElementById('jiraUsername').value.trim();
    const apiKey = document.getElementById('jiraApiKey').value.trim();
    
    // Update app state
    AppState.config.jira = {
        baseUrl,
        username,
        apiKey
    };
    
    try {
        // Save to storage
        if (await window.electronAPI.saveConfig('userConfig', AppState.config) === false) {
            throw new Error('Jira settings could not be saved. Check free disk space and try again.');
        }
        console.log('Jira configuration saved');
        
        // Show confirmation
        showToast('success', 'Configuration Saved', 'Jira settings have been saved successfully');
    } catch (error) {
        console.error('Failed to save Jira configuration:', error);
        showToast('error', 'Save Failed', error.message);
    }
}

// Manual save function for the Save Configuration button
async function saveJiraConfigManually() {
    const baseUrl = document.getElementById('jiraBaseUrl').value.trim();
    const username = document.getElementById('jiraUsername').value.trim();
    const apiKey = document.getElementById('jiraApiKey').value.trim();
    
    // Validation
    if (!baseUrl || !username || !apiKey) {
        showToast('warning', 'Missing Information', 'Please fill in all Jira configuration fields');
        return;
    }
    
    if (!baseUrl.startsWith('http')) {
        showToast('error', 'Invalid URL', 'Jira Base URL must start with http:// or https://');
        return;
    }
    
    // Update app state
    AppState.config.jira = {
        baseUrl,
        username,
        apiKey
    };
    
    try {
        showLoading('Saving Jira configuration...');
        
        // Save to storage
        if (await window.electronAPI.saveConfig('userConfig', AppState.config) === false) {
            throw new Error('Jira settings could not be saved. Check free disk space and try again.');
        }
        
        // Log the save action with detailed info
        console.log('Jira configuration manually saved:', {
            baseUrl: baseUrl,
            username: username,
            apiKeyLength: apiKey.length,
            timestamp: new Date().toISOString()
        });
        
        // Add to application logs
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'INFO',
            message: 'Jira configuration saved manually',
            data: { baseUrl, username, apiKeyMasked: apiKey.substring(0, 10) + '...' }
        });
        
        // Show success notification
        showToast('success', 'Configuration Saved! ✅', 
            `Jira settings saved successfully!\n• URL: ${baseUrl}\n• Username: ${username}\n• API Key: ${apiKey.substring(0, 10)}...`);
        
    } catch (error) {
        console.error('Failed to save Jira configuration:', error);
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Failed to save Jira configuration',
            data: { error: error.message }
        });
        showToast('error', 'Save Failed', 'Failed to save Jira configuration: ' + error.message);
    } finally {
        hideLoading();
    }
}

// Test Jira connection
async function testJiraConnection() {
    const baseUrl = document.getElementById('jiraBaseUrl').value.trim();
    const username = document.getElementById('jiraUsername').value.trim();
    const apiKey = document.getElementById('jiraApiKey').value.trim();
    
    // Validation
    if (!baseUrl || !username || !apiKey) {
        showToast('warning', 'Missing Information', 'Please fill in all Jira configuration fields before testing');
        return;
    }
    
    try {
        showLoading('Testing Jira connection...');
        
        // Log the test attempt
        console.log('Testing Jira connection:', {
            baseUrl: baseUrl,
            username: username,
            timestamp: new Date().toISOString()
        });
        
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'INFO',
            message: 'Testing Jira connection',
            data: { baseUrl, username }
        });
        
        // Use a very simple JQL query to test connection
        const testJQL = 'order by created DESC';
        const result = await window.electronAPI.runPythonScript('validate_jql.py', [
            baseUrl,
            username,
            apiKey,
            testJQL
        ]);
        
        // Log detailed results
        console.log('Jira connection test result:', result);
        
        if (result.success) {
            const response = JSON.parse(result.output);
            if (response.valid) {
                addLogEntry({
                    timestamp: new Date().toISOString(),
                    level: 'INFO',
                    message: 'Jira connection test successful',
                    data: { baseUrl, username, testJQL }
                });
                showToast('success', 'Connection Successful! ✅', 
                    `Successfully connected to Jira!\n• Server: ${baseUrl}\n• User: ${username}\n• Status: Authentication verified`);
            } else {
                addLogEntry({
                    timestamp: new Date().toISOString(),
                    level: 'WARN',
                    message: 'Jira connection test failed - authentication issue',
                    data: { baseUrl, username, error: response.message }
                });
                showToast('error', 'Connection Failed', 
                    `Authentication failed: ${response.message}\n\nPlease check:\n• Username is correct\n• API key is valid\n• You have access to Jira`);
            }
        } else {
            addLogEntry({
                timestamp: new Date().toISOString(),
                level: 'ERROR',
                message: 'Jira connection test failed - script error',
                data: { baseUrl, username, error: result.error }
            });
            showToast('error', 'Connection Test Failed', 
                `Failed to test connection: ${result.error}\n\nPlease check:\n• Network connectivity\n• Jira URL is accessible\n• Python scripts are working`);
        }
        
    } catch (error) {
        console.error('Jira connection test error:', error);
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Jira connection test error',
            data: { error: error.message }
        });
        showToast('error', 'Test Failed', 'Failed to test Jira connection: ' + error.message);
    } finally {
        hideLoading();
    }
}

// Diagnose Jira connection with comprehensive testing
async function diagnoseJiraConnection() {
    const baseUrl = document.getElementById('jiraBaseUrl').value.trim();
    const username = document.getElementById('jiraUsername').value.trim();
    const apiKey = document.getElementById('jiraApiKey').value.trim();
    
    // Validation
    if (!baseUrl || !username || !apiKey) {
        showToast('warning', 'Missing Information', 'Please fill in all Jira configuration fields before diagnosing');
        return;
    }
    
    try {
        showLoading('Running comprehensive Jira diagnostics...');
        
        // Log the diagnostic attempt
        console.log('Running Jira diagnostics:', {
            baseUrl: baseUrl,
            username: username,
            timestamp: new Date().toISOString()
        });
        
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'INFO',
            message: 'Running comprehensive Jira diagnostics',
            data: { baseUrl, username }
        });
        
        // Run comprehensive diagnostic script
        const result = await window.electronAPI.runPythonScript('diagnose_jira.py', [
            baseUrl,
            username,
            apiKey
        ]);
        
        // Log detailed results
        console.log('Jira diagnostic results:', result);
        
        if (result.success) {
            const diagnostics = JSON.parse(result.output);
            showDiagnosticResults(diagnostics);
            
            addLogEntry({
                timestamp: new Date().toISOString(),
                level: 'INFO',
                message: 'Jira diagnostics completed successfully',
                data: { baseUrl, username, diagnostics }
            });
        } else {
            addLogEntry({
                timestamp: new Date().toISOString(),
                level: 'ERROR',
                message: 'Jira diagnostics failed',
                data: { baseUrl, username, error: result.error }
            });
            showToast('error', 'Diagnostics Failed', 
                `Failed to run diagnostics: ${result.error}\n\nPlease check:\n• Python is installed\n• Network connectivity\n• Script permissions`);
        }
        
    } catch (error) {
        console.error('Jira diagnostics error:', error);
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Jira diagnostics error',
            data: { error: error.message }
        });
        showToast('error', 'Diagnostics Failed', 'Failed to run Jira diagnostics: ' + error.message);
    } finally {
        hideLoading();
    }
}

// Show comprehensive diagnostic results
function showDiagnosticResults(diagnostics) {
    let content = '<div class="diagnostic-results">';
    
    // Header with basic info
    content += `
        <div class="diagnostic-header">
            <h4>🔍 Jira Connection Diagnostics</h4>
            <p><strong>Server:</strong> ${diagnostics.base_url}</p>
            <p><strong>Username:</strong> ${diagnostics.username}</p>
            <p><strong>API Key:</strong> ${diagnostics.api_key_prefix}</p>
            <p><strong>Timestamp:</strong> ${new Date(diagnostics.timestamp).toLocaleString()}</p>
        </div>
    `;
    
    // Test results
    content += '<div class="diagnostic-tests">';
    
    // Connectivity test
    const connectivity = diagnostics.tests.connectivity;
    content += `
        <div class="test-result ${connectivity.success ? 'success' : 'failure'}">
            <h5>${connectivity.success ? '✅' : '❌'} Server Connectivity</h5>
            <p>${connectivity.message}</p>
            ${connectivity.status_code ? `<p><strong>Status:</strong> HTTP ${connectivity.status_code}</p>` : ''}
        </div>
    `;
    
    // Server info test
    const serverInfo = diagnostics.tests.server_info;
    content += `
        <div class="test-result ${serverInfo.success ? 'success' : 'failure'}">
            <h5>${serverInfo.success ? '✅' : '❌'} Server Information</h5>
            ${serverInfo.success ? `
                <p><strong>Server:</strong> ${serverInfo.server_title}</p>
                <p><strong>Version:</strong> ${serverInfo.version}</p>
                <p><strong>Build:</strong> ${serverInfo.build_number}</p>
            ` : `<p>${serverInfo.message}</p>`}
        </div>
    `;
    
    // Authentication test - prioritize Bearer auth
    const bearerAuth = diagnostics.tests.authentication.bearer_auth;
    const basicAuth = diagnostics.tests.authentication.basic_auth;
    const primaryAuth = bearerAuth.success ? bearerAuth : basicAuth;
    
    content += `
        <div class="test-result ${primaryAuth.success ? 'success' : 'failure'}">
            <h5>${primaryAuth.success ? '✅' : '❌'} Authentication</h5>
            <p><strong>Method:</strong> ${bearerAuth.success ? 'Bearer Token' : 'Basic Auth'}</p>
            <p><strong>Status:</strong> HTTP ${primaryAuth.status_code}</p>
            ${primaryAuth.success && primaryAuth.user_info ? `
                <p><strong>User:</strong> ${primaryAuth.user_info.displayName} (${primaryAuth.user_info.name})</p>
                <p><strong>Email:</strong> ${primaryAuth.user_info.emailAddress}</p>
                <p><strong>Active:</strong> ${primaryAuth.user_info.active ? 'Yes' : 'No'}</p>
            ` : `<p><strong>Error:</strong> ${primaryAuth.response_text.substring(0, 200)}...</p>`}
        </div>
    `;
    
    // Show all authentication methods tested
    content += '<h5>🔐 Authentication Methods Tested</h5>';
    Object.entries(diagnostics.tests.authentication).forEach(([method, result]) => {
        const methodName = method.replace('_', ' ').replace(/\b\w/g, l => l.toUpperCase());
        content += `
            <div class="test-result ${result.success ? 'success' : 'failure'}">
                <h6>${result.success ? '✅' : '❌'} ${methodName}</h6>
                <p><strong>Status:</strong> HTTP ${result.status_code}</p>
            </div>
        `;
    });
    
    // Project access test
    const projectAccess = diagnostics.tests.project_access;
    content += `
        <div class="test-result ${projectAccess.success ? 'success' : 'failure'}">
            <h5>${projectAccess.success ? '✅' : '❌'} Project CB Access</h5>
            <p>${projectAccess.message}</p>
            ${!projectAccess.success ? `<p><strong>Details:</strong> ${projectAccess.response_text.substring(0, 200)}...</p>` : ''}
        </div>
    `;
    
    // Search permissions tests
    content += '<h5>🔍 Search Permissions</h5>';
    const searchTests = diagnostics.tests.search_permissions;
    Object.entries(searchTests).forEach(([query, result]) => {
        content += `
            <div class="test-result ${result.success ? 'success' : 'failure'}">
                <h6>${result.success ? '✅' : '❌'} "${query}"</h6>
                <p><strong>Status:</strong> HTTP ${result.status_code}</p>
                ${result.success ? `<p><strong>Total Issues:</strong> ${result.total_issues || 0}</p>` : 
                  `<p><strong>Error:</strong> ${result.response_text.substring(0, 150)}...</p>`}
            </div>
        `;
    });
    
    content += '</div></div>';
    
    // Add CSS for diagnostic results
    content += `
        <style>
            .diagnostic-results { font-size: 0.9rem; }
            .diagnostic-header { 
                background: #f8f9fa; 
                padding: 1rem; 
                border-radius: 6px; 
                margin-bottom: 1rem; 
                border-left: 4px solid var(--ps-blue-primary);
            }
            .diagnostic-header h4 { margin: 0 0 0.5rem 0; color: var(--ps-blue-primary); }
            .diagnostic-header p { margin: 0.25rem 0; }
            .diagnostic-tests { max-height: 400px; overflow-y: auto; }
            .test-result { 
                padding: 0.75rem; 
                margin-bottom: 0.5rem; 
                border-radius: 6px; 
                border-left: 4px solid;
            }
            .test-result.success { 
                background: rgba(0, 212, 170, 0.1); 
                border-left-color: var(--ps-green);
            }
            .test-result.failure { 
                background: rgba(231, 76, 60, 0.1); 
                border-left-color: #E74C3C;
            }
            .test-result h5, .test-result h6 { 
                margin: 0 0 0.5rem 0; 
                font-size: 0.9rem;
            }
            .test-result p { margin: 0.25rem 0; font-size: 0.8rem; }
        </style>
    `;
    
    showModal('Jira Connection Diagnostics', content, [
        {
            text: 'Close',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Copy Results',
            type: 'primary',
            onclick: () => {
                navigator.clipboard.writeText(JSON.stringify(diagnostics, null, 2));
                showToast('success', 'Copied', 'Diagnostic results copied to clipboard');
            }
        }
    ]);
}

// Handle JQL query changes
function handleJQLChange(e) {
    const query = e.target.value;
    
    // Add to query history if not empty and not already in history
    if (query.trim() && !AppState.queryHistory?.includes(query)) {
        if (!AppState.queryHistory) AppState.queryHistory = [];
        AppState.queryHistory.unshift(query);
        
        // Keep only last 10 queries
        AppState.queryHistory = AppState.queryHistory.slice(0, 10);
        
        updateQueryHistoryDropdown();
    }
    
    // Auto-generate filename
    generateFileName();
}

// Update query history dropdown
function updateQueryHistoryDropdown() {
    const dropdown = document.getElementById('queryHistory');
    if (!dropdown) return;
    
    // Clear existing options except the first one
    dropdown.innerHTML = '<option value="">Query History</option>';
    
    // Add history items
    AppState.queryHistory?.forEach((query, index) => {
        const option = document.createElement('option');
        option.value = query;
        option.textContent = query.length > 50 ? query.substring(0, 50) + '...' : query;
        dropdown.appendChild(option);
    });
}

// Load query from history
function loadQueryFromHistory(e) {
    const selectedQuery = e.target.value;
    if (selectedQuery) {
        document.getElementById('jqlQuery').value = selectedQuery;
        generateFileName();
        e.target.value = ''; // Reset dropdown
    }
}

// Generate filename based on JQL query
function generateFileName() {
    const query = document.getElementById('jqlQuery').value;
    const filenameInput = document.getElementById('exportFilename');
    
    if (!filenameInput.value || filenameInput.value.startsWith('bugs_export')) {
        let filename = 'bugs_export';
        
        // Extract meaningful parts from JQL
        if (query.includes('Class = A')) filename = 'a_confirmation';
        else if (query.includes('Class = B')) filename = 'b_confirmation';
        else if (query.includes('Class = C')) filename = 'c_confirmation';
        else if (query.includes('RMI')) filename = 'rmi_sweep';
        
        // Add date
        const date = new Date().toISOString().split('T')[0];
        filename += `_${date}.csv`;
        
        filenameInput.value = filename;
    }
}

// Update saved queries display
function updateSavedQueriesDisplay() {
    const container = document.getElementById('savedQueries');
    if (!container) return;
    
    container.innerHTML = '';
    
    // Add default queries if none exist
    if (!AppState.savedQueries || AppState.savedQueries.length === 0) {
        AppState.savedQueries = getDefaultQueries();
    }
    
    AppState.savedQueries.forEach((query, index) => {
        const button = document.createElement('button');
        button.className = 'query-button';
        button.innerHTML = `
            <span class="query-name">${query.name}</span>
            <button class="query-remove" onclick="removeQuery(${index})" title="Remove query">×</button>
        `;
        
        button.addEventListener('click', (e) => {
            if (!e.target.classList.contains('query-remove')) {
                loadSavedQuery(query);
            }
        });
        
        container.appendChild(button);
    });
}

function normalizeSavedQueries() {
    if (!Array.isArray(AppState.savedQueries)) {
        AppState.savedQueries = [];
    }
    return AppState.savedQueries;
}

async function persistSavedQueries() {
    normalizeSavedQueries();
    const saved = await window.electronAPI.saveConfig('savedQueries', AppState.savedQueries);
    if (!saved) {
        throw new Error('The saved queries file could not be written.');
    }
}

function refreshSavedQueryViews() {
    updateSavedQueriesDisplay();
    if (typeof loadQueryLibrary === 'function') {
        loadQueryLibrary();
    }
}

// Get default queries
function getDefaultQueries() {
    return [
        {
            name: 'Class A 2027',
            jql: 'Project = CB AND issuetype = "PSS QA Bug" AND NOT issue = cb-5488 AND status = "In Confirmation" AND Class = A and year = 2027',
            category: 'Bug Classes',
            favorite: true
        },
        {
            name: 'Class B 2027',
            jql: 'Project = CB AND issuetype = "PSS QA Bug" AND NOT issue = cb-5488 AND status = "In Confirmation" AND Class = B and year = 2027',
            category: 'Bug Classes',
            favorite: false
        },
        {
            name: 'Class C 2027',
            jql: 'Project = CB AND issuetype = "PSS QA Bug" AND NOT issue = cb-5488 AND status = "In Confirmation" AND Class = C and year = 2027',
            category: 'Bug Classes',
            favorite: false
        },
        {
            name: 'RMI Sweep',
            jql: 'Project = CB AND issuetype = "PSS QA Bug" AND status = "In Confirmation" AND labels = "RMI" AND year = 2027',
            category: 'Special',
            favorite: true
        }
    ];
}

// Load saved query
function loadSavedQuery(query) {
    document.getElementById('jqlQuery').value = query.jql;
    generateFileName();
    showToast('info', 'Query Loaded', `Loaded query: ${query.name}`);
}

// Remove query
function removeQuery(index) {
    if (confirm('Are you sure you want to remove this query?')) {
        AppState.savedQueries.splice(index, 1);
        updateSavedQueriesDisplay();
        window.electronAPI.saveConfig('savedQueries', AppState.savedQueries);
        showToast('success', 'Query Removed', 'Query has been removed');
    }
}

// Show new query dialog
function showNewQueryDialog() {
    const content = `
        <div class="config-grid">
            <div class="config-group">
                <label for="newQueryName">Query Name:</label>
                <input type="text" id="newQueryName" class="ps-input" placeholder="Enter query name">
            </div>
            <div class="config-group">
                <label for="newQueryJQL">JQL Query:</label>
                <textarea id="newQueryJQL" class="ps-textarea" placeholder="Enter JQL query"></textarea>
            </div>
            <div class="config-group">
                <label for="newQueryCategory">Category:</label>
                <select id="newQueryCategory" class="ps-select">
                    <option value="Bug Classes">Bug Classes</option>
                    <option value="Status">Status</option>
                    <option value="Projects">Projects</option>
                    <option value="Special">Special</option>
                    <option value="Custom">Custom</option>
                </select>
            </div>
            <div class="config-group">
                <label class="checkbox-label">
                    <input type="checkbox" id="newQueryFavorite">
                    <span class="checkmark"></span>
                    Mark as favorite
                </label>
            </div>
        </div>
    `;
    
    showModal('Create New Query', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Save Query',
            type: 'primary',
            onclick: saveJiraNewQuery
        }
    ]);
    
    // Pre-fill with current query if available
    const currentQuery = document.getElementById('jqlQuery').value;
    if (currentQuery) {
        document.getElementById('newQueryJQL').value = currentQuery;
    }
}

// Save new query
async function saveJiraNewQuery() {
    const name = document.getElementById('newQueryName').value.trim();
    const jql = document.getElementById('newQueryJQL').value.trim();
    const category = document.getElementById('newQueryCategory').value;
    const favorite = document.getElementById('newQueryFavorite').checked;
    
    if (!name || !jql) {
        showToast('error', 'Validation Error', 'Please provide both name and JQL query');
        return;
    }
    
    const newQuery = {
        name,
        jql,
        category,
        favorite,
        created: new Date().toISOString(),
        lastUsed: null
    };
    
    const previousQueries = [...normalizeSavedQueries()];
    AppState.savedQueries.push(newQuery);

    try {
        await persistSavedQueries();
        refreshSavedQueryViews();
        closeModal();
        showToast('success', 'Query Saved', `Query "${name}" has been saved`);
    } catch (error) {
        AppState.savedQueries = previousQueries;
        console.error('Failed to save JQL query:', error);
        showToast('error', 'Save Failed', error.message || 'Failed to save JQL query');
    }
}

// Show save query dialog (for current query)
function showSaveQueryDialog() {
    const currentQuery = document.getElementById('jqlQuery').value.trim();
    if (!currentQuery) {
        showToast('warning', 'No Query', 'Please enter a JQL query first');
        return;
    }
    
    const content = `
        <div class="config-grid">
            <div class="config-group">
                <label for="saveQueryName">Query Name:</label>
                <input type="text" id="saveQueryName" class="ps-input" placeholder="Enter query name">
            </div>
            <div class="config-group">
                <label for="saveQueryCategory">Category:</label>
                <select id="saveQueryCategory" class="ps-select">
                    <option value="Bug Classes">Bug Classes</option>
                    <option value="Status">Status</option>
                    <option value="Projects">Projects</option>
                    <option value="Special">Special</option>
                    <option value="Custom">Custom</option>
                </select>
            </div>
            <div class="config-group">
                <label class="checkbox-label">
                    <input type="checkbox" id="saveQueryFavorite">
                    <span class="checkmark"></span>
                    Mark as favorite
                </label>
            </div>
            <div class="config-group">
                <label>JQL Query:</label>
                <div class="query-preview">${sanitizeHtml(currentQuery)}</div>
            </div>
        </div>
        <style>
            .query-preview {
                background: #f8f9fa;
                padding: 0.75rem;
                border-radius: 6px;
                font-family: 'Courier New', monospace;
                font-size: 0.8rem;
                border: 1px solid #e9ecef;
                max-height: 100px;
                overflow-y: auto;
            }
        </style>
    `;
    
    showModal('Save Current Query', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Save Query',
            type: 'primary',
            onclick: () => saveCurrentQuery(currentQuery)
        }
    ]);
}

// Save current query
async function saveCurrentQuery(jql) {
    const name = document.getElementById('saveQueryName').value.trim();
    const category = document.getElementById('saveQueryCategory').value;
    const favorite = document.getElementById('saveQueryFavorite').checked;
    
    if (!name) {
        showToast('error', 'Validation Error', 'Please provide a name for the query');
        return;
    }
    
    const newQuery = {
        name,
        jql,
        category,
        favorite,
        created: new Date().toISOString(),
        lastUsed: null
    };
    
    const previousQueries = [...normalizeSavedQueries()];
    AppState.savedQueries.push(newQuery);

    try {
        await persistSavedQueries();
        refreshSavedQueryViews();
        closeModal();
        showToast('success', 'Query Saved', `Query "${name}" has been saved`);
    } catch (error) {
        AppState.savedQueries = previousQueries;
        console.error('Failed to save JQL query:', error);
        showToast('error', 'Save Failed', error.message || 'Failed to save JQL query');
    }
}

// Manage queries
function manageQueries() {
    switchTab('templates'); // Redirect to templates tab where queries are managed
}

// Import queries
async function importQueries() {
    try {
        const filePath = await window.electronAPI.selectFile({
            filters: [
                { name: 'JSON Files', extensions: ['json'] },
                { name: 'All Files', extensions: ['*'] }
            ]
        });
        
        if (!filePath) return;
        
        // Read and parse file
        const result = await window.electronAPI.readTextFile(filePath);
        if (!result || !result.success) {
            throw new Error(result?.error || 'The query file could not be read.');
        }
        const fileContent = result.content;
        const importedQueries = JSON.parse(fileContent);
        
        if (!Array.isArray(importedQueries)) {
            throw new Error('Invalid file format');
        }
        
        // Add imported queries
        AppState.savedQueries.push(...importedQueries);
        updateSavedQueriesDisplay();
        window.electronAPI.saveConfig('savedQueries', AppState.savedQueries);
        
        showToast('success', 'Queries Imported', `Imported ${importedQueries.length} queries`);
    } catch (error) {
        console.error('Failed to import queries:', error);
        showToast('error', 'Import Failed', 'Failed to import queries: ' + error.message);
    }
}

// Populate field mappings
function populateFieldMappings() {
    const container = document.getElementById('fieldMapping');
    if (!container) return;
    
    // Clear existing mappings
    container.innerHTML = '';
    
    const saved = AppState.config.fieldMappings || {};
    const mappings = Object.keys(saved).length ? { ...saved } : {
        'customfield_10011': 'Custom field (Class)',
        'customfield_10933': 'Custom field (Platform)'
    };
    mappings.customfield_11113 = 'Builds Verified';
    mappings.customfield_10608 = 'Times in Confirmation';
    
    // Add existing mappings
    Object.entries(mappings).forEach(([fieldId, columnName]) => {
        addFieldMappingRow(fieldId, columnName);
    });
    
}

// Add field mapping row
function addFieldMappingRow(fieldId = '', columnName = '') {
    const container = document.getElementById('fieldMapping');
    if (!container) return;
    
    const row = document.createElement('div');
    row.className = 'mapping-row';
    row.innerHTML = `
        <input type="text" class="ps-input" value="${fieldId}" placeholder="Jira Field ID" data-tooltip="Jira custom field ID (e.g., customfield_10011)">
        <span class="mapping-arrow">→</span>
        <input type="text" class="ps-input" value="${columnName}" placeholder="CSV Column Name" data-tooltip="Name to use in CSV export">
        <button class="ps-button small danger" onclick="removeMapping(this)" data-tooltip="Remove this field mapping">×</button>
    `;
    
    // Add change listeners
    row.querySelectorAll('input').forEach(input => {
        input.addEventListener('change', saveFieldMappings);
    });
    
    container.appendChild(row);
}

// Remove field mapping
function removeMapping(button) {
    button.closest('.mapping-row').remove();
    saveFieldMappings();
}

// Add field mapping
function addFieldMapping() {
    addFieldMappingRow();
}

// Save field mappings
function saveFieldMappings() {
    const mappings = {};
    
    document.querySelectorAll('#fieldMapping .mapping-row').forEach(row => {
        const inputs = row.querySelectorAll('input');
        const fieldId = inputs[0].value.trim();
        const columnName = inputs[1].value.trim();
        
        if (fieldId && columnName) {
            mappings[fieldId] = columnName;
        }
    });
    
    AppState.config.fieldMappings = mappings;
    window.electronAPI.saveConfig('userConfig', AppState.config);
}

// Select export path
async function selectExportPath() {
    try {
        const path = await window.electronAPI.selectDirectory();
        if (path) {
            document.getElementById('exportPath').value = path;
        }
    } catch (error) {
        console.error('Failed to select export path:', error);
        showToast('error', 'Path Selection Failed', 'Failed to select export directory');
    }
}

// Validate JQL query
async function validateJQL() {
    const jql = document.getElementById('jqlQuery').value.trim();
    if (!jql) {
        showToast('warning', 'No Query', 'Please enter a JQL query to validate');
        return;
    }
    
    const config = AppState.config.jira;
    if (!config.baseUrl || !config.username || !config.apiKey) {
        showToast('error', 'Configuration Missing', 'Please configure Jira connection settings first');
        return;
    }
    
    try {
        showLoading('Validating JQL query...');
        
        // Test the query with maxResults=1 to validate syntax
        const result = await window.electronAPI.runPythonScript('validate_jql.py', [
            config.baseUrl,
            config.username,
            config.apiKey,
            jql
        ]);
        
        if (result.success) {
            showToast('success', 'JQL Valid', 'JQL query syntax is valid');
        } else {
            showToast('error', 'JQL Invalid', result.error || 'JQL query validation failed');
        }
    } catch (error) {
        console.error('JQL validation failed:', error);
        showToast('error', 'Validation Failed', 'Failed to validate JQL query');
    } finally {
        hideLoading();
    }
}

// Preview export
async function previewExport() {
    const jql = document.getElementById('jqlQuery').value.trim();
    if (!jql) {
        showToast('warning', 'No Query', 'Please enter a JQL query first');
        return;
    }
    
    const config = AppState.config.jira;
    if (!config.baseUrl || !config.username || !config.apiKey) {
        showToast('error', 'Configuration Missing', 'Please configure Jira connection settings first');
        return;
    }
    
    try {
        showLoading('Fetching preview...');
        
        // Get first 5 results for preview
        const result = await window.electronAPI.runPythonScript('preview_jira_export.py', [
            config.baseUrl,
            config.username,
            config.apiKey,
            jql,
            JSON.stringify(AppState.config.fieldMappings || {})
        ]);
        
        if (result.success) {
            const preview = JSON.parse(result.output);
            showExportPreview(preview);
        } else {
            showToast('error', 'Preview Failed', result.error || 'Failed to generate preview');
        }
    } catch (error) {
        console.error('Preview failed:', error);
        showToast('error', 'Preview Failed', 'Failed to generate export preview');
    } finally {
        hideLoading();
    }
}

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function sanitizeUrl(url) {
    try {
        const parsed = new URL(String(url || '').trim());
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            return parsed.toString();
        }
    } catch (_) {}
    return '';
}

function buildSafeAnchor(label, url) {
    const safeUrl = sanitizeUrl(url);
    const safeLabel = escapeHtml(label || url);
    if (!safeUrl) return safeLabel;
    return `<a class="jira-md-link" href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`;
}

function jiraInlineMarkup(text) {
    const linkTokens = [];
    let raw = String(text || '');
    const storeLink = (label, url) => {
        const token = `@@JIRA_LINK_${linkTokens.length}@@`;
        linkTokens.push(buildSafeAnchor(label, url));
        return token;
    };

    raw = raw.replace(/\[([^\]|]+)\|(https?:\/\/[^\]\s]+)\]/g, (_m, label, url) => storeLink(label, url));
    raw = raw.replace(/\[(https?:\/\/[^\]\s]+)\]/g, (_m, url) => storeLink(url, url));
    raw = raw.replace(/(^|[\s(])(https?:\/\/[^\s]+)/g, (_m, prefix, url) => `${prefix}${storeLink(url, url)}`);

    let s = escapeHtml(raw);
    s = s.replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>');
    s = s.replace(/`([^`]+)`/g, '<code class="jira-md-code">$1</code>');
    s = s.replace(/@@JIRA_LINK_(\d+)@@/g, (_m, idx) => linkTokens[Number(idx)] || '');

    return s;
}

function jiraWikiToHtml(text) {
    const normalized = String(text || '')
        .replace(/\r\n?/g, '\n')
        .replace(/\u00a0/g, ' ')
        .trim();
    if (!normalized) return '';

    const lines = normalized.split('\n');
    const out = [];
    let listType = '';

    const closeList = () => {
        if (!listType) return;
        out.push(`</${listType}>`);
        listType = '';
    };

    for (const rawLine of lines) {
        const trimmed = String(rawLine || '').trim();
        if (!trimmed) {
            closeList();
            out.push('<br>');
            continue;
        }

        const orderedMatch = rawLine.match(/^\s*#+\s+(.*)$/);
        if (orderedMatch) {
            if (listType !== 'ol') {
                closeList();
                listType = 'ol';
                out.push('<ol class="jira-md-list jira-md-ordered">');
            }
            out.push(`<li>${jiraInlineMarkup(orderedMatch[1])}</li>`);
            continue;
        }

        const bulletMatch = rawLine.match(/^\s*\*\s+(.*)$/);
        if (bulletMatch) {
            if (listType !== 'ul') {
                closeList();
                listType = 'ul';
                out.push('<ul class="jira-md-list jira-md-bulleted">');
            }
            out.push(`<li>${jiraInlineMarkup(bulletMatch[1])}</li>`);
            continue;
        }

        closeList();
        out.push(`<p class="jira-md-p">${jiraInlineMarkup(trimmed)}</p>`);
    }

    closeList();
    return out.join('');
}

// Show export preview
function showExportPreview(preview) {
    let content = '<div class="preview-container">';
    
    if (preview.issues && preview.issues.length > 0) {
        content += `<p><strong>Found ${preview.totalCount} issues (showing first ${preview.issues.length}):</strong></p>`;
        content += '<div class="preview-table-container" style="max-height: 400px; overflow: auto;">';
        content += '<table class="preview-table" style="width: 100%; border-collapse: collapse; font-size: 0.8rem;">';
        
        // Headers
        content += '<thead><tr style="background: #f8f9fa; position: sticky; top: 0;">';
        Object.keys(preview.issues[0]).forEach(key => {
            content += `<th style="padding: 0.5rem; border: 1px solid #dee2e6; text-align: left;">${key}</th>`;
        });
        content += '</tr></thead>';
        
        // Rows
        content += '<tbody>';
        preview.issues.forEach(issue => {
            content += '<tr>';
            Object.entries(issue).forEach(([key, value]) => {
                const keyLower = String(key || '').toLowerCase();
                const isJiraTextField = /description|steps|repro|results|expected|additional info|recap|call stack/.test(keyLower);

                if (isJiraTextField) {
                    const rendered = jiraWikiToHtml(String(value || ''));
                    content += `<td style="padding: 0.5rem; border: 1px solid #dee2e6; vertical-align: top;">
                        <div class="jira-md">${rendered || '<span class="jira-md-empty">No content</span>'}</div>
                    </td>`;
                    return;
                }

                const raw = String(value ?? '');
                const truncated = raw.length > 50 ? raw.substring(0, 50) + '...' : raw;
                content += `<td style="padding: 0.5rem; border: 1px solid #dee2e6;" title="${escapeHtmlAttr(raw)}">${escapeHtml(truncated)}</td>`;
            });
            content += '</tr>';
        });
        content += '</tbody></table></div>';
    } else {
        content += '<p>No issues found matching the query.</p>';
    }
    
    content += `
        <style>
            .jira-md { white-space: normal; line-height: 1.45; }
            .jira-md-p { margin: 0.2rem 0; }
            .jira-md-list { margin: 0.2rem 0 0.2rem 1.1rem; }
            .jira-md-ordered { list-style: decimal; }
            .jira-md-bulleted { list-style: disc; }
            .jira-md-link { color: var(--ps-blue-primary); text-decoration: none; word-break: break-all; }
            .jira-md-link:hover { text-decoration: underline; }
            .jira-md-code { background: #f4f4f4; padding: 1px 4px; border-radius: 3px; font-family: 'Courier New', monospace; }
            .jira-md-empty { color: #666; font-style: italic; }
        </style>
    </div>`;
    
    showModal('Export Preview', content, [
        {
            text: 'Close',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Proceed with Export',
            type: 'primary',
            onclick: () => {
                closeModal();
                startJiraExport();
            }
        }
    ]);
}

// Start Jira export
async function startJiraExport() {
    const jql = document.getElementById('jqlQuery').value.trim();
    const exportPath = document.getElementById('exportPath').value.trim();
    let filename = document.getElementById('exportFilename').value.trim();
    
    // Validation
    if (!jql) {
        showToast('warning', 'No Query', 'Please enter a JQL query');
        return;
    }
    
    if (!exportPath) {
        showToast('warning', 'No Export Path', 'Please select an export directory');
        return;
    }
    
    if (!filename) {
        showToast('warning', 'No Filename', 'Please enter a filename');
        return;
    }
    
    // Ensure filename has .csv extension
    if (!filename.toLowerCase().endsWith('.csv')) {
        filename += '.csv';
        // Update the input field to show the corrected filename
        document.getElementById('exportFilename').value = filename;
    }

    // Sanitize filename to remove invalid characters like colons
    filename = filename.replace(/:/g, '-');
    document.getElementById('exportFilename').value = filename;
    
    const config = AppState.config.jira;
    if (!config.baseUrl || !config.username || !config.apiKey) {
        showToast('error', 'Configuration Missing', 'Please configure Jira connection settings first');
        return;
    }
    
    try {
        // Show progress
        document.getElementById('exportProgress').style.display = 'block';
        updateExportProgress(0, 'Starting export...');
        
        const startTime = Date.now();
        
        // Run export script
        const result = await window.electronAPI.runPythonScript('jira_export.py', [
            config.baseUrl,
            config.username,
            config.apiKey,
            jql,
            exportPath,
            filename,
            JSON.stringify(AppState.config.fieldMappings || {})
        ]);
        
        const endTime = Date.now();
        const actualTime = Math.floor((endTime - startTime) / 1000);
        
        if (result.success) {
            updateExportProgress(100, 'Export completed successfully!');
            
            // Track time savings (manual process: 5 min export + 5 min field renaming = 10 minutes total)
            const manualSeconds = 600;
            const timeSaved = Math.max(0, manualSeconds - actualTime); // 10 minutes - actual time
            window.trackOperation('jiraExport', timeSaved, {
                jql,
                filename,
                manualEstimateSeconds: manualSeconds,
                actualSeconds: actualTime
            });
            
            showToast('success', 'Export Complete', `Jira export completed successfully. Time saved: ${formatTime(timeSaved)}`);
            
            // Add to recent activity
            addLogEntry({
                timestamp: new Date().toISOString(),
                level: 'INFO',
                message: `Jira export completed: ${filename}`,
                data: { jql, filename, timeSaved }
            });
        } else {
            updateExportProgress(0, 'Export failed');
            showToast('error', 'Export Failed', result.error || 'Jira export failed');
        }
    } catch (error) {
        console.error('Export failed:', error);
        updateExportProgress(0, 'Export failed');
        showToast('error', 'Export Failed', 'Failed to run Jira export');
    } finally {
        // Hide progress after 3 seconds
        setTimeout(() => {
            document.getElementById('exportProgress').style.display = 'none';
        }, 3000);
    }
}

// Update export progress
function updateExportProgress(percentage, message) {
    const progressBar = document.getElementById('exportProgressBar');
    const progressText = document.getElementById('exportProgressText');
    const progressLog = document.getElementById('exportLog');
    
    if (progressBar) {
        progressBar.style.width = `${percentage}%`;
    }
    
    if (progressText) {
        progressText.textContent = message;
    }
    
    if (progressLog) {
        const timestamp = new Date().toLocaleTimeString();
        progressLog.innerHTML += `<div>[${timestamp}] ${message}</div>`;
        progressLog.scrollTop = progressLog.scrollHeight;
    }
}

console.log('Jira Export module loaded');

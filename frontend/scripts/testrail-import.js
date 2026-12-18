/**
 * ================================================================================================
 * TESTRAIL IMPORT MODULE
 * ================================================================================================
 * 
 * This module handles the import of CSV data into TestRail, creating organized test plans,
 * test suites, sections, and test cases with automatic platform mapping and bug classification.
 * 
 * IMPORTANT: Class C bugs are consolidated into ONE unified test run instead of being separated 
 * by platform. This reduces management overhead since C bugs are lower priority.
 * 
 * Key Features:
 * - CSV file processing with encoding safety
 * - Automatic platform mapping (PS5, XBS, XBX, NSW)
 * - Bug classification (A, B, C) with special C bug consolidation
 * - TestRail API integration with error handling
 * - Progress tracking and user feedback
 * 
 * Author: Kenneth Davis
 * Last Modified: 2025-10-23
 * ================================================================================================
 */

/**
 * Initialize the TestRail Import tab and set up all required components
 * 
 * This is the main entry point for the TestRail import functionality.
 * Called when the user switches to the TestRail Import tab.
 * 
 * Sets up:
 * - Configuration loading from saved settings
 * - Event listeners for user interactions
 * - Platform mapping defaults
 * - File upload drag-and-drop functionality
 */
function initializeTestRailImportTab() {
    console.log('🚀 Initializing TestRail Import tab...');
    
    try {
        // Load previously saved configuration from app state
        loadTestRailConfiguration();
        initializeExistingPlanImport();
        console.log('✅ Configuration loaded successfully');
        
        // Set up event listeners for form changes and user interactions
        setupTestRailEventListeners();
        console.log('✅ Event listeners configured');
        
        // Populate default platform mappings (PS5, XBS, XBX, NSW)
        populatePlatformMappings();
        console.log('✅ Platform mappings populated');
        
        // Set up drag-and-drop file upload functionality
        setupFileUpload();
        console.log('✅ File upload configured');
        
        console.log('🎉 TestRail Import tab initialization complete');
        
        // Log successful initialization for troubleshooting
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'INFO',
            message: 'TestRail Import tab initialized successfully',
            data: { module: 'testrail-import' }
        });
        
    } catch (error) {
        console.error('❌ Failed to initialize TestRail Import tab:', error);
        
        // Log initialization failure for troubleshooting
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Failed to initialize TestRail Import tab',
            data: { error: error.message, module: 'testrail-import' }
        });
        
        // Show user-friendly error message
        showToast('error', 'Initialization Failed', 'Failed to initialize TestRail Import. Check logs for details.');
    }
}

/**
 * Load TestRail configuration from persistent app state
 * 
 * Retrieves saved TestRail connection settings and populates the UI form fields.
 * This function is called during tab initialization to restore user's previously
 * saved settings (URL, credentials, project/suite IDs).
 * 
 * Configuration is stored in AppState.config.testrail and persisted to disk.
 */
function normalizeTestRailRunOptions(options = {}) {
    const normalized = { ...options };
    const filterIds = ['nswRunsOnly', 'xboxNswFallbackRuns', 'ps5RunsOnly'];
    const exclusionIds = ['excludeXboxRuns', 'excludeNswRuns', 'excludePs5Runs'];
    const activeFilterId = filterIds.find((id) => Boolean(normalized[id]));

    filterIds.forEach((id) => {
        normalized[id] = id === activeFilterId;
    });
    exclusionIds.forEach((id) => {
        normalized[id] = activeFilterId ? false : Boolean(normalized[id]);
    });
    return normalized;
}

function loadTestRailConfiguration() {
    console.log('📋 Loading TestRail configuration from app state...');
    
    const config = AppState.config.testrail || {};
    
    try {
        // Populate form fields with saved configuration values
        // Using fallback empty strings if config values don't exist
        document.getElementById('testrailUrl').value = config.url || '';
        document.getElementById('testrailUsername').value = config.username || '';
        document.getElementById('testrailPassword').value = config.password || '';
        document.getElementById('projectId').value = config.projectId || '';
        document.getElementById('suiteId').value = config.suiteId || '';
        const runOptions = normalizeTestRailRunOptions(config);
        ['ps5RunsOnly', 'nswRunsOnly', 'xboxNswFallbackRuns'].forEach((id) => {
            const input = document.getElementById(id);
            if (input) input.checked = Boolean(runOptions[id]);
        });
        ['excludeXboxRuns', 'excludeNswRuns', 'excludePs5Runs'].forEach((id) => {
            const input = document.getElementById(id);
            if (input) input.checked = Boolean(runOptions[id]);
        });
        
        console.log('✅ Configuration loaded:', {
            hasUrl: !!config.url,
            hasUsername: !!config.username,
            hasPassword: !!config.password,
            hasProjectId: !!config.projectId,
            hasSuiteId: !!config.suiteId
        });
        
    } catch (error) {
        console.error('❌ Failed to load TestRail configuration:', error);
        
        // Log error for troubleshooting
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Failed to load TestRail configuration',
            data: { error: error.message, config: config }
        });
    }
}

/**
 * Set up event listeners for TestRail Import tab form elements
 * 
 * Attaches change event handlers to all configuration input fields so that
 * any time the user modifies a setting, it's automatically saved to persistent storage.
 * This provides a seamless user experience where settings are never lost.
 */
function setupTestRailEventListeners() {
    console.log('🎧 Setting up TestRail event listeners...');
    
    try {
        // Configuration change handlers - auto-save on any change
        document.getElementById('testrailUrl').addEventListener('change', saveTestRailConfig);
        document.getElementById('testrailUsername').addEventListener('change', saveTestRailConfig);
        document.getElementById('testrailPassword').addEventListener('change', saveTestRailConfig);
        document.getElementById('projectId').addEventListener('change', saveTestRailConfig);
        document.getElementById('suiteId').addEventListener('change', saveTestRailConfig);
        const runFilterInputs = ['ps5RunsOnly', 'nswRunsOnly', 'xboxNswFallbackRuns']
            .map((id) => document.getElementById(id))
            .filter(Boolean);
        const runExclusionInputs = ['excludeXboxRuns', 'excludeNswRuns', 'excludePs5Runs']
            .map((id) => document.getElementById(id))
            .filter(Boolean);
        runFilterInputs.forEach((input) => {
            input.addEventListener('change', () => {
                if (input.checked) {
                    [...runFilterInputs, ...runExclusionInputs].forEach((otherInput) => {
                        if (otherInput !== input) otherInput.checked = false;
                    });
                }
                saveTestRailConfig();
            });
        });
        runExclusionInputs.forEach((input) => {
            input.addEventListener('change', () => {
                if (input.checked) runFilterInputs.forEach((filterInput) => { filterInput.checked = false; });
                saveTestRailConfig();
            });
        });
        
        console.log('✅ Event listeners attached successfully');
        
    } catch (error) {
        console.error('❌ Failed to setup event listeners:', error);
        
        // Log error for troubleshooting
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Failed to setup TestRail event listeners',
            data: { error: error.message }
        });
    }
}

/**
 * Save TestRail configuration to persistent storage
 * 
 * This function is automatically called whenever the user changes any configuration field.
 * It extracts values from all form inputs, stores them in the app state, and persists
 * them to disk via the Electron API.
 * 
 * IMPORTANT: Passwords are stored locally. In production, consider encryption or
 * alternative secure storage methods for sensitive credentials.
 */
async function saveTestRailConfig() {
    console.log('💾 Saving TestRail configuration...');
    
    try {
        // Extract current values from form fields
        const url = document.getElementById('testrailUrl').value.trim();
        const username = document.getElementById('testrailUsername').value.trim();
        const password = document.getElementById('testrailPassword').value.trim();
        const projectId = document.getElementById('projectId').value.trim();
        const suiteId = document.getElementById('suiteId').value.trim();
        const ps5RunsOnly = Boolean(document.getElementById('ps5RunsOnly')?.checked);
        const nswRunsOnly = Boolean(document.getElementById('nswRunsOnly')?.checked);
        const xboxNswFallbackRuns = Boolean(document.getElementById('xboxNswFallbackRuns')?.checked);
        const excludeXboxRuns = Boolean(document.getElementById('excludeXboxRuns')?.checked);
        const excludeNswRuns = Boolean(document.getElementById('excludeNswRuns')?.checked);
        const excludePs5Runs = Boolean(document.getElementById('excludePs5Runs')?.checked);
        
        // Update app state with current configuration
        AppState.config.testrail = {
            url,
            username,
            password,
            projectId,
            suiteId,
            ps5RunsOnly,
            nswRunsOnly,
            xboxNswFallbackRuns,
            excludeXboxRuns,
            excludeNswRuns,
            excludePs5Runs
        };
        
        // Persist configuration to disk via Electron API
        if (await window.electronAPI.saveConfig('userConfig', AppState.config) === false) {
            throw new Error('TestRail settings could not be saved. Check free disk space and try again.');
        }
        
        console.log('✅ TestRail configuration saved successfully:', {
            url: url ? `${url.substring(0, 20)}...` : 'empty',
            username: username || 'empty',
            hasPassword: !!password,
            projectId: projectId || 'empty',
            suiteId: suiteId || 'empty'
        });
        
        // Provide user feedback
        showToast('success', 'Configuration Saved', 'TestRail settings have been saved successfully');
        
        // Log successful save for audit trail
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'INFO',
            message: 'TestRail configuration saved',
            data: { 
                hasUrl: !!url,
                hasUsername: !!username,
                hasPassword: !!password,
                hasProjectId: !!projectId,
                hasSuiteId: !!suiteId
            }
        });
        
    } catch (error) {
        console.error('❌ Failed to save TestRail configuration:', error);
        
        // Log error with details for troubleshooting
        addLogEntry({
            timestamp: new Date().toISOString(),
            level: 'ERROR',
            message: 'Failed to save TestRail configuration',
            data: { error: error.message }
        });
        
        // Show user-friendly error message
        showToast('error', 'Save Failed', error.message);
    }
}

// Populate platform mappings
function populatePlatformMappings() {
    const container = document.getElementById('platformMapping');
    if (!container) return;
    
    // Clear existing mappings
    container.innerHTML = '';
    
    const mappings = AppState.config.platformMappings || {};
    
    // Add existing mappings
    Object.entries(mappings).forEach(([platformName, platformId]) => {
        addPlatformMappingRow(platformName, platformId);
    });
    
    // Add default mappings if none exist
    if (Object.keys(mappings).length === 0) {
        addPlatformMappingRow('nintendo switch', '124');
        addPlatformMappingRow('ps5', '119');
        addPlatformMappingRow('xb2', '123');
        addPlatformMappingRow('xbox series s', '121');
        addPlatformMappingRow('xbox series x', '125');
    }
}

// Add platform mapping row
function addPlatformMappingRow(platformName = '', platformId = '') {
    const container = document.getElementById('platformMapping');
    if (!container) return;
    
    const row = document.createElement('div');
    row.className = 'platform-row';
    row.style.cssText = `
        display: flex;
        align-items: center;
        gap: 1rem;
        margin-bottom: 0.75rem;
        padding: 0.75rem;
        background: rgba(255, 255, 255, 0.05);
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.1);
    `;
    
    row.innerHTML = `
        <div style="flex: 1;">
            <label style="display: block; font-size: 0.8rem; margin-bottom: 0.25rem; color: rgba(255, 255, 255, 0.8);">CSV Platform Name</label>
            <input type="text" class="ps-input platform-name-input" value="${platformName}" placeholder="e.g., PS5, Xbox Series X" 
                   data-tooltip-dynamic="Enter the platform name exactly as it appears in your CSV file. Examples: 'PS5', 'Xbox Series X', 'Nintendo Switch'. This will be matched against the platform column in your CSV data."
                   style="width: 100%;">
        </div>
        <div style="display: flex; align-items: center; justify-content: center; padding: 0 0.5rem;">
            <span style="font-size: 1.2rem; color: #0070D1;">→</span>
        </div>
        <div style="flex: 1;">
            <label style="display: block; font-size: 0.8rem; margin-bottom: 0.25rem; color: rgba(255, 255, 255, 0.8);">TestRail Platform ID</label>
            <input type="text" class="ps-input platform-id-input" value="${platformId}" placeholder="e.g., 124, 119" 
                   data-tooltip-dynamic="Enter the TestRail platform ID number. This is the numeric ID that TestRail uses to identify this platform. You can find these IDs in your TestRail platform configuration."
                   style="width: 100%;">
        </div>
        <div style="flex-shrink: 0;">
            <button class="ps-button small danger" onclick="removePlatformMapping(this)" 
                    data-tooltip-dynamic="Remove this platform mapping row. This will delete the mapping between the CSV platform name and TestRail platform ID."
                    style="margin-top: 1.5rem;">×</button>
        </div>
    `;
    
    // Add change listeners
    row.querySelectorAll('input').forEach(input => {
        input.addEventListener('change', savePlatformMappings);
    });
    
    container.appendChild(row);
}

// Remove platform mapping
function removePlatformMapping(button) {
    button.closest('.platform-row').remove();
    savePlatformMappings();
}

// Add platform mapping
function addPlatformMapping() {
    addPlatformMappingRow();
}

// OPTIMIZED: Save platform mappings with batching and validation - O(n) → O(n) but with better performance
async function savePlatformMappings() {
    // OPTIMIZATION 1: Use cached selectors to avoid repeated DOM queries
    if (!window._platformRowsCache) {
        window._platformRowsCache = new WeakSet();
    }
    
    const mappings = {};
    const rows = document.querySelectorAll('#platformMapping .platform-row');
    
    // OPTIMIZATION 2: Batch DOM reads to minimize layout thrashing
    const rowData = Array.from(rows).map(row => {
        const inputs = row.querySelectorAll('input');
        return {
            platformName: inputs[0]?.value.trim().toLowerCase() || '',
            platformId: inputs[1]?.value.trim() || ''
        };
    });
    
    // OPTIMIZATION 3: Process data in memory (faster than DOM operations)
    let hasChanges = false;
    const previousMappings = AppState.config.platformMappings || {};
    
    rowData.forEach(({ platformName, platformId }) => {
        if (platformName && platformId) {
            mappings[platformName] = platformId;
            
            // Check if this is a new or changed mapping
            if (previousMappings[platformName] !== platformId) {
                hasChanges = true;
            }
        }
    });
    
    // Check if any mappings were removed
    for (const key in previousMappings) {
        if (!mappings[key]) {
            hasChanges = true;
            break;
        }
    }
    
    // OPTIMIZATION 4: Only save if there are actual changes
    if (!hasChanges) {
        console.log('Platform mappings unchanged, skipping save');
        return;
    }
    
    AppState.config.platformMappings = mappings;
    
    try {
        // OPTIMIZATION 5: Use debounced save to prevent excessive writes
        if (window._saveMappingsTimeout) {
            clearTimeout(window._saveMappingsTimeout);
        }
        
        window._saveMappingsTimeout = setTimeout(async () => {
            await window.electronAPI.saveConfig('userConfig', AppState.config);
            console.log('Platform mappings saved:', mappings);
        }, 300); // 300ms debounce
        
    } catch (error) {
        console.error('Failed to save platform mappings:', error);
        showToast('error', 'Save Failed', 'Failed to save platform mappings');
    }
}

// Set up file upload functionality
function setupFileUpload() {
    const dropZone = document.getElementById('csvDropZone');
    const fileInput = document.getElementById('csvFileInput');
    
    if (!dropZone || !fileInput) return;
    
    // Drag and drop handlers
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });
    
    dropZone.addEventListener('dragleave', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
    });
    
    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleFileSelection(files[0]);
        }
    });
    
    // Click to select file
    dropZone.addEventListener('click', () => {
        selectCSVFile();
    });
    
    // File input change
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            handleFileSelection(e.target.files[0]);
        }
    });
}

// Select CSV file function (called by button and drop zone click)
function selectCSVFile() {
    const fileInput = document.getElementById('csvFileInput');
    if (fileInput) {
        fileInput.click();
    }
}

// Handle CSV file selection (called by file input change event)
function handleCSVFileSelection(input) {
    if (input.files && input.files.length > 0) {
        handleFileSelection(input.files[0]);
    }
}

// Handle file selection
function handleFileSelection(file) {
    if (!file.name.toLowerCase().endsWith('.csv')) {
        showToast('error', 'Invalid File', 'Please select a CSV file');
        return;
    }
    
    // Update UI to show selected file
    const dropZone = document.getElementById('csvDropZone');
    const selectedFileDiv = document.getElementById('selectedFile');
    
    if (selectedFileDiv) {
        selectedFileDiv.remove();
    }
    
    const fileDisplay = document.createElement('div');
    fileDisplay.id = 'selectedFile';
    fileDisplay.className = 'selected-file';
    fileDisplay.innerHTML = `
        <span class="file-icon">📄</span>
        <span class="file-name">${file.name}</span>
        <span class="file-size">(${formatFileSize(file.size)})</span>
        <button class="ps-button small secondary" onclick="clearSelectedFile()">Remove</button>
    `;
    
    dropZone.parentNode.insertBefore(fileDisplay, dropZone.nextSibling);
    
    // Store file reference
    AppState.selectedFile = file;
    
    showToast('success', 'File Selected', `Selected: ${file.name}`);
}

// Clear selected file
function clearSelectedFile() {
    const selectedFileDiv = document.getElementById('selectedFile');
    if (selectedFileDiv) {
        selectedFileDiv.remove();
    }
    
    AppState.selectedFile = null;
    document.getElementById('csvFileInput').value = '';
    
    showToast('info', 'File Cleared', 'No file selected');
}

// Format file size
function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// Upload configuration file
async function uploadConfigFile() {
    try {
        const filePath = await window.electronAPI.selectFile({
            filters: [
                { name: 'Configuration Files', extensions: ['cfg', 'conf', 'txt'] },
                { name: 'All Files', extensions: ['*'] }
            ]
        });
        
        if (!filePath) return;
        
        // Read and process config file
        const result = await window.electronAPI.readTextFile(filePath);
        if (!result || !result.success) {
            throw new Error(result?.error || 'The configuration file could not be read.');
        }
        const configContent = result.content;
        
        // Parse configuration (simple key=value format)
        const configLines = configContent.split('\n');
        const config = {};
        
        configLines.forEach(line => {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith('#')) {
                const [key, value] = trimmed.split('=');
                if (key && value) {
                    config[key.trim()] = value.trim();
                }
            }
        });
        
        // Apply configuration
        if (config.testrail_url) document.getElementById('testrailUrl').value = config.testrail_url;
        if (config.testrail_username) document.getElementById('testrailUsername').value = config.testrail_username;
        if (config.project_id) document.getElementById('projectId').value = config.project_id;
        if (config.suite_id) document.getElementById('suiteId').value = config.suite_id;
        
        // Save configuration
        saveTestRailConfig();
        
        showToast('success', 'Config Loaded', `Configuration loaded from ${filePath}`);
    } catch (error) {
        console.error('Failed to upload config file:', error);
        showToast('error', 'Upload Failed', 'Failed to load configuration file');
    }
}

// Start TestRail import
async function startTestRailImport() {
    if (!AppState.selectedFile) {
        showToast('warning', 'No File Selected', 'Please select a CSV file to import');
        return;
    }
    
    const config = AppState.config.testrail;
    if (!config.url || !config.username || !config.password || !config.projectId) {
        showToast('error', 'Configuration Missing', 'Please configure TestRail connection settings');
        return;
    }
    
    try {
        const selectedFile = AppState.selectedFile;
        const destination = JSON.stringify(config);
        const fileContent = await readFileAsText(selectedFile);
        const context = {
            progress: updateImportProgress,
            filename: selectedFile.name,
            options: {
                createTestPlan: document.getElementById('createTestPlan').checked,
                groupByPlatform: document.getElementById('groupByPlatform').checked,
                ps5RunsOnly: Boolean(document.getElementById('ps5RunsOnly')?.checked),
                nswRunsOnly: Boolean(document.getElementById('nswRunsOnly')?.checked),
                xboxNswFallbackRuns: Boolean(document.getElementById('xboxNswFallbackRuns')?.checked),
                excludeXboxRuns: Boolean(document.getElementById('excludeXboxRuns')?.checked),
                excludeNswRuns: Boolean(document.getElementById('excludeNswRuns')?.checked),
                excludePs5Runs: Boolean(document.getElementById('excludePs5Runs')?.checked),
                customTestRunName: document.getElementById('testRunName').value.trim() || null
            }
        };
        if (document.getElementById('previewImport')?.checked) {
            const escape = value => String(value ?? '').replace(/[&<>"']/g,
                char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
            let started = false;
            showModal('Review TestRail Import',
                `<p><strong>${escape(context.filename)}</strong></p>` +
                `<p>Project: ${escape(config.projectId)}; suite: ${escape(config.suiteId || 'New suite')}; ` +
                `run: ${escape(context.options.customTestRunName || 'Automatic name')}</p>` +
                '<p>Review the CSV below. Import to TestRail creates cases and runs using your selected options.</p>' +
                buildTestRailCsvPreview(fileContent), [
                    {text: 'Cancel', type: 'secondary', onclick: closeModal},
                    {text: 'Import to TestRail', type: 'primary', onclick: async () => {
                        if (started) return;
                        if (AppState.selectedFile !== selectedFile || JSON.stringify(AppState.config.testrail) !== destination) {
                            closeModal();
                            showToast('warning', 'Review Required', 'The file or destination changed. Start Import again to review it.');
                            return;
                        }
                        started = true;
                        closeModal();
                        await performTestRailCsvImport(fileContent, context);
                    }}
                ]);
            return;
        }
        await performTestRailCsvImport(fileContent, context);
    } catch (error) {
        console.error('Import failed:', error);
        showToast('error', 'Import Failed', 'Failed to run TestRail import');
    }
}

async function performTestRailCsvImport(fileContent, context) {
    try {
        document.getElementById('importProgress').style.display = 'block';
        updateImportProgress(0, 'Starting import...');
        await importCsvContentToTestRail(fileContent, context);
    } catch (error) {
        console.error('Import failed:', error);
        updateImportProgress(0, 'Import failed');
        showToast('error', 'Import Failed', 'Failed to run TestRail import');
    } finally {
        // Hide progress after 3 seconds
        setTimeout(() => {
            document.getElementById('importProgress').style.display = 'none';
        }, 3000);
    }
}

async function importCsvContentToTestRail(fileContent, context = {}) {
    const config = AppState.config.testrail || {};
    if (!config.url || !config.username || !config.password || !config.projectId) {
        throw new Error('Please configure TestRail connection settings.');
    }

    const updateProgress = typeof context.progress === 'function' ? context.progress : () => {};
    const filename = context.filename || 'generated.csv';
    const options = normalizeTestRailRunOptions({
        createTestPlan: context.options?.createTestPlan !== false,
        groupByPlatform: context.options?.groupByPlatform !== false,
        ps5RunsOnly: context.options?.ps5RunsOnly === true,
        nswRunsOnly: context.options?.nswRunsOnly === true,
        xboxNswFallbackRuns: context.options?.xboxNswFallbackRuns === true,
        excludeXboxRuns: context.options?.excludeXboxRuns === true,
        excludeNswRuns: context.options?.excludeNswRuns === true,
        excludePs5Runs: context.options?.excludePs5Runs === true,
        customTestRunName: context.options?.customTestRunName || null
    });

    const startTime = Date.now();
    const importData = {
        testrailConfig: {
            url: config.url,
            username: config.username,
            password: config.password,
            projectId: config.projectId,
            suiteId: config.suiteId || ''
        },
        csvContent: fileContent,
        platformMappings: AppState.config.platformMappings || {},
        options
    };

    console.log('TestRail Import Data:', {
        testrailConfigKeys: Object.keys(importData.testrailConfig),
        csvContentLength: importData.csvContent.length,
        platformMappingsCount: Object.keys(importData.platformMappings).length,
        options: importData.options
    });

    const result = await window.electronAPI.runPythonScriptWithData('testrail_import.py', [], importData);
    const actualTime = Math.floor((Date.now() - startTime) / 1000);

    console.log('TestRail Import Result:', {
        success: result.success,
        code: result.code,
        outputLength: result.output ? result.output.length : 0,
        errorLength: result.error ? result.error.length : 0
    });

    const scriptResult = parseTestRailScriptResult(result.output);
    await handleTestRailImportScriptResult(result, scriptResult, updateProgress, filename, actualTime, options, config.url);
    return { result, scriptResult, actualTime };
}

function parseTestRailScriptResult(output) {
    if (!output) {
        return null;
    }

    try {
        const lines = output.trim().split('\n');
        console.log('Python output lines:', lines.length);
        for (let i = lines.length - 1; i >= 0; i -= 1) {
            const line = lines[i].trim();
            if (!line) {
                continue;
            }
            try {
                const parsed = JSON.parse(line);
                if (parsed.success !== undefined || parsed.error) {
                    console.log('Found script result:', parsed);
                    return parsed;
                }
            } catch (error) {
                // Ignore non-JSON lines.
            }
        }
    } catch (parseError) {
        console.log('Could not parse script output:', parseError);
    }

    return null;
}

const TESTRAIL_IMPORT_ROI_MODEL = {
    modelId: 'moderate-testrail-user-workload-v1',
    setupSeconds: 180,
    caseSeconds: 45,
    runSeconds: 90,
    runCaseAssignmentSeconds: 10,
    exclusionSetupSeconds: 120
};

function getTestRailImportRoiCount(value) {
    return Math.max(0, Math.floor(Number(value) || 0));
}

function getCreatedRunCaseAssignmentCount(run) {
    if (!run || typeof run !== 'object') {
        return 0;
    }

    const directCount = getTestRailImportRoiCount(run.case_count || run.caseCount);
    if (directCount > 0) {
        return directCount;
    }

    if (Array.isArray(run.case_ids)) {
        return run.case_ids.length;
    }

    if (Array.isArray(run.caseIds)) {
        return run.caseIds.length;
    }

    return 0;
}

function buildTestRailImportRoiEstimate(metadata) {
    const totalCases = getTestRailImportRoiCount(metadata.totalCases);
    const runCount = getTestRailImportRoiCount(metadata.runCount || metadata.createdRunCount);
    const createdRuns = Array.isArray(metadata.createdRuns) ? metadata.createdRuns : [];
    const assignmentCount = metadata.caseAssignments != null
        ? getTestRailImportRoiCount(metadata.caseAssignments)
        : createdRuns.reduce((sum, run) => sum + getCreatedRunCaseAssignmentCount(run), 0) || totalCases;
    const excludedRunPlatforms = Array.isArray(metadata.excludedRunPlatforms) ? metadata.excludedRunPlatforms : [];
    const exclusionSetupSeconds = excludedRunPlatforms.length * TESTRAIL_IMPORT_ROI_MODEL.exclusionSetupSeconds;
    const model = TESTRAIL_IMPORT_ROI_MODEL;
    const manualSeconds = model.setupSeconds
        + (totalCases * model.caseSeconds)
        + (runCount * model.runSeconds)
        + (assignmentCount * model.runCaseAssignmentSeconds)
        + exclusionSetupSeconds;

    return {
        model: model.modelId,
        manualSeconds,
        manualMinutes: Math.round(manualSeconds / 60),
        setupSeconds: model.setupSeconds,
        caseCount: totalCases,
        caseSecondsEach: model.caseSeconds,
        runCount,
        runSecondsEach: model.runSeconds,
        caseAssignments: assignmentCount,
        caseAssignmentSecondsEach: model.runCaseAssignmentSeconds,
        excludedRunPlatforms,
        excludedRunCount: excludedRunPlatforms.length,
        exclusionSetupSeconds,
        exclusionSetupSecondsEach: model.exclusionSetupSeconds,
        estimateComponents: `Setup 3m; ${totalCases} cases x 45s; ${runCount} runs x 90s; ${assignmentCount} run-case assignments x 10s; ${excludedRunPlatforms.length} run exclusions x 2m.`,
        defensibility: 'Moderate TestRail user workload model based on one-time setup, per-case entry, per-run setup, run membership checks, and two minutes of manual review and plan adjustment for each intentionally excluded platform.'
    };
}

function buildTestRailImportTrackingMetadata(scriptResult, filename, actualTime, options = {}) {
    const data = scriptResult?.data || {};
    const createdRuns = Array.isArray(data.created_runs) ? data.created_runs : [];
    const runCount = Number(data.run_count || createdRuns.length || 0) || 0;
    const totalCases = Number(data.total_cases || 0) || 0;
    const excludedRunPlatforms = [
        options.excludePs5Runs ? 'PS5' : null,
        options.excludeXboxRuns ? 'XBS/XBX' : null,
        options.excludeNswRuns ? 'NSW' : null
    ].filter(Boolean);
    return {
        filename,
        planId: data.plan_id || null,
        suiteId: data.suite_id || null,
        totalCases,
        runCount,
        createdRunCount: runCount,
        createdRuns,
        excludedRunPlatforms,
        usedRunExclusions: excludedRunPlatforms.length > 0,
        caseAssignments: createdRuns.reduce((sum, run) => sum + getCreatedRunCaseAssignmentCount(run), 0) || totalCases,
        resultUrl: data.url || '',
        actualSeconds: Math.max(0, Number(actualTime) || 0)
    };
}

async function handleTestRailImportScriptResult(result, scriptResult, updateProgress, filename, actualTime, options = {}, serverUrl = AppState.config.testrail?.url) {
    if (scriptResult) {
        if (scriptResult.success) {
            renderTestRailResults('importTestRailResults', scriptResult, serverUrl, {heading:'CSV import — TestRail links'});
            updateProgress(100, 'Import completed successfully!');
            const metadata = buildTestRailImportTrackingMetadata(scriptResult, filename, actualTime, options);
            const roiEstimate = buildTestRailImportRoiEstimate(metadata);
            metadata.roiEstimate = roiEstimate;
            metadata.manualEstimateSeconds = roiEstimate.manualSeconds;
            metadata.manualEstimateMinutes = roiEstimate.manualMinutes;
            const manualSeconds = roiEstimate.manualSeconds;
            const timeSaved = Math.max(0, manualSeconds - actualTime);
            try {
                if (typeof window.trackOperation === 'function') {
                    await window.trackOperation('testrailImport', timeSaved, metadata);
                    console.log('TestRail import ROI tracking completed:', {
                        filename,
                        timeSaved,
                        manualSeconds,
                        runCount: metadata.runCount,
                        totalCases: metadata.totalCases,
                        caseAssignments: metadata.caseAssignments,
                        excludedRunPlatforms: metadata.excludedRunPlatforms,
                        exclusionSetupSeconds: roiEstimate.exclusionSetupSeconds
                    });
                } else {
                    console.warn('TestRail import ROI tracking skipped: window.trackOperation is not available');
                }
            } catch (trackingError) {
                console.warn('TestRail import ROI tracking failed:', trackingError);
            }
            showToast('success', 'Import Complete', `TestRail import completed successfully. Time saved: ${formatTime(timeSaved)}`);
            addLogEntry({
                timestamp: new Date().toISOString(),
                level: 'INFO',
                message: `TestRail import completed: ${filename}`,
                data: { filename, timeSaved, ...metadata }
            });
            return;
        }

        if (scriptResult.partial) renderTestRailResults('importTestRailResults', scriptResult, serverUrl, {partial:true});
        updateProgress(0, 'Import failed: ' + (scriptResult.error || 'Unknown error'));
        if (scriptResult.error && scriptResult.error.includes('Connection error')) {
            showToast('warning', 'Connection Issue',
                'Could not connect to TestRail. Please check your URL, credentials, and network connection. This is expected in test environments.');
        } else if (scriptResult.error && scriptResult.error.includes('Authentication')) {
            showToast('error', 'Authentication Failed',
                'TestRail authentication failed. Please check your username and password.');
        } else if (scriptResult.error && scriptResult.error.includes('timeout')) {
            showToast('warning', 'Connection Timeout',
                'Request timed out. Please check your network connection and try again.');
        } else {
            showToast('error', 'Import Failed', scriptResult.error || 'TestRail import failed');
        }
        return;
    }

    if (result.output && result.output.length > 0) {
        updateProgress(0, 'Connection issue detected');
        showToast('warning', 'Connection Issue',
            'Could not connect to TestRail. Please check your URL, credentials, and network connection. This is expected in test environments.');
    } else if (result.success) {
        updateProgress(50, 'Import completed with warnings');
        showToast('warning', 'Import Status Unknown', 'Import may have completed but status is unclear');
    } else {
        updateProgress(0, 'Script execution failed');
        showToast('error', 'Execution Failed', result.error || 'Failed to run TestRail import script. Please check that Python is installed and accessible.');
    }
}

// Update import progress
function updateImportProgress(percentage, message) {
    const progressBar = document.getElementById('importProgressBar');
    const progressText = document.getElementById('importProgressText');
    const progressLog = document.getElementById('importLog');
    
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

// Enhanced file reading with comprehensive encoding handling
function readFileAsText(file) {
    return new Promise((resolve, reject) => {
        console.log(`Reading file: ${file.name} (${file.size} bytes)`);
        
        // First, try reading as ArrayBuffer for maximum control
        const reader = new FileReader();
        reader.onload = (e) => {
            const arrayBuffer = e.target.result;
            const uint8Array = new Uint8Array(arrayBuffer);
            
            console.log(`File read as ArrayBuffer, attempting encoding detection...`);
            
            // Try multiple encoding strategies
            const encodingStrategies = [
                () => decodeWithUTF8(uint8Array),
                () => decodeWithWindows1252(uint8Array),
                () => decodeWithISO88591(uint8Array),
                () => decodeWithFallback(uint8Array)
            ];
            
            let result = null;
            let lastError = null;
            
            for (let i = 0; i < encodingStrategies.length; i++) {
                try {
                    result = encodingStrategies[i]();
                    if (result && result.length > 0) {
                        console.log(`Successfully decoded with strategy ${i + 1}`);
                        break;
                    }
                } catch (error) {
                    console.warn(`Encoding strategy ${i + 1} failed:`, error.message);
                    lastError = error;
                }
            }
            
            if (!result) {
                reject(new Error(`All encoding strategies failed. Last error: ${lastError?.message}`));
                return;
            }
            
            // Apply comprehensive character cleaning
            result = cleanCSVContent(result);
            
            console.log(`Final result length: ${result.length} characters`);
            resolve(result);
        };
        
        reader.onerror = (e) => {
            console.error('FileReader error:', e);
            reject(e);
        };
        
        reader.readAsArrayBuffer(file);
    });
}

// UTF-8 decoding with error handling
function decodeWithUTF8(uint8Array) {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    return decoder.decode(uint8Array);
}

// Windows-1252 decoding (common for Excel exports)
function decodeWithWindows1252(uint8Array) {
    const decoder = new TextDecoder('windows-1252', { fatal: false });
    return decoder.decode(uint8Array);
}

// ISO-8859-1 decoding (Latin-1)
function decodeWithISO88591(uint8Array) {
    const decoder = new TextDecoder('iso-8859-1', { fatal: false });
    return decoder.decode(uint8Array);
}

// Fallback byte-by-byte decoding
function decodeWithFallback(uint8Array) {
    let result = '';
    for (let i = 0; i < uint8Array.length; i++) {
        const byte = uint8Array[i];
        
        // Handle common problematic bytes
        if (byte === 0x9D) {
            result += ' '; // Replace with space
        } else if (byte === 0x92) {
            result += "'"; // Right single quotation mark
        } else if (byte === 0x93) {
            result += '"'; // Left double quotation mark
        } else if (byte === 0x94) {
            result += '"'; // Right double quotation mark
        } else if (byte === 0x96) {
            result += '-'; // En dash
        } else if (byte === 0x97) {
            result += '-'; // Em dash
        } else if (byte < 32 && byte !== 9 && byte !== 10 && byte !== 13) {
            result += ' '; // Replace control characters with space
        } else if (byte > 127 && byte < 160) {
            result += ' '; // Replace problematic high bytes with space
        } else {
            result += String.fromCharCode(byte);
        }
    }
    return result;
}

// Comprehensive CSV content cleaning
function cleanCSVContent(content) {
    console.log('Cleaning CSV content...');
    
    // Remove null bytes and other control characters that can break CSV parsing
    content = content.replace(/\x00/g, ''); // Null bytes
    content = content.replace(/[\x01-\x08\x0B\x0C\x0E-\x1F]/g, ' '); // Control characters except tab, LF, CR
    
    // Handle problematic Unicode characters
    content = content.replace(/[\u2018\u2019]/g, "'"); // Smart single quotes
    content = content.replace(/[\u201C\u201D]/g, '"'); // Smart double quotes
    content = content.replace(/[\u2013\u2014]/g, '-'); // En dash, Em dash
    content = content.replace(/\u2026/g, '...'); // Ellipsis
    content = content.replace(/\u00A0/g, ' '); // Non-breaking space
    
    // Clean up line endings - normalize to \n
    content = content.replace(/\r\n/g, '\n');
    content = content.replace(/\r/g, '\n');
    
    // Remove any remaining problematic characters that could cause Python issues
    content = content.replace(/[\uFFFD]/g, ''); // Replacement character
    content = content.replace(/[\x7F-\x9F]/g, ' '); // DEL and C1 control characters
    
    // Ensure content ends with newline for proper CSV parsing
    if (!content.endsWith('\n')) {
        content += '\n';
    }
    
    console.log('CSV content cleaning completed');
    return content;
}

function buildTestRailCsvPreview(fileContent) {
    const rows = [], row = [];
    let cell = '', quoted = false;
    const source = String(fileContent || '').replace(/^\uFEFF/, '');
    for (let index = 0; index <= source.length && rows.length < 6; index += 1) {
        const char = source[index];
        if (char === '"') {
            if (quoted && source[index + 1] === '"') {cell += '"'; index += 1;}
            else quoted = !quoted;
        } else if (!quoted && char === ',') {
            row.push(cell); cell = '';
        } else if (char === undefined || !quoted && (char === '\n' || char === '\r')) {
            row.push(cell); cell = '';
            if (row.some(value => value.trim())) rows.push(row.splice(0));
            else row.length = 0;
            if (char === '\r' && source[index + 1] === '\n') index += 1;
        } else cell += char;
    }
    const escape = value => value.replace(/[&<>"']/g,
        char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    return '<div class="csv-preview"><h4>CSV Preview (First 5 rows)</h4>' +
        '<div class="preview-table-container" style="max-height:300px;overflow:auto">' +
        '<table class="preview-table" style="width:100%;border-collapse:collapse;font-size:.8rem">' +
        rows.map((values, index) => '<tr>' + values.map(value => {
            const tag = index === 0 ? 'th' : 'td';
            return `<${tag} style="padding:.5rem;border:1px solid #dee2e6;white-space:pre-wrap">${escape(value)}</${tag}>`;
        }).join('') + '</tr>').join('') + '</table></div></div>';
}

// Preview CSV data
async function previewCSVData() {
    if (!AppState.selectedFile) {
        showToast('warning', 'No File Selected', 'Please select a CSV file to preview');
        return;
    }
    
    try {
        const fileContent = await readFileAsText(AppState.selectedFile);
        const previewHTML = buildTestRailCsvPreview(fileContent);
        
        showModal('CSV Preview', previewHTML, [
            {
                text: 'Close',
                type: 'primary',
                onclick: closeModal
            }
        ]);
    } catch (error) {
        console.error('Failed to preview CSV:', error);
        showToast('error', 'Preview Failed', 'Failed to preview CSV file');
    }
}

console.log('TestRail Import module loaded');

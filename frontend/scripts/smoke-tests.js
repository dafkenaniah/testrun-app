// Smoke Tests JavaScript - Handles smoke test generation functionality
const smokeRunState = { busy: false };
const smokeEscape = value => String(value ?? '').replace(/[&<>"']/g,
    character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));

// Initialize Smoke Tests tab
function initializeSmokeTestsTab() {
    loadSmokeTestConfiguration();
    setupSmokeTestEventListeners();
    populateExcludedCases();
    applySmokeProfile(false);
    updatePresetButtons();
    console.log('Smoke Tests tab initialized');
}

// Load smoke test configuration from app state
function loadSmokeTestConfiguration() {
    const config = AppState.config.smokeTests || {};
    
    // Set default values (from original mlb26smokes.py script)
    const projectId = String(config.projectId || '250');
    document.getElementById('smokeProjectId').value = projectId;
    document.getElementById('smokeProfile').value = ['tech', 'high_priority'].includes(config.profile) ? config.profile : 'full';
    const smokeSuitesByProject = {
        '228': '192237',
        '250': '262925'
    };
    document.getElementById('smokeSuiteId').value = config.suiteId
        || smokeSuitesByProject[projectId]
        || '';
    
    // Load excluded cases (default from original script)
    if (config.excludedCases) {
        document.getElementById('excludedCases').value = config.excludedCases.join(', ');
    } else {
        // Use default excluded cases from original mlb26smokes.py
        const defaultExcluded = [14339496, 14339497, 14339498, 14339499, 14339500, 14339491, 14339492, 14339493, 14339494, 14339495];
        document.getElementById('excludedCases').value = defaultExcluded.join(', ');
    }
}

// Set up event listeners for Smoke Tests tab
function setupSmokeTestEventListeners() {
    const profileInput = document.getElementById('smokeProfile');
    if (profileInput.dataset.initialized) return;
    profileInput.dataset.initialized = 'true';
    profileInput.addEventListener('change', () => applySmokeProfile(true));
    // Configuration change handlers
    document.getElementById('smokeProjectId').addEventListener('change', applySmokeSuiteForProject);
    document.getElementById('smokeSuiteId').addEventListener('change', saveSmokeTestConfig);
    document.getElementById('excludedCases').addEventListener('change', saveSmokeTestConfig);
    
    // Console selection handlers
    document.getElementById('consolePS5').addEventListener('change', updateConsoleSelection);
    document.getElementById('consoleXB2').addEventListener('change', updateConsoleSelection);
    document.getElementById('consoleNSW').addEventListener('change', updateConsoleSelection);
    document.getElementById('consolePC').addEventListener('change', updateConsoleSelection);
    
    // CL number validation
    document.getElementById('clNumber').addEventListener('input', validateCLNumber);
}

// Keep each MLB title pointed at its own smoke source suite.
function applySmokeSuiteForProject() {
    const projectId = document.getElementById('smokeProjectId').value.trim();
    const smokeSuitesByProject = {
        '228': '192237',
        '250': '262925'
    };
    if (smokeSuitesByProject[projectId]) {
        document.getElementById('smokeSuiteId').value = smokeSuitesByProject[projectId];
    }
    const profile = document.getElementById('smokeProfile');
    if (profile.value === 'tech' && projectId !== String(TECH_TEST_SMOKE_PROFILE.projectId)) {
        profile.value = 'full';
    }
    applySmokeProfile(false);
    saveSmokeTestConfig();
}

function applySmokeProfile(save = true) {
    const profile = document.getElementById('smokeProfile').value;
    const tech = profile === 'tech';
    const project = document.getElementById('smokeProjectId');
    const suite = document.getElementById('smokeSuiteId');
    if (tech) {
        project.value = TECH_TEST_SMOKE_PROFILE.projectId;
        suite.value = TECH_TEST_SMOKE_PROFILE.suiteId;
    } else if (String(suite.value) === String(TECH_TEST_SMOKE_PROFILE.suiteId)) {
        suite.value = project.value === '228' ? '192237' : '262925';
    }
    suite.readOnly = tech;
    project.readOnly = tech;
    document.getElementById('excludedCases').disabled = tech;
    document.getElementById('smokeProfileScope').textContent = tech
        ? '15 checks: DD Play vs CPU and DD Play with Friends in CLE, LAD, MIL, and TB, plus seven other checks once per platform. Only these four stadiums are allowed. Legacy lighting only. Official MLB Home/Away uniforms only.'
        : profile === 'high_priority'
            ? 'Uses the High Priority Single Player, Online Single Player, and Multiplayer smoke folders in this suite. Automation Viewer and PlayGo checks are excluded.'
            : 'Uses the configured full smoke suite. Mode to Mode checks get one shared run when present. Automation Viewer and PlayGo checks are excluded.';
    if (save) saveSmokeTestConfig();
}

// Save smoke test configuration
function saveSmokeTestConfig() {
    const excludedCasesText = document.getElementById('excludedCases').value;
    const excludedCases = excludedCasesText
        .split(',')
        .map(id => id.trim())
        .filter(id => id && !isNaN(id))
        .map(id => parseInt(id));
    
    AppState.config.smokeTests = {
        profile: document.getElementById('smokeProfile').value,
        projectId: document.getElementById('smokeProjectId').value,
        suiteId: document.getElementById('smokeSuiteId').value,
        excludedCases: excludedCases
    };
    
    // Save to storage
    window.electronAPI.saveConfig('userConfig', AppState.config).then(saved => {
        if (saved === false) showToast('error', 'Save Failed', 'Smoke settings could not be saved.');
    }).catch(() => showToast('error', 'Save Failed', 'Smoke settings could not be saved.'));
}

// Save current project/suite as preset
function saveProjectSuitePreset() {
    const projectId = document.getElementById('smokeProjectId').value;
    const suiteId = document.getElementById('smokeSuiteId').value;
    
    if (!projectId || !suiteId) {
        showToast('warning', 'Missing Information', 'Please enter both Project ID and Suite ID');
        return;
    }
    
    // Show modal dialog for preset name input
    showSavePresetDialog(projectId, suiteId);
}

// Show save preset dialog
function showSavePresetDialog(projectId, suiteId) {
    let content = '<div class="save-preset-dialog">';
    content += '<h4>💾 Save Project/Suite Preset</h4>';
    content += '<p>Save your current project and suite ID configuration for quick access later.</p>';
    
    content += '<div class="preset-form">';
    content += '<div class="form-group">';
    content += '<label for="presetNameInput">Preset Name:</label>';
    content += '<input type="text" id="presetNameInput" class="ps-input" placeholder="Enter a name for this preset..." maxlength="50">';
    content += '</div>';
    
    content += '<div class="preset-preview">';
    content += '<h5>Configuration to Save:</h5>';
    content += `<div class="config-item"><strong>Project ID:</strong> ${projectId}</div>`;
    content += `<div class="config-item"><strong>Suite ID:</strong> ${suiteId}</div>`;
    content += '</div>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .save-preset-dialog { font-size: 0.9rem; }
            .preset-form { margin: 1rem 0; }
            .form-group { margin-bottom: 1rem; }
            .form-group label { display: block; margin-bottom: 0.5rem; font-weight: 500; }
            .preset-preview { background: #f8f9fa; padding: 1rem; border-radius: 6px; margin-top: 1rem; }
            .preset-preview h5 { color: #003087; margin-bottom: 0.5rem; }
            .config-item { margin-bottom: 0.25rem; }
        </style>
    `;
    
    showModal('Save Preset', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Save Preset',
            type: 'primary',
            onclick: () => {
                const presetName = document.getElementById('presetNameInput').value.trim();
                if (!presetName) {
                    showToast('warning', 'Missing Name', 'Please enter a name for the preset');
                    return;
                }
                
                closeModal();
                savePresetWithName(presetName, projectId, suiteId);
            }
        }
    ]);
    
    // Focus the input field
    setTimeout(() => {
        const input = document.getElementById('presetNameInput');
        if (input) {
            input.focus();
            
            // Handle Enter key
            input.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    const presetName = input.value.trim();
                    if (presetName) {
                        closeModal();
                        savePresetWithName(presetName, projectId, suiteId);
                    }
                }
            });
        }
    }, 100);
}

// Save preset with given name
function savePresetWithName(presetName, projectId, suiteId) {
    try {
        // Initialize presets if not exists
        if (!AppState.config.smokeTestPresets) {
            AppState.config.smokeTestPresets = [];
        }
        
        // Check if preset name already exists
        const existingIndex = AppState.config.smokeTestPresets.findIndex(p => p.name === presetName);
        
        const preset = {
            name: presetName,
            projectId: projectId,
            suiteId: suiteId,
            profile: document.getElementById('smokeProfile').value,
            created: new Date().toISOString()
        };
        
        if (existingIndex >= 0) {
            // Show confirmation dialog for overwrite
            showOverwriteConfirmation(preset, existingIndex);
        } else {
            // Add new preset
            AppState.config.smokeTestPresets.push(preset);
            finalizeSavePreset(presetName, false);
        }
    } catch (error) {
        console.error('Error saving preset:', error);
        showToast('error', 'Save Failed', 'Failed to save preset. Please try again.');
    }
}

// Show overwrite confirmation
function showOverwriteConfirmation(preset, existingIndex) {
    let content = '<div class="overwrite-confirmation">';
    content += '<h4>⚠️ Preset Already Exists</h4>';
    content += `<p>A preset named "<strong>${preset.name}</strong>" already exists. Do you want to update it with the new configuration?</p>`;
    
    content += '<div class="comparison">';
    content += '<div class="comparison-column">';
    content += '<h5>Current Preset:</h5>';
    const existing = AppState.config.smokeTestPresets[existingIndex];
    content += `<div>Project ID: ${existing.projectId}</div>`;
    content += `<div>Suite ID: ${existing.suiteId}</div>`;
    content += `<div>Created: ${new Date(existing.created).toLocaleDateString()}</div>`;
    content += '</div>';
    
    content += '<div class="comparison-column">';
    content += '<h5>New Configuration:</h5>';
    content += `<div>Project ID: ${preset.projectId}</div>`;
    content += `<div>Suite ID: ${preset.suiteId}</div>`;
    content += `<div>Created: ${new Date(preset.created).toLocaleDateString()}</div>`;
    content += '</div>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .overwrite-confirmation { font-size: 0.9rem; }
            .comparison { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin: 1rem 0; }
            .comparison-column { background: #f8f9fa; padding: 1rem; border-radius: 6px; }
            .comparison-column h5 { color: #003087; margin-bottom: 0.5rem; }
            .comparison-column div { margin-bottom: 0.25rem; }
        </style>
    `;
    
    showModal('Confirm Overwrite', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Update Preset',
            type: 'primary',
            onclick: () => {
                AppState.config.smokeTestPresets[existingIndex] = preset;
                closeModal();
                finalizeSavePreset(preset.name, true);
            }
        }
    ]);
}

// Finalize save preset
async function finalizeSavePreset(presetName, wasUpdated) {
    try {
        // Save to storage
        await window.electronAPI.saveConfig('userConfig', AppState.config);
        
        // Refresh preset display
        updatePresetButtons();
        
        // Show success message
        const action = wasUpdated ? 'Updated' : 'Saved';
        showToast('success', `Preset ${action}`, `${action} preset: ${presetName}`);
        
        console.log(`Preset ${action.toLowerCase()}: ${presetName}`);
    } catch (error) {
        console.error('Error finalizing preset save:', error);
        showToast('error', 'Save Failed', 'Failed to save preset to storage');
    }
}

// Load project/suite preset
function loadProjectSuitePreset(presetName) {
    if (!AppState.config.smokeTestPresets) {
        return;
    }
    
    const preset = AppState.config.smokeTestPresets.find(p => p.name === presetName);
    if (!preset) {
        showToast('error', 'Preset Not Found', `Preset "${presetName}" not found`);
        return;
    }
    
    // Load preset values
    document.getElementById('smokeProjectId').value = preset.projectId;
    document.getElementById('smokeSuiteId').value = preset.suiteId;
    const legacyProfile =
        String(preset.projectId) === String(TECH_TEST_SMOKE_PROFILE.projectId) &&
        String(preset.suiteId) === String(TECH_TEST_SMOKE_PROFILE.suiteId) ? 'tech' : 'full';
    document.getElementById('smokeProfile').value =
        ['full', 'high_priority', 'tech'].includes(preset.profile) ? preset.profile : legacyProfile;
    applySmokeProfile(false);
    
    // Save configuration
    saveSmokeTestConfig();
    
    showToast('success', 'Preset Loaded', `Loaded preset: ${presetName}`);
}

// Delete project/suite preset
function deleteProjectSuitePreset(presetName) {
    if (!AppState.config.smokeTestPresets) {
        return;
    }
    
    const confirmed = confirm(`Are you sure you want to delete the preset "${presetName}"?`);
    if (!confirmed) {
        return;
    }
    
    AppState.config.smokeTestPresets = AppState.config.smokeTestPresets.filter(p => p.name !== presetName);
    
    // Save to storage
    window.electronAPI.saveConfig('userConfig', AppState.config);
    
    // Refresh preset display
    updatePresetButtons();
    
    showToast('success', 'Preset Deleted', `Deleted preset: ${presetName}`);
}

// Update preset buttons display
function updatePresetButtons() {
    const container = document.getElementById('presetButtons');
    if (!container) return;
    
    container.innerHTML = '';
    
    if (!AppState.config.smokeTestPresets || AppState.config.smokeTestPresets.length === 0) {
        container.innerHTML = '<p class="no-presets">No saved presets. Save your current project/suite configuration to create presets for quick access.</p>';
        return;
    }
    
    AppState.config.smokeTestPresets.forEach(preset => {
        const presetButton = document.createElement('div');
        presetButton.className = 'preset-item';
        presetButton.innerHTML = `
            <div class="preset-info">
                <div class="preset-name">${preset.name}</div>
                <div class="preset-details">Project: ${preset.projectId} | Suite: ${preset.suiteId}</div>
                <div class="preset-date">Created: ${new Date(preset.created).toLocaleDateString()}</div>
            </div>
            <div class="preset-actions">
                <button class="ps-button small primary load-preset-btn" data-preset-name="${preset.name}"
                        data-tooltip-dynamic="Load this project/suite configuration">Load</button>
                <button class="ps-button small danger delete-preset-btn" data-preset-name="${preset.name}"
                        data-tooltip-dynamic="Delete this preset">×</button>
            </div>
        `;
        container.appendChild(presetButton);
    });

    // Add event listeners for the new buttons
    container.querySelectorAll('.load-preset-btn').forEach(button => {
        button.addEventListener('click', (e) => {
            loadProjectSuitePreset(e.currentTarget.dataset.presetName);
        });
    });

    container.querySelectorAll('.delete-preset-btn').forEach(button => {
        button.addEventListener('click', (e) => {
            deleteProjectSuitePreset(e.currentTarget.dataset.presetName);
        });
    });
}

// Show preset management modal
function managePresets() {
    let content = '<div class="preset-manager">';
    content += '<h4>📋 Project/Suite Presets</h4>';
    content += '<p>Manage your saved project and suite ID combinations for quick access.</p>';
    
    if (!AppState.config.smokeTestPresets || AppState.config.smokeTestPresets.length === 0) {
        content += '<div class="no-presets-message">';
        content += '<p>No presets saved yet.</p>';
        content += '<p>Configure your Project ID and Suite ID, then click "Save Preset" to create your first preset.</p>';
        content += '</div>';
    } else {
        content += '<div class="preset-list">';
        
        AppState.config.smokeTestPresets.forEach((preset, index) => {
            content += `
                <div class="preset-item-modal">
                    <div class="preset-header">
                        <h5>${preset.name}</h5>
                        <div class="preset-actions-modal">
                            <button class="ps-button small primary" onclick="loadProjectSuitePreset('${preset.name}'); closeModal();">Load</button>
                            <button class="ps-button small secondary" onclick="editPreset(${index})">Edit</button>
                            <button class="ps-button small danger" onclick="deleteProjectSuitePreset('${preset.name}')">Delete</button>
                        </div>
                    </div>
                    <div class="preset-details-modal">
                        <span><strong>Project ID:</strong> ${preset.projectId}</span>
                        <span><strong>Suite ID:</strong> ${preset.suiteId}</span>
                        <span><strong>Created:</strong> ${new Date(preset.created).toLocaleDateString()}</span>
                    </div>
                </div>
            `;
        });
        
        content += '</div>';
    }
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .preset-manager { font-size: 0.9rem; }
            .no-presets-message { text-align: center; padding: 2rem; color: #666; background: #f8f9fa; border-radius: 8px; margin: 1rem 0; }
            .preset-list { display: flex; flex-direction: column; gap: 1rem; max-height: 400px; overflow-y: auto; }
            .preset-item-modal { border: 1px solid #e9ecef; border-radius: 8px; padding: 1rem; background: white; }
            .preset-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.5rem; }
            .preset-header h5 { margin: 0; color: #003087; }
            .preset-actions-modal { display: flex; gap: 0.5rem; }
            .preset-details-modal { display: flex; flex-direction: column; gap: 0.25rem; font-size: 0.8rem; color: #666; }
        </style>
    `;
    
    showModal('Preset Manager', content, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        },
        {
            text: 'Create New Preset',
            type: 'secondary',
            onclick: () => {
                closeModal();
                saveProjectSuitePreset();
            }
        }
    ]);
}

// Edit preset
function editPreset(index) {
    if (!AppState.config.smokeTestPresets || !AppState.config.smokeTestPresets[index]) {
        return;
    }
    
    const preset = AppState.config.smokeTestPresets[index];
    const newName = prompt('Enter new name for preset:', preset.name);
    
    if (!newName || !newName.trim()) {
        return;
    }
    
    // Check if new name conflicts with existing preset
    const existingIndex = AppState.config.smokeTestPresets.findIndex((p, i) => p.name === newName.trim() && i !== index);
    if (existingIndex >= 0) {
        showToast('error', 'Name Conflict', 'A preset with this name already exists');
        return;
    }
    
    preset.name = newName.trim();
    
    // Save to storage
    window.electronAPI.saveConfig('userConfig', AppState.config);
    
    // Refresh displays
    updatePresetButtons();
    managePresets(); // Refresh modal
    
    showToast('success', 'Preset Updated', `Renamed preset to: ${newName}`);
}

// Update console selection display
function updateConsoleSelection() {
    const selectedConsoles = [];
    
    if (document.getElementById('consolePS5').checked) selectedConsoles.push('ps5');
    if (document.getElementById('consoleXB2').checked) selectedConsoles.push('xb2');
    if (document.getElementById('consoleNSW').checked) selectedConsoles.push('nsw');
    if (document.getElementById('consolePC').checked) selectedConsoles.push('pc');
    
    // Update UI to show selection
    const selectionDisplay = document.getElementById('consoleSelectionDisplay');
    if (selectionDisplay) {
        if (selectedConsoles.length > 0) {
            selectionDisplay.textContent = `Selected: ${selectedConsoles.join(', ').toUpperCase()}`;
            selectionDisplay.style.color = '#00D4AA';
        } else {
            selectionDisplay.textContent = 'No consoles selected';
            selectionDisplay.style.color = '#FF6B35';
        }
    }
}

// Validate CL number
function validateCLNumber() {
    const clInput = document.getElementById('clNumber');
    const clValue = clInput.value.trim();
    
    if (clValue && !/^\d+$/.test(clValue)) {
        clInput.setCustomValidity('CL number must contain only digits');
        showToast('warning', 'Invalid CL Number', 'CL number must contain only digits');
    } else {
        clInput.setCustomValidity('');
    }
}

// Populate excluded cases
function populateExcludedCases() {
    const config = AppState.config.smokeTests || {};
    const defaultExcluded = [14339496, 14339497, 14339498, 14339499, 14339500, 14339491, 14339492, 14339493, 14339494, 14339495];
    
    const excludedCases = config.excludedCases || defaultExcluded;
    document.getElementById('excludedCases').value = excludedCases.join(', ');
}

function smokePayload() {
    const profile = document.getElementById('smokeProfile').value;
    return {
        profile,
        consoles: ['ps5', 'xb2', 'nsw', 'pc'].filter(console =>
            document.getElementById({ps5:'consolePS5',xb2:'consoleXB2',nsw:'consoleNSW',pc:'consolePC'}[console]).checked),
        clNumber: document.getElementById('clNumber').value.trim(),
        projectId: document.getElementById('smokeProjectId').value.trim(),
        suiteId: document.getElementById('smokeSuiteId').value.trim(),
        excludedCases: profile === 'tech' ? [] : document.getElementById('excludedCases').value.split(',')
            .map(value => value.trim()).filter(Boolean).map(Number),
        testRailConfig: {...(AppState.config.testrail || {})},
        runDate: new Intl.DateTimeFormat('en-CA', {year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
    };
}

async function smokeHelper(payload) {
    const response = await window.electronAPI.runPythonScriptWithData('build_smoke_checks.py', [], payload);
    const parsed = parseTestRailScriptResult(response.output);
    if (!parsed?.success) {
        const error = new Error(parsed?.error || response.error || 'Smoke checks could not be verified.');
        error.partial = Boolean(parsed?.partial);
        error.planId = parsed?.planId;
        error.data = parsed || {};
        throw error;
    }
    return parsed;
}

async function createSmokeTests() {
    await reviewSmokeChecks(true);
}

async function reviewSmokeChecks(requireCL = false) {
    if (smokeRunState.busy) return;
    const payload = smokePayload();
    if (requireCL && !/^\d+$/.test(payload.clNumber)) {
        showToast('warning', 'Enter CL Number', 'Enter a numeric CL number before building a smoke run.');
        return;
    }
    smokeRunState.busy = true;
    try {
        showLoading('Reading smoke suite checks and platform membership…');
        const review = await smokeHelper({...payload, mode:'preview'});
        const modeToModeCount = review.groups?.mode_to_mode?.length || 0;
        let confirmed = false;
        const table = '<div style="max-height:340px;overflow:auto"><table class="ps-table"><thead><tr>' +
            '<th>Case</th><th>Check</th><th>Section</th><th>Platforms</th></tr></thead><tbody>' +
            review.rows.map(row => `<tr><td>C${row.id}</td><td>${smokeEscape(row.title)}</td>` +
                `<td>${smokeEscape(row.section)}</td><td>${smokeEscape(row.platforms.join(', '))}</td></tr>`).join('') +
            '</tbody></table></div>';
        showModal('Review ' + review.profileLabel,
            `<p><strong>${smokeEscape(review.suiteName)}</strong> (Suite ${review.suiteId}).</p>` +
            `<p>${review.caseCount} suite checks, ${review.runCount} runs, ${review.caseAssignments} assignments. ` +
            `${review.viewerExcluded} Automation Viewer checks and ${review.playgoExcluded || 0} PlayGo checks excluded.</p>` +
            (modeToModeCount ? `<p>One shared Mode to Mode run with ${modeToModeCount} checks. Use any supported console and cross-check failures on another console.</p>` : '') +
            (review.stadiums.length ? '<p>DD Play vs CPU and DD Play with Friends must be completed in CLE, LAD, MIL, and TB. The other seven checks run once per platform. Only these four stadiums are allowed. ' +
                'Legacy lighting only.</p>' : '') + table, [
                {text:'Cancel',type:'secondary',onclick:closeModal},
                ...(/^\d+$/.test(payload.clNumber) ? [{text:'Build Smoke Run',type:'primary',onclick:async () => {
                    if (confirmed || smokeRunState.busy) return;
                    if (JSON.stringify(smokePayload()) !== JSON.stringify(payload)) {
                        closeModal();
                        showToast('warning','Preview Again','The smoke configuration changed. Review the checks again.');
                        return;
                    }
                    confirmed = true;
                    closeModal();
                    await executeSmokeChecks({...payload,mode:'create',previewHash:review.previewHash});
                }}] : [])
            ]);
    } catch (error) {
        showToast('error','Smoke Preview Failed',error.message);
    } finally {
        hideLoading();
        smokeRunState.busy = false;
    }
}

async function executeSmokeChecks(payload) {
    if (smokeRunState.busy) return;
    smokeRunState.busy = true;
    const start = Date.now();
    document.getElementById('smokeProgress').style.display = 'block';
    try {
        showLoading('Building and verifying smoke runs…');
        updateSmokeProgress(0,'Creating a fresh smoke plan from the reviewed checks…');
        const result = await smokeHelper(payload);
        renderTestRailResults('smokeTestRailResults', result, payload.testRailConfig.url);
        const elapsed = Math.max(0,(Date.now()-start)/1000);
        const manualSeconds = 480;
        const saved = Math.max(0,manualSeconds-elapsed);
        await window.trackOperation?.(payload.profile === 'tech' ? 'techTestSmokeTests' : 'smokeTests', saved, {
            profile:payload.profile, projectId:Number(payload.projectId), suiteId:Number(payload.suiteId),
            planId:result.planId, clNumber:payload.clNumber, consoles:payload.consoles,
            createdPlanCount:result.createdPlans.length, createdRunCount:result.createdRuns.length,
            caseCount:result.totalCases, caseAssignments:result.caseAssignments,
            automationViewerExcluded:result.viewerExcluded, playgoExcluded:result.playgoExcluded || 0, stadiums:result.stadiums,
            manualEstimateSeconds:manualSeconds, actualSeconds:elapsed, resultUrl:result.url
        }).catch(() => console.warn('Smoke time tracking could not be saved.'));
        updateSmokeProgress(100,`Verified ${result.createdRuns.length} runs in Plan ${result.planId}.`);
        showToast('success','Smoke Runs Created',`${result.createdRuns.length} runs verified for CL ${payload.clNumber}.`);
        showSmokeTestResults(result, payload.testRailConfig.url);
        addLogEntry({timestamp:new Date().toISOString(),level:'INFO',
            message:`Smoke checks completed for CL ${payload.clNumber}`,
            data:{profile:payload.profile,planId:result.planId,runCount:result.createdRuns.length}});
    } catch (error) {
        if (error.partial) renderTestRailResults('smokeTestRailResults', error.data,
            payload.testRailConfig.url, {partial:true});
        const detail = error.partial ? `${error.message} Partial Plan ${error.planId}; review it before retrying.` : error.message;
        updateSmokeProgress(0,detail);
        showToast('error',error.partial ? 'Review Partial Smoke Plan' : 'Smoke Creation Failed',detail);
    } finally {
        hideLoading();
        smokeRunState.busy = false;
    }
}

// Update smoke test progress
function updateSmokeProgress(percentage, message) {
    const progressBar = document.getElementById('smokeProgressBar');
    const progressText = document.getElementById('smokeProgressText');
    const progressLog = document.getElementById('smokeLog');
    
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

// Show smoke test results
function showSmokeTestResults(resultData, serverUrl = AppState.config.testrail?.url) {
    const createdPlans = resultData.createdPlans || [];
    const excludedCount = resultData.excludedCount || 0;
    const totalCases = resultData.totalCases || 0;
    
    let content = '<div class="smoke-results">';
    content += '<h4>🔥 Smoke Test Creation Results</h4>';
    
    if (createdPlans.length > 0) {
        content += '<div class="results-summary">';
        content += `<p><strong>Successfully created ${createdPlans.length} test plan(s)</strong></p>`;
        content += `<p>Total test cases: ${totalCases}</p>`;
        content += `<p>Excluded cases: ${excludedCount}</p>`;
        content += `<p>Automation Viewer checks excluded: ${resultData.viewerExcluded || 0}; PlayGo checks excluded: ${resultData.playgoExcluded || 0}</p>`;
        content += '</div>';
        
        content += '<h5>Created Test Plans:</h5>';
        content += '<div class="created-plans">';
        
        createdPlans.forEach(plan => {
            content += `
                <div class="plan-item">
                    <div class="plan-name">${plan.name}</div>
                    <div class="plan-details">
                        <span>ID: ${plan.id}</span>
                        <span>Cases: ${plan.caseCount}</span>
                        <span>Console: ${plan.console.toUpperCase()}</span>
                    </div>
                </div>
            `;
        });
        
        content += '</div>';
    } else {
        content += '<p>No test plans were created.</p>';
    }
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .smoke-results { font-size: 0.9rem; }
            .results-summary { background: #f8f9fa; padding: 1rem; border-radius: 6px; margin-bottom: 1rem; }
            .created-plans { display: flex; flex-direction: column; gap: 0.5rem; }
            .plan-item { padding: 1rem; border: 1px solid #e9ecef; border-radius: 6px; background: white; }
            .plan-name { font-weight: 600; color: #003087; margin-bottom: 0.5rem; }
            .plan-details { display: flex; gap: 1rem; font-size: 0.8rem; color: #666; }
        </style>
    `;
    
    showModal('Smoke Test Results', content, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
    const links = document.createElement('div');
    links.id = 'smokeModalTestRailResults';
    links.className = 'testrail-results';
    document.getElementById('modalBody').append(links);
    renderTestRailResults(links, resultData, serverUrl);
}

// Preview smoke test configuration
async function previewSmokeTests() {
    await reviewSmokeChecks(false);
}

// Load smoke test template
function loadSmokeTemplate() {
    const templates = [
        {
            name: 'Daily Smoke - All Consoles',
            consoles: ['ps5', 'xb2', 'nsw'],
            description: 'Standard daily smoke test for all consoles'
        },
        {
            name: 'PlayStation Only',
            consoles: ['ps5'],
            description: 'PlayStation 5 smoke test only'
        },
        {
            name: 'Xbox Only',
            consoles: ['xb2'],
            description: 'Xbox Series S/X smoke test only'
        },
        {
            name: 'Nintendo Switch Only',
            consoles: ['nsw'],
            description: 'Nintendo Switch smoke test only'
        },
        {
            name: 'Console Comparison',
            consoles: ['ps5', 'xb2'],
            description: 'Compare PlayStation and Xbox performance'
        }
    ];
    
    let content = '<div class="template-selector">';
    content += '<h4>📋 Select Smoke Test Template</h4>';
    content += '<div class="template-list">';
    
    templates.forEach((template, index) => {
        content += `
            <div class="template-option" onclick="applyTemplate(${index})">
                <div class="template-name">${template.name}</div>
                <div class="template-consoles">
                    ${template.consoles.map(c => `<span class="console-tag">${c.toUpperCase()}</span>`).join('')}
                </div>
                <div class="template-description">${template.description}</div>
            </div>
        `;
    });
    
    content += '</div></div>';
    
    // Add styles and template data
    content += `
        <style>
            .template-selector { font-size: 0.9rem; }
            .template-list { display: flex; flex-direction: column; gap: 1rem; }
            .template-option { padding: 1rem; border: 1px solid #e9ecef; border-radius: 6px; cursor: pointer; transition: all 0.2s; }
            .template-option:hover { border-color: #003087; background: #f8f9fa; }
            .template-name { font-weight: 600; color: #003087; margin-bottom: 0.5rem; }
            .template-consoles { display: flex; gap: 0.25rem; margin-bottom: 0.5rem; }
            .console-tag { background: #e9ecef; padding: 0.125rem 0.25rem; border-radius: 3px; font-size: 0.7rem; }
            .template-description { color: #666; font-size: 0.8rem; }
        </style>
        <script>
            window.smokeTemplates = ${JSON.stringify(templates)};
        </script>
    `;
    
    showModal('Smoke Test Templates', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        }
    ]);
}

// Apply template
function applyTemplate(templateIndex) {
    const templates = window.smokeTemplates;
    if (!templates || !templates[templateIndex]) return;
    
    const template = templates[templateIndex];
    
    // Clear all console selections
    document.getElementById('consolePS5').checked = false;
    document.getElementById('consoleXB2').checked = false;
    document.getElementById('consoleNSW').checked = false;
    document.getElementById('consolePC').checked = false;
    
    // Select template consoles
    template.consoles.forEach(console => {
        if (console === 'ps5') document.getElementById('consolePS5').checked = true;
        if (console === 'xb2') document.getElementById('consoleXB2').checked = true;
        if (console === 'nsw') document.getElementById('consoleNSW').checked = true;
        if (console === 'pc') document.getElementById('consolePC').checked = true;
    });
    
    // Update selection display
    updateConsoleSelection();
    
    closeModal();
    showToast('success', 'Template Applied', `Applied template: ${template.name}`);
}

console.log('Smoke Tests module loaded');

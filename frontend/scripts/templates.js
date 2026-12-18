// Templates JavaScript - Handles template management functionality

// Initialize Templates tab
function initializeTemplatesTab() {
    loadTemplates();
    loadQueryLibrary();
    console.log('Templates tab initialized');
}

// Load templates from app state
function loadTemplates() {
    const templateGrid = document.getElementById('templateGrid');
    if (!templateGrid) return;
    
    const templates = AppState.templates || [];
    
    if (templates.length === 0) {
        templateGrid.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">📋</div>
                <h3>No Templates Yet</h3>
                <p>Create your first template to save time on repetitive configurations.</p>
                <button class="ps-button primary" onclick="createNewTemplate()">Create Template</button>
            </div>
        `;
        return;
    }
    
    let html = '';
    templates.forEach((template, index) => {
        html += `
            <div class="template-card" data-template-id="${index}">
                <div class="template-header">
                    <h4>${template.name}</h4>
                    <div class="template-actions">
                        <button class="ps-button small" onclick="applyTemplate(${index})" data-tooltip="Apply this template">Apply</button>
                        <button class="ps-button small secondary" onclick="editTemplate(${index})" data-tooltip="Edit template">Edit</button>
                        <button class="ps-button small danger" onclick="deleteTemplate(${index})" data-tooltip="Delete template">×</button>
                    </div>
                </div>
                <div class="template-description">${template.description || 'No description'}</div>
                <div class="template-meta">
                    <span class="template-type">${template.type}</span>
                    <span class="template-date">Created: ${new Date(template.created).toLocaleDateString()}</span>
                </div>
            </div>
        `;
    });
    
    templateGrid.innerHTML = html;
}

// Load query library
function loadQueryLibrary() {
    const queryLibrary = document.getElementById('queryLibrary');
    if (!queryLibrary) return;
    
    const queries = AppState.savedQueries || [];
    
    if (queries.length === 0) {
        queryLibrary.innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">🔍</div>
                <h3>No Saved Queries</h3>
                <p>Save JQL queries from the Jira Export tab to reuse them quickly.</p>
                <button class="ps-button primary" onclick="switchTab('jira-export')">Go to Jira Export</button>
            </div>
        `;
        return;
    }
    
    let html = '';
    queries.forEach((query, index) => {
        html += `
            <div class="query-card" data-query-id="${index}">
                <div class="query-header">
                    <h4>${query.name}</h4>
                    <div class="query-actions">
                        <button class="ps-button small" onclick="useQuery(${index})" data-tooltip="Use this query in Jira Export">Use</button>
                        <button class="ps-button small secondary" onclick="editQuery(${index})" data-tooltip="Edit query">Edit</button>
                        <button class="ps-button small danger" onclick="deleteQuery(${index})" data-tooltip="Delete query">×</button>
                    </div>
                </div>
                <div class="query-jql">${query.jql}</div>
                <div class="query-meta">
                    <span class="query-date">Created: ${new Date(query.created).toLocaleDateString()}</span>
                    <span class="query-usage">Used: ${query.usageCount || 0} times</span>
                </div>
            </div>
        `;
    });
    
    queryLibrary.innerHTML = html;
}

// Create new template
function createNewTemplate() {
    const content = `
        <div class="template-form">
            <div class="form-group">
                <label for="templateName">Template Name:</label>
                <input type="text" id="templateName" class="ps-input" placeholder="Enter template name">
            </div>
            <div class="form-group">
                <label for="templateDescription">Description:</label>
                <textarea id="templateDescription" class="ps-textarea" placeholder="Describe what this template does"></textarea>
            </div>
            <div class="form-group">
                <label for="templateType">Template Type:</label>
                <select id="templateType" class="ps-select">
                    <option value="jira-export">Jira Export Configuration</option>
                    <option value="testrail-import">TestRail Import Configuration</option>
                    <option value="fix-list-build">Fix List Build Configuration</option>
                    <option value="complete-workflow">Complete Workflow</option>
                </select>
            </div>
            <div class="form-group">
                <label class="checkbox-label">
                    <input type="checkbox" id="includeCredentials">
                    <span class="checkmark"></span>
                    Include credentials (not recommended for sharing)
                </label>
            </div>
        </div>
    `;
    
    showModal('Create New Template', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Create Template',
            type: 'primary',
            onclick: saveNewTemplate
        }
    ]);
}

// Save new template
function saveNewTemplate() {
    const name = document.getElementById('templateName').value.trim();
    const description = document.getElementById('templateDescription').value.trim();
    const type = document.getElementById('templateType').value;
    const includeCredentials = document.getElementById('includeCredentials').checked;
    
    if (!name) {
        showToast('warning', 'Missing Name', 'Please enter a template name');
        return;
    }
    
    // Create template based on current configuration
    const template = {
        name,
        description,
        type,
        created: new Date().toISOString(),
        config: createTemplateConfig(type, includeCredentials)
    };
    
    // Add to templates array
    if (!AppState.templates) AppState.templates = [];
    AppState.templates.push(template);
    
    // Save to storage
    window.electronAPI.saveConfig('templates', AppState.templates);
    
    // Refresh display
    loadTemplates();
    
    closeModal();
    showToast('success', 'Template Created', `Template "${name}" has been created successfully`);
}

// Create template configuration based on type
function createTemplateConfig(type, includeCredentials) {
    const config = {};
    
    switch (type) {
        case 'jira-export':
            config.jira = {
                baseUrl: AppState.config.jira?.baseUrl || '',
                username: includeCredentials ? (AppState.config.jira?.username || '') : '',
                apiKey: includeCredentials ? (AppState.config.jira?.apiKey || '') : ''
            };
            config.fieldMappings = AppState.config.fieldMappings || {};
            config.exportSettings = {
                path: document.getElementById('exportPath')?.value || '',
                filename: document.getElementById('exportFilename')?.value || ''
            };
            break;
            
        case 'testrail-import':
            config.testrail = {
                url: AppState.config.testrail?.url || '',
                username: includeCredentials ? (AppState.config.testrail?.username || '') : '',
                password: includeCredentials ? (AppState.config.testrail?.password || '') : '',
                projectId: AppState.config.testrail?.projectId || ''
            };
            config.platformMappings = AppState.config.platformMappings || {};
            break;
            
        case 'fix-list-build':
            config.fixListBuild = AppState.config.fixListBuild || {};
            config.ai = {
                provider: AppState.config.ai?.provider || '',
                model: AppState.config.ai?.model || '',
                gatewayUrl: AppState.config.ai?.gatewayUrl || '',
                apiKey: includeCredentials ? (AppState.config.ai?.apiKey || '') : ''
            };
            break;
            
        case 'complete-workflow':
            config = {
                jira: {
                    baseUrl: AppState.config.jira?.baseUrl || '',
                    username: includeCredentials ? (AppState.config.jira?.username || '') : '',
                    apiKey: includeCredentials ? (AppState.config.jira?.apiKey || '') : ''
                },
                testrail: {
                    url: AppState.config.testrail?.url || '',
                    username: includeCredentials ? (AppState.config.testrail?.username || '') : '',
                    password: includeCredentials ? (AppState.config.testrail?.password || '') : '',
                    projectId: AppState.config.testrail?.projectId || ''
                },
                fieldMappings: AppState.config.fieldMappings || {},
                platformMappings: AppState.config.platformMappings || {},
                fixListBuild: AppState.config.fixListBuild || {},
                ai: {
                    provider: AppState.config.ai?.provider || '',
                    model: AppState.config.ai?.model || '',
                    gatewayUrl: AppState.config.ai?.gatewayUrl || '',
                    apiKey: includeCredentials ? (AppState.config.ai?.apiKey || '') : ''
                }
            };
            break;
    }
    
    return config;
}

// Apply template
function applyTemplate(templateIndex) {
    const template = AppState.templates[templateIndex];
    if (!template) return;
    
    const content = `
        <div class="template-apply">
            <h4>Apply Template: ${template.name}</h4>
            <p>${template.description}</p>
            <div class="apply-options">
                <label class="checkbox-label">
                    <input type="checkbox" id="overwriteCredentials" ${template.config.jira?.username ? 'checked' : ''}>
                    <span class="checkmark"></span>
                    Overwrite existing credentials
                </label>
                <label class="checkbox-label">
                    <input type="checkbox" id="overwriteMappings" checked>
                    <span class="checkmark"></span>
                    Overwrite field/platform mappings
                </label>
                <label class="checkbox-label">
                    <input type="checkbox" id="switchToTab" checked>
                    <span class="checkmark"></span>
                    Switch to relevant tab after applying
                </label>
            </div>
        </div>
    `;
    
    showModal('Apply Template', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Apply Template',
            type: 'primary',
            onclick: () => confirmApplyTemplate(templateIndex)
        }
    ]);
}

// Confirm apply template
function confirmApplyTemplate(templateIndex) {
    const template = AppState.templates[templateIndex];
    const overwriteCredentials = document.getElementById('overwriteCredentials').checked;
    const overwriteMappings = document.getElementById('overwriteMappings').checked;
    const switchToTab = document.getElementById('switchToTab').checked;
    
    // Apply template configuration
    if (template.config.jira) {
        if (!AppState.config.jira) AppState.config.jira = {};
        AppState.config.jira.baseUrl = template.config.jira.baseUrl || AppState.config.jira.baseUrl;
        
        if (overwriteCredentials) {
            AppState.config.jira.username = template.config.jira.username || AppState.config.jira.username;
            AppState.config.jira.apiKey = template.config.jira.apiKey || AppState.config.jira.apiKey;
        }
    }
    
    if (template.config.testrail) {
        if (!AppState.config.testrail) AppState.config.testrail = {};
        AppState.config.testrail.url = template.config.testrail.url || AppState.config.testrail.url;
        AppState.config.testrail.projectId = template.config.testrail.projectId || AppState.config.testrail.projectId;
        
        if (overwriteCredentials) {
            AppState.config.testrail.username = template.config.testrail.username || AppState.config.testrail.username;
            AppState.config.testrail.password = template.config.testrail.password || AppState.config.testrail.password;
        }
    }
    
    if (overwriteMappings) {
        if (template.config.fieldMappings) {
            AppState.config.fieldMappings = { ...AppState.config.fieldMappings, ...template.config.fieldMappings };
        }
        if (template.config.platformMappings) {
            AppState.config.platformMappings = { ...AppState.config.platformMappings, ...template.config.platformMappings };
        }
    }
    
    if (template.config.fixListBuild) {
        AppState.config.fixListBuild = { ...AppState.config.fixListBuild, ...template.config.fixListBuild };
    }

    if (template.config.ai) {
        if (!AppState.config.ai) AppState.config.ai = {};
        AppState.config.ai.provider = template.config.ai.provider || AppState.config.ai.provider;
        AppState.config.ai.model = template.config.ai.model || AppState.config.ai.model;
        AppState.config.ai.gatewayUrl = template.config.ai.gatewayUrl || AppState.config.ai.gatewayUrl;

        if (overwriteCredentials) {
            AppState.config.ai.apiKey = template.config.ai.apiKey || AppState.config.ai.apiKey;
        }
    }
    
    // Save configuration
    window.electronAPI.saveConfig('userConfig', AppState.config);
    
    closeModal();
    showToast('success', 'Template Applied', `Template "${template.name}" has been applied successfully`);
    
    // Switch to relevant tab
    if (switchToTab) {
        const tabMap = {
            'jira-export': 'jira-export',
            'testrail-import': 'testrail-import',
            'fix-list-build': 'fix-list-build',
            'complete-workflow': 'jira-export'
        };
        
        const targetTab = tabMap[template.type];
        if (targetTab) {
            switchTab(targetTab);
        }
    }
}

// Edit template
function editTemplate(templateIndex) {
    const template = AppState.templates[templateIndex];
    if (!template) return;
    
    const content = `
        <div class="template-form">
            <div class="form-group">
                <label for="editTemplateName">Template Name:</label>
                <input type="text" id="editTemplateName" class="ps-input" value="${template.name}">
            </div>
            <div class="form-group">
                <label for="editTemplateDescription">Description:</label>
                <textarea id="editTemplateDescription" class="ps-textarea">${template.description || ''}</textarea>
            </div>
            <div class="form-group">
                <label for="editTemplateType">Template Type:</label>
                <select id="editTemplateType" class="ps-select">
                    <option value="jira-export" ${template.type === 'jira-export' ? 'selected' : ''}>Jira Export Configuration</option>
                    <option value="testrail-import" ${template.type === 'testrail-import' ? 'selected' : ''}>TestRail Import Configuration</option>
                    <option value="fix-list-build" ${template.type === 'fix-list-build' ? 'selected' : ''}>Fix List Build Configuration</option>
                    <option value="complete-workflow" ${template.type === 'complete-workflow' ? 'selected' : ''}>Complete Workflow</option>
                </select>
            </div>
        </div>
    `;
    
    showModal('Edit Template', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Save Changes',
            type: 'primary',
            onclick: () => saveTemplateChanges(templateIndex)
        }
    ]);
}

// Save template changes
function saveTemplateChanges(templateIndex) {
    const name = document.getElementById('editTemplateName').value.trim();
    const description = document.getElementById('editTemplateDescription').value.trim();
    const type = document.getElementById('editTemplateType').value;
    
    if (!name) {
        showToast('warning', 'Missing Name', 'Please enter a template name');
        return;
    }
    
    // Update template
    AppState.templates[templateIndex].name = name;
    AppState.templates[templateIndex].description = description;
    AppState.templates[templateIndex].type = type;
    AppState.templates[templateIndex].modified = new Date().toISOString();
    
    // Save to storage
    window.electronAPI.saveConfig('templates', AppState.templates);
    
    // Refresh display
    loadTemplates();
    
    closeModal();
    showToast('success', 'Template Updated', `Template "${name}" has been updated successfully`);
}

// Delete template
function deleteTemplate(templateIndex) {
    const template = AppState.templates[templateIndex];
    if (!template) return;
    
    const content = `
        <div class="delete-confirmation">
            <p>Are you sure you want to delete the template "<strong>${template.name}</strong>"?</p>
            <p class="warning-text">This action cannot be undone.</p>
        </div>
    `;
    
    showModal('Delete Template', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Delete Template',
            type: 'danger',
            onclick: () => confirmDeleteTemplate(templateIndex)
        }
    ]);
}

// Confirm delete template
function confirmDeleteTemplate(templateIndex) {
    const template = AppState.templates[templateIndex];
    const templateName = template.name;
    
    // Remove from array
    AppState.templates.splice(templateIndex, 1);
    
    // Save to storage
    window.electronAPI.saveConfig('templates', AppState.templates);
    
    // Refresh display
    loadTemplates();
    
    closeModal();
    showToast('success', 'Template Deleted', `Template "${templateName}" has been deleted`);
}

// Import template
function importTemplate() {
    const content = `
        <div class="import-template">
            <h4>Import Template</h4>
            <p>Select a template file to import (.json format)</p>
            <div class="file-input-group">
                <input type="file" id="templateFileInput" accept=".json" style="display: none;">
                <button class="ps-button secondary" onclick="document.getElementById('templateFileInput').click()">
                    Select Template File
                </button>
                <div id="selectedTemplateFile" class="selected-file-info" style="display: none;">
                    <span class="file-name"></span>
                    <button class="ps-button small danger" onclick="clearTemplateFile()">×</button>
                </div>
            </div>
        </div>
    `;
    
    showModal('Import Template', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Import Template',
            type: 'primary',
            onclick: processTemplateImport
        }
    ]);
    
    // Set up file input handler
    document.getElementById('templateFileInput').addEventListener('change', handleTemplateFileSelection);
}

// Handle template file selection
function handleTemplateFileSelection(event) {
    const file = event.target.files[0];
    if (!file) return;
    
    const selectedFileDiv = document.getElementById('selectedTemplateFile');
    const fileNameSpan = selectedFileDiv.querySelector('.file-name');
    
    fileNameSpan.textContent = file.name;
    selectedFileDiv.style.display = 'block';
}

// Clear template file
function clearTemplateFile() {
    document.getElementById('templateFileInput').value = '';
    document.getElementById('selectedTemplateFile').style.display = 'none';
}

// Process template import
async function processTemplateImport() {
    const fileInput = document.getElementById('templateFileInput');
    const file = fileInput.files[0];
    
    if (!file) {
        showToast('warning', 'No File Selected', 'Please select a template file to import');
        return;
    }
    
    try {
        const fileContent = await readFileAsText(file);
        const templateData = JSON.parse(fileContent);
        
        // Validate template structure
        if (!templateData.name || !templateData.type || !templateData.config) {
            throw new Error('Invalid template format');
        }
        
        // Add imported template
        templateData.imported = new Date().toISOString();
        if (!AppState.templates) AppState.templates = [];
        AppState.templates.push(templateData);
        
        // Save to storage
        await window.electronAPI.saveConfig('templates', AppState.templates);
        
        // Refresh display
        loadTemplates();
        
        closeModal();
        showToast('success', 'Template Imported', `Template "${templateData.name}" has been imported successfully`);
        
    } catch (error) {
        console.error('Failed to import template:', error);
        showToast('error', 'Import Failed', 'Failed to import template file. Please check the file format.');
    }
}

// Export template
function exportTemplate(templateIndex) {
    const template = AppState.templates[templateIndex];
    if (!template) return;
    
    // Create downloadable file
    const dataStr = JSON.stringify(template, null, 2);
    const dataBlob = new Blob([dataStr], { type: 'application/json' });
    
    // Create download link
    const link = document.createElement('a');
    link.href = URL.createObjectURL(dataBlob);
    link.download = `${template.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_template.json`;
    
    // Trigger download
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    
    showToast('success', 'Template Exported', `Template "${template.name}" has been exported`);
}

// Use query in Jira Export
function useQuery(queryIndex) {
    const query = AppState.savedQueries[queryIndex];
    if (!query) return;
    
    // Update usage count
    if (!query.usageCount) query.usageCount = 0;
    query.usageCount++;
    query.lastUsed = new Date().toISOString();
    
    // Save updated queries
    window.electronAPI.saveConfig('savedQueries', AppState.savedQueries);
    
    // Switch to Jira Export tab and populate query
    switchTab('jira-export');
    
    // Wait for tab to load, then populate
    setTimeout(() => {
        const jqlTextarea = document.getElementById('jqlQuery');
        if (jqlTextarea) {
            jqlTextarea.value = query.jql;
        }
        
        showToast('success', 'Query Applied', `Query "${query.name}" has been applied to Jira Export`);
    }, 100);
}

// Edit query
function editQuery(queryIndex) {
    const query = AppState.savedQueries[queryIndex];
    if (!query) return;
    
    const content = `
        <div class="query-form">
            <div class="form-group">
                <label for="editQueryName">Query Name:</label>
                <input type="text" id="editQueryName" class="ps-input" value="${query.name}">
            </div>
            <div class="form-group">
                <label for="editQueryJQL">JQL Query:</label>
                <textarea id="editQueryJQL" class="ps-textarea" rows="4">${query.jql}</textarea>
            </div>
            <div class="form-group">
                <label for="editQueryDescription">Description:</label>
                <textarea id="editQueryDescription" class="ps-textarea" rows="2">${query.description || ''}</textarea>
            </div>
        </div>
    `;
    
    showModal('Edit Query', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Save Changes',
            type: 'primary',
            onclick: () => saveQueryChanges(queryIndex)
        }
    ]);
}

// Save query changes
async function saveQueryChanges(queryIndex) {
    const name = document.getElementById('editQueryName').value.trim();
    const jql = document.getElementById('editQueryJQL').value.trim();
    const description = document.getElementById('editQueryDescription').value.trim();
    
    if (!name || !jql) {
        showToast('warning', 'Missing Information', 'Please enter both name and JQL query');
        return;
    }
    
    const previousQueries = [...normalizeTemplateSavedQueries()];

    // Update query
    AppState.savedQueries[queryIndex].name = name;
    AppState.savedQueries[queryIndex].jql = jql;
    AppState.savedQueries[queryIndex].description = description;
    AppState.savedQueries[queryIndex].modified = new Date().toISOString();

    try {
        await persistTemplateSavedQueries();
        refreshTemplateSavedQueryViews();
        closeModal();
        showToast('success', 'Query Updated', `Query "${name}" has been updated successfully`);
    } catch (error) {
        AppState.savedQueries = previousQueries;
        console.error('Failed to save JQL query changes:', error);
        showToast('error', 'Save Failed', error.message || 'Failed to save JQL query changes');
    }
}

// Delete query
function deleteQuery(queryIndex) {
    const query = AppState.savedQueries[queryIndex];
    if (!query) return;
    
    const content = `
        <div class="delete-confirmation">
            <p>Are you sure you want to delete the query "<strong>${query.name}</strong>"?</p>
            <p class="warning-text">This action cannot be undone.</p>
        </div>
    `;
    
    showModal('Delete Query', content, [
        {
            text: 'Cancel',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Delete Query',
            type: 'danger',
            onclick: () => confirmDeleteQuery(queryIndex)
        }
    ]);
}

// Confirm delete query
async function confirmDeleteQuery(queryIndex) {
    const query = AppState.savedQueries[queryIndex];
    const queryName = query.name;
    const previousQueries = [...normalizeTemplateSavedQueries()];
    
    // Remove from array
    AppState.savedQueries.splice(queryIndex, 1);

    try {
        await persistTemplateSavedQueries();
        refreshTemplateSavedQueryViews();
        closeModal();
        showToast('success', 'Query Deleted', `Query "${queryName}" has been deleted`);
    } catch (error) {
        AppState.savedQueries = previousQueries;
        console.error('Failed to delete JQL query:', error);
        showToast('error', 'Delete Failed', error.message || 'Failed to delete JQL query');
    }
}

// Create new query
function createNewQuery() {
    const content = `
        <div class="query-form">
            <div class="form-group">
                <label for="newQueryName">Query Name:</label>
                <input type="text" id="newQueryName" class="ps-input" placeholder="Enter query name">
            </div>
            <div class="form-group">
                <label for="newQueryJQL">JQL Query:</label>
                <textarea id="newQueryJQL" class="ps-textarea" rows="4" placeholder="Enter JQL query"></textarea>
            </div>
            <div class="form-group">
                <label for="newQueryDescription">Description:</label>
                <textarea id="newQueryDescription" class="ps-textarea" rows="2" placeholder="Describe what this query does"></textarea>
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
            text: 'Create Query',
            type: 'primary',
            onclick: saveTemplateNewQuery
        }
    ]);
}

function normalizeTemplateSavedQueries() {
    if (!Array.isArray(AppState.savedQueries)) {
        AppState.savedQueries = [];
    }
    return AppState.savedQueries;
}

async function persistTemplateSavedQueries() {
    normalizeTemplateSavedQueries();
    const saved = await window.electronAPI.saveConfig('savedQueries', AppState.savedQueries);
    if (!saved) {
        throw new Error('The saved queries file could not be written.');
    }
}

function refreshTemplateSavedQueryViews() {
    loadQueryLibrary();
    if (typeof updateSavedQueriesDisplay === 'function') {
        updateSavedQueriesDisplay();
    }
}

// Save new query
async function saveTemplateNewQuery() {
    const name = document.getElementById('newQueryName').value.trim();
    const jql = document.getElementById('newQueryJQL').value.trim();
    const description = document.getElementById('newQueryDescription').value.trim();
    
    if (!name || !jql) {
        showToast('warning', 'Missing Information', 'Please enter both name and JQL query');
        return;
    }
    
    // Create new query
    const query = {
        name,
        jql,
        description,
        created: new Date().toISOString(),
        usageCount: 0
    };
    
    const previousQueries = [...normalizeTemplateSavedQueries()];
    AppState.savedQueries.push(query);

    try {
        await persistTemplateSavedQueries();
        refreshTemplateSavedQueryViews();
        closeModal();
        showToast('success', 'Query Created', `Query "${name}" has been created successfully`);
    } catch (error) {
        AppState.savedQueries = previousQueries;
        console.error('Failed to save JQL query:', error);
        showToast('error', 'Save Failed', error.message || 'Failed to save JQL query');
    }
}

// Read file as text (utility function)
function readFileAsText(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result);
        reader.onerror = (e) => reject(e);
        reader.readAsText(file);
    });
}

console.log('Templates module loaded');

// Suite Manager JavaScript - Handles suite number management and organization

// Initialize suite manager
function initializeSuiteManager() {
    loadSuiteData();
    setupSuiteManagerEvents();
    console.log('Suite Manager initialized');
}

// Load suite data from storage
async function loadSuiteData() {
    try {
        const data = await window.electronAPI.getConfig('suiteManager');
        if (data) {
            AppState.suiteManager = { ...AppState.suiteManager, ...data };
            updateSuiteDisplays();
        }
    } catch (error) {
        console.error('Failed to load suite data:', error);
    }
}

// Save suite data to storage
async function saveSuiteData() {
    try {
        await window.electronAPI.saveConfig('suiteManager', AppState.suiteManager);
    } catch (error) {
        console.error('Failed to save suite data:', error);
    }
}

// Set up suite manager events
function setupSuiteManagerEvents() {
    // Listen for suite-related events
    document.addEventListener('suite-added', handleSuiteAdded);
    document.addEventListener('suite-updated', handleSuiteUpdated);
    document.addEventListener('suite-deleted', handleSuiteDeleted);
}

// Handle suite added event
function handleSuiteAdded(event) {
    const { suite } = event.detail;
    updateSuiteDisplays();
    showToast('success', 'Suite Added', `Added suite ${suite.number} (${suite.name})`);
}

// Handle suite updated event
function handleSuiteUpdated(event) {
    const { suite } = event.detail;
    updateSuiteDisplays();
    showToast('info', 'Suite Updated', `Updated suite ${suite.number}`);
}

// Handle suite deleted event
function handleSuiteDeleted(event) {
    const { suiteId } = event.detail;
    updateSuiteDisplays();
    showToast('warning', 'Suite Deleted', 'Suite has been removed');
}

// Add a new suite
function addSuite(number, name, description = '', category = 'General', projectId = '', tags = []) {
    if (!AppState.suiteManager.suites) {
        AppState.suiteManager.suites = {};
    }
    
    const suiteId = generateSuiteId();
    const suite = {
        id: suiteId,
        number: number.toString(),
        name: name.trim(),
        description: description.trim(),
        category: category,
        projectId: projectId.toString(),
        tags: Array.isArray(tags) ? tags : [],
        created: new Date().toISOString(),
        lastUsed: null,
        usageCount: 0,
        favorite: false
    };
    
    AppState.suiteManager.suites[suiteId] = suite;
    saveSuiteData();
    
    // Dispatch event
    document.dispatchEvent(new CustomEvent('suite-added', {
        detail: { suite }
    }));
    
    return suite;
}

// Update an existing suite
function updateSuite(suiteId, updates) {
    if (!AppState.suiteManager.suites || !AppState.suiteManager.suites[suiteId]) {
        throw new Error('Suite not found');
    }
    
    const suite = AppState.suiteManager.suites[suiteId];
    
    // Update allowed fields
    const allowedFields = ['name', 'description', 'category', 'projectId', 'tags', 'favorite'];
    allowedFields.forEach(field => {
        if (updates.hasOwnProperty(field)) {
            suite[field] = updates[field];
        }
    });
    
    suite.modified = new Date().toISOString();
    
    saveSuiteData();
    
    // Dispatch event
    document.dispatchEvent(new CustomEvent('suite-updated', {
        detail: { suite }
    }));
    
    return suite;
}

// Delete a suite
function deleteSuite(suiteId) {
    if (!AppState.suiteManager.suites || !AppState.suiteManager.suites[suiteId]) {
        throw new Error('Suite not found');
    }
    
    delete AppState.suiteManager.suites[suiteId];
    saveSuiteData();
    
    // Dispatch event
    document.dispatchEvent(new CustomEvent('suite-deleted', {
        detail: { suiteId }
    }));
}

// Get suite by ID
function getSuite(suiteId) {
    if (!AppState.suiteManager.suites) {
        return null;
    }
    
    return AppState.suiteManager.suites[suiteId] || null;
}

// Get suite by number
function getSuiteByNumber(number) {
    if (!AppState.suiteManager.suites) {
        return null;
    }
    
    return Object.values(AppState.suiteManager.suites).find(suite => suite.number === number.toString()) || null;
}

// Search suites
function searchSuites(query, filters = {}) {
    if (!AppState.suiteManager.suites) {
        return [];
    }
    
    const suites = Object.values(AppState.suiteManager.suites);
    const lowerQuery = query.toLowerCase();
    
    let results = suites.filter(suite => {
        // Text search
        const matchesQuery = !query || 
            suite.number.toLowerCase().includes(lowerQuery) ||
            suite.name.toLowerCase().includes(lowerQuery) ||
            suite.description.toLowerCase().includes(lowerQuery) ||
            suite.tags.some(tag => tag.toLowerCase().includes(lowerQuery));
        
        // Category filter
        const matchesCategory = !filters.category || suite.category === filters.category;
        
        // Project filter
        const matchesProject = !filters.projectId || suite.projectId === filters.projectId;
        
        // Favorite filter
        const matchesFavorite = !filters.favoritesOnly || suite.favorite;
        
        return matchesQuery && matchesCategory && matchesProject && matchesFavorite;
    });
    
    // Sort results
    if (filters.sortBy) {
        results.sort((a, b) => {
            switch (filters.sortBy) {
                case 'name':
                    return a.name.localeCompare(b.name);
                case 'number':
                    return parseInt(a.number) - parseInt(b.number);
                case 'created':
                    return new Date(b.created) - new Date(a.created);
                case 'lastUsed':
                    if (!a.lastUsed && !b.lastUsed) return 0;
                    if (!a.lastUsed) return 1;
                    if (!b.lastUsed) return -1;
                    return new Date(b.lastUsed) - new Date(a.lastUsed);
                case 'usage':
                    return b.usageCount - a.usageCount;
                default:
                    return 0;
            }
        });
    }
    
    return results;
}

// Mark suite as used
function markSuiteAsUsed(suiteId) {
    const suite = getSuite(suiteId);
    if (suite) {
        suite.lastUsed = new Date().toISOString();
        suite.usageCount = (suite.usageCount || 0) + 1;
        saveSuiteData();
    }
}

// Toggle suite favorite status
function toggleSuiteFavorite(suiteId) {
    const suite = getSuite(suiteId);
    if (suite) {
        suite.favorite = !suite.favorite;
        saveSuiteData();
        updateSuiteDisplays();
        
        const status = suite.favorite ? 'added to' : 'removed from';
        showToast('info', 'Favorites Updated', `Suite ${suite.number} ${status} favorites`);
    }
}

// Get suite categories
function getSuiteCategories() {
    if (!AppState.suiteManager.suites) {
        return [];
    }
    
    const categories = new Set();
    Object.values(AppState.suiteManager.suites).forEach(suite => {
        if (suite.category) {
            categories.add(suite.category);
        }
    });
    
    return Array.from(categories).sort();
}

// Get suite tags
function getSuiteTags() {
    if (!AppState.suiteManager.suites) {
        return [];
    }
    
    const tags = new Set();
    Object.values(AppState.suiteManager.suites).forEach(suite => {
        if (suite.tags) {
            suite.tags.forEach(tag => tags.add(tag));
        }
    });
    
    return Array.from(tags).sort();
}

// Generate unique suite ID
function generateSuiteId() {
    return 'suite_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

// Update suite displays throughout the app
function updateSuiteDisplays() {
    updateSuiteDropdowns();
    updateSuiteManager();
    updateRecentSuites();
    updateFavoriteSuites();
}

// Update suite dropdowns
function updateSuiteDropdowns() {
    const dropdowns = document.querySelectorAll('.suite-dropdown, .suite-select');
    
    dropdowns.forEach(dropdown => {
        const currentValue = dropdown.value;
        const placeholder = dropdown.getAttribute('data-placeholder') || 'Select Suite';
        
        // Clear existing options
        dropdown.innerHTML = `<option value="">${placeholder}</option>`;
        
        // Add suite options
        const suites = searchSuites('', { sortBy: 'name' });
        suites.forEach(suite => {
            const option = document.createElement('option');
            option.value = suite.number;
            option.textContent = `${suite.number} - ${suite.name}`;
            option.setAttribute('data-suite-id', suite.id);
            dropdown.appendChild(option);
        });
        
        // Restore previous value if it still exists
        if (currentValue) {
            dropdown.value = currentValue;
        }
    });
}

// Update suite manager display
function updateSuiteManager() {
    const container = document.getElementById('suiteManagerContainer');
    if (!container) return;
    
    const suites = searchSuites('', { sortBy: 'name' });
    
    if (suites.length === 0) {
        container.innerHTML = `
            <div class="no-suites-message">
                <h4>📋 No Suites Saved</h4>
                <p>Add your first suite to get started with organized suite management.</p>
                <button class="ps-button primary" onclick="showAddSuiteModal()">
                    <span class="button-icon">➕</span>
                    Add Suite
                </button>
            </div>
        `;
        return;
    }
    
    let html = `
        <div class="suite-manager-header">
            <h4>📋 Suite Manager</h4>
            <div class="suite-manager-actions">
                <button class="ps-button primary small" onclick="showAddSuiteModal()">
                    <span class="button-icon">➕</span>
                    Add Suite
                </button>
                <button class="ps-button secondary small" onclick="exportSuites()">
                    <span class="button-icon">📤</span>
                    Export
                </button>
                <button class="ps-button secondary small" onclick="importSuites()">
                    <span class="button-icon">📥</span>
                    Import
                </button>
            </div>
        </div>
        <div class="suite-list">
    `;
    
    suites.forEach(suite => {
        const lastUsed = suite.lastUsed ? new Date(suite.lastUsed).toLocaleDateString() : 'Never';
        const favoriteIcon = suite.favorite ? '⭐' : '☆';
        
        html += `
            <div class="suite-item" data-suite-id="${suite.id}">
                <div class="suite-header">
                    <div class="suite-number">${suite.number}</div>
                    <div class="suite-name">${suite.name}</div>
                    <div class="suite-actions">
                        <button class="suite-action-btn" onclick="toggleSuiteFavorite('${suite.id}')" 
                                title="${suite.favorite ? 'Remove from favorites' : 'Add to favorites'}">
                            ${favoriteIcon}
                        </button>
                        <button class="suite-action-btn" onclick="copySuiteNumber('${suite.number}')" 
                                title="Copy suite number">
                            📋
                        </button>
                        <button class="suite-action-btn" onclick="editSuite('${suite.id}')" 
                                title="Edit suite">
                            ✏️
                        </button>
                        <button class="suite-action-btn danger" onclick="deleteSuiteConfirm('${suite.id}')" 
                                title="Delete suite">
                            🗑️
                        </button>
                    </div>
                </div>
                <div class="suite-details">
                    <div class="suite-description">${suite.description || 'No description'}</div>
                    <div class="suite-meta">
                        <span class="suite-category">${suite.category}</span>
                        ${suite.projectId ? `<span class="suite-project">Project: ${suite.projectId}</span>` : ''}
                        <span class="suite-usage">Used ${suite.usageCount || 0} times</span>
                        <span class="suite-last-used">Last used: ${lastUsed}</span>
                    </div>
                    ${suite.tags.length > 0 ? `
                        <div class="suite-tags">
                            ${suite.tags.map(tag => `<span class="suite-tag">${tag}</span>`).join('')}
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    });
    
    html += '</div>';
    container.innerHTML = html;
}

// Update recent suites display
function updateRecentSuites() {
    const container = document.getElementById('recentSuites');
    if (!container) return;
    
    const recentSuites = searchSuites('', { sortBy: 'lastUsed' }).slice(0, 5);
    
    if (recentSuites.length === 0) {
        container.innerHTML = '<p class="no-recent">No recently used suites</p>';
        return;
    }
    
    let html = '<div class="recent-suites-list">';
    recentSuites.forEach(suite => {
        html += `
            <div class="recent-suite-item" onclick="useSuite('${suite.id}')">
                <div class="recent-suite-number">${suite.number}</div>
                <div class="recent-suite-name">${suite.name}</div>
                <div class="recent-suite-time">${formatRelativeTime(suite.lastUsed)}</div>
            </div>
        `;
    });
    html += '</div>';
    
    container.innerHTML = html;
}

// Update favorite suites display
function updateFavoriteSuites() {
    const container = document.getElementById('favoriteSuites');
    if (!container) return;
    
    const favoriteSuites = searchSuites('', { favoritesOnly: true, sortBy: 'name' });
    
    if (favoriteSuites.length === 0) {
        container.innerHTML = '<p class="no-favorites">No favorite suites</p>';
        return;
    }
    
    let html = '<div class="favorite-suites-list">';
    favoriteSuites.forEach(suite => {
        html += `
            <div class="favorite-suite-item" onclick="useSuite('${suite.id}')">
                <div class="favorite-suite-number">${suite.number}</div>
                <div class="favorite-suite-name">${suite.name}</div>
                <div class="favorite-suite-category">${suite.category}</div>
            </div>
        `;
    });
    html += '</div>';
    
    container.innerHTML = html;
}

// Show add suite modal
function showAddSuiteModal() {
    const categories = getSuiteCategories();
    const categoryOptions = categories.map(cat => `<option value="${cat}">${cat}</option>`).join('');
    
    const content = `
        <div class="add-suite-form">
            <h4>➕ Add New Suite</h4>
            <form id="addSuiteForm">
                <div class="form-group">
                    <label for="suiteNumber">Suite Number *</label>
                    <input type="text" id="suiteNumber" required placeholder="e.g., 1233445">
                </div>
                
                <div class="form-group">
                    <label for="suiteName">Suite Name *</label>
                    <input type="text" id="suiteName" required placeholder="e.g., MLB27smokes">
                </div>
                
                <div class="form-group">
                    <label for="suiteDescription">Description</label>
                    <textarea id="suiteDescription" placeholder="Brief description of what this suite tests"></textarea>
                </div>
                
                <div class="form-row">
                    <div class="form-group">
                        <label for="suiteCategory">Category</label>
                        <select id="suiteCategory">
                            <option value="General">General</option>
                            <option value="Smoke Tests">Smoke Tests</option>
                            <option value="Regression">Regression</option>
                            <option value="Performance">Performance</option>
                            <option value="Integration">Integration</option>
                            <option value="API">API</option>
                            <option value="UI">UI</option>
                            ${categoryOptions}
                        </select>
                    </div>
                    
                    <div class="form-group">
                        <label for="suiteProjectId">Project ID</label>
                        <input type="text" id="suiteProjectId" placeholder="e.g., 250">
                    </div>
                </div>
                
                <div class="form-group">
                    <label for="suiteTags">Tags (comma-separated)</label>
                    <input type="text" id="suiteTags" placeholder="e.g., smoke, daily, critical">
                </div>
                
                <div class="form-actions">
                    <button type="button" class="ps-button secondary" onclick="closeModal()">Cancel</button>
                    <button type="submit" class="ps-button primary">Add Suite</button>
                </div>
            </form>
        </div>
    `;
    
    showModal('Add Suite', content);
    
    // Handle form submission
    document.getElementById('addSuiteForm').addEventListener('submit', (e) => {
        e.preventDefault();
        
        const number = document.getElementById('suiteNumber').value.trim();
        const name = document.getElementById('suiteName').value.trim();
        const description = document.getElementById('suiteDescription').value.trim();
        const category = document.getElementById('suiteCategory').value;
        const projectId = document.getElementById('suiteProjectId').value.trim();
        const tagsInput = document.getElementById('suiteTags').value.trim();
        const tags = tagsInput ? tagsInput.split(',').map(tag => tag.trim()).filter(tag => tag) : [];
        
        // Validate
        if (!number || !name) {
            showToast('error', 'Validation Error', 'Suite number and name are required');
            return;
        }
        
        // Check for duplicate suite number
        if (getSuiteByNumber(number)) {
            showToast('error', 'Duplicate Suite', 'A suite with this number already exists');
            return;
        }
        
        try {
            addSuite(number, name, description, category, projectId, tags);
            closeModal();
            showToast('success', 'Suite Added', `Suite ${number} (${name}) has been added`);
        } catch (error) {
            showToast('error', 'Add Failed', error.message);
        }
    });
}

// Edit suite
function editSuite(suiteId) {
    const suite = getSuite(suiteId);
    if (!suite) {
        showToast('error', 'Suite Not Found', 'The selected suite could not be found');
        return;
    }
    
    const categories = getSuiteCategories();
    const categoryOptions = categories.map(cat => 
        `<option value="${cat}" ${cat === suite.category ? 'selected' : ''}>${cat}</option>`
    ).join('');
    
    const content = `
        <div class="edit-suite-form">
            <h4>✏️ Edit Suite</h4>
            <form id="editSuiteForm">
                <div class="form-group">
                    <label for="editSuiteNumber">Suite Number</label>
                    <input type="text" id="editSuiteNumber" value="${suite.number}" readonly>
                    <small>Suite number cannot be changed</small>
                </div>
                
                <div class="form-group">
                    <label for="editSuiteName">Suite Name *</label>
                    <input type="text" id="editSuiteName" required value="${suite.name}">
                </div>
                
                <div class="form-group">
                    <label for="editSuiteDescription">Description</label>
                    <textarea id="editSuiteDescription">${suite.description}</textarea>
                </div>
                
                <div class="form-row">
                    <div class="form-group">
                        <label for="editSuiteCategory">Category</label>
                        <select id="editSuiteCategory">
                            <option value="General" ${suite.category === 'General' ? 'selected' : ''}>General</option>
                            <option value="Smoke Tests" ${suite.category === 'Smoke Tests' ? 'selected' : ''}>Smoke Tests</option>
                            <option value="Regression" ${suite.category === 'Regression' ? 'selected' : ''}>Regression</option>
                            <option value="Performance" ${suite.category === 'Performance' ? 'selected' : ''}>Performance</option>
                            <option value="Integration" ${suite.category === 'Integration' ? 'selected' : ''}>Integration</option>
                            <option value="API" ${suite.category === 'API' ? 'selected' : ''}>API</option>
                            <option value="UI" ${suite.category === 'UI' ? 'selected' : ''}>UI</option>
                            ${categoryOptions}
                        </select>
                    </div>
                    
                    <div class="form-group">
                        <label for="editSuiteProjectId">Project ID</label>
                        <input type="text" id="editSuiteProjectId" value="${suite.projectId}">
                    </div>
                </div>
                
                <div class="form-group">
                    <label for="editSuiteTags">Tags (comma-separated)</label>
                    <input type="text" id="editSuiteTags" value="${suite.tags.join(', ')}">
                </div>
                
                <div class="form-group">
                    <label>
                        <input type="checkbox" id="editSuiteFavorite" ${suite.favorite ? 'checked' : ''}>
                        Mark as favorite
                    </label>
                </div>
                
                <div class="form-actions">
                    <button type="button" class="ps-button secondary" onclick="closeModal()">Cancel</button>
                    <button type="submit" class="ps-button primary">Update Suite</button>
                </div>
            </form>
        </div>
    `;
    
    showModal('Edit Suite', content);
    
    // Handle form submission
    document.getElementById('editSuiteForm').addEventListener('submit', (e) => {
        e.preventDefault();
        
        const name = document.getElementById('editSuiteName').value.trim();
        const description = document.getElementById('editSuiteDescription').value.trim();
        const category = document.getElementById('editSuiteCategory').value;
        const projectId = document.getElementById('editSuiteProjectId').value.trim();
        const tagsInput = document.getElementById('editSuiteTags').value.trim();
        const tags = tagsInput ? tagsInput.split(',').map(tag => tag.trim()).filter(tag => tag) : [];
        const favorite = document.getElementById('editSuiteFavorite').checked;
        
        if (!name) {
            showToast('error', 'Validation Error', 'Suite name is required');
            return;
        }
        
        try {
            updateSuite(suiteId, {
                name,
                description,
                category,
                projectId,
                tags,
                favorite
            });
            closeModal();
            showToast('success', 'Suite Updated', `Suite ${suite.number} has been updated`);
        } catch (error) {
            showToast('error', 'Update Failed', error.message);
        }
    });
}

// Delete suite with confirmation
function deleteSuiteConfirm(suiteId) {
    const suite = getSuite(suiteId);
    if (!suite) return;
    
    const confirmed = confirm(`Are you sure you want to delete suite ${suite.number} (${suite.name})?\n\nThis action cannot be undone.`);
    
    if (confirmed) {
        try {
            deleteSuite(suiteId);
            showToast('success', 'Suite Deleted', `Suite ${suite.number} has been deleted`);
        } catch (error) {
            showToast('error', 'Delete Failed', error.message);
        }
    }
}

// Copy suite number to clipboard
function copySuiteNumber(number) {
    navigator.clipboard.writeText(number).then(() => {
        showToast('success', 'Copied', `Suite number ${number} copied to clipboard`);
    }).catch(() => {
        // Fallback for older browsers
        const textArea = document.createElement('textarea');
        textArea.value = number;
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        showToast('success', 'Copied', `Suite number ${number} copied to clipboard`);
    });
}

// Use suite (mark as used and populate fields)
function useSuite(suiteId) {
    const suite = getSuite(suiteId);
    if (!suite) return;
    
    markSuiteAsUsed(suiteId);
    
    // Populate suite fields in current tab
    const suiteInputs = document.querySelectorAll('input[data-suite-field], select[data-suite-field]');
    suiteInputs.forEach(input => {
        const field = input.getAttribute('data-suite-field');
        if (field === 'number' || field === 'suiteId') {
            input.value = suite.number;
        } else if (field === 'projectId') {
            input.value = suite.projectId;
        }
        
        // Trigger change event
        input.dispatchEvent(new Event('change'));
    });
    
    showToast('info', 'Suite Applied', `Applied suite ${suite.number} (${suite.name})`);
}

// Export suites
function exportSuites() {
    const suites = Object.values(AppState.suiteManager.suites || {});
    
    if (suites.length === 0) {
        showToast('warning', 'No Suites', 'No suites to export');
        return;
    }
    
    const exportData = {
        suites: suites,
        exportDate: new Date().toISOString(),
        version: '1.0.2'
    };
    
    const dataStr = JSON.stringify(exportData, null, 2);
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = `suite-manager-export-${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    showToast('success', 'Export Complete', `Exported ${suites.length} suites`);
}

// Import suites
function importSuites() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    
    input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = JSON.parse(e.target.result);
                
                if (!data.suites || !Array.isArray(data.suites)) {
                    throw new Error('Invalid suite export file format');
                }
                
                let imported = 0;
                let skipped = 0;
                
                data.suites.forEach(suite => {
                    // Check if suite number already exists
                    if (getSuiteByNumber(suite.number)) {
                        skipped++;
                        return;
                    }
                    
                    // Import the suite
                    addSuite(
                        suite.number,
                        suite.name,
                        suite.description || '',
                        suite.category || 'General',
                        suite.projectId || '',
                        suite.tags || []
                    );
                    imported++;
                });
                
                showToast('success', 'Import Complete', 
                    `Imported ${imported} suites${skipped > 0 ? `, skipped ${skipped} duplicates` : ''}`);
                
            } catch (error) {
                showToast('error', 'Import Failed', 'Invalid file format or corrupted data');
                console.error('Suite import error:', error);
            }
        };
        
        reader.readAsText(file);
    };
    
    input.click();
}

// Format relative time
function formatRelativeTime(dateString) {
    if (!dateString) return 'Never';
    
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    
    return date.toLocaleDateString();
}

// Initialize suite manager state
if (!AppState.suiteManager) {
    AppState.suiteManager = {
        suites: {},
        categories: ['General', 'Smoke Tests', 'Regression', 'Performance', 'Integration', 'API', 'UI'],
        settings: {
            defaultCategory: 'General',
            autoMarkUsed: true,
            showRecentCount: 5
        }
    };
}

// Utility functions for external use
window.SuiteManager = {
    add: addSuite,
    update: updateSuite,
    delete: deleteSuite,
    get: getSuite,
    getByNumber: getSuiteByNumber,
    search: searchSuites,
    markUsed: markSuiteAsUsed,
    toggleFavorite: toggleSuiteFavorite,
    getCategories: getSuiteCategories,
    getTags: getSuiteTags,
    export: exportSuites,
    import: importSuites
};

console.log('Suite Manager module loaded');

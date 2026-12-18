// Logs JavaScript - Handles application logging and log display

// Initialize logs tab
function initializeLogsTab() {
    setupLogsEventListeners();
    loadLogsDisplay();
    setupLogFilters();
    console.log('Logs tab initialized');
}

// Set up logs event listeners
function setupLogsEventListeners() {
    // Log date change
    const logDate = document.getElementById('logDate');
    if (logDate) {
        logDate.value = new Date().toISOString().split('T')[0];
        logDate.addEventListener('change', loadLogsForDate);
    }
    
    // Log level filter
    const logLevel = document.getElementById('logLevel');
    if (logLevel) {
        logLevel.addEventListener('change', filterLogs);
    }
    
    // Auto-refresh toggle
    setupAutoRefresh();
}

// Load logs display
async function loadLogsDisplay() {
    try {
        const date = document.getElementById('logDate')?.value || new Date().toISOString().split('T')[0];
        const logs = await window.electronAPI.getLogs(date);
        
        displayLogs(logs);
    } catch (error) {
        console.error('Failed to load logs:', error);
        showToast('error', 'Logs Error', 'Failed to load application logs');
    }
}

// Load logs for specific date
async function loadLogsForDate() {
    const date = document.getElementById('logDate').value;
    if (!date) return;
    
    try {
        showLoading('Loading logs...');
        const logs = await window.electronAPI.getLogs(date);
        displayLogs(logs);
    } catch (error) {
        console.error('Failed to load logs for date:', error);
        showToast('error', 'Logs Error', `Failed to load logs for ${date}`);
    } finally {
        hideLoading();
    }
}

// Display logs in the container
function displayLogs(logs) {
    const container = document.getElementById('logContainer');
    if (!container) return;
    
    if (!logs || logs.length === 0) {
        container.innerHTML = '<div class="log-entry">No logs found for the selected date.</div>';
        return;
    }
    
    // Sort logs by timestamp (newest first)
    const sortedLogs = logs.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    
    let html = '';
    sortedLogs.forEach(log => {
        html += createLogEntryHTML(log);
    });
    
    container.innerHTML = html;
    
    // Apply current filter
    filterLogs();
    
    // Scroll to top
    container.scrollTop = 0;
}

// Create HTML for a log entry
function createLogEntryHTML(log) {
    const timestamp = new Date(log.timestamp).toLocaleTimeString();
    const level = log.level || 'INFO';
    const message = log.message || '';
    const data = log.data ? JSON.stringify(log.data, null, 2) : '';
    
    return `
        <div class="log-entry" data-level="${level}">
            <span class="log-timestamp">${timestamp}</span>
            <span class="log-level ${level}">${level}</span>
            <span class="log-message">${escapeHtml(message)}</span>
            ${data ? `<div class="log-data">${escapeHtml(data)}</div>` : ''}
        </div>
    `;
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Filter logs by level
function filterLogs() {
    const selectedLevel = document.getElementById('logLevel')?.value;
    const logEntries = document.querySelectorAll('.log-entry');
    
    logEntries.forEach(entry => {
        const entryLevel = entry.getAttribute('data-level');
        
        if (!selectedLevel || entryLevel === selectedLevel) {
            entry.style.display = 'block';
        } else {
            entry.style.display = 'none';
        }
    });
    
    // Update visible count
    updateLogCount();
}

// Update log count display
function updateLogCount() {
    const totalEntries = document.querySelectorAll('.log-entry').length;
    const visibleEntries = document.querySelectorAll('.log-entry[style="display: block"], .log-entry:not([style*="display: none"])').length;
    
    // Add count display if it doesn't exist
    let countDisplay = document.getElementById('logCount');
    if (!countDisplay) {
        countDisplay = document.createElement('div');
        countDisplay.id = 'logCount';
        countDisplay.style.cssText = `
            position: absolute;
            top: 1rem;
            right: 1rem;
            background: rgba(0, 48, 135, 0.1);
            padding: 0.5rem;
            border-radius: 6px;
            font-size: 0.8rem;
            color: #003087;
        `;
        
        const logContainer = document.getElementById('logContainer');
        if (logContainer && logContainer.parentElement) {
            logContainer.parentElement.style.position = 'relative';
            logContainer.parentElement.appendChild(countDisplay);
        }
    }
    
    countDisplay.textContent = `${visibleEntries} of ${totalEntries} entries`;
}

// Set up log filters
function setupLogFilters() {
    // Add search functionality
    addLogSearch();
    
    // Add export functionality
    addLogExport();
    
    // Add clear functionality
    addLogClear();
}

// Add log search functionality
function addLogSearch() {
    // Create search input if it doesn't exist
    let searchInput = document.getElementById('logSearch');
    if (!searchInput) {
        searchInput = document.createElement('input');
        searchInput.id = 'logSearch';
        searchInput.type = 'text';
        searchInput.className = 'ps-input';
        searchInput.placeholder = 'Search logs...';
        searchInput.style.marginLeft = '1rem';
        
        // Add to log controls
        const logControls = document.querySelector('.log-controls');
        if (logControls) {
            const controlGroup = document.createElement('div');
            controlGroup.className = 'control-group';
            controlGroup.innerHTML = '<label for="logSearch">Search:</label>';
            controlGroup.appendChild(searchInput);
            logControls.appendChild(controlGroup);
        }
    }
    
    // Add search functionality
    searchInput.addEventListener('input', (e) => {
        const searchTerm = e.target.value.toLowerCase();
        const logEntries = document.querySelectorAll('.log-entry');
        
        logEntries.forEach(entry => {
            const text = entry.textContent.toLowerCase();
            const levelMatch = !document.getElementById('logLevel')?.value || 
                              entry.getAttribute('data-level') === document.getElementById('logLevel').value;
            
            if (text.includes(searchTerm) && levelMatch) {
                entry.style.display = 'block';
            } else {
                entry.style.display = 'none';
            }
        });
        
        updateLogCount();
    });
}

// Add log export functionality
function addLogExport() {
    // Export functionality is handled by the exportLogs function
}

// Add log clear functionality
function addLogClear() {
    // Clear functionality is handled by the clearLogs function
}

// Refresh logs
async function refreshLogs() {
    await loadLogsDisplay();
    showToast('success', 'Logs Refreshed', 'Log display has been updated');
}

// Clear logs display
function clearLogs() {
    const container = document.getElementById('logContainer');
    if (container) {
        container.innerHTML = '<div class="log-entry">Logs cleared from display.</div>';
    }
    
    // Reset search
    const searchInput = document.getElementById('logSearch');
    if (searchInput) {
        searchInput.value = '';
    }
    
    // Reset filter
    const logLevel = document.getElementById('logLevel');
    if (logLevel) {
        logLevel.value = '';
    }
    
    updateLogCount();
    showToast('info', 'Logs Cleared', 'Log display has been cleared');
}

// Export logs
async function exportLogs() {
    try {
        const date = document.getElementById('logDate')?.value || new Date().toISOString().split('T')[0];
        const logs = await window.electronAPI.getLogs(date);
        
        if (!logs || logs.length === 0) {
            showToast('warning', 'No Logs', 'No logs available to export');
            return;
        }
        
        // Create export data
        const exportData = {
            exportDate: new Date().toISOString(),
            logDate: date,
            totalEntries: logs.length,
            logs: logs
        };
        
        // Create and download file
        const dataStr = JSON.stringify(exportData, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = `logs-${date}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        showToast('success', 'Logs Exported', `Logs for ${date} have been exported`);
    } catch (error) {
        console.error('Failed to export logs:', error);
        showToast('error', 'Export Failed', 'Failed to export logs');
    }
}

// Set up auto-refresh
function setupAutoRefresh() {
    let autoRefreshInterval = null;
    
    // Create auto-refresh toggle
    let autoRefreshToggle = document.getElementById('autoRefreshLogs');
    if (!autoRefreshToggle) {
        autoRefreshToggle = document.createElement('label');
        autoRefreshToggle.className = 'checkbox-label';
        autoRefreshToggle.innerHTML = `
            <input type="checkbox" id="autoRefreshLogs">
            <span class="checkmark"></span>
            Auto-refresh (30s)
        `;
        
        const logControls = document.querySelector('.log-controls');
        if (logControls) {
            const controlGroup = document.createElement('div');
            controlGroup.className = 'control-group';
            controlGroup.appendChild(autoRefreshToggle);
            logControls.appendChild(controlGroup);
        }
    }
    
    // Handle auto-refresh toggle
    const checkbox = document.getElementById('autoRefreshLogs');
    if (checkbox) {
        checkbox.addEventListener('change', (e) => {
            if (e.target.checked) {
                // Start auto-refresh
                autoRefreshInterval = setInterval(() => {
                    if (AppState.currentTab === 'logs') {
                        loadLogsDisplay();
                    }
                }, 30000); // 30 seconds
                
                showToast('info', 'Auto-refresh Enabled', 'Logs will refresh every 30 seconds');
            } else {
                // Stop auto-refresh
                if (autoRefreshInterval) {
                    clearInterval(autoRefreshInterval);
                    autoRefreshInterval = null;
                }
                
                showToast('info', 'Auto-refresh Disabled', 'Automatic log refresh has been disabled');
            }
        });
    }
    
    // Clean up interval when leaving logs tab
    document.addEventListener('tab-change', (e) => {
        if (e.detail.previousTab === 'logs' && autoRefreshInterval) {
            clearInterval(autoRefreshInterval);
            autoRefreshInterval = null;
            if (checkbox) checkbox.checked = false;
        }
    });
}

// Add log entry to display (for real-time updates)
function addLogEntryToDisplay(logEntry) {
    const container = document.getElementById('logContainer');
    if (!container || AppState.currentTab !== 'logs') return;
    
    // Check if this is for today's logs
    const today = new Date().toISOString().split('T')[0];
    const logDate = document.getElementById('logDate')?.value;
    
    if (logDate !== today) return;
    
    // Create and prepend new log entry
    const entryHTML = createLogEntryHTML(logEntry);
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = entryHTML;
    const newEntry = tempDiv.firstChild;
    
    // Add highlight animation
    newEntry.style.backgroundColor = 'rgba(0, 212, 170, 0.2)';
    setTimeout(() => {
        newEntry.style.backgroundColor = '';
    }, 2000);
    
    container.insertBefore(newEntry, container.firstChild);
    
    // Apply current filters
    filterLogs();
    
    // Limit displayed entries to prevent memory issues
    const entries = container.querySelectorAll('.log-entry');
    if (entries.length > 1000) {
        entries[entries.length - 1].remove();
    }
}

// Get log statistics
function getLogStatistics(logs) {
    if (!logs || logs.length === 0) {
        return {
            total: 0,
            byLevel: {},
            timeRange: null
        };
    }
    
    const stats = {
        total: logs.length,
        byLevel: {},
        timeRange: {
            start: new Date(logs[logs.length - 1].timestamp),
            end: new Date(logs[0].timestamp)
        }
    };
    
    // Count by level
    logs.forEach(log => {
        const level = log.level || 'INFO';
        stats.byLevel[level] = (stats.byLevel[level] || 0) + 1;
    });
    
    return stats;
}

// Show log statistics
function showLogStatistics() {
    const container = document.getElementById('logContainer');
    const entries = container?.querySelectorAll('.log-entry') || [];
    
    if (entries.length === 0) {
        showToast('info', 'No Statistics', 'No logs available for statistics');
        return;
    }
    
    // Count by level
    const stats = {};
    entries.forEach(entry => {
        const level = entry.getAttribute('data-level') || 'INFO';
        stats[level] = (stats[level] || 0) + 1;
    });
    
    // Create statistics content
    let content = '<div class="log-statistics">';
    content += '<h4>📊 Log Statistics</h4>';
    content += `<p><strong>Total Entries:</strong> ${entries.length}</p>`;
    content += '<h5>By Level:</h5>';
    content += '<div class="stats-breakdown">';
    
    Object.entries(stats).forEach(([level, count]) => {
        const percentage = Math.round((count / entries.length) * 100);
        content += `
            <div class="stat-row">
                <span class="stat-level ${level}">${level}</span>
                <span class="stat-count">${count} (${percentage}%)</span>
            </div>
        `;
    });
    
    content += '</div></div>';
    
    // Add styles
    content += `
        <style>
            .log-statistics { font-size: 0.9rem; }
            .stats-breakdown { margin-top: 1rem; }
            .stat-row { display: flex; justify-content: space-between; padding: 0.5rem; background: #f8f9fa; margin-bottom: 0.25rem; border-radius: 4px; }
            .stat-level { font-weight: bold; }
            .stat-level.ERROR { color: #E74C3C; }
            .stat-level.WARN { color: #FF6B35; }
            .stat-level.INFO { color: #00D4AA; }
            .stat-level.DEBUG { color: #6C757D; }
        </style>
    `;
    
    showModal('Log Statistics', content, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
}

// Update logs display when new log entry is received
function updateLogsDisplay() {
    if (AppState.currentTab === 'logs') {
        loadLogsDisplay();
    }
}

// Add keyboard shortcuts for logs
document.addEventListener('keydown', (e) => {
    if (AppState.currentTab !== 'logs') return;
    
    // Ctrl/Cmd + F for search
    if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault();
        const searchInput = document.getElementById('logSearch');
        if (searchInput) {
            searchInput.focus();
        }
    }
    
    // Ctrl/Cmd + E for export
    if ((e.ctrlKey || e.metaKey) && e.key === 'e') {
        e.preventDefault();
        exportLogs();
    }
    
    // Ctrl/Cmd + R for refresh
    if ((e.ctrlKey || e.metaKey) && e.key === 'r') {
        e.preventDefault();
        refreshLogs();
    }
});

console.log('Logs module loaded');

// Dashboard JavaScript - Handles dashboard functionality and time tracking

// Initialize dashboard
function initializeDashboard() {
    updateDashboard();
    setupDashboardEventListeners();
    startDashboardUpdates();
    console.log('Dashboard initialized');
}

// Set up dashboard event listeners
function setupDashboardEventListeners() {
    // Quick action buttons
    document.querySelectorAll('.action-buttons .ps-button').forEach(button => {
        button.addEventListener('click', (e) => {
            const action = e.target.textContent.trim();
            handleQuickAction(action);
        });
    });
    
    // Refresh dashboard data
    document.addEventListener('keydown', (e) => {
        if (e.key === 'F5' && AppState.currentTab === 'dashboard') {
            e.preventDefault();
            refreshDashboard();
        }
    });
}

// Handle quick actions
function handleQuickAction(action) {
    switch (action) {
        case 'Export Jira Bugs':
            switchTab('jira-export');
            break;
        case 'Import to TestRail':
            switchTab('testrail-import');
            break;
        case 'Build Fix List CSV':
            switchTab('fix-list-build');
            break;
        default:
            console.log('Unknown quick action:', action);
    }
}

// Start periodic dashboard updates
function startDashboardUpdates() {
    // Update dashboard every 30 seconds when visible
    setInterval(() => {
        if (AppState.currentTab === 'dashboard') {
            updateDashboard();
        }
    }, 30000);
    
    // Update time display every second
    setInterval(() => {
        if (AppState.currentTab === 'dashboard') {
            updateTimeDisplays();
        }
    }, 1000);
}

// Update time displays with current values
function updateTimeDisplays() {
    updateTimeSavingsDisplay();
}

// Refresh dashboard data
async function refreshDashboard() {
    try {
        showLoading('Refreshing dashboard...');
        
        // Reload time savings data
        const timeSavingsData = await window.electronAPI.getConfig('timeSavings');
        if (timeSavingsData) {
            AppState.timeSavings = { ...AppState.timeSavings, ...timeSavingsData };
        }
        
        // Update all dashboard components
        updateDashboard();
        
        showToast('success', 'Dashboard Refreshed', 'Dashboard data has been updated');
    } catch (error) {
        console.error('Failed to refresh dashboard:', error);
        showToast('error', 'Refresh Failed', 'Failed to refresh dashboard data');
    } finally {
        hideLoading();
    }
}

// Update dashboard with current data
function updateDashboard() {
    updateTimeSavingsDisplay();
    updateUsageBreakdown();
    updateRecentActivity();
    updateQuickStats();
    updateEfficiencyMetrics();
}

// Update quick stats in sidebar
function updateQuickStats() {
    // This would be implemented if we had a sidebar stats panel
    // For now, the stats are in the main dashboard cards
}

// Update efficiency metrics
function updateEfficiencyMetrics() {
    const operations = AppState.timeSavings.operations;
    const totalOperations = Object.values(operations).reduce((sum, op) => sum + op.count, 0);
    const totalTimeSaved = AppState.timeSavings.total;
    
    // Calculate various efficiency metrics
    const metrics = {
        averageTimeSavedPerOperation: totalOperations > 0 ? Math.round(totalTimeSaved / totalOperations) : 0,
        mostUsedOperation: getMostUsedOperation(),
        mostValuableOperation: getMostValuableOperation(),
        efficiencyTrend: getEfficiencyTrend()
    };
    
    // Update efficiency badge
    const efficiencyBadge = document.getElementById('efficiencyBadge');
    if (efficiencyBadge && totalOperations > 0) {
        const efficiency = Math.round((totalTimeSaved / (totalOperations * 900)) * 100); // Assuming 15 min average
        efficiencyBadge.title = `Efficiency: ${efficiency}% - Average ${formatTime(metrics.averageTimeSavedPerOperation)} saved per operation`;
        
        // Change badge based on efficiency
        if (efficiency >= 80) {
            efficiencyBadge.innerHTML = '<span>🏆</span>';
        } else if (efficiency >= 60) {
            efficiencyBadge.innerHTML = '<span>⭐</span>';
        } else if (efficiency >= 40) {
            efficiencyBadge.innerHTML = '<span>👍</span>';
        } else {
            efficiencyBadge.innerHTML = '<span>📈</span>';
        }
    }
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

// Get most valuable operation (highest time saved)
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

// Get efficiency trend (simplified)
function getEfficiencyTrend() {
    // This would require historical data to calculate properly
    // For now, return a simple trend based on recent usage
    const recentLogs = AppState.logs
        .filter(log => log.level === 'INFO' && log.message.includes('completed'))
        .slice(0, 10);
    
    if (recentLogs.length >= 5) {
        return 'increasing'; // Simplified - would need more complex calculation
    } else if (recentLogs.length >= 2) {
        return 'stable';
    } else {
        return 'new';
    }
}

// Format operation name for display
function formatOperationName(operation) {
    return operation
        .replace(/([A-Z])/g, ' $1')
        .replace(/^./, str => str.toUpperCase())
        .trim();
}

// Export dashboard data
async function exportDashboardData() {
    try {
        const dashboardData = {
            timeSavings: AppState.timeSavings,
            exportDate: new Date().toISOString(),
            summary: {
                totalOperations: Object.values(AppState.timeSavings.operations).reduce((sum, op) => sum + op.count, 0),
                totalTimeSaved: AppState.timeSavings.total,
                averageTimeSavedPerOperation: Object.values(AppState.timeSavings.operations).reduce((sum, op) => sum + op.count, 0) > 0 
                    ? Math.round(AppState.timeSavings.total / Object.values(AppState.timeSavings.operations).reduce((sum, op) => sum + op.count, 0))
                    : 0
            }
        };
        
        const dataStr = JSON.stringify(dashboardData, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = `dashboard-data-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        showToast('success', 'Data Exported', 'Dashboard data has been exported');
    } catch (error) {
        console.error('Failed to export dashboard data:', error);
        showToast('error', 'Export Failed', 'Failed to export dashboard data');
    }
}

// Reset dashboard data
async function resetDashboardData() {
    const confirmed = confirm('Are you sure you want to reset all time savings data? This action cannot be undone.');
    
    if (confirmed) {
        try {
            AppState.timeSavings = {
                today: 0,
                week: 0,
                total: 0,
                operations: {}
            };
            
            await window.electronAPI.saveConfig('timeSavings', AppState.timeSavings);
            updateDashboard();
            
            showToast('success', 'Data Reset', 'All time savings data has been reset');
        } catch (error) {
            console.error('Failed to reset dashboard data:', error);
            showToast('error', 'Reset Failed', 'Failed to reset dashboard data');
        }
    }
}

// Show detailed statistics modal
function showDetailedStats() {
    const operations = AppState.timeSavings.operations;
    const totalOperations = Object.values(operations).reduce((sum, op) => sum + op.count, 0);
    const totalTimeSaved = AppState.timeSavings.total;
    
    let content = '<div class="detailed-stats">';
    
    // Summary section
    content += '<h4>📊 Summary Statistics</h4>';
    content += '<div class="stats-grid">';
    content += `<div class="stat-item"><strong>Total Operations:</strong> ${totalOperations}</div>`;
    content += `<div class="stat-item"><strong>Total Time Saved:</strong> ${formatTime(totalTimeSaved)}</div>`;
    content += `<div class="stat-item"><strong>Average per Operation:</strong> ${totalOperations > 0 ? formatTime(Math.round(totalTimeSaved / totalOperations)) : '0s'}</div>`;
    content += `<div class="stat-item"><strong>Efficiency Rating:</strong> ${totalOperations > 0 ? Math.round((totalTimeSaved / (totalOperations * 900)) * 100) : 0}%</div>`;
    content += '</div>';
    
    // Operations breakdown
    if (Object.keys(operations).length > 0) {
        content += '<h4>🔧 Operations Breakdown</h4>';
        content += '<div class="operations-breakdown">';
        
        // Sort operations by time saved
        const sortedOperations = Object.entries(operations)
            .sort(([,a], [,b]) => b.timeSaved - a.timeSaved);
        
        sortedOperations.forEach(([operation, data]) => {
            const operationName = formatOperationName(operation);
            const avgTime = Math.round(data.timeSaved / data.count);
            
            content += `
                <div class="operation-detail">
                    <div class="operation-name">${operationName}</div>
                    <div class="operation-stats">
                        <span>Uses: ${data.count}</span>
                        <span>Total Saved: ${formatTime(data.timeSaved)}</span>
                        <span>Avg per Use: ${formatTime(avgTime)}</span>
                    </div>
                </div>
            `;
        });
        
        content += '</div>';
    }
    
    // Recent activity
    const recentActivity = AppState.logs
        .filter(log => log.level === 'INFO' && log.message.includes('completed'))
        .slice(0, 10);
    
    if (recentActivity.length > 0) {
        content += '<h4>📋 Recent Activity</h4>';
        content += '<div class="recent-activity-detail">';
        
        recentActivity.forEach(log => {
            const time = new Date(log.timestamp).toLocaleString();
            content += `
                <div class="activity-detail">
                    <div class="activity-message">${log.message}</div>
                    <div class="activity-time">${time}</div>
                </div>
            `;
        });
        
        content += '</div>';
    }
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .detailed-stats { font-size: 0.9rem; }
            .stats-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 1.5rem; }
            .stat-item { padding: 0.5rem; background: #f8f9fa; border-radius: 6px; }
            .operations-breakdown { margin-bottom: 1.5rem; }
            .operation-detail { padding: 1rem; border: 1px solid #e9ecef; border-radius: 6px; margin-bottom: 0.5rem; }
            .operation-name { font-weight: 600; color: #003087; margin-bottom: 0.5rem; }
            .operation-stats { display: flex; gap: 1rem; font-size: 0.8rem; color: #666; }
            .recent-activity-detail { max-height: 200px; overflow-y: auto; }
            .activity-detail { padding: 0.5rem; border-bottom: 1px solid #e9ecef; }
            .activity-message { font-weight: 500; }
            .activity-time { font-size: 0.8rem; color: #666; }
        </style>
    `;
    
    showModal('Detailed Statistics', content, [
        {
            text: 'Export Data',
            type: 'secondary',
            onclick: () => {
                closeModal();
                exportDashboardData();
            }
        },
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
}

// Add click handler for detailed stats (if we add a button for it)
document.addEventListener('DOMContentLoaded', () => {
    // Add event listener for detailed stats if button exists
    const detailsButton = document.getElementById('showDetailedStats');
    if (detailsButton) {
        detailsButton.addEventListener('click', showDetailedStats);
    }
});

console.log('Dashboard module loaded');

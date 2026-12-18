// Email Reports JavaScript - Handles weekly email reporting functionality

// Initialize Email Reports functionality
function initializeEmailReports() {
    // Some packaged editions do not include the optional legacy email screen.
    // Do not initialize controls or scheduled reports when that UI is absent.
    const requiredControls = ['emailEnabled', 'recipientEmail', 'senderEmail',
        'senderPassword', 'smtpServer', 'smtpPort', 'reportDay', 'reportTime'];
    if (requiredControls.some(id => !document.getElementById(id))) {
        return false;
    }
    loadEmailConfiguration();
    setupEmailEventListeners();
    checkScheduledReports();
    console.log('Email Reports module initialized');
    return true;
}

// Load email configuration from app state
function loadEmailConfiguration() {
    const config = AppState.config.emailReports || {};
    
    // Set default values
    document.getElementById('emailEnabled').checked = config.enabled || false;
    document.getElementById('recipientEmail').value = config.recipientEmail || '';
    document.getElementById('senderEmail').value = config.senderEmail || '';
    document.getElementById('senderPassword').value = config.senderPassword || '';
    document.getElementById('smtpServer').value = config.smtpServer || 'smtp.gmail.com';
    document.getElementById('smtpPort').value = config.smtpPort || 587;
    document.getElementById('reportDay').value = config.reportDay || 'monday';
    document.getElementById('reportTime').value = config.reportTime || '09:00';
    
    // Update UI based on enabled state
    toggleEmailReportsUI(config.enabled || false);
}

// Set up event listeners for Email Reports
function setupEmailEventListeners() {
    // Enable/disable toggle
    document.getElementById('emailEnabled').addEventListener('change', function() {
        const enabled = this.checked;
        toggleEmailReportsUI(enabled);
        saveEmailConfiguration();
    });
    
    // Configuration change handlers
    document.getElementById('recipientEmail').addEventListener('change', saveEmailConfiguration);
    document.getElementById('senderEmail').addEventListener('change', saveEmailConfiguration);
    document.getElementById('senderPassword').addEventListener('change', saveEmailConfiguration);
    document.getElementById('smtpServer').addEventListener('change', saveEmailConfiguration);
    document.getElementById('smtpPort').addEventListener('change', saveEmailConfiguration);
    document.getElementById('reportDay').addEventListener('change', saveEmailConfiguration);
    document.getElementById('reportTime').addEventListener('change', saveEmailConfiguration);
}

// Toggle email reports UI based on enabled state
function toggleEmailReportsUI(enabled) {
    const configSection = document.getElementById('emailConfigSection');
    const scheduleSection = document.getElementById('emailScheduleSection');
    
    if (configSection) {
        configSection.style.opacity = enabled ? '1' : '0.5';
        configSection.style.pointerEvents = enabled ? 'auto' : 'none';
    }
    
    if (scheduleSection) {
        scheduleSection.style.opacity = enabled ? '1' : '0.5';
        scheduleSection.style.pointerEvents = enabled ? 'auto' : 'none';
    }
    
    // Update status indicator
    const statusIndicator = document.getElementById('emailStatusIndicator');
    if (statusIndicator) {
        statusIndicator.textContent = enabled ? '✅ Enabled' : '❌ Disabled';
        statusIndicator.className = enabled ? 'status-enabled' : 'status-disabled';
    }
}

// Save email configuration
function saveEmailConfiguration() {
    const config = {
        enabled: document.getElementById('emailEnabled').checked,
        recipientEmail: document.getElementById('recipientEmail').value,
        senderEmail: document.getElementById('senderEmail').value,
        senderPassword: document.getElementById('senderPassword').value,
        smtpServer: document.getElementById('smtpServer').value,
        smtpPort: parseInt(document.getElementById('smtpPort').value) || 587,
        reportDay: document.getElementById('reportDay').value,
        reportTime: document.getElementById('reportTime').value
    };
    
    AppState.config.emailReports = config;
    
    // Save to storage
    window.electronAPI.saveConfig('userConfig', AppState.config);
    
    // Schedule next report if enabled
    if (config.enabled) {
        scheduleNextReport();
    }
}

// Test email configuration
async function testEmailConfiguration() {
    const config = AppState.config.emailReports;
    
    if (!config || !config.enabled) {
        showToast('warning', 'Email Reports Disabled', 'Please enable email reports first');
        return;
    }
    
    if (!config.recipientEmail || !config.senderEmail || !config.senderPassword) {
        showToast('error', 'Configuration Incomplete', 'Please fill in all required email settings');
        return;
    }
    
    try {
        showToast('info', 'Testing Email', 'Sending test email...');
        
        // Prepare test email data
        const testData = {
            recipientEmail: config.recipientEmail,
            senderEmail: config.senderEmail,
            senderPassword: config.senderPassword,
            smtpServer: config.smtpServer,
            smtpPort: config.smtpPort,
            timeSavingsFile: await getTimeSavingsFilePath(),
            testMode: true
        };
        
        // Send test email
        const result = await window.electronAPI.runPythonScriptWithData('email_reporter.py', [], testData);
        
        if (result.success) {
            const response = JSON.parse(result.output);
            if (response.success) {
                showToast('success', 'Test Email Sent', `Test email sent successfully to ${config.recipientEmail}`);
            } else {
                showToast('error', 'Test Failed', response.error || 'Failed to send test email');
            }
        } else {
            showToast('error', 'Test Failed', result.error || 'Failed to execute email test');
        }
    } catch (error) {
        console.error('Email test failed:', error);
        showToast('error', 'Test Failed', 'An error occurred while testing email configuration');
    }
}

// Send weekly report manually
async function sendWeeklyReportNow() {
    const config = AppState.config.emailReports;
    
    if (!config || !config.enabled) {
        showToast('warning', 'Email Reports Disabled', 'Please enable email reports first');
        return;
    }
    
    if (!config.recipientEmail || !config.senderEmail || !config.senderPassword) {
        showToast('error', 'Configuration Incomplete', 'Please fill in all required email settings');
        return;
    }
    
    try {
        showToast('info', 'Sending Report', 'Generating and sending weekly report...');
        
        // Prepare email data
        const emailData = {
            recipientEmail: config.recipientEmail,
            senderEmail: config.senderEmail,
            senderPassword: config.senderPassword,
            smtpServer: config.smtpServer,
            smtpPort: config.smtpPort,
            timeSavingsFile: await getTimeSavingsFilePath()
        };
        
        // Send weekly report
        const result = await window.electronAPI.runPythonScriptWithData('email_reporter.py', [], emailData);
        
        if (result.success) {
            const response = JSON.parse(result.output);
            if (response.success) {
                showToast('success', 'Report Sent', `Weekly report sent successfully to ${config.recipientEmail}`);
                
                // Update last sent timestamp
                AppState.config.emailReports.lastSent = new Date().toISOString();
                window.electronAPI.saveConfig('userConfig', AppState.config);
                
                // Show report preview if available
                if (response.stats) {
                    showWeeklyReportPreview(response.stats);
                }
            } else {
                showToast('error', 'Send Failed', response.error || 'Failed to send weekly report');
            }
        } else {
            showToast('error', 'Send Failed', result.error || 'Failed to execute email report');
        }
    } catch (error) {
        console.error('Weekly report send failed:', error);
        showToast('error', 'Send Failed', 'An error occurred while sending the weekly report');
    }
}

// Export usage report to file (alternative to email)
async function exportUsageReport(format = 'csv') {
    try {
        showToast('info', 'Exporting Report', `Generating ${format.toUpperCase()} usage report...`);
        
        // Prepare export data
        const exportData = {
            timeSavingsFile: await getTimeSavingsFilePath(),
            exportPath: '' // Will use default (Desktop)
        };
        
        // Export usage report
        const result = await window.electronAPI.runPythonScriptWithData('usage_exporter.py', [format], exportData);
        
        if (result.success) {
            const response = JSON.parse(result.output);
            if (response.success) {
                showToast('success', 'Export Complete', `Usage report exported successfully to ${response.filePath}`);
                
                // Show export preview
                if (response.stats) {
                    showUsageExportPreview(response.stats, response.filePath, format);
                }
            } else {
                showToast('error', 'Export Failed', response.error || 'Failed to export usage report');
            }
        } else {
            showToast('error', 'Export Failed', result.error || 'Failed to execute usage export');
        }
    } catch (error) {
        console.error('Usage report export failed:', error);
        showToast('error', 'Export Failed', 'An error occurred while exporting the usage report');
    }
}

// Show export preview modal
function showUsageExportPreview(stats, filePath, format) {
    let content = '<div class="export-preview">';
    content += '<h4>📊 Usage Report Exported</h4>';
    
    content += '<div class="export-info">';
    content += `<p><strong>Format:</strong> ${format.toUpperCase()}</p>`;
    content += `<p><strong>File Location:</strong> <code>${filePath}</code></p>`;
    content += `<p><strong>Report Period:</strong> ${stats.weekStart} to ${stats.weekEnd}</p>`;
    content += '</div>';
    
    content += '<div class="preview-stats">';
    content += `<p><strong>Total Time Saved:</strong> ${formatTime(stats.totalTimeSaved)}</p>`;
    content += `<p><strong>Operations Completed:</strong> ${stats.operationCounts.jiraExport + stats.operationCounts.testrailImport + stats.operationCounts.smokeTests}</p>`;
    content += '</div>';
    
    content += '<div class="preview-breakdown">';
    content += '<h5>Operations Breakdown:</h5>';
    content += '<ul>';
    if (stats.operationCounts.jiraExport > 0) {
        content += `<li>📤 Jira Export: ${stats.operationCounts.jiraExport} operations, ${formatTime(stats.timeSavedByOperation.jiraExport)} saved</li>`;
    }
    if (stats.operationCounts.testrailImport > 0) {
        content += `<li>📥 TestRail Import: ${stats.operationCounts.testrailImport} operations, ${formatTime(stats.timeSavedByOperation.testrailImport)} saved</li>`;
    }
    if (stats.operationCounts.smokeTests > 0) {
        content += `<li>🔥 Smoke Tests: ${stats.operationCounts.smokeTests} operations, ${formatTime(stats.timeSavedByOperation.smokeTests)} saved</li>`;
    }
    content += '</ul>';
    content += '</div>';
    
    content += '<div class="export-actions">';
    content += '<p><strong>Next Steps:</strong></p>';
    content += '<ul>';
    content += '<li>📁 Open the file location to view your report</li>';
    content += '<li>📧 Share the file via email or messaging</li>';
    content += '<li>📋 Copy data from the file for presentations</li>';
    content += '<li>💾 Keep the file for your records</li>';
    content += '</ul>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .export-preview { font-size: 0.9rem; }
            .export-info { background: #f8f9fa; padding: 1rem; border-radius: 6px; margin-bottom: 1rem; }
            .export-info code { background: #e9ecef; padding: 2px 4px; border-radius: 3px; font-size: 0.8rem; }
            .preview-stats { background: #e3f2fd; padding: 1rem; border-radius: 6px; margin-bottom: 1rem; }
            .preview-breakdown ul { margin: 0.5rem 0; padding-left: 1.5rem; }
            .preview-breakdown li { margin-bottom: 0.5rem; }
            .export-actions { background: #f1f8e9; padding: 1rem; border-radius: 6px; }
            .export-actions ul { margin: 0.5rem 0; padding-left: 1.5rem; }
            .export-actions li { margin-bottom: 0.5rem; }
        </style>
    `;
    
    showModal('Usage Report Exported', content, [
        {
            text: 'Open File Location',
            type: 'primary',
            onclick: () => {
                // Open file location in explorer
                window.electronAPI.runPythonScript('open_file_location.py', [filePath]);
                closeModal();
            }
        },
        {
            text: 'Close',
            type: 'secondary',
            onclick: closeModal
        }
    ]);
}

// Get time savings file path
async function getTimeSavingsFilePath() {
    // Get the full path to the timeSavings.json file
    try {
        const configPath = await window.electronAPI.getConfigPath();
        if (configPath) {
            // Use proper path separator for the platform
            const path = require('path') || { join: (...parts) => parts.join('/') };
            return configPath + '/timeSavings.json';
        }
        throw new Error('Config path not available');
    } catch (error) {
        console.error('Failed to get config path:', error);
        // Create a more robust fallback path
        const currentDir = window.location.pathname.split('/').slice(0, -2).join('/');
        return currentDir + '/config/timeSavings.json';
    }
}

// Schedule next report
function scheduleNextReport() {
    const config = AppState.config.emailReports;
    
    if (!config || !config.enabled) {
        return;
    }
    
    // Calculate next report date
    const now = new Date();
    const nextReport = calculateNextReportDate(config.reportDay, config.reportTime);
    
    // Store next report time
    AppState.config.emailReports.nextReport = nextReport.toISOString();
    window.electronAPI.saveConfig('userConfig', AppState.config);
    
    // Update UI
    updateNextReportDisplay(nextReport);
    
    console.log(`Next email report scheduled for: ${nextReport.toLocaleString()}`);
}

// Calculate next report date
function calculateNextReportDate(reportDay, reportTime) {
    const now = new Date();
    const [hours, minutes] = reportTime.split(':').map(Number);
    
    // Day mapping
    const dayMap = {
        'monday': 1,
        'tuesday': 2,
        'wednesday': 3,
        'thursday': 4,
        'friday': 5,
        'saturday': 6,
        'sunday': 0
    };
    
    const targetDay = dayMap[reportDay];
    const currentDay = now.getDay();
    
    // Calculate days until next occurrence
    let daysUntil = targetDay - currentDay;
    if (daysUntil <= 0) {
        daysUntil += 7; // Next week
    }
    
    // Create next report date
    const nextReport = new Date(now);
    nextReport.setDate(now.getDate() + daysUntil);
    nextReport.setHours(hours, minutes, 0, 0);
    
    return nextReport;
}

// Update next report display
function updateNextReportDisplay(nextReport) {
    const display = document.getElementById('nextReportDisplay');
    if (display) {
        const formatted = nextReport.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
        display.textContent = `Next report: ${formatted}`;
    }
}

// Check for scheduled reports (called on app startup)
function checkScheduledReports() {
    const config = AppState.config.emailReports;
    
    if (!config || !config.enabled || !config.nextReport) {
        return;
    }
    
    const now = new Date();
    const nextReport = new Date(config.nextReport);
    
    // Check if it's time to send a report (within 1 hour window)
    const timeDiff = now.getTime() - nextReport.getTime();
    const oneHour = 60 * 60 * 1000;
    
    if (timeDiff >= 0 && timeDiff <= oneHour) {
        // Time to send report
        console.log('Scheduled email report is due, sending now...');
        sendWeeklyReportNow();
    }
    
    // Update next report display
    updateNextReportDisplay(nextReport);
}

// Show weekly report preview
function showWeeklyReportPreview(stats) {
    let content = '<div class="report-preview">';
    content += '<h4>📊 Weekly Report Preview</h4>';
    
    content += '<div class="preview-stats">';
    content += `<p><strong>Report Period:</strong> ${stats.weekStart} to ${stats.weekEnd}</p>`;
    content += `<p><strong>Total Time Saved:</strong> ${formatTime(stats.totalTimeSaved)}</p>`;
    content += `<p><strong>Operations Completed:</strong> ${stats.operationCounts.jiraExport + stats.operationCounts.testrailImport + stats.operationCounts.smokeTests}</p>`;
    content += '</div>';
    
    content += '<div class="preview-breakdown">';
    content += '<h5>Operations Breakdown:</h5>';
    content += '<ul>';
    if (stats.operationCounts.jiraExport > 0) {
        content += `<li>📤 Jira Export: ${stats.operationCounts.jiraExport} operations, ${formatTime(stats.timeSavedByOperation.jiraExport)} saved</li>`;
    }
    if (stats.operationCounts.testrailImport > 0) {
        content += `<li>📥 TestRail Import: ${stats.operationCounts.testrailImport} operations, ${formatTime(stats.timeSavedByOperation.testrailImport)} saved</li>`;
    }
    if (stats.operationCounts.smokeTests > 0) {
        content += `<li>🔥 Smoke Tests: ${stats.operationCounts.smokeTests} operations, ${formatTime(stats.timeSavedByOperation.smokeTests)} saved</li>`;
    }
    content += '</ul>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .report-preview { font-size: 0.9rem; }
            .preview-stats { background: #f8f9fa; padding: 1rem; border-radius: 6px; margin-bottom: 1rem; }
            .preview-breakdown ul { margin: 0.5rem 0; padding-left: 1.5rem; }
            .preview-breakdown li { margin-bottom: 0.5rem; }
        </style>
    `;
    
    showModal('Weekly Report Sent', content, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
}

// Show email configuration help
function showEmailConfigurationHelp() {
    let content = '<div class="email-help">';
    content += '<h4>📧 Email Configuration Help</h4>';
    
    content += '<div class="help-section">';
    content += '<h5>Gmail Setup (Recommended):</h5>';
    content += '<ol>';
    content += '<li><strong>Enable 2-Factor Authentication</strong> on your Gmail account</li>';
    content += '<li><strong>Generate App Password:</strong> Go to Google Account Settings → Security → App passwords</li>';
    content += '<li><strong>Use App Password:</strong> Use the generated 16-character password (not your regular password)</li>';
    content += '<li><strong>SMTP Settings:</strong> Server: smtp.gmail.com, Port: 587</li>';
    content += '</ol>';
    content += '</div>';
    
    content += '<div class="help-section">';
    content += '<h5>Other Email Providers:</h5>';
    content += '<ul>';
    content += '<li><strong>Outlook/Hotmail:</strong> smtp-mail.outlook.com, Port: 587</li>';
    content += '<li><strong>Yahoo:</strong> smtp.mail.yahoo.com, Port: 587</li>';
    content += '<li><strong>Corporate Email:</strong> Contact your IT department for SMTP settings</li>';
    content += '</ul>';
    content += '</div>';
    
    content += '<div class="help-section">';
    content += '<h5>Security Notes:</h5>';
    content += '<ul>';
    content += '<li>Your email credentials are stored locally and never transmitted to third parties</li>';
    content += '<li>Use app-specific passwords when available for better security</li>';
    content += '<li>Test your configuration before enabling automatic reports</li>';
    content += '</ul>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .email-help { font-size: 0.9rem; }
            .help-section { margin-bottom: 1.5rem; padding: 1rem; background: #f8f9fa; border-radius: 6px; }
            .help-section h5 { color: #003087; margin-bottom: 0.5rem; }
            .help-section ol, .help-section ul { margin: 0.5rem 0; padding-left: 1.5rem; }
            .help-section li { margin-bottom: 0.5rem; }
        </style>
    `;
    
    showModal('Email Configuration Help', content, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
}

// Show email reports settings
function showEmailReportsSettings() {
    let content = '<div class="email-settings">';
    content += '<h4>⚙️ Email Reports Settings</h4>';
    
    content += '<div class="settings-section">';
    content += '<h5>Report Schedule:</h5>';
    content += '<p>Configure when you want to receive your weekly time savings reports.</p>';
    content += '</div>';
    
    content += '<div class="settings-section">';
    content += '<h5>Email Templates:</h5>';
    content += '<p>Reports include:</p>';
    content += '<ul>';
    content += '<li>📊 Total time saved for the week</li>';
    content += '<li>📈 Breakdown by operation type (Jira Export, TestRail Import, Smoke Tests)</li>';
    content += '<li>📅 Daily activity summary</li>';
    content += '<li>🏆 Achievement badges for significant time savings</li>';
    content += '<li>📋 Professional HTML formatting with charts and graphs</li>';
    content += '</ul>';
    content += '</div>';
    
    content += '<div class="settings-section">';
    content += '<h5>Privacy & Security:</h5>';
    content += '<ul>';
    content += '<li>All data is processed locally on your machine</li>';
    content += '<li>No data is sent to external servers except your email provider</li>';
    content += '<li>Email credentials are stored securely in your local configuration</li>';
    content += '<li>You can disable reports at any time</li>';
    content += '</ul>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .email-settings { font-size: 0.9rem; }
            .settings-section { margin-bottom: 1.5rem; padding: 1rem; background: #f8f9fa; border-radius: 6px; }
            .settings-section h5 { color: #003087; margin-bottom: 0.5rem; }
            .settings-section ul { margin: 0.5rem 0; padding-left: 1.5rem; }
            .settings-section li { margin-bottom: 0.5rem; }
        </style>
    `;
    
    showModal('Email Reports Settings', content, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
}

// View email history
function viewEmailHistory() {
    const config = AppState.config.emailReports || {};
    const lastSent = config.lastSent ? new Date(config.lastSent) : null;
    const nextReport = config.nextReport ? new Date(config.nextReport) : null;
    
    let content = '<div class="email-history">';
    content += '<h4>📊 Email Report History</h4>';
    
    // Current status
    content += '<div class="history-section">';
    content += '<h5>Current Status:</h5>';
    content += '<div class="status-grid">';
    content += `<div class="status-item">
        <span class="status-label">Email Reports:</span>
        <span class="status-value ${config.enabled ? 'enabled' : 'disabled'}">${config.enabled ? '✅ Enabled' : '❌ Disabled'}</span>
    </div>`;
    
    if (config.enabled && config.recipientEmail) {
        content += `<div class="status-item">
            <span class="status-label">Recipient:</span>
            <span class="status-value">${config.recipientEmail}</span>
        </div>`;
        
        content += `<div class="status-item">
            <span class="status-label">Schedule:</span>
            <span class="status-value">${config.reportDay || 'Not set'} at ${config.reportTime || 'Not set'}</span>
        </div>`;
    }
    
    content += '</div>';
    content += '</div>';
    
    // Last report sent
    content += '<div class="history-section">';
    content += '<h5>Last Report Sent:</h5>';
    if (lastSent) {
        content += `<p class="last-sent">📅 ${lastSent.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        })}</p>`;
        
        const daysSince = Math.floor((Date.now() - lastSent.getTime()) / (1000 * 60 * 60 * 24));
        content += `<p class="days-since">${daysSince} day${daysSince !== 1 ? 's' : ''} ago</p>`;
    } else {
        content += '<p class="never-sent">📭 No reports have been sent yet</p>';
    }
    content += '</div>';
    
    // Next scheduled report
    if (config.enabled && nextReport) {
        content += '<div class="history-section">';
        content += '<h5>Next Scheduled Report:</h5>';
        content += `<p class="next-report">📅 ${nextReport.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        })}</p>`;
        
        const daysUntil = Math.ceil((nextReport.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
        if (daysUntil > 0) {
            content += `<p class="days-until">In ${daysUntil} day${daysUntil !== 1 ? 's' : ''}</p>`;
        } else {
            content += '<p class="overdue">⚠️ Report is overdue</p>';
        }
        content += '</div>';
    }
    
    // Statistics
    content += '<div class="history-section">';
    content += '<h5>Email Statistics:</h5>';
    content += '<div class="stats-grid">';
    
    // Calculate some basic stats
    const totalReportsSent = config.totalReportsSent || 0;
    const firstReportDate = config.firstReportDate ? new Date(config.firstReportDate) : null;
    
    content += `<div class="stat-item">
        <span class="stat-label">Total Reports Sent:</span>
        <span class="stat-value">${totalReportsSent}</span>
    </div>`;
    
    if (firstReportDate) {
        content += `<div class="stat-item">
            <span class="stat-label">First Report:</span>
            <span class="stat-value">${firstReportDate.toLocaleDateString()}</span>
        </div>`;
    }
    
    content += `<div class="stat-item">
        <span class="stat-label">Configuration:</span>
        <span class="stat-value">${config.enabled ? 'Active' : 'Inactive'}</span>
    </div>`;
    
    content += '</div>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .email-history { font-size: 0.9rem; }
            .history-section { margin-bottom: 1.5rem; padding: 1rem; background: #f8f9fa; border-radius: 8px; }
            .history-section h5 { color: #003087; margin-bottom: 0.75rem; }
            .status-grid, .stats-grid { display: grid; gap: 0.5rem; }
            .status-item, .stat-item { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem; background: white; border-radius: 6px; }
            .status-label, .stat-label { font-weight: 500; }
            .status-value.enabled { color: #00D4AA; font-weight: bold; }
            .status-value.disabled { color: #FF6B35; font-weight: bold; }
            .last-sent, .next-report { font-size: 1rem; font-weight: 500; color: #003087; }
            .days-since, .days-until { font-size: 0.8rem; color: #666; margin-top: 0.25rem; }
            .never-sent { color: #666; font-style: italic; }
            .overdue { color: #FF6B35; font-weight: bold; }
        </style>
    `;
    
    showModal('Email Report History', content, [
        {
            text: 'Close',
            type: 'secondary',
            onclick: closeModal
        },
        {
            text: 'Send Report Now',
            type: 'primary',
            onclick: () => {
                closeModal();
                sendWeeklyReportNow();
            }
        }
    ]);
}

// Export email settings
function exportEmailSettings() {
    const config = AppState.config.emailReports || {};
    
    // Create exportable configuration (without sensitive data)
    const exportConfig = {
        enabled: config.enabled || false,
        recipientEmail: config.recipientEmail || '',
        senderEmail: config.senderEmail || '',
        smtpServer: config.smtpServer || 'smtp.gmail.com',
        smtpPort: config.smtpPort || 587,
        reportDay: config.reportDay || 'monday',
        reportTime: config.reportTime || '09:00',
        // Note: We don't export the password for security reasons
        exportDate: new Date().toISOString(),
        version: '1.0.0'
    };
    
    let content = '<div class="export-settings">';
    content += '<h4>💾 Export Email Settings</h4>';
    
    content += '<div class="export-section">';
    content += '<h5>Configuration Preview:</h5>';
    content += '<div class="config-preview">';
    content += `<div class="config-item">
        <span class="config-label">Status:</span>
        <span class="config-value ${config.enabled ? 'enabled' : 'disabled'}">${config.enabled ? 'Enabled' : 'Disabled'}</span>
    </div>`;
    content += `<div class="config-item">
        <span class="config-label">Recipient:</span>
        <span class="config-value">${config.recipientEmail || 'Not set'}</span>
    </div>`;
    content += `<div class="config-item">
        <span class="config-label">Sender:</span>
        <span class="config-value">${config.senderEmail || 'Not set'}</span>
    </div>`;
    content += `<div class="config-item">
        <span class="config-label">SMTP Server:</span>
        <span class="config-value">${config.smtpServer || 'smtp.gmail.com'}</span>
    </div>`;
    content += `<div class="config-item">
        <span class="config-label">Schedule:</span>
        <span class="config-value">${config.reportDay || 'monday'} at ${config.reportTime || '09:00'}</span>
    </div>`;
    content += '</div>';
    content += '</div>';
    
    content += '<div class="export-section">';
    content += '<h5>Export Options:</h5>';
    content += '<div class="export-options">';
    content += '<button class="ps-button primary" onclick="downloadEmailConfig()">📥 Download JSON File</button>';
    content += '<button class="ps-button secondary" onclick="copyEmailConfigToClipboard()">📋 Copy to Clipboard</button>';
    content += '</div>';
    content += '</div>';
    
    content += '<div class="export-section">';
    content += '<h5>⚠️ Security Note:</h5>';
    content += '<p class="security-note">For security reasons, your email password is not included in the export. You will need to re-enter it when importing these settings.</p>';
    content += '</div>';
    
    content += '</div>';
    
    // Add styles
    content += `
        <style>
            .export-settings { font-size: 0.9rem; }
            .export-section { margin-bottom: 1.5rem; padding: 1rem; background: #f8f9fa; border-radius: 8px; }
            .export-section h5 { color: #003087; margin-bottom: 0.75rem; }
            .config-preview { display: grid; gap: 0.5rem; }
            .config-item { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem; background: white; border-radius: 6px; }
            .config-label { font-weight: 500; }
            .config-value.enabled { color: #00D4AA; font-weight: bold; }
            .config-value.disabled { color: #FF6B35; font-weight: bold; }
            .export-options { display: flex; gap: 1rem; flex-wrap: wrap; }
            .security-note { color: #666; font-size: 0.8rem; background: #fff3cd; padding: 0.75rem; border-radius: 6px; border-left: 4px solid #ffc107; }
        </style>
    `;
    
    // Store config for download functions
    window._exportEmailConfig = exportConfig;
    
    showModal('Export Email Settings', content, [
        {
            text: 'Close',
            type: 'secondary',
            onclick: closeModal
        }
    ]);
}

// Download email configuration as JSON file
function downloadEmailConfig() {
    const config = window._exportEmailConfig;
    if (!config) {
        showToast('error', 'Export Error', 'No configuration data available');
        return;
    }
    
    try {
        const dataStr = JSON.stringify(config, null, 2);
        const dataBlob = new Blob([dataStr], { type: 'application/json' });
        
        const link = document.createElement('a');
        link.href = URL.createObjectURL(dataBlob);
        link.download = `email-settings-${new Date().toISOString().split('T')[0]}.json`;
        
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        showToast('success', 'Export Complete', 'Email settings downloaded successfully');
        closeModal();
    } catch (error) {
        console.error('Failed to download email config:', error);
        showToast('error', 'Export Failed', 'Failed to download configuration file');
    }
}

// Copy email configuration to clipboard
function copyEmailConfigToClipboard() {
    const config = window._exportEmailConfig;
    if (!config) {
        showToast('error', 'Export Error', 'No configuration data available');
        return;
    }
    
    try {
        const dataStr = JSON.stringify(config, null, 2);
        navigator.clipboard.writeText(dataStr).then(() => {
            showToast('success', 'Copied to Clipboard', 'Email settings copied to clipboard');
            closeModal();
        }).catch(error => {
            console.error('Failed to copy to clipboard:', error);
            showToast('error', 'Copy Failed', 'Failed to copy to clipboard');
        });
    } catch (error) {
        console.error('Failed to copy email config:', error);
        showToast('error', 'Copy Failed', 'Failed to copy configuration');
    }
}

console.log('Email Reports module loaded');

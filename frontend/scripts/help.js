// Help JavaScript - Handles help documentation and user guides

// Initialize help tab
function initializeHelpTab() {
    setupHelpEventListeners();
    setupHelpSections();
    loadUserGuides();
    console.log('Help tab initialized');
}

function initializeUserGuideTab() {
    const guideElement = document.getElementById('userGuideContent');
    if (!guideElement) {
        return;
    }

    guideElement.innerHTML = `
        <div class="guide-content">
            <div class="guide-step">
                <h4>Fix List Build</h4>
                <p>Use the <strong>Fix List Build</strong> tab when you need to turn an MLB build workbook into a TestRail-ready CSV and upload it from the same screen.</p>
                <ul>
                    <li>Workbook sheet used: <strong>New This Build</strong></li>
                    <li>Bundled title context: <strong>Base/title_configs/mlb27.yaml</strong></li>
                    <li>Bundled prompt template: <strong>Base/prompts/fix_list_build_prompt.txt</strong></li>
                </ul>
            </div>

            <div class="guide-step">
                <h4>Fix List Workflow</h4>
                <ol>
                    <li>Open the <strong>Fix List Build</strong> tab.</li>
                    <li>Select the build workbook.</li>
                    <li>Optionally choose an output directory.</li>
                    <li>Leave YAML and prompt overrides blank unless you need custom context.</li>
                    <li>Enter the AI gateway settings.</li>
                    <li>Click <strong>Build Fix List CSV</strong>.</li>
                    <li>Review the generated CSV path.</li>
                    <li>Enter TestRail URL, username, password, project ID, and optional suite ID in the same tab.</li>
                    <li>Optionally set a custom test run name.</li>
                    <li>Click <strong>Upload CSV to TestRail</strong>.</li>
                </ol>
            </div>

            <div class="guide-step">
                <h4>Output Format</h4>
                <p>The generated CSV always uses this exact header order:</p>
                <p><code>Section,Title,Template,Type,Priority,Preconditions,Steps,Expected Result,References,Notes,Owner</code></p>
                <ul>
                    <li><strong>Title:</strong> tester-facing and action-oriented</li>
                    <li><strong>Notes:</strong> keeps the original workbook description</li>
                    <li><strong>Template:</strong> <code>Test Case (Steps)</code></li>
                    <li><strong>Type:</strong> <code>Regression</code></li>
                    <li><strong>Priority:</strong> <code>Medium</code></li>
                </ul>
            </div>

            <div class="guide-step">
                <h4>Output Rules</h4>
                <ul>
                    <li>Duplicate rows are removed only when final <strong>Title</strong> and <strong>Notes</strong> both match.</li>
                    <li>If the same <strong>Title</strong> appears with different <strong>Notes</strong>, those rows stay separate.</li>
                    <li>Equipment, gloves, loadouts, and shared player equipment flows should be treated as <strong>RTTS / Diamond Dynasty / Co-Op</strong>.</li>
                </ul>
            </div>

            <div class="guide-step">
                <h4>Preconditions Rule</h4>
                <ul>
                    <li>Preconditions should say <strong>any platform</strong> by default.</li>
                    <li>Only rows that explicitly mention <strong>PC</strong> or <strong>Steam</strong> should produce PC-specific preconditions.</li>
                    <li>Do not call out PS5, Xbox, or Switch in preconditions.</li>
                </ul>
            </div>

            <div class="guide-step">
                <h4>Fix List TestRail Upload</h4>
                <p>The Fix List tab has its own TestRail upload section, but it saves to the same TestRail config used by the main <strong>TestRail Import</strong> tab.</p>
                <ul>
                    <li>TestRail URL</li>
                    <li>Username</li>
                    <li>Password</li>
                    <li>Project ID</li>
                    <li>Suite ID</li>
                    <li>Test Run Name</li>
                    <li>Create Test Plan</li>
                    <li>Group by Platform</li>
                </ul>
            </div>

            <div class="guide-step">
                <h4>Troubleshooting</h4>
                <ul>
                    <li>If preconditions look wrong, rebuild the CSV. The app normalizes them after generation.</li>
                    <li>If upload fails, confirm the generated CSV path is populated and the TestRail fields are filled in.</li>
                    <li>If packaging fails, close any running <strong>PlayStation QA Automation Suite</strong> windows from <code>dist/win-unpacked</code> and rebuild.</li>
                </ul>
            </div>

            <div class="guide-step">
                <h4>Build Output</h4>
                <ul>
                    <li><code>dist/win-unpacked</code></li>
                    <li><code>dist/PlayStation QA Automation Suite Setup 1.0.2.exe</code></li>
                    <li><code>dist/PlayStation QA Automation Suite 1.0.2.exe</code></li>
                </ul>
            </div>
        </div>
    `;
}

// Set up help event listeners
function setupHelpEventListeners() {
    // Help section toggles
    document.querySelectorAll('.help-section').forEach(section => {
        const header = section.querySelector('h4');
        if (header) {
            header.addEventListener('click', () => toggleHelpSection(section));
        }
    });
    
    // External link handlers
    document.querySelectorAll('[data-external-url]').forEach(element => {
        element.addEventListener('click', (e) => {
            e.preventDefault();
            const url = element.getAttribute('data-external-url');
            openExternalUrl(url);
        });
    });
    
    // Search functionality
    setupHelpSearch();
}

// Set up help sections
function setupHelpSections() {
    // Initialize all sections as collapsed
    document.querySelectorAll('.help-section').forEach(section => {
        const content = section.querySelector('.help-section-content');
        if (content) {
            content.style.maxHeight = '0';
        }
    });
}

// Toggle help section
function toggleHelpSection(section) {
    const content = section.querySelector('.help-section-content');
    const icon = section.querySelector('.expand-icon');
    
    if (!content || !icon) return;
    
    const isExpanded = section.classList.contains('expanded');
    
    if (isExpanded) {
        // Collapse
        section.classList.remove('expanded');
        content.style.maxHeight = '0';
        icon.textContent = '▼';
    } else {
        // Expand
        section.classList.add('expanded');
        content.style.maxHeight = content.scrollHeight + 'px';
        icon.textContent = '▲';
    }
}

// Load user guides
function loadUserGuides() {
    // Add comprehensive user guides
    addQuickStartGuide();
    addFeatureGuides();
    addTroubleshootingGuide();
    addKeyboardShortcuts();
    addFAQ();
}

// Add quick start guide
function addQuickStartGuide() {
    const quickStartContent = `
        <div class="guide-content">
            <div class="guide-step">
                <h4>🔧 Initial Setup</h4>
                <p><strong>Configure your credentials:</strong></p>
                <ul>
                    <li>Go to the <strong>Jira Export</strong> tab</li>
                    <li>Enter your Jira base URL, username, and API key</li>
                    <li>Go to the <strong>TestRail Import</strong> tab</li>
                    <li>Enter your TestRail URL, username, and password</li>
                    <li>Set your project and suite IDs</li>
                </ul>
                <p><em>💡 Tip: Your credentials are saved securely and will be remembered for future sessions.</em></p>
            </div>
            
            <div class="guide-step">
                <h4>📤 Your First Jira Export</h4>
                <p><strong>Export bugs from Jira:</strong></p>
                <ul>
                    <li>Click on a saved query button or enter your own JQL</li>
                    <li>Configure field mappings if needed</li>
                    <li>Select an export directory and filename</li>
                    <li>Click <strong>Start Export</strong></li>
                </ul>
                <p><em>💡 Tip: Use the Preview button to see what will be exported before running the full export.</em></p>
            </div>
            
            <div class="guide-step">
                <h4>📥 Import to TestRail</h4>
                <p><strong>Create test cases from your CSV:</strong></p>
                <ul>
                    <li>Upload your exported CSV file</li>
                    <li>Configure platform mappings</li>
                    <li>Set import options (create test plan, group by platform)</li>
                    <li>Click <strong>Start Import</strong></li>
                </ul>
                <p><em>💡 Tip: The app automatically maps platforms and creates organized test plans.</em></p>
            </div>
            
            <div class="guide-step">
                <h4>Fix List Build</h4>
                <p><strong>Generate a TestRail CSV from the current build workbook:</strong></p>
                <ul>
                    <li>Select the uploaded build workbook</li>
                    <li>Confirm the AI provider, model, and gateway settings</li>
                    <li>Enter TestRail URL, username, password, and project info in the same tab if you want to upload directly</li>
                    <li>Leave YAML and prompt overrides blank unless you need custom context</li>
                    <li>Click <strong>Build Fix List CSV</strong>, then <strong>Upload CSV to TestRail</strong></li>
                </ul>
                <p><em>Tip: Preconditions default to any platform and only call out PC when the source row explicitly says PC or Steam.</em></p>
            </div>
        </div>
    `;
    
    updateGuideContent('quick-start-guide', quickStartContent);
}

// Add feature guides
function addFeatureGuides() {
    const featureGuides = {
        'jira-export-guide': `
            <div class="feature-guide">
                <h4>🔍 JQL Query Editor</h4>
                <p>Write powerful JQL queries to filter Jira issues:</p>
                <ul>
                    <li><strong>Basic syntax:</strong> <code>Project = CB AND status = "In Confirmation"</code></li>
                    <li><strong>Date ranges:</strong> <code>created >= -7d</code></li>
                    <li><strong>Custom fields:</strong> <code>Class = A</code></li>
                    <li><strong>Exclusions:</strong> <code>NOT issue = cb-5488</code></li>
                </ul>
                
                <h4>💾 Saved Queries</h4>
                <p>Create reusable query buttons for common searches:</p>
                <ul>
                    <li>Click <strong>+ New Query</strong> to create a saved query</li>
                    <li>Organize queries by category</li>
                    <li>Mark frequently used queries as favorites</li>
                    <li>Export and share query collections</li>
                </ul>
                
                <h4>🔄 Field Mapping</h4>
                <p>Map Jira custom fields to readable CSV columns:</p>
                <ul>
                    <li>Enter the Jira field ID (e.g., customfield_10011)</li>
                    <li>Provide a readable column name</li>
                    <li>Mappings are applied automatically during export</li>
                </ul>
            </div>
        `,
        
        'testrail-import-guide': `
            <div class="feature-guide">
                <h4>📄 CSV File Processing</h4>
                <p>The app automatically processes your CSV files:</p>
                <ul>
                    <li>Validates CSV format and required columns</li>
                    <li>Maps platform names to TestRail platform IDs</li>
                    <li>Groups test cases by bug class and platform</li>
                    <li>Creates organized test plan structure</li>
                </ul>
                
                <h4>🎮 Platform Mapping</h4>
                <p>Configure how platform names map to TestRail:</p>
                <ul>
                    <li><strong>Nintendo Switch</strong> → Platform ID 124</li>
                    <li><strong>PS5</strong> → Platform ID 119</li>
                    <li><strong>XB2</strong> → Platform ID 123</li>
                    <li>Add custom mappings as needed</li>
                </ul>
                
                <h4>📋 Configuration Files</h4>
                <p>Upload .cfg files for advanced configuration:</p>
                <ul>
                    <li>Custom field mappings</li>
                    <li>Platform configurations</li>
                    <li>Test case templates</li>
                    <li>Import rules and filters</li>
                </ul>
            </div>
        `,
        
        'smoke-tests-guide': `
            <div class="feature-guide">
                <h4>Workbook To CSV Flow</h4>
                <p>Build a TestRail CSV from the uploaded workbook:</p>
                <ul>
                    <li>Uses only the <strong>New This Build</strong> worksheet</li>
                    <li>Bundles the MLB27 YAML file for mode and game-context grounding</li>
                    <li>Returns CSV in the exact TestRail import column order</li>
                </ul>
                
                <h4>Deduping Rules</h4>
                <p>The build flow removes repeated final test cases only when both fields match:</p>
                <ul>
                    <li>Same final <strong>Title</strong> and same <strong>Notes</strong> keeps one row</li>
                    <li>Same <strong>Title</strong> with different <strong>Notes</strong> keeps separate rows</li>
                    <li>Optional checkbox can exclude <strong>CB-####</strong> rows</li>
                </ul>
                
                <h4>Prompt Review</h4>
                <p>Preview the exact prompt before running the build:</p>
                <ul>
                    <li>Checks the workbook rows being sent</li>
                    <li>Confirms the bundled YAML context is included</li>
                    <li>Lets you verify the CSV contract before generation</li>
                </ul>

                <h4>Platform Rule And Upload</h4>
                <p>The Fix List flow keeps the output consistent for TestRail:</p>
                <ul>
                    <li>Preconditions default to <strong>any platform</strong></li>
                    <li>Only rows that explicitly say <strong>PC</strong> or <strong>Steam</strong> should produce PC-specific preconditions</li>
                    <li>The generated CSV can be uploaded directly from the Fix List tab using the built-in TestRail fields</li>
                </ul>
            </div>
        `
    };
    
    Object.entries(featureGuides).forEach(([id, content]) => {
        updateGuideContent(id, content);
    });
}

// Add troubleshooting guide
function addTroubleshootingGuide() {
    const troubleshootingContent = `
        <div class="troubleshooting-guide">
            <div class="issue-category">
                <h4>🔐 Authentication Issues</h4>
                <div class="issue-item">
                    <strong>Problem:</strong> "Invalid credentials" error
                    <br><strong>Solution:</strong>
                    <ul>
                        <li>Verify your username and API key are correct</li>
                        <li>Check that your API key hasn't expired</li>
                        <li>Ensure you have proper permissions in Jira/TestRail</li>
                        <li>Try regenerating your API key</li>
                    </ul>
                </div>
            </div>
            
            <div class="issue-category">
                <h4>🔍 JQL Query Issues</h4>
                <div class="issue-item">
                    <strong>Problem:</strong> JQL validation fails
                    <br><strong>Solution:</strong>
                    <ul>
                        <li>Check field names match your Jira instance</li>
                        <li>Verify custom field IDs are correct</li>
                        <li>Use the Validate button to test syntax</li>
                        <li>Check for typos in project keys and values</li>
                    </ul>
                </div>
            </div>
            
            <div class="issue-category">
                <h4>📄 CSV Import Problems</h4>
                <div class="issue-item">
                    <strong>Problem:</strong> CSV format not recognized
                    <br><strong>Solution:</strong>
                    <ul>
                        <li>Ensure CSV has required columns</li>
                        <li>Check for proper UTF-8 encoding</li>
                        <li>Verify comma separation (not semicolon)</li>
                        <li>Remove any special characters in headers</li>
                    </ul>
                </div>
            </div>
            
            <div class="issue-category">
                <h4>🐍 Python Script Errors</h4>
                <div class="issue-item">
                    <strong>Problem:</strong> "Python not found" error
                    <br><strong>Solution:</strong>
                    <ul>
                        <li>Install Python 3.7 or higher</li>
                        <li>Add Python to your system PATH</li>
                        <li>Install required packages: requests, pandas</li>
                        <li>Restart the application after Python installation</li>
                    </ul>
                </div>
            </div>
            
            <div class="issue-category">
                <h4>🌐 Network Issues</h4>
                <div class="issue-item">
                    <strong>Problem:</strong> Connection timeouts
                    <br><strong>Solution:</strong>
                    <ul>
                        <li>Check your internet connection</li>
                        <li>Verify Jira/TestRail URLs are accessible</li>
                        <li>Check firewall and proxy settings</li>
                        <li>Try using VPN if behind corporate firewall</li>
                    </ul>
                </div>
            </div>
        </div>
    `;
    
    updateGuideContent('troubleshooting-guide', troubleshootingContent);
}

// Add keyboard shortcuts
function addKeyboardShortcuts() {
    const shortcutsContent = `
        <div class="shortcuts-guide">
            <div class="shortcuts-category">
                <h4>⌨️ Global Shortcuts</h4>
                <div class="shortcut-list">
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + S</kbd>
                        <span>Save current configuration</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + 1-8</kbd>
                        <span>Switch between tabs</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Escape</kbd>
                        <span>Close modal dialogs</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>F5</kbd>
                        <span>Refresh current tab (Dashboard)</span>
                    </div>
                </div>
            </div>
            
            <div class="shortcuts-category">
                <h4>📋 Logs Tab</h4>
                <div class="shortcut-list">
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + F</kbd>
                        <span>Focus search box</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + E</kbd>
                        <span>Export logs</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + R</kbd>
                        <span>Refresh logs</span>
                    </div>
                </div>
            </div>
            
            <div class="shortcuts-category">
                <h4>🔍 JQL Editor</h4>
                <div class="shortcut-list">
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + Enter</kbd>
                        <span>Validate JQL query</span>
                    </div>
                    <div class="shortcut-item">
                        <kbd>Ctrl/Cmd + Shift + S</kbd>
                        <span>Save current query</span>
                    </div>
                </div>
            </div>
        </div>
        
        <style>
            .shortcuts-guide { font-size: 0.9rem; }
            .shortcuts-category { margin-bottom: 2rem; }
            .shortcut-list { display: flex; flex-direction: column; gap: 0.5rem; }
            .shortcut-item { display: flex; justify-content: space-between; align-items: center; padding: 0.5rem; background: #f8f9fa; border-radius: 4px; }
            kbd { background: #e9ecef; padding: 0.25rem 0.5rem; border-radius: 3px; font-family: monospace; font-size: 0.8rem; border: 1px solid #ced4da; }
        </style>
    `;
    
    updateGuideContent('keyboard-shortcuts', shortcutsContent);
}

// Add FAQ
function addFAQ() {
    const faqContent = `
        <div class="faq-guide">
            <div class="faq-item">
                <h4>❓ How do I get my Jira API key?</h4>
                <p>Go to your Jira profile settings → Security → API tokens → Create API token. Copy the generated token and use it as your API key.</p>
            </div>
            
            <div class="faq-item">
                <h4>❓ Why are some test cases missing from my import?</h4>
                <p>Check that your CSV has all required columns and that platform mappings are configured correctly. Some cases may be filtered out based on your import settings.</p>
            </div>
            
            <div class="faq-item">
                <h4>❓ Can I customize the field mappings?</h4>
                <p>Yes! Go to the Jira Export tab and use the Field Mapping section to map custom fields to readable column names in your CSV export.</p>
            </div>
            
            <div class="faq-item">
                <h4>❓ How does time tracking work?</h4>
                <p>The app automatically tracks time saved by comparing manual process times with automated execution times. View your savings on the Dashboard tab.</p>
            </div>
            
            <div class="faq-item">
                <h4>❓ Where are my configurations saved?</h4>
                <p>All configurations are saved locally in the app's config directory. Your credentials are stored securely and templates can be exported for sharing.</p>
            </div>
            
            <div class="faq-item">
                <h4>❓ Can I run multiple operations simultaneously?</h4>
                <p>For best results, run one operation at a time. The app will queue operations and show progress for each one.</p>
            </div>
            
            <div class="faq-item">
                <h4>❓ How do I report bugs or request features?</h4>
                <p>Use the Logs tab to gather error information, then contact your system administrator or development team with the details.</p>
            </div>
        </div>
        
        <style>
            .faq-guide { font-size: 0.9rem; }
            .faq-item { margin-bottom: 1.5rem; padding: 1rem; background: #f8f9fa; border-radius: 8px; border-left: 4px solid #003087; }
            .faq-item h4 { color: #003087; margin-bottom: 0.5rem; }
            .faq-item p { margin: 0; line-height: 1.5; }
        </style>
    `;
    
    updateGuideContent('faq-guide', faqContent);
}

// Update guide content
function updateGuideContent(id, content) {
    const element = document.getElementById(id);
    if (element) {
        element.innerHTML = content;
    }
}

// Set up help search
function setupHelpSearch() {
    // Create search input if it doesn't exist
    let searchInput = document.getElementById('helpSearch');
    if (!searchInput) {
        searchInput = document.createElement('input');
        searchInput.id = 'helpSearch';
        searchInput.type = 'text';
        searchInput.className = 'ps-input';
        searchInput.placeholder = 'Search help content...';
        searchInput.style.cssText = `
            width: 100%;
            margin-bottom: 2rem;
            padding: 1rem;
            font-size: 1rem;
            border-radius: 25px;
        `;
        
        // Add to help tab header
        const helpHeader = document.querySelector('#help-tab .tab-header');
        if (helpHeader) {
            helpHeader.appendChild(searchInput);
        }
    }
    
    // Add search functionality
    searchInput.addEventListener('input', (e) => {
        const searchTerm = e.target.value.toLowerCase();
        searchHelpContent(searchTerm);
    });
}

// Search help content
function searchHelpContent(searchTerm) {
    const helpSections = document.querySelectorAll('#help-tab .help-section, #help-tab .help-step, #help-tab .support-item');
    
    helpSections.forEach(section => {
        const text = section.textContent.toLowerCase();
        
        if (!searchTerm || text.includes(searchTerm)) {
            section.style.display = 'block';
            
            // Expand help sections that match
            if (section.classList.contains('help-section') && searchTerm) {
                toggleHelpSection(section);
            }
        } else {
            section.style.display = 'none';
        }
    });
    
    // Show message if no results
    const visibleSections = document.querySelectorAll('#help-tab .help-section[style="display: block"], #help-tab .help-section:not([style*="display: none"])');
    
    let noResultsMessage = document.getElementById('noHelpResults');
    if (searchTerm && visibleSections.length === 0) {
        if (!noResultsMessage) {
            noResultsMessage = document.createElement('div');
            noResultsMessage.id = 'noHelpResults';
            noResultsMessage.className = 'no-results-message';
            noResultsMessage.style.cssText = `
                text-align: center;
                padding: 2rem;
                color: #666;
                font-style: italic;
            `;
            noResultsMessage.textContent = 'No help content found matching your search.';
            
            const helpContent = document.querySelector('#help-tab .main-content');
            if (helpContent) {
                helpContent.appendChild(noResultsMessage);
            }
        }
        noResultsMessage.style.display = 'block';
    } else if (noResultsMessage) {
        noResultsMessage.style.display = 'none';
    }
}

// Open external documentation
function openExternalDocs() {
    const urls = [
        'https://developer.atlassian.com/cloud/jira/platform/rest/v3/intro/',
        'https://www.gurock.com/testrail/docs/api',
        'https://confluence.atlassian.com/jirasoftwarecloud/advanced-searching-764478330.html'
    ];
    
    showModal('External Documentation', `
        <div class="external-docs">
            <p>Access comprehensive documentation for the APIs and tools used by this application:</p>
            <div class="doc-links">
                <div class="doc-link">
                    <h4>📚 Jira REST API</h4>
                    <p>Complete reference for Jira's REST API</p>
                    <button class="ps-button secondary" onclick="openExternalUrl('${urls[0]}')">Open Jira API Docs</button>
                </div>
                <div class="doc-link">
                    <h4>🧪 TestRail API</h4>
                    <p>TestRail API documentation and examples</p>
                    <button class="ps-button secondary" onclick="openExternalUrl('${urls[1]}')">Open TestRail API Docs</button>
                </div>
                <div class="doc-link">
                    <h4>🔍 JQL Reference</h4>
                    <p>Advanced JQL query syntax and examples</p>
                    <button class="ps-button secondary" onclick="openExternalUrl('${urls[2]}')">Open JQL Guide</button>
                </div>
            </div>
        </div>
        <style>
            .external-docs { font-size: 0.9rem; }
            .doc-links { display: flex; flex-direction: column; gap: 1rem; margin-top: 1rem; }
            .doc-link { padding: 1rem; border: 1px solid #e9ecef; border-radius: 8px; }
            .doc-link h4 { color: #003087; margin-bottom: 0.5rem; }
            .doc-link p { margin-bottom: 1rem; color: #666; }
        </style>
    `, [
        {
            text: 'Close',
            type: 'primary',
            onclick: closeModal
        }
    ]);
}

// Open external URL
async function openExternalUrl(url) {
    try {
        await window.electronAPI.openExternal(url);
        showToast('info', 'External Link', 'Opening documentation in your default browser');
    } catch (error) {
        console.error('Failed to open external URL:', error);
        showToast('error', 'Link Failed', 'Failed to open external documentation');
    }
}

// Reset all settings
function resetAllSettings() {
    const confirmed = confirm('Are you sure you want to reset all settings? This will clear all saved configurations, queries, and time tracking data. This action cannot be undone.');
    
    if (confirmed) {
        try {
            // Reset app state
            AppState.config = {};
            AppState.savedQueries = [];
            AppState.templates = [];
            AppState.timeSavings = {
                today: 0,
                week: 0,
                total: 0,
                operations: {}
            };
            
            // Clear all stored configurations
            window.electronAPI.saveConfig('userConfig', {});
            window.electronAPI.saveConfig('savedQueries', []);
            window.electronAPI.saveConfig('templates', []);
            window.electronAPI.saveConfig('timeSavings', AppState.timeSavings);
            
            // Refresh all displays
            updateTimeSavingsDisplay();
            updateSavedQueriesDisplay();
            updateTemplatesDisplay();
            
            showToast('success', 'Settings Reset', 'All settings have been reset to defaults');
            
            // Switch to dashboard to show reset state
            switchTab('dashboard');
        } catch (error) {
            console.error('Failed to reset settings:', error);
            showToast('error', 'Reset Failed', 'Failed to reset all settings');
        }
    }
}

// Export help content as PDF (if needed)
function exportHelpContent() {
    // This would require a PDF generation library
    // For now, we'll export as HTML
    const helpContent = document.getElementById('help-tab').innerHTML;
    const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>PlayStation QA Automation Suite - Help Guide</title>
            <style>
                body { font-family: Arial, sans-serif; margin: 2rem; }
                h1, h2, h3, h4 { color: #003087; }
                .help-section { margin-bottom: 2rem; }
                .help-step { margin-bottom: 1rem; padding: 1rem; background: #f8f9fa; border-radius: 8px; }
                ul { margin-left: 1rem; }
                code { background: #e9ecef; padding: 0.25rem; border-radius: 3px; }
            </style>
        </head>
        <body>
            <h1>PlayStation QA Automation Suite - Help Guide</h1>
            ${helpContent}
        </body>
        </html>
    `;
    
    const blob = new Blob([htmlContent], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    
    const a = document.createElement('a');
    a.href = url;
    a.download = 'playstation-qa-help-guide.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    showToast('success', 'Help Exported', 'Help guide has been exported as HTML');
}

console.log('Help module loaded');

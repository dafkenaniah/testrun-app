// Simple, working tooltips system
function initializeTooltips() {
    console.log('Initializing simple tooltips system...');
    
    // Remove any existing tooltip containers
    const existingContainer = document.getElementById('tooltip-container');
    if (existingContainer) {
        existingContainer.remove();
    }
    
    // Create tooltip container
    const tooltipContainer = document.createElement('div');
    tooltipContainer.id = 'tooltip-container';
    tooltipContainer.style.cssText = `
        position: fixed;
        background: rgba(0, 48, 135, 0.95);
        color: white;
        padding: 8px 12px;
        border-radius: 6px;
        font-size: 13px;
        max-width: 300px;
        z-index: 999999;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.2s ease;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        border: 1px solid rgba(255, 255, 255, 0.2);
        word-wrap: break-word;
        line-height: 1.4;
    `;
    document.body.appendChild(tooltipContainer);
    
    // Add event listeners to all elements with tooltips
    document.addEventListener('mouseover', handleMouseOver);
    document.addEventListener('mouseout', handleMouseOut);
    document.addEventListener('mousemove', handleMouseMove);
    
    console.log('Simple tooltips system initialized successfully');
}

function handleMouseOver(e) {
    const element = e.target;
    let tooltipText = null;
    
    // Check for data-tooltip-dynamic first, then data-tooltip
    if (element.hasAttribute('data-tooltip-dynamic')) {
        tooltipText = element.getAttribute('data-tooltip-dynamic');
    } else if (element.hasAttribute('data-tooltip')) {
        tooltipText = element.getAttribute('data-tooltip');
    }
    
    // If no tooltip on this element, check parent elements
    if (!tooltipText) {
        let parent = element.parentElement;
        let depth = 0;
        while (parent && depth < 5) {
            if (parent.hasAttribute('data-tooltip-dynamic')) {
                tooltipText = parent.getAttribute('data-tooltip-dynamic');
                break;
            } else if (parent.hasAttribute('data-tooltip')) {
                tooltipText = parent.getAttribute('data-tooltip');
                break;
            }
            parent = parent.parentElement;
            depth++;
        }
    }
    
    if (tooltipText) {
        showTooltip(tooltipText, e);
    }
}

function handleMouseOut(e) {
    hideTooltip();
}

function handleMouseMove(e) {
    const tooltip = document.getElementById('tooltip-container');
    if (tooltip && tooltip.style.opacity === '1') {
        positionTooltip(tooltip, e);
    }
}

function showTooltip(text, event) {
    const tooltip = document.getElementById('tooltip-container');
    if (!tooltip) return;
    
    // Handle function references
    if (text.startsWith('function:')) {
        const functionName = text.replace('function:', '');
        if (window[functionName] && typeof window[functionName] === 'function') {
            try {
                text = window[functionName]();
            } catch (error) {
                console.warn('Tooltip function error:', error);
                text = 'Tooltip content unavailable';
            }
        } else {
            // Function not found, provide default content based on function name
            if (functionName === 'getEfficiencyTooltip') {
                text = 'Efficiency Score: Percentage showing how much time automation saves vs manual processes. Formula: (Time Saved ÷ Estimated Manual Time) × 100. Target 70%+ efficiency for optimal productivity gains.';
            } else if (functionName === 'getStatisticTooltip') {
                text = 'Time Savings: Shows cumulative time saved through automation. Manual processes take significantly longer - Jira Export: ~8min manual vs ~30sec automated. TestRail Import: ~12min manual vs ~45sec automated.';
            } else {
                text = 'Detailed information about this metric and how it\'s calculated.';
            }
        }
    }
    
    // Set content and show
    tooltip.innerHTML = text;
    tooltip.style.opacity = '1';
    positionTooltip(tooltip, event);
}

function hideTooltip() {
    const tooltip = document.getElementById('tooltip-container');
    if (tooltip) {
        tooltip.style.opacity = '0';
    }
}

function positionTooltip(tooltip, event) {
    const mouseX = event.clientX;
    const mouseY = event.clientY;
    const tooltipRect = tooltip.getBoundingClientRect();
    const windowWidth = window.innerWidth;
    const windowHeight = window.innerHeight;
    
    let x = mouseX + 10;
    let y = mouseY - tooltipRect.height - 10;
    
    // Adjust if tooltip goes off screen
    if (x + tooltipRect.width > windowWidth) {
        x = mouseX - tooltipRect.width - 10;
    }
    
    if (y < 0) {
        y = mouseY + 10;
    }
    
    if (y + tooltipRect.height > windowHeight) {
        y = windowHeight - tooltipRect.height - 10;
    }
    
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
}

// Add comprehensive tooltips for dashboard elements
function addDashboardTooltips() {
    // Add tooltips to time savings elements
    const todayElement = document.getElementById('todayTimeSaved');
    if (todayElement) {
        todayElement.setAttribute('data-tooltip', 'Today\'s Time Savings: Total time saved today by using automation instead of manual processes. Manual Jira Export takes ~8 minutes, automated takes ~30 seconds. Manual TestRail Import takes ~12 minutes, automated takes ~45 seconds.');
    }
    
    const weekElement = document.getElementById('weekTimeSaved');
    if (weekElement) {
        weekElement.setAttribute('data-tooltip', 'This Week\'s Time Savings: Cumulative time saved this week (Monday to Sunday) across all automation operations including Jira exports, TestRail imports, and smoke test generation.');
    }
    
    const totalElement = document.getElementById('totalTimeSavedDetail');
    if (totalElement) {
        totalElement.setAttribute('data-tooltip', 'Total Time Savings: All-time cumulative time saved since you started using the PlayStation QA Automation Suite. This represents actual hours you can spend on higher-value work.');
    }
    
    const efficiencyElement = document.getElementById('efficiencyPercent');
    if (efficiencyElement) {
        efficiencyElement.setAttribute('data-tooltip', 'Efficiency Score: Percentage showing how much time automation saves vs manual processes. Formula: (Time Saved ÷ Estimated Manual Time) × 100. Target 70%+ efficiency.');
    }
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        initializeTooltips();
        setTimeout(addDashboardTooltips, 1000);
    });
} else {
    initializeTooltips();
    setTimeout(addDashboardTooltips, 1000);
}

console.log('Simple tooltips module loaded');

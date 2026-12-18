document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('#filter-library-tab .section-card').forEach(card => {
        const title = card.querySelector('h3').textContent;
        const query = card.querySelector('code').textContent.trim();
        const params = new URLSearchParams({ jql: query });
        const jiraUrl = `https://jira.sds.ship.scea.com/jira/issues/?${params}`;
        const open = card.querySelector('.filter-library-open');
        open.setAttribute('aria-label', `Open ${title} in Jira`);
        open.addEventListener('click', async () => {
            try {
                if (await window.electronAPI.openExternal(jiraUrl)) return;
            } catch {
                // The browser handoff can fail if the app is closing.
            }
            showToast('error', 'Could not open Jira', 'Copy the query and run it in Jira.');
        });

        const copy = card.querySelector('.filter-library-copy');
        copy.setAttribute('aria-label', `Copy JQL for ${title}`);
        copy.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(query);
                showToast('success', 'JQL copied', 'The filter is ready to paste.');
            } catch {
                showToast('warning', 'Could not copy JQL', 'Select the query to copy it.');
            }
        });
    });
});

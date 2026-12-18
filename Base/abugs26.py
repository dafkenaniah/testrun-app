import csv
from datetime import datetime
import requests
import os

# Get today's date
today = datetime.now().strftime('%Y-%m-%d')

# Base URL for JIRA
BASE_URL = "https://jira.sds.ship.scea.com/jira"

# JQL query with dynamic date and Class A filter
jql_query = f'Project = CB AND issuetype = "PSS QA Bug" AND NOT issue = cb-5488 AND status = "In Confirmation" AND Class = A and year = 2026'

# Authentication
USERNAME = os.getenv("JIRA_USERNAME", "Kdavis")
API_KEY = os.getenv("JIRA_API_KEY", "")

# Define headers with Microsoft Edge for Business User-Agent and API key
HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.3065.69',
    'Content-Type': 'application/json',
    'Authorization': f'Bearer {API_KEY}'
}

def fetch_issues():
    search_url = f"{BASE_URL}/rest/api/2/search"
    fields = 'key,summary,assignee,reporter,updated,customfield_10011,customfield_10933'
    response = requests.get(search_url, headers=HEADERS, params={'jql': jql_query, 'fields': fields})
    if response.status_code == 200:
        return response.json().get('issues', [])
    else:
        print(f"Error fetching issues: {response.status_code}")
        print(f"Response text: {response.text[:200]}...")  # Print first 200 characters
        return []

def combine_xbox_platforms(platforms, bug_class):
    combined = set()
    
    # For Class A bugs, keep Xbox Series S and X separate
    if bug_class.upper() == 'A':
        for platform in platforms:
            value = platform.get('value', '').strip()
            combined.add(value)
    else:
        # For other bug classes, combine Xbox Series S/X
        xbox_series = False
        for platform in platforms:
            value = platform.get('value', '').strip()
            if value in ['Xbox Series S', 'Xbox Series X']:
                if not xbox_series:
                    combined.add('Xbox Series S/X')
                    xbox_series = True
            else:
                combined.add(value)
                
    return sorted(combined)

# Fetch issues
print("\nFetching issues...")
issues = fetch_issues()

# Export to CSV
if issues:
    # Use Documents folder for saving the CSV
    documents_folder = os.path.join(os.path.expanduser('~'), 'Documents', 'Scripts and Automations')
    file_path = os.path.join(documents_folder, 'a confirmation.csv')  # Changed to 'a confirmation.csv' since we're fetching Class A bugs
    
    with open(file_path, 'w', newline='', encoding='utf-8') as file:
        writer = csv.writer(file)
        writer.writerow(["Issue key", "Summary", "Assignee", "Reporter", "Updated", "Custom field (Class)", "Custom field (Platform)", "Section"])
        for issue in issues:
            class_value = issue['fields'].get('customfield_10011', {}).get('value', '')
            platforms = issue['fields'].get('customfield_10933', [])
            platform_values = combine_xbox_platforms(platforms, class_value)
            
            # If no platforms, create one row with empty platform and section
            if not platform_values:
                writer.writerow([
                    issue['key'],
                    issue['fields']['summary'],
                    issue['fields'].get('assignee', {}).get('displayName', 'Unassigned'),
                    issue['fields']['reporter']['displayName'],
                    issue['fields']['updated'],
                    class_value,
                    '',
                    ''
                ])
            else:
                # Create a row for each platform
                for platform in platform_values:
                    writer.writerow([
                        issue['key'],
                        issue['fields']['summary'],
                        issue['fields'].get('assignee', {}).get('displayName', 'Unassigned'),
                        issue['fields']['reporter']['displayName'],
                        issue['fields']['updated'],
                        class_value,
                        platform,  # Individual platform in the Platform column
                        platform   # Individual platform in the Section column
                    ])
    
    print(f"\nExported issues to {file_path}")
    print("Note: For Class A bugs, Xbox Series S and Xbox Series X are kept separate.")
else:
    print("\nNo issues were fetched. CSV file was not created.")

#!/usr/bin/env python3
"""
Complete Jira Export Script
Exports Jira issues to CSV with custom field mapping
"""

import sys
import json
import csv
import os
import requests
from requests.auth import HTTPBasicAuth
from datetime import datetime
from jira_fields import confirmation_field_mappings, jira_field_text

def export_jira_issues(base_url, username, api_key, jql, export_path, filename, field_mappings_json):
    """
    Export Jira issues to CSV file
    """
    try:
        # Parse field mappings
        field_mappings = json.loads(field_mappings_json) if field_mappings_json else {}

        # Confirmation imports need verified platforms and the repeat counter.
        # Older saved mappings contain only Class and Platform, so always export
        # this field with the header recognized by the TestRail importer.
        field_mappings = confirmation_field_mappings(field_mappings)
        
        # Construct search URL
        search_url = f"{base_url}/rest/api/2/search"
        
        # Get all available fields
        fields_to_get = [
            'key', 'summary', 'status', 'priority', 'assignee', 'reporter',
            'created', 'updated', 'issuetype', 'project', 'description'
        ]
        
        # Add custom fields from mappings
        fields_to_get.extend(field_mappings.keys())
        
        # Make request with Bearer token (like original working scripts)
        headers = {
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.3065.69'
        }
        
        # Get total count first
        count_params = {
            'jql': jql,
            'maxResults': 0
        }
        
        count_response = requests.get(search_url, params=count_params, headers=headers, timeout=30)
        if count_response.status_code != 200:
            return {
                'success': False,
                'error': f'Failed to get issue count: HTTP {count_response.status_code}'
            }
        
        total_issues = count_response.json().get('total', 0)
        
        if total_issues == 0:
            return {
                'success': False,
                'error': 'No issues found matching the JQL query'
            }
        
        # Fetch all issues in batches
        all_issues = []
        batch_size = 100
        start_at = 0
        
        while start_at < total_issues:
            params = {
                'jql': jql,
                'maxResults': batch_size,
                'startAt': start_at,
                'fields': ','.join(fields_to_get)
            }
            
            response = requests.get(search_url, params=params, headers=headers, timeout=30)
            
            if response.status_code != 200:
                return {
                    'success': False,
                    'error': f'HTTP {response.status_code}: {response.text}'
                }
            
            data = response.json()
            all_issues.extend(data.get('issues', []))
            start_at += batch_size
        
        # Prepare CSV data
        csv_data = []
        
        # Define column headers
        headers = [
            'Key', 'Summary', 'Status', 'Priority', 'Assignee', 'Reporter',
            'Created', 'Updated', 'Issue Type', 'Project', 'Description'
        ]
        
        # Add custom field headers
        for field_id, column_name in field_mappings.items():
            headers.append(column_name)
        
        csv_data.append(headers)
        
        # Process each issue
        for issue in all_issues:
            row = []
            fields = issue.get('fields', {})
            
            # Standard fields
            row.append(issue.get('key', ''))
            row.append(fields.get('summary', ''))
            row.append(fields.get('status', {}).get('name', '') if fields.get('status') else '')
            row.append(fields.get('priority', {}).get('name', '') if fields.get('priority') else '')
            row.append(fields.get('assignee', {}).get('displayName', '') if fields.get('assignee') else '')
            row.append(fields.get('reporter', {}).get('displayName', '') if fields.get('reporter') else '')
            row.append(fields.get('created', ''))
            row.append(fields.get('updated', ''))
            row.append(fields.get('issuetype', {}).get('name', '') if fields.get('issuetype') else '')
            row.append(fields.get('project', {}).get('key', '') if fields.get('project') else '')
            
            # Description (preserve full Jira markdown; normalize line endings)
            description = fields.get('description', '')
            if description:
                description = str(description).replace('\r\n', '\n').replace('\r', '\n')
            row.append(description)
            
            # Custom fields with mappings
            for field_id, column_name in field_mappings.items():
                row.append(jira_field_text(fields.get(field_id)))
            
            csv_data.append(row)
        
        # Write to CSV file
        full_path = os.path.join(export_path, filename)
        
        # Ensure directory exists
        os.makedirs(export_path, exist_ok=True)
        
        with open(full_path, 'w', newline='', encoding='utf-8') as csvfile:
            writer = csv.writer(csvfile)
            writer.writerows(csv_data)
        
        return {
            'success': True,
            'message': f'Successfully exported {len(all_issues)} issues to {full_path}',
            'issueCount': len(all_issues),
            'filePath': full_path
        }
        
    except requests.exceptions.Timeout:
        return {
            'success': False,
            'error': 'Request timeout - check network connection'
        }
    except requests.exceptions.ConnectionError:
        return {
            'success': False,
            'error': 'Connection error - check Jira URL and network'
        }
    except Exception as e:
        return {
            'success': False,
            'error': f'Export error: {str(e)}'
        }

def main():
    if len(sys.argv) != 8:
        print(json.dumps({
            'success': False,
            'error': 'Usage: jira_export.py <base_url> <username> <api_key> <jql> <export_path> <filename> <field_mappings_json>'
        }))
        sys.exit(1)
    
    base_url = sys.argv[1]
    username = sys.argv[2]
    api_key = sys.argv[3]
    jql = sys.argv[4]
    export_path = sys.argv[5]
    filename = sys.argv[6]
    field_mappings_json = sys.argv[7]
    
    # Run export
    result = export_jira_issues(base_url, username, api_key, jql, export_path, filename, field_mappings_json)
    
    # Output result as JSON
    print(json.dumps(result))
    
    # Exit with appropriate code
    sys.exit(0 if result['success'] else 1)

if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""
Jira Export Preview Script
Fetches a preview of Jira issues for export validation
"""

import sys
import json
import requests
from requests.auth import HTTPBasicAuth
from jira_fields import confirmation_field_mappings, jira_field_text

def preview_jira_export(base_url, username, api_key, jql, field_mappings_json):
    """
    Preview Jira export by fetching first 5 results
    """
    try:
        # Parse field mappings
        field_mappings = json.loads(field_mappings_json) if field_mappings_json else {}
        field_mappings = confirmation_field_mappings(field_mappings)
        
        # Construct search URL
        search_url = f"{base_url}/rest/api/2/search"
        
        # Get all available fields first
        fields_to_get = [
            'key', 'summary', 'status', 'priority', 'assignee', 'reporter',
            'created', 'updated', 'issuetype', 'project'
        ]
        
        # Add custom fields from mappings
        fields_to_get.extend(field_mappings.keys())
        
        # Parameters for preview (limit to 5 results)
        params = {
            'jql': jql,
            'maxResults': 5,
            'fields': ','.join(fields_to_get)
        }
        
        # Make request with Bearer token (like original working scripts)
        headers = {
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.3065.69'
        }
        response = requests.get(search_url, params=params, headers=headers, timeout=30)
        
        if response.status_code == 200:
            data = response.json()
            issues = []
            
            for issue in data.get('issues', []):
                issue_data = {}
                fields = issue.get('fields', {})
                
                # Standard fields
                issue_data['Key'] = issue.get('key', '')
                issue_data['Summary'] = fields.get('summary', '')
                issue_data['Status'] = fields.get('status', {}).get('name', '') if fields.get('status') else ''
                issue_data['Priority'] = fields.get('priority', {}).get('name', '') if fields.get('priority') else ''
                issue_data['Assignee'] = fields.get('assignee', {}).get('displayName', '') if fields.get('assignee') else ''
                issue_data['Reporter'] = fields.get('reporter', {}).get('displayName', '') if fields.get('reporter') else ''
                issue_data['Created'] = fields.get('created', '')
                issue_data['Updated'] = fields.get('updated', '')
                issue_data['Issue Type'] = fields.get('issuetype', {}).get('name', '') if fields.get('issuetype') else ''
                issue_data['Project'] = fields.get('project', {}).get('key', '') if fields.get('project') else ''
                
                # Custom fields with mappings
                for field_id, column_name in field_mappings.items():
                    issue_data[column_name] = jira_field_text(fields.get(field_id))
                
                issues.append(issue_data)
            
            return {
                'success': True,
                'issues': issues,
                'totalCount': data.get('total', 0)
            }
        else:
            return {
                'success': False,
                'error': f'HTTP {response.status_code}: {response.text}'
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
            'error': f'Preview error: {str(e)}'
        }

def main():
    if len(sys.argv) != 6:
        print(json.dumps({
            'success': False,
            'error': 'Usage: preview_jira_export.py <base_url> <username> <api_key> <jql> <field_mappings_json>'
        }))
        sys.exit(1)
    
    base_url = sys.argv[1]
    username = sys.argv[2]
    api_key = sys.argv[3]
    jql = sys.argv[4]
    field_mappings_json = sys.argv[5]
    
    # Get preview
    result = preview_jira_export(base_url, username, api_key, jql, field_mappings_json)
    
    # Output result as JSON
    print(json.dumps(result))
    
    # Exit with appropriate code
    sys.exit(0 if result['success'] else 1)

if __name__ == '__main__':
    main()

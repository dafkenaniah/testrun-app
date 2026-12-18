#!/usr/bin/env python3
"""
JQL Validation Script
Validates JQL query syntax by testing it against Jira API
"""

import sys
import json
import requests
from requests.auth import HTTPBasicAuth

def validate_jql(base_url, username, api_key, jql):
    """
    Validate JQL query by testing it with maxResults=1
    """
    try:
        # Construct search URL
        search_url = f"{base_url}/rest/api/2/search"
        
        # Parameters for validation (limit to 1 result)
        params = {
            'jql': jql,
            'maxResults': 1,
            'fields': 'key'  # Only get key field to minimize response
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
            return {
                'valid': True,
                'message': 'JQL query is valid',
                'total': data.get('total', 0)
            }
        elif response.status_code == 400:
            # Bad request usually means invalid JQL
            error_data = response.json()
            error_messages = error_data.get('errorMessages', ['Invalid JQL query'])
            return {
                'valid': False,
                'message': '; '.join(error_messages)
            }
        else:
            return {
                'valid': False,
                'message': f'HTTP {response.status_code}: {response.text}'
            }
            
    except requests.exceptions.Timeout:
        return {
            'valid': False,
            'message': 'Request timeout - check network connection'
        }
    except requests.exceptions.ConnectionError:
        return {
            'valid': False,
            'message': 'Connection error - check Jira URL and network'
        }
    except Exception as e:
        return {
            'valid': False,
            'message': f'Validation error: {str(e)}'
        }

def main():
    if len(sys.argv) != 5:
        print(json.dumps({
            'valid': False,
            'message': 'Usage: validate_jql.py <base_url> <username> <api_key> <jql>'
        }))
        sys.exit(1)
    
    base_url = sys.argv[1]
    username = sys.argv[2]
    api_key = sys.argv[3]
    jql = sys.argv[4]
    
    # Validate the JQL
    result = validate_jql(base_url, username, api_key, jql)
    
    # Output result as JSON
    print(json.dumps(result))
    
    # Exit with appropriate code
    sys.exit(0 if result['valid'] else 1)

if __name__ == '__main__':
    main()

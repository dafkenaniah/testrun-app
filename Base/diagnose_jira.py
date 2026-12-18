#!/usr/bin/env python3
"""
Jira Connection Diagnostic Script
Comprehensive testing of Jira connectivity and authentication
"""

import sys
import json
import requests
from requests.auth import HTTPBasicAuth
import base64

def test_basic_connectivity(base_url):
    """Test basic connectivity to Jira server"""
    try:
        response = requests.get(base_url, timeout=10)
        return {
            'success': True,
            'status_code': response.status_code,
            'message': f'Server reachable (HTTP {response.status_code})'
        }
    except requests.exceptions.ConnectionError:
        return {
            'success': False,
            'message': 'Cannot connect to server - check URL and network'
        }
    except Exception as e:
        return {
            'success': False,
            'message': f'Connection error: {str(e)}'
        }

def test_server_info(base_url):
    """Test Jira server info endpoint"""
    try:
        info_url = f"{base_url}/rest/api/2/serverInfo"
        response = requests.get(info_url, timeout=10)
        
        if response.status_code == 200:
            data = response.json()
            return {
                'success': True,
                'server_title': data.get('serverTitle', 'Unknown'),
                'version': data.get('version', 'Unknown'),
                'build_number': data.get('buildNumber', 'Unknown')
            }
        else:
            return {
                'success': False,
                'status_code': response.status_code,
                'message': f'Server info failed: HTTP {response.status_code}'
            }
    except Exception as e:
        return {
            'success': False,
            'message': f'Server info error: {str(e)}'
        }

def test_authentication_methods(base_url, username, api_key):
    """Test different authentication methods"""
    results = {}
    
    # Method 1: Basic Auth with username:api_key
    try:
        auth_url = f"{base_url}/rest/api/2/myself"
        auth = HTTPBasicAuth(username, api_key)
        response = requests.get(auth_url, auth=auth, timeout=10)
        
        results['basic_auth'] = {
            'status_code': response.status_code,
            'success': response.status_code == 200,
            'response_text': response.text[:500] if response.text else 'No response text'
        }
        
        if response.status_code == 200:
            user_data = response.json()
            results['basic_auth']['user_info'] = {
                'name': user_data.get('name'),
                'displayName': user_data.get('displayName'),
                'emailAddress': user_data.get('emailAddress'),
                'active': user_data.get('active')
            }
    except Exception as e:
        results['basic_auth'] = {
            'success': False,
            'error': str(e)
        }
    
    # Method 2: Bearer Token (like original scripts)
    try:
        headers = {
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.3065.69'
        }
        response = requests.get(auth_url, headers=headers, timeout=10)
        
        results['bearer_auth'] = {
            'status_code': response.status_code,
            'success': response.status_code == 200,
            'response_text': response.text[:500] if response.text else 'No response text'
        }
        
        if response.status_code == 200:
            user_data = response.json()
            results['bearer_auth']['user_info'] = {
                'name': user_data.get('name'),
                'displayName': user_data.get('displayName'),
                'emailAddress': user_data.get('emailAddress'),
                'active': user_data.get('active')
            }
    except Exception as e:
        results['bearer_auth'] = {
            'success': False,
            'error': str(e)
        }
    
    # Method 3: Basic Auth header (manual)
    try:
        auth_string = base64.b64encode(f"{username}:{api_key}".encode()).decode()
        headers = {'Authorization': f'Basic {auth_string}'}
        response = requests.get(auth_url, headers=headers, timeout=10)
        
        results['basic_header_auth'] = {
            'status_code': response.status_code,
            'success': response.status_code == 200,
            'response_text': response.text[:500] if response.text else 'No response text'
        }
    except Exception as e:
        results['basic_header_auth'] = {
            'success': False,
            'error': str(e)
        }
    
    return results

def test_project_access(base_url, username, api_key, project_key='CB'):
    """Test access to specific project"""
    try:
        project_url = f"{base_url}/rest/api/2/project/{project_key}"
        headers = {
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.3065.69'
        }
        response = requests.get(project_url, headers=headers, timeout=10)
        
        return {
            'status_code': response.status_code,
            'success': response.status_code == 200,
            'message': f'Project {project_key} access: HTTP {response.status_code}',
            'response_text': response.text[:500] if response.text else 'No response text'
        }
    except Exception as e:
        return {
            'success': False,
            'error': str(e)
        }

def test_search_permissions(base_url, username, api_key):
    """Test search permissions with various queries"""
    queries = [
        'order by created DESC',
        'project is not empty',
        'assignee = currentUser()',
        'reporter = currentUser()'
    ]
    
    results = {}
    
    for query in queries:
        try:
            search_url = f"{base_url}/rest/api/2/search"
            params = {
                'jql': query,
                'maxResults': 1,
                'fields': 'key'
            }
            headers = {
                'Authorization': f'Bearer {api_key}',
                'Content-Type': 'application/json',
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36 Edg/133.0.3065.69'
            }
            response = requests.get(search_url, params=params, headers=headers, timeout=10)
            
            results[query] = {
                'status_code': response.status_code,
                'success': response.status_code == 200,
                'response_text': response.text[:300] if response.text else 'No response text'
            }
            
            if response.status_code == 200:
                data = response.json()
                results[query]['total_issues'] = data.get('total', 0)
                
        except Exception as e:
            results[query] = {
                'success': False,
                'error': str(e)
            }
    
    return results

def main():
    if len(sys.argv) != 4:
        print(json.dumps({
            'success': False,
            'message': 'Usage: diagnose_jira.py <base_url> <username> <api_key>'
        }))
        sys.exit(1)
    
    base_url = sys.argv[1]
    username = sys.argv[2]
    api_key = sys.argv[3]
    
    # Run comprehensive diagnostics
    diagnostics = {
        'timestamp': '2025-08-11T16:00:00Z',
        'base_url': base_url,
        'username': username,
        'api_key_length': len(api_key),
        'api_key_prefix': api_key[:10] + '...' if len(api_key) > 10 else api_key,
        'tests': {}
    }
    
    print("Running Jira diagnostics...", file=sys.stderr)
    
    # Test 1: Basic connectivity
    print("Testing basic connectivity...", file=sys.stderr)
    diagnostics['tests']['connectivity'] = test_basic_connectivity(base_url)
    
    # Test 2: Server info
    print("Testing server info...", file=sys.stderr)
    diagnostics['tests']['server_info'] = test_server_info(base_url)
    
    # Test 3: Authentication methods
    print("Testing authentication methods...", file=sys.stderr)
    diagnostics['tests']['authentication'] = test_authentication_methods(base_url, username, api_key)
    
    # Test 4: Project access
    print("Testing project access...", file=sys.stderr)
    diagnostics['tests']['project_access'] = test_project_access(base_url, username, api_key)
    
    # Test 5: Search permissions
    print("Testing search permissions...", file=sys.stderr)
    diagnostics['tests']['search_permissions'] = test_search_permissions(base_url, username, api_key)
    
    # Output results
    print(json.dumps(diagnostics, indent=2))
    
    # Determine overall success (use Bearer auth as primary method)
    auth_success = diagnostics['tests']['authentication']['bearer_auth'].get('success', False)
    sys.exit(0 if auth_success else 1)

if __name__ == '__main__':
    main()

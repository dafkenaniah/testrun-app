#!/usr/bin/env python3
"""
Smoke Test Creation Script
Creates smoke test plans in TestRail for specified consoles
"""

import sys
import json
import requests
from requests.auth import HTTPBasicAuth
from datetime import datetime

def create_smoke_tests(smoke_data_json):
    """
    Create smoke test plans in TestRail
    """
    try:
        # Parse smoke test data
        smoke_data = json.loads(smoke_data_json)
        consoles = smoke_data['consoles']
        cl_number = smoke_data['clNumber']
        project_id = smoke_data['projectId']
        suite_id = smoke_data['suiteId']
        excluded_cases = smoke_data.get('excludedCases', [])
        testrail_config = smoke_data.get('testRailConfig', {})
        
        if not testrail_config.get('url') or not testrail_config.get('username') or not testrail_config.get('password'):
            return {
                'success': False,
                'error': 'TestRail configuration missing'
            }
        
        # TestRail API setup
        api_url = f"{testrail_config['url']}/index.php?/api/v2"
        auth = HTTPBasicAuth(testrail_config['username'], testrail_config['password'])
        headers = {'Content-Type': 'application/json'}
        
        # Verify connection
        response = requests.get(f"{api_url}/get_projects", auth=auth, headers=headers, timeout=30)
        if response.status_code != 200:
            return {
                'success': False,
                'error': f'Failed to connect to TestRail: HTTP {response.status_code}'
            }
        
        # Get test cases from suite
        response = requests.get(f"{api_url}/get_cases/{project_id}&suite_id={suite_id}", auth=auth, headers=headers, timeout=30)
        if response.status_code != 200:
            return {
                'success': False,
                'error': f'Failed to get test cases: HTTP {response.status_code}'
            }
        
        all_cases = response.json()
        
        # Filter out excluded cases
        filtered_cases = [case for case in all_cases if case['id'] not in excluded_cases]
        
        # Console-specific filtering
        console_cases = {}
        for console in consoles:
            if console == 'nsw':
                # Nintendo Switch - exclude certain cases that don't apply
                nsw_excluded = [14339496, 14339497, 14339498, 14339499, 14339500]
                console_cases[console] = [case for case in filtered_cases if case['id'] not in nsw_excluded]
            else:
                # PS5 and XB2 get all filtered cases
                console_cases[console] = filtered_cases
        
        # Create test plans for each console
        created_plans = []
        current_date = datetime.now().strftime('%Y-%m-%d')
        
        for console in consoles:
            console_name = {
                'ps5': 'PlayStation 5',
                'xb2': 'Xbox Series S/X',
                'nsw': 'Nintendo Switch',
                'pc': 'PC'
            }.get(console, console.upper())
            
            # Create test plan
            plan_name = f"Smoke Test - {console_name} - CL {cl_number} - {current_date}"
            plan_data = {
                'name': plan_name,
                'description': f'Automated smoke test plan for {console_name} - CL {cl_number}\nCreated: {current_date}\nTotal cases: {len(console_cases[console])}'
            }
            
            response = requests.post(
                f"{api_url}/add_plan/{project_id}",
                auth=auth,
                headers=headers,
                json=plan_data,
                timeout=30
            )
            
            if response.status_code != 200:
                return {
                    'success': False,
                    'error': f'Failed to create test plan for {console}: {response.text}'
                }
            
            plan_info = response.json()
            plan_id = plan_info['id']
            
            # Add test run to the plan
            run_name = f"{console_name} Smoke Tests - CL {cl_number}"
            run_data = {
                'suite_id': int(suite_id),
                'name': run_name,
                'description': f'Smoke test run for {console_name} - CL {cl_number}',
                'case_ids': [case['id'] for case in console_cases[console]]
            }
            
            response = requests.post(
                f"{api_url}/add_plan_entry/{plan_id}",
                auth=auth,
                headers=headers,
                json=run_data,
                timeout=30
            )
            
            if response.status_code == 200:
                created_plans.append({
                    'id': plan_id,
                    'name': plan_name,
                    'console': console,
                    'caseCount': len(console_cases[console])
                })
            else:
                # Plan was created but run failed - still count as partial success
                created_plans.append({
                    'id': plan_id,
                    'name': plan_name,
                    'console': console,
                    'caseCount': 0,
                    'error': 'Failed to add test run'
                })
        
        return {
            'success': True,
            'createdPlans': created_plans,
            'totalCases': sum(len(cases) for cases in console_cases.values()),
            'excludedCount': len(excluded_cases)
        }
        
    except requests.exceptions.Timeout:
        return {
            'success': False,
            'error': 'Request timeout - check network connection'
        }
    except requests.exceptions.ConnectionError:
        return {
            'success': False,
            'error': 'Connection error - check TestRail URL and network'
        }
    except Exception as e:
        return {
            'success': False,
            'error': f'Smoke test creation error: {str(e)}'
        }

def main():
    if len(sys.argv) != 2:
        print(json.dumps({
            'success': False,
            'error': 'Usage: create_smoke_tests.py <temp_file_path>'
        }))
        sys.exit(1)
    
    temp_file_path = sys.argv[1]
    
    try:
        # Read smoke test data from temporary file
        with open(temp_file_path, 'r', encoding='utf-8') as f:
            smoke_data_json = f.read()
        
        # Debug logging
        print(json.dumps({
            'success': False,
            'debug': f'Read temp file, size: {len(smoke_data_json)} chars'
        }))
        
        # Parse and debug the data structure
        try:
            smoke_data = json.loads(smoke_data_json)
            print(json.dumps({
                'success': False,
                'debug': f'Parsed JSON, keys: {list(smoke_data.keys())}'
            }))
            
            if 'testRailConfig' in smoke_data:
                testrail_config = smoke_data['testRailConfig']
                if testrail_config:
                    print(json.dumps({
                        'success': False,
                        'debug': f'TestRail config found, keys: {list(testrail_config.keys())}'
                    }))
                else:
                    print(json.dumps({
                        'success': False,
                        'debug': 'TestRail config is null/empty'
                    }))
            else:
                print(json.dumps({
                    'success': False,
                    'debug': 'TestRail config key not found'
                }))
        except Exception as parse_error:
            print(json.dumps({
                'success': False,
                'debug': f'JSON parse error: {str(parse_error)}'
            }))
        
        # Create smoke tests
        result = create_smoke_tests(smoke_data_json)
        
        # Output result as JSON
        print(json.dumps(result))
        
        # Exit with appropriate code
        sys.exit(0 if result['success'] else 1)
        
    except FileNotFoundError:
        print(json.dumps({
            'success': False,
            'error': f'Temporary data file not found: {temp_file_path}'
        }))
        sys.exit(1)
    except Exception as e:
        print(json.dumps({
            'success': False,
            'error': f'Failed to read temporary data file: {str(e)}'
        }))
        sys.exit(1)

if __name__ == '__main__':
    main()

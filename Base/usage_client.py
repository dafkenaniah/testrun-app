import json
import sys
import os
import datetime
import requests
import getpass
import socket
import platform

def get_user_info():
    """Get user identification information"""
    try:
        # Get username
        username = getpass.getuser()
        
        # Get machine name
        machine_name = socket.gethostname()
        
        # Create user ID (combination of username and machine)
        user_id = f"{username}@{machine_name}"
        
        return {
            'user_id': user_id,
            'username': username,
            'machine_name': machine_name
        }
    except Exception as e:
        return {
            'user_id': 'unknown@unknown',
            'username': 'Unknown User',
            'machine_name': 'Unknown Machine'
        }

def send_usage_data(server_url, operation_type, time_saved, details=None):
    """Send usage data to centralized server"""
    try:
        # Get user info
        user_info = get_user_info()
        
        # Prepare data payload
        data = {
            'user_id': user_info['user_id'],
            'username': user_info['username'],
            'machine_name': user_info['machine_name'],
            'operation_type': operation_type,
            'time_saved': int(time_saved),
            'details': details or {},
            'app_version': '1.0.0',
            'timestamp': datetime.datetime.now().isoformat()
        }
        
        # Send to server with increased timeout and better error handling
        response = requests.post(
            f"{server_url}/api/usage",
            json=data,
            timeout=30,
            headers={'Content-Type': 'application/json'}
        )
        
        if response.status_code == 200:
            result = response.json()
            return {
                'success': True,
                'message': 'Usage data sent to server successfully',
                'server_response': result
            }
        else:
            return {
                'success': False,
                'error': f'Server returned status {response.status_code}: {response.text}'
            }
            
    except requests.exceptions.RequestException as e:
        return {
            'success': False,
            'error': f'Network error: {str(e)}'
        }
    except Exception as e:
        return {
            'success': False,
            'error': f'Unexpected error: {str(e)}'
        }

def main():
    """Main function for usage client"""
    if len(sys.argv) < 4:
        print(json.dumps({
            'success': False,
            'error': 'Usage: python usage_client.py <server_url> <operation_type> <time_saved> [details_json]'
        }))
        sys.exit(1)
    
    server_url = sys.argv[1]
    operation_type = sys.argv[2]
    time_saved = int(sys.argv[3])
    details = json.loads(sys.argv[4]) if len(sys.argv) > 4 else {}
    
    # Send usage data
    result = send_usage_data(server_url, operation_type, time_saved, details)
    
    print(json.dumps(result))
    sys.exit(0 if result['success'] else 1)

if __name__ == "__main__":
    main()

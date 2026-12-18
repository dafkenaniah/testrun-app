import requests
import datetime
import urllib3
import os
import logging
import sys
import json
from build_smoke_checks import is_viewer_case, is_playgo_case

# Disable SSL warnings
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# Set up logging
script_dir = os.path.dirname(os.path.abspath(__file__)) or '.'
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s',
    handlers=[logging.StreamHandler()]
)
logger = logging.getLogger("TestRail-Automation")

# Default TestRail configuration (from original script)
DEFAULT_TESTRAIL_URL = 'https://wwsqatestrail.wws.sony.com/testrail/'
DEFAULT_TESTRAIL_USERNAME = 'Kenneth.Davis@sony.com'
DEFAULT_TESTRAIL_PASSWORD = os.getenv("TESTRAIL_PASSWORD", "")
DEFAULT_PROJECT_ID = 250
DEFAULT_SUITE_ID = 262925

# Default console configurations
DEFAULT_CONSOLES = ['PS5', 'XB2', 'NSW']

# Default NSW Case IDs to exclude from PS5 and XB2 runs
DEFAULT_NSW_CASE_IDS_TO_EXCLUDE = [
    14339496, 14339497, 14339498, 14339499, 14339500,
    14339491, 14339492, 14339493, 14339494, 14339495
]

# Global configuration variables (will be set from frontend data or defaults)
TESTRAIL_URL = DEFAULT_TESTRAIL_URL
TESTRAIL_USERNAME = DEFAULT_TESTRAIL_USERNAME
TESTRAIL_PASSWORD = DEFAULT_TESTRAIL_PASSWORD
PROJECT_ID = DEFAULT_PROJECT_ID
SUITE_ID = DEFAULT_SUITE_ID
CONSOLES = DEFAULT_CONSOLES
NSW_CASE_IDS_TO_EXCLUDE = DEFAULT_NSW_CASE_IDS_TO_EXCLUDE

def api_request(method, endpoint, data=None):
    url = f"{TESTRAIL_URL}index.php?/api/v2/{endpoint}"
    try:
        response = requests.request(
            method,
            url,
            json=data,
            auth=(TESTRAIL_USERNAME, TESTRAIL_PASSWORD),
            verify=False
        )
        response.raise_for_status()
        
        if response.text:
            return response.json()
        else:
            logger.info(f"Empty response from API for {endpoint}")
            return None
    except requests.exceptions.RequestException as e:
        logger.error(f"API request failed for {endpoint}: {str(e)}")
        logger.error(f"Response status code: {response.status_code if hasattr(response, 'status_code') else 'N/A'}")
        logger.error(f"Response text: {response.text if hasattr(response, 'text') else 'N/A'}")
        return None

def create_test_plan(plan_name):
    logger.info(f"Creating new test plan: {plan_name}")
    
    data = {
        'name': plan_name,
        'description': 'Automated daily test plan for all consoles'
    }
    
    result = api_request('POST', f'add_plan/{PROJECT_ID}', data)
    
    if result:
        logger.info(f"Created new test plan: {plan_name} (ID: {result.get('id', 'Unknown')})")
        return result.get('id')
    else:
        logger.error(f"Failed to create test plan: {plan_name}")
        return None

def get_unique_cases_for_suite(suite_id):
    logger.info(f"Getting case IDs for suite {suite_id} in project {PROJECT_ID}")
    
    try:
        def collection(endpoint, name):
            items, offset = [], 0
            while True:
                page = api_request('GET', endpoint + f'&limit=250&offset={offset}')
                if isinstance(page, list):
                    return items + page
                if not isinstance(page, dict) or not isinstance(page.get(name), list):
                    raise ValueError(f'Could not read complete {name} list.')
                batch = page[name]
                items.extend(batch)
                if not page.get('_links', {}).get('next') and len(batch) < int(page.get('limit') or 250):
                    return items
                if not batch:
                    raise ValueError(f'Incomplete {name} pagination.')
                offset += len(batch)
        response = collection(f'get_cases/{PROJECT_ID}&suite_id={suite_id}', 'cases')
        sections = collection(f'get_sections/{PROJECT_ID}&suite_id={suite_id}', 'sections')
        section_map = {int(section['id']): section for section in sections}
        response = [case for case in response if not is_viewer_case(case, section_map)
                    and not is_playgo_case(case, section_map)]
        
        if response is None:
            logger.error(f"Failed to get cases for suite {suite_id} - API returned None")
            logger.error(f"This usually means the suite ID {suite_id} doesn't exist in project {PROJECT_ID}")
            logger.error(f"Please verify your Project ID and Suite ID configuration")
            return []
        
        if isinstance(response, list):
            case_ids = [case['id'] for case in response if isinstance(case, dict) and 'id' in case]
        elif isinstance(response, dict) and 'cases' in response:
            case_ids = [case['id'] for case in response['cases'] if isinstance(case, dict) and 'id' in case]
        else:
            logger.warning(f"Couldn't parse case IDs for suite {suite_id}")
            case_ids = []
        
        unique_ids = list(set(case_ids))
        logger.info(f"Found {len(unique_ids)} total unique case IDs for suite {suite_id}")
        return unique_ids
    except Exception as e:
        logger.error(f"Error getting cases for suite {suite_id}: {e}")
        return []

def validate_project_and_suite(project_id, suite_id):
    """Validate that the project and suite exist and are compatible"""
    logger.info(f"Validating Project ID {project_id} and Suite ID {suite_id}")
    
    # First, validate the project exists
    project_response = api_request('GET', f'get_project/{project_id}')
    if not project_response:
        logger.error(f"Project ID {project_id} does not exist or is not accessible")
        return False, f"Project ID {project_id} not found. Please check your project configuration."
    
    logger.info(f"Project validated: {project_response.get('name', 'Unknown Project')}")
    
    # Then, get all suites for the project to validate suite exists
    suites_response = api_request('GET', f'get_suites/{project_id}')
    if not suites_response:
        logger.error(f"Could not retrieve suites for project {project_id}")
        return False, f"Could not access suites for project {project_id}"
    
    # Check if our suite_id exists in the project
    suite_found = False
    available_suites = []
    
    if isinstance(suites_response, list):
        for suite in suites_response:
            available_suites.append(f"{suite.get('id')} - {suite.get('name', 'Unnamed')}")
            if suite.get('id') == int(suite_id):
                suite_found = True
                logger.info(f"Suite validated: {suite.get('name', 'Unknown Suite')}")
                break
    
    if not suite_found:
        logger.error(f"Suite ID {suite_id} not found in project {project_id}")
        logger.error(f"Available suites in project {project_id}:")
        for suite_info in available_suites[:10]:  # Show first 10 suites
            logger.error(f"  - {suite_info}")
        if len(available_suites) > 10:
            logger.error(f"  ... and {len(available_suites) - 10} more suites")
        
        return False, f"Suite ID {suite_id} does not exist in project {project_id}. Available suites: {', '.join(available_suites[:5])}"
    
    return True, "Project and suite validation successful"

def add_run_to_plan(plan_id, suite_id, run_name, case_ids):
    logger.info(f"Adding run '{run_name}' to plan {plan_id}")
    
    if case_ids:
        data = {
            'suite_id': suite_id,
            'name': run_name,
            'include_all': False,
            'case_ids': case_ids
        }
        logger.info(f"Using {len(case_ids)} specific case IDs")
    else:
        data = {
            'suite_id': suite_id,
            'name': run_name,
            'include_all': True
        }
        logger.info("Using include_all=True (all cases in suite)")
    
    result = api_request('POST', f'add_plan_entry/{plan_id}', data)
    
    if result and 'runs' in result and isinstance(result['runs'], list) and len(result['runs']) > 0:
        logger.info(f"Added test run to plan: {run_name} (ID: {result['runs'][0].get('id', 'Unknown')})")
        return result['runs'][0].get('id')
    else:
        logger.error(f"Failed to add test run to plan: {run_name}")
        logger.error(f"API response: {result}")
        return None

def load_frontend_config(config_data):
    """Load configuration from frontend data, using defaults for missing values"""
    global TESTRAIL_URL, TESTRAIL_USERNAME, TESTRAIL_PASSWORD, PROJECT_ID, SUITE_ID, CONSOLES, NSW_CASE_IDS_TO_EXCLUDE
    
    # Load TestRail configuration
    if 'testRailConfig' in config_data and config_data['testRailConfig']:
        testrail_config = config_data['testRailConfig']
        TESTRAIL_URL = testrail_config.get('url', DEFAULT_TESTRAIL_URL)
        TESTRAIL_USERNAME = testrail_config.get('username', DEFAULT_TESTRAIL_USERNAME)
        TESTRAIL_PASSWORD = testrail_config.get('password', DEFAULT_TESTRAIL_PASSWORD)
        # Note: projectId and suiteId come from the main config, not testRailConfig
    
    # Load project and suite configuration
    PROJECT_ID = int(config_data.get('projectId', DEFAULT_PROJECT_ID))
    SUITE_ID = int(config_data.get('suiteId', DEFAULT_SUITE_ID))
    
    # Load console configuration (map frontend console names to script format)
    if 'consoles' in config_data and config_data['consoles']:
        frontend_consoles = config_data['consoles']
        CONSOLES = []
        for console in frontend_consoles:
            if console.lower() == 'ps5':
                CONSOLES.append('PS5')
            elif console.lower() == 'xb2':
                CONSOLES.append('XB2')
            elif console.lower() == 'nsw':
                CONSOLES.append('NSW')
            elif console.lower() == 'pc':
                CONSOLES.append('PC')
    
    # Load excluded cases configuration
    if 'excludedCases' in config_data and config_data['excludedCases']:
        NSW_CASE_IDS_TO_EXCLUDE = config_data['excludedCases']
    
    logger.info(f"Configuration loaded - URL: {TESTRAIL_URL}, Project: {PROJECT_ID}, Suite: {SUITE_ID}")
    logger.info(f"Consoles: {CONSOLES}, Excluded cases: {len(NSW_CASE_IDS_TO_EXCLUDE)}")

def create_daily_test_plan(cl_number):
    logger.info(f"Running script at {datetime.datetime.now()}")
    
    # Validate project and suite configuration before proceeding
    is_valid, validation_message = validate_project_and_suite(PROJECT_ID, SUITE_ID)
    if not is_valid:
        logger.error(f"Configuration validation failed: {validation_message}")
        return {
            'success': False,
            'error': f'Configuration Error: {validation_message}'
        }
    
    logger.info("Project and suite configuration validated successfully")
    
    date_str = datetime.date.today().strftime("%d-%b-%y").upper()
    title_name = {
        228: 'MLB 26',
        250: 'MLB 27'
    }.get(PROJECT_ID, f'Project {PROJECT_ID}')
    plan_name = f"{title_name} Full Smoke Checks {date_str} CL:{cl_number}"
    
    plan_id = create_test_plan(plan_name)
    if plan_id:
        case_ids = get_unique_cases_for_suite(SUITE_ID)
        
        # Additional validation: ensure we have test cases
        if not case_ids:
            logger.error("No test cases found - cannot create test runs")
            return {
                'success': False,
                'error': f'No test cases found in suite {SUITE_ID}. Please check your suite configuration or ensure the suite contains test cases.'
            }
        
        run_ids = []
        created_plans = []
        
        for console in CONSOLES:
            run_name = f"{console} Full Smoke Checks {date_str} CL:{cl_number}"
            
            if console in ['PS5', 'XB2']:
                filtered_case_ids = [case_id for case_id in case_ids if case_id not in NSW_CASE_IDS_TO_EXCLUDE]
            else:  # NSW or PC
                filtered_case_ids = case_ids
            
            run_id = add_run_to_plan(plan_id, SUITE_ID, run_name, filtered_case_ids)
            if run_id:
                run_ids.append(run_id)
                created_plans.append({
                    'id': plan_id,
                    'name': plan_name,
                    'console': console.lower(),
                    'caseCount': len(filtered_case_ids)
                })
            else:
                logger.error(f"Failed to add run for {console} to the test plan.")
        
        if run_ids:
            logger.info(f"Successfully created test plan (ID: {plan_id}) with runs:")
            for run_id in run_ids:
                logger.info(f"Run ID: {run_id}")
                logger.info(f"TestRail URL: {TESTRAIL_URL}index.php?/runs/view/{run_id}")
            
            return {
                'success': True,
                'createdPlans': created_plans,
                'totalCases': len(case_ids),
                'excludedCount': len(NSW_CASE_IDS_TO_EXCLUDE),
                'planId': plan_id,
                'url': f"{TESTRAIL_URL}index.php?/plans/view/{plan_id}"
            }
        else:
            logger.error("Failed to add any runs to the test plan.")
            return {
                'success': False,
                'error': 'Failed to add any runs to the test plan'
            }
    else:
        logger.error("Failed to create test plan. Aborting run creation.")
        return {
            'success': False,
            'error': 'Failed to create test plan'
        }

def main():
    """Main function that handles both command line and frontend execution"""
    if len(sys.argv) == 2:
        # Called from frontend with temp file
        temp_file_path = sys.argv[1]
        
        try:
            # Read configuration from temporary file
            with open(temp_file_path, 'r', encoding='utf-8') as f:
                config_data = json.loads(f.read())
            
            # Load configuration
            load_frontend_config(config_data)
            
            # Get CL number from config
            cl_number = config_data.get('clNumber', '')
            
            if not cl_number:
                result = {
                    'success': False,
                    'error': 'CL number is required'
                }
            else:
                # Create smoke tests
                result = create_daily_test_plan(cl_number)
            
            # Output result as JSON for frontend
            print(json.dumps(result))
            sys.exit(0 if result.get('success', False) else 1)
            
        except FileNotFoundError:
            print(json.dumps({
                'success': False,
                'error': f'Temporary data file not found: {temp_file_path}'
            }))
            sys.exit(1)
        except Exception as e:
            print(json.dumps({
                'success': False,
                'error': f'Failed to process configuration: {str(e)}'
            }))
            sys.exit(1)
    else:
        # Called from command line (original behavior)
        cl_number = input("Enter the CL number: ")
        result = create_daily_test_plan(cl_number)
        if result and result.get('success', False):
            logger.info(f"Test plan created successfully. URL: {result['url']}")
        else:
            logger.error("Failed to create test plan.")

if __name__ == "__main__":
    main()

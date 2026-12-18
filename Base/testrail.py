import csv
import os
import requests
import json
from collections import defaultdict
from datetime import datetime
import urllib3
import time

# Disable SSL warnings
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

# TestRail API configuration
TESTRAIL_URL = 'https://wwsqatestrail.wws.sony.com/testrail/'
TESTRAIL_USERNAME = 'Kenneth.Davis@sony.com'
TESTRAIL_PASSWORD = os.getenv("TESTRAIL_PASSWORD", "")
PROJECT_ID = 228
TEMPLATE_ID = 1

# Path to the CSV file from the first script
CSV_FILE_PATH = os.path.join(os.path.expanduser('~'), 'Documents', 'Scripts and Automations', 'rmi sweep.csv')

# Mapping for custom fields
CLASS_MAPPING = {"a": "1", "b": "2", "c": "3"}
COMPTAGS_MAPPING = {
    "nintendo switch": "124", 
    "ps5": "119", 
    "xb2": "123",  
    "xbox series s": "121",
    "xbox series x": "125",
    "xbs": "121",
    "xbx": "125"
}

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
        return response.json() if response.text else None
    except requests.exceptions.RequestException as e:
        print(f"API request failed for {endpoint}: {str(e)}")
        print(f"Response status code: {response.status_code if hasattr(response, 'status_code') else 'N/A'}")
        print(f"Response text: {response.text if hasattr(response, 'text') else 'N/A'}")
        return None

def create_test_plan(name):
    print(f"Creating test plan: {name}")
    return api_request('POST', f'add_plan/{PROJECT_ID}', {'name': name})

def create_suite(name):
    print(f"Creating suite: {name}")
    return api_request('POST', f'add_suite/{PROJECT_ID}', {'name': name})

def create_section(suite_id, name):
    print(f"Creating section: {name} in suite {suite_id}")
    return api_request('POST', f'add_section/{PROJECT_ID}', {'suite_id': suite_id, 'name': name})

def create_test_case(section_id, case_data):
    print(f"Creating test case: {case_data['title']} in section {section_id}")
    
    # Process platforms into tags
    platform_tags = []
    platforms_string = case_data['platforms']
    
    # Check for PS5
    if 'ps5' in platforms_string.lower():
        platform_tags.append(COMPTAGS_MAPPING["ps5"])
    
    # Check for Nintendo Switch
    if any(term in platforms_string.lower() for term in ['nintendo', 'switch', 'nsw']):
        platform_tags.append(COMPTAGS_MAPPING["nintendo switch"])
    
    # Check for Xbox platforms
    if 'xbox series s' in platforms_string.lower():
        platform_tags.append(COMPTAGS_MAPPING["xbox series s"])
    
    if 'xbox series x' in platforms_string.lower():
        platform_tags.append(COMPTAGS_MAPPING["xbox series x"])
    
    if any(term in platforms_string.lower() for term in ['xbox series s/x', 'xb2']):
        platform_tags.append(COMPTAGS_MAPPING["xb2"])
    
    # Remove duplicates
    platform_tags = list(set(platform_tags))
    
    data = {
        'title': case_data['title'],
        'template_id': TEMPLATE_ID,
        'type_id': 1,
        'priority_id': 2,
        'refs': case_data['refs'],
        'custom_class': CLASS_MAPPING.get(case_data['class'].lower(), None),
        'custom_comptags': platform_tags if platform_tags else None
    }
    
    return api_request('POST', f'add_case/{section_id}', data)

def add_run_to_plan(plan_id, suite_id, name, case_ids):
    print(f"Adding run '{name}' with {len(case_ids)} cases")
    return api_request('POST', f'add_plan_entry/{plan_id}', {
        'suite_id': suite_id,
        'name': name,
        'include_all': False,
        'case_ids': case_ids
    })

def get_or_create_section(suite_id, section_name):
    sections = api_request('GET', f'get_sections/{PROJECT_ID}&suite_id={suite_id}')
    if isinstance(sections, list):
        for section in sections:
            if section['name'] == section_name:
                return section['id']
    new_section = create_section(suite_id, section_name)
    return new_section['id'] if new_section else None

def process_csv_file():
    if not os.path.exists(CSV_FILE_PATH):
        print(f"CSV file not found: {CSV_FILE_PATH}")
        return None
    
    # Create a dictionary to store bugs by class
    bugs_by_class = defaultdict(list)
    
    # Track processed issues to avoid duplicates
    processed_issues = set()
    
    encodings_to_try = ['utf-8', 'Windows-1252', 'ISO-8859-1']
    
    for encoding in encodings_to_try:
        try:
            with open(CSV_FILE_PATH, 'r', encoding=encoding) as csv_file:
                csv_reader = csv.DictReader(csv_file)
                print(f"CSV Headers:", csv_reader.fieldnames)
                
                # Create a mapping for column names to handle different formats
                column_mapping = {}
                for header in csv_reader.fieldnames:
                    header_lower = header.lower()
                    if 'issue key' in header_lower or 'key' in header_lower:
                        column_mapping['issue_key'] = header
                    elif 'summary' in header_lower:
                        column_mapping['summary'] = header
                    elif any(x in header_lower for x in ['platform', 'section']):
                        column_mapping['platform'] = header
                    elif 'class' in header_lower:
                        column_mapping['class'] = header

                print(f"Column mapping: {column_mapping}")
                
                # Reset file pointer to start
                csv_file.seek(0)
                next(csv_reader)  # Skip header row
                
                # Count rows to verify we're reading data
                row_count = 0
                
                for row in csv_reader:
                    row_count += 1
                    # Get values using our mapped column names
                    issue_key = row.get(column_mapping.get('issue_key', ''), 'unknown')
                    
                    # Skip duplicates
                    if issue_key in processed_issues:
                        continue
                    
                    # Mark this issue as processed
                    processed_issues.add(issue_key)
                    
                    summary = row.get(column_mapping.get('summary', ''), f"Unknown Issue {issue_key}")
                    platform_field = row.get(column_mapping.get('platform', ''), '')
                    
                    # Get the class value with a default of 'C' if not found
                    class_field = row.get(column_mapping.get('class', ''), '')
                    if class_field and class_field.strip():
                        # Extract just the first character if it's like "A - Priority"
                        class_value = class_field.strip()[0].upper()
                        if class_value not in ['A', 'B', 'C']:
                            class_value = 'C'  # Default to C if not valid
                    else:
                        class_value = 'C'  # Default to C if field is empty
                    
                    print(f"Processing bug: {issue_key} - {summary} (Class {class_value})")
                    
                    # Store the bug with its class
                    bugs_by_class[class_value].append({
                        'refs': issue_key,
                        'title': summary,
                        'class': class_value,
                        'platforms': platform_field
                    })
                
                print(f"Successfully read the CSV file using {encoding} encoding.")
                print(f"Total rows processed: {row_count}")
                break
        except UnicodeDecodeError:
            print(f"Failed to read the CSV file with {encoding} encoding. Trying next...")
        except Exception as e:
            print(f"Unexpected error processing CSV: {str(e)}")
            import traceback
            traceback.print_exc()
            return None
    else:
        print(f"Failed to read the CSV file with any encoding.")
        return None
    
    return bugs_by_class

def create_test_runs_for_class(plan_id, bug_class, suite_id, case_platform_map):
    """Create appropriate test runs based on bug class and platforms"""
    print(f"\n=== Creating test runs for {bug_class} bugs ===")
    
    today = datetime.now().strftime("%Y-%m-%d")
    
    if bug_class == 'A':
        # For A bugs, create platform-specific runs
        platforms = {
            'PS5': ['ps5'],
            'XBS': ['xbox series s', 'series s'],
            'XBX': ['xbox series x', 'series x'],
            'NSW': ['nintendo', 'nsw', 'switch']
        }
    else:  # B and C bugs
        # For B/C bugs, group Xbox platforms
        platforms = {
            'PS5': ['ps5'],
            'XB2': ['xbox', 'xb2', 'series'],
            'NSW': ['nintendo', 'nsw', 'switch']
        }
    
    for platform_code, keywords in platforms.items():
        # Find cases that match this platform for this bug class
        platform_cases = set()
        
        for case_id, case_data in case_platform_map.items():
            if case_data['class'] != bug_class:
                continue
            
            platforms_str = case_data['platforms'].lower()
            # Check if any platform string contains any of our keywords
            if any(keyword in platforms_str for keyword in keywords):
                platform_cases.add(case_id)
        
        platform_cases = list(platform_cases)  # Convert to list for API call
        
        if platform_cases:
            # Use "RMI Move to 26 sweep" in the name as requested
            run_name = f"{platform_code} RMI Move to 26 sweep ({today}) CL: "
            print(f"Creating run '{run_name}' with {len(platform_cases)} cases")
            run = add_run_to_plan(plan_id, suite_id, run_name, platform_cases)
            if not run:
                print(f"Failed to create run: {run_name}")

def main():
    """Main function to process CSV and create test runs"""
    print("\n====== STARTING RMI MOVE TO 26 SWEEP TEST PLAN CREATION ======\n")

    # Check if the CSV file exists
    if not os.path.exists(CSV_FILE_PATH):
        print(f"Error: CSV file not found at {CSV_FILE_PATH}")
        return

    # Process the CSV file and organize bugs by class
    bugs_by_class = process_csv_file()
    if not bugs_by_class:
        print("No valid data found in the CSV file. Exiting.")
        return

    # Create a test plan
    today = datetime.now().strftime("%Y-%m-%d")
    plan_name = f"RMI Move to 26 sweep ({today}) CL: "
    test_plan = create_test_plan(plan_name)
    
    if not test_plan:
        print("Failed to create test plan. Exiting.")
        return
    
    plan_id = test_plan['id']
    print(f"Created test plan with ID: {plan_id}")
    
    # Create a single suite for all bugs
    suite_name = f"RMI Move to 26 sweep Suite ({today})"
    suite = create_suite(suite_name)
    
    if not suite:
        print("Failed to create suite. Exiting.")
        return
    
    suite_id = suite['id']
    
    # Track case IDs with their platform and class info for creating runs
    case_platform_map = {}
    
    # Process each bug class
    for bug_class in ['A', 'B', 'C']:
        if bug_class in bugs_by_class:
            bugs = bugs_by_class[bug_class]
            print(f"\nProcessing {len(bugs)} Class {bug_class} bugs...")
            
            # Group bugs by section (platform)
            sections = defaultdict(list)
            for bug in bugs:
                platform = bug['platforms'] if bug['platforms'] else "Unknown Platform"
                sections[platform].append(bug)
            
            # Create test cases for each section
            for section_name, section_bugs in sections.items():
                print(f"  Creating section: {section_name}")
                section_id = get_or_create_section(suite_id, section_name)
                
                if section_id is None:
                    print(f"  Skipping section {section_name} due to creation failure.")
                    continue
                
                for bug in section_bugs:
                    test_case = create_test_case(section_id, bug)
                    if test_case:
                        case_id = test_case['id']
                        # Store case with its platform and class info
                        case_platform_map[case_id] = {
                            'platforms': bug['platforms'],
                            'class': bug_class
                        }
                        print(f"    Created test case: {bug['title']} (ID: {case_id})")
                        time.sleep(0.1)  # Brief pause to avoid API rate limits
                    else:
                        print(f"    Failed to create test case: {bug['title']}")
    
    # Create test runs for each class
    for bug_class in ['A', 'B', 'C']:
        if bug_class in bugs_by_class and bugs_by_class[bug_class]:
            create_test_runs_for_class(plan_id, bug_class, suite_id, case_platform_map)
    
    print(f"\n====== COMPLETED RMI MOVE TO 26 SWEEP TEST PLAN CREATION ======")
    print(f"Test plan created: {plan_name} (ID: {plan_id})")
    print(f"TestRail URL: {TESTRAIL_URL}index.php?/plans/view/{plan_id}")

if __name__ == "__main__":
    main()

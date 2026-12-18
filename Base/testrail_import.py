import sys
import json
import csv
import io
import requests
import urllib3
import time
import re
from datetime import datetime
from collections import defaultdict

# Disable SSL warnings
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

PS5_PLATFORM_FILTER_KEYWORDS = ['ps5', 'playstation 5']
XBOX_PLATFORM_FILTER_KEYWORDS = ['xbox', 'xbs', 'xbx', 'series s', 'series x']
NSW_PLATFORM_FILTER_KEYWORDS = ['nintendo switch', 'nsw', 'ns2', 'switch', 'nintendo']
PC_PLATFORM_FILTER_KEYWORDS = ['pc', 'steam', 'windows']
UNKNOWN_PLATFORM_FALLBACK_GROUPS = ['PS5', 'XBS', 'XBX', 'NSW']
PLATFORM_CODE_ORDER = ('PS5', 'XBS', 'XBX', 'NSW', 'PC')
PLATFORM_DISPLAY_NAMES = {
    'PS5': 'PS5',
    'XBS': 'Xbox Series S',
    'XBX': 'Xbox Series X',
    'NSW': 'Nintendo Switch',
    'PC': 'PC'
}

def platform_codes_from_text(value):
    """Recognize platform names used by Jira's multi-select fields."""
    text = str(value or '').lower()
    codes = set()
    if re.search(r'\bps5\b|\bplaystation\s*5\b|\bplaystation\b(?!\s*4\b)', text):
        codes.add('PS5')
    if re.search(r'\b(?:nsw|ns2|nintendo|switch)\b', text):
        codes.add('NSW')
    if re.search(r'\b(?:pc|steam|windows)\b', text):
        codes.add('PC')
    if re.search(r'\b(?:xbs|(?:xbox\s+)?series\s+s)\b', text):
        codes.add('XBS')
    if re.search(r'\b(?:xbx|(?:xbox\s+)?series\s+x)\b', text):
        codes.add('XBX')

    # A generic Xbox option, XB2, or combined S/X option covers both consoles.
    if re.search(r'\b(?:xbox\s+)?series\s+[sx]\s*[/|&+]\s*[sx]\b', text):
        codes.update(('XBS', 'XBX'))
    without_specific_xbox = re.sub(r'\b(?:xbox\s+)?series\s+[sx]\b', '', text)
    if re.search(r'\b(?:xbox|xb2)\b', without_specific_xbox):
        codes.update(('XBS', 'XBX'))
    return codes

def exclude_verified_platforms(platforms_value, builds_verified):
    """Keep source platform labels except those checked in Builds Verified."""
    platforms = str(platforms_value or '')
    verified_codes = platform_codes_from_text(builds_verified)
    if not verified_codes:
        return platforms

    kept = []
    for label in re.split(r'\s*[,;]\s*', platforms):
        label = label.strip()
        if not label:
            continue
        label_codes = platform_codes_from_text(label)
        eligible_codes = label_codes - verified_codes
        if eligible_codes == label_codes:
            kept.append(label)
        elif eligible_codes:
            # A combined label (for example, Xbox Series S/X) needs a single
            # remaining platform label when only one variant was verified.
            kept.extend(PLATFORM_DISPLAY_NAMES[code] for code in PLATFORM_CODE_ORDER if code in eligible_codes)
    return ', '.join(kept)

def is_builds_verified_header(header):
    normalized = re.sub(r"[^a-z0-9]+", " ", str(header or "").lower()).strip()
    normalized = re.sub(r"^custom field ", "", normalized)
    return normalized in {
        "builds verified", "build verified", "verified builds", "verified build",
        "customfield 11113",
    }

def has_confirmation_count(value):
    """Low-frequency bugs repeat confirmation whenever the counter is set."""
    return value is not None and bool(str(value).strip())

def debug_print(message):
    """Print debug message as JSON for Electron to parse"""
    print(json.dumps({"debug": message}))

def error_print(message):
    """Print error message as JSON for Electron to parse"""
    print(json.dumps({"error": message}))

def success_print(data):
    """Print success message as JSON for Electron to parse"""
    print(json.dumps({"success": True, "data": data}))

def platform_text_has_ps5(platforms_value):
    """Return True only when the source platform text explicitly includes PS5."""
    platforms_str = str(platforms_value or '').lower()
    return any(keyword in platforms_str for keyword in PS5_PLATFORM_FILTER_KEYWORDS)

def platform_text_has_xbox(platforms_value):
    """Return True when the platform text explicitly includes an Xbox platform."""
    platforms_str = str(platforms_value or '').lower()
    return any(keyword in platforms_str for keyword in XBOX_PLATFORM_FILTER_KEYWORDS)

def platform_text_has_nsw(platforms_value):
    """Return True when the platform text explicitly includes Nintendo Switch."""
    platforms_str = str(platforms_value or '').lower()
    return any(keyword in platforms_str for keyword in NSW_PLATFORM_FILTER_KEYWORDS)

def select_priority_run_platforms(platforms_value, matched_platforms, verified_platforms=None):
    """Select one run platform using PS5, then Xbox, then NSW-only priority."""
    matched_set = set(matched_platforms)
    verified_platforms = set(verified_platforms or [])
    has_ps5 = platform_text_has_ps5(platforms_value)
    has_xbox = platform_text_has_xbox(platforms_value)
    has_nsw = platform_text_has_nsw(platforms_value)

    if has_ps5 and 'PS5' in matched_set:
        return ['PS5'], 'PS5'

    if has_xbox and ({'XBS', 'XBX', 'XBS/XBX'} & matched_set):
        # A combined Xbox run would imply a verified variant still needs work.
        if verified_platforms & {'XBS', 'XBX'}:
            for variant in ('XBS', 'XBX'):
                if variant in matched_set:
                    return [variant], 'Xbox'
        return ['XBS/XBX'], 'Xbox'

    if has_nsw and not has_ps5 and not has_xbox and 'NSW' in matched_set:
        return ['NSW'], 'NSW'

    return [], None

def resolve_run_platform_filter(options):
    """Resolve mutually exclusive run filters with include-only modes first."""
    if options.get('nswRunsOnly', False):
        return 'NSW'
    if options.get('xboxNswFallbackRuns', False):
        return 'PS5_XBOX_NSW'
    if options.get('ps5RunsOnly', False):
        return 'PS5'
    return None

def api_request(base_url, username, password, method, endpoint, data=None):
    """Make API request to TestRail - using the working function from testrail.py"""
    url = f"{base_url}index.php?/api/v2/{endpoint}"
    try:
        response = requests.request(
            method,
            url,
            json=data,
            auth=(username, password),
            verify=False,
            timeout=30
        )
        response.raise_for_status()
        return response.json() if response.text else None
    except requests.exceptions.RequestException as e:
        debug_print(f"API request failed for {endpoint}: {str(e)}")
        return None


def parse_optional_suite_id(value):
    """Accept a blank new-suite choice or a positive numeric existing ID."""
    text = '' if value is None else str(value).strip()
    if not text:
        return None
    if not re.fullmatch(r'[0-9]+', text) or int(text) <= 0:
        raise ValueError('Suite ID must be a positive whole number, or blank to create a new suite.')
    return int(text)


def validate_existing_suite(config, suite_id):
    """Confirm the selected suite belongs to this project before any write."""
    suite = api_request(
        config['url'], config['username'], config['password'],
        'GET', f'get_suite/{suite_id}', None
    )
    if not isinstance(suite, dict):
        raise ValueError('The selected Suite ID could not be opened. Check the ID and your TestRail access.')
    expected_project = str(config.get('projectId') or '').strip()
    actual_project = str(suite.get('project_id') or '').strip()
    actual_suite = str(suite.get('id') or '').strip()
    if not re.fullmatch(r'[0-9]+', expected_project) or int(expected_project) <= 0:
        raise ValueError('Project ID must be a positive whole number before selecting an existing suite.')
    if not re.fullmatch(r'[0-9]+', actual_suite) or int(actual_suite) != suite_id:
        raise ValueError('TestRail returned a different suite. Check the selected Suite ID before importing.')
    if not re.fullmatch(r'[0-9]+', actual_project) or int(actual_project) != int(expected_project):
        raise ValueError('The selected Suite ID does not belong to this Project ID. No TestRail content was created.')


def create_test_plan(config, name):
    """Create a test plan in TestRail - using working function from testrail.py"""
    debug_print(f"Creating test plan: {name}")
    return api_request(
        config['url'], config['username'], config['password'],
        'POST', f"add_plan/{config['projectId']}", {'name': name}
    )

def create_suite(config, name):
    """Create a suite in TestRail - using working function from testrail.py"""
    debug_print(f"Creating suite: {name}")
    return api_request(
        config['url'], config['username'], config['password'],
        'POST', f"add_suite/{config['projectId']}", {'name': name}
    )

def create_section(config, suite_id, name):
    """Create a section in TestRail - using working function from testrail.py"""
    debug_print(f"Creating section: {name} in suite {suite_id}")
    return api_request(
        config['url'], config['username'], config['password'],
        'POST', f"add_section/{config['projectId']}", 
        {'suite_id': suite_id, 'name': name}
    )

def sanitize_title(title, max_length=250):
    """Sanitize and truncate title for TestRail API compatibility"""
    if not title:
        return "Untitled Test Case"
    
    # Remove problematic characters that can cause API issues
    import re
    
    # Replace multiple whitespace with single space
    title = re.sub(r'\s+', ' ', title)
    
    # Remove or replace problematic characters
    title = title.replace('\r', ' ').replace('\n', ' ').replace('\t', ' ')
    
    # Remove HTML-like tags if present
    title = re.sub(r'<[^>]+>', '', title)
    
    # Remove excessive special characters but keep basic punctuation
    title = re.sub(r'[^\w\s\-\.\,\:\;\(\)\[\]\'\"]+', ' ', title)
    
    # Clean up multiple spaces again
    title = re.sub(r'\s+', ' ', title).strip()
    
    # Truncate if too long, but try to break at word boundaries
    if len(title) > max_length:
        # Try to truncate at last complete word before limit
        truncated = title[:max_length]
        last_space = truncated.rfind(' ')
        if last_space > max_length * 0.8:  # If we can save at least 20% by breaking at word
            title = truncated[:last_space] + "..."
        else:
            title = truncated + "..."
    
    return title

def create_test_case(config, section_id, case_data, platform_mappings, case_field_map=None):
    """Create a test case in TestRail with robust error handling and universal compatibility"""
    
    # Sanitize the title first
    original_title = case_data.get('title', 'Untitled')
    sanitized_title = sanitize_title(original_title)
    
    debug_print(f"Creating test case: {sanitized_title} in section {section_id}")
    
    # Process platforms into tags - using both working logic AND user config
    platform_tags = []
    platforms_string = case_data.get('platforms', '').lower()
    
    # Default mapping from working testrail.py (fallback)
    default_mapping = {
        "nintendo switch": "124", 
        "ps5": "119", 
        "xb2": "123",  
        "xbox series s": "121",
        "xbox series x": "125",
        "xbs": "121",
        "xbx": "125",
        "nsw": "124",
        "ns2": "124",
        "pc": "126"
    }
    
    # Use user-provided platform mappings if available, otherwise use defaults
    effective_mapping = platform_mappings if platform_mappings else default_mapping
    
    # Check each platform mapping
    for platform_key, platform_id in effective_mapping.items():
        platform_key_lower = platform_key.lower()
        if platform_key_lower in platforms_string:
            platform_tags.append(platform_id)
    
    # Additional checks for common variations (from working testrail.py)
    if 'ps5' in platforms_string:
        platform_tags.append(effective_mapping.get('ps5', '119'))
    
    if platform_text_has_nsw(platforms_string):
        platform_tags.append(
            effective_mapping.get('ns2',
                effective_mapping.get('nsw', effective_mapping.get('nintendo switch', '124')))
        )
    
    if any(term in platforms_string for term in ['xbox', 'xb2']):
        platform_tags.append(effective_mapping.get('xb2', '123'))

    if any(term in platforms_string for term in PC_PLATFORM_FILTER_KEYWORDS):
        platform_tags.append(effective_mapping.get('pc', '126'))
    
    # Remove duplicates
    platform_tags = list(set(platform_tags))
    
    # Class mapping from working testrail.py
    CLASS_MAPPING = {"a": "1", "b": "2", "c": "3"}
    
    # Sanitize refs field as well
    refs = case_data.get('refs', '')
    if len(refs) > 100:  # TestRail refs field has limits too
        refs = refs[:100]
    
    # Build the data payload with failsafes
    data = {
        'title': sanitized_title,
        'template_id': 1,  # TEMPLATE_ID from working script
        'type_id': 1,
        'priority_id': 2,
        'refs': refs,
        'custom_class': CLASS_MAPPING.get(case_data.get('class', '').lower(), None),
        'custom_steps': case_data.get('steps', None),
        'custom_comptags': platform_tags if platform_tags else None
    }

    # Add notes field if available in this TestRail instance
    notes_value = case_data.get('notes')
    if notes_value and case_field_map:
        notes_field = case_field_map.get('notes')
        if notes_field:
            data[notes_field] = notes_value
    
    # Remove None values to avoid API issues
    data = {k: v for k, v in data.items() if v is not None}
    
    # Try to create the test case with retry logic
    max_retries = 3
    for attempt in range(max_retries):
        try:
            result = api_request(
                config['url'], config['username'], config['password'],
                'POST', f"add_case/{section_id}", data
            )
            
            if result:
                return result
            
            # If first attempt failed, try with even shorter title
            if attempt == 0 and len(sanitized_title) > 100:
                data['title'] = sanitize_title(original_title, 100)
                debug_print(f"Retrying with shorter title: {data['title']}")
                continue
            
            # If second attempt failed, try with minimal title
            if attempt == 1:
                issue_key = case_data.get('refs', 'Unknown')
                data['title'] = f"Test Case {issue_key}"[:50]
                debug_print(f"Retrying with minimal title: {data['title']}")
                continue
                
        except Exception as e:
            debug_print(f"Attempt {attempt + 1} failed: {str(e)}")
            if attempt == max_retries - 1:
                debug_print(f"All attempts failed for test case: {sanitized_title}")
                return None
            
            # Wait a bit before retry
            time.sleep(0.5)
    
    return None

def add_run_to_plan(config, plan_id, suite_id, name, case_ids):
    """Add a test run to a test plan - using working function from testrail.py"""
    debug_print(f"Adding run '{name}' with {len(case_ids)} cases")
    return api_request(
        config['url'], config['username'], config['password'],
        'POST', f"add_plan_entry/{plan_id}", {
            'suite_id': suite_id,
            'name': name,
            'include_all': False,
            'case_ids': case_ids
        }
    )

def extract_plan_entry_run_ids(plan_entry_result):
    """Return TestRail run IDs from an add_plan_entry response."""
    if not isinstance(plan_entry_result, dict):
        return []

    run_ids = []
    runs = plan_entry_result.get('runs') or []
    if isinstance(runs, list):
        for run in runs:
            if isinstance(run, dict) and run.get('id') is not None:
                run_ids.append(run.get('id'))
    return run_ids

def build_created_run_record(plan_entry_result, run_name, bug_class, platform, case_ids):
    """Build a compact run record for the Electron ROI event metadata."""
    record = {
        "name": run_name,
        "class": bug_class,
        "platform": platform,
        "case_count": len(case_ids),
        "case_ids": case_ids,
        "run_ids": extract_plan_entry_run_ids(plan_entry_result)
    }
    if isinstance(plan_entry_result, dict) and plan_entry_result.get('id') is not None:
        record["plan_entry_id"] = plan_entry_result.get('id')
    return record

def get_or_create_section(config, suite_id, section_name):
    """Get or create section - using working function from testrail.py"""
    sections = api_request(
        config['url'], config['username'], config['password'],
        'GET', f'get_sections/{config["projectId"]}&suite_id={suite_id}', None
    )
    if isinstance(sections, list):
        for section in sections:
            if section['name'] == section_name:
                return section['id']
    new_section = create_section(config, suite_id, section_name)
    return new_section['id'] if new_section else None

def get_case_field_map(config):
    """Get TestRail case field system names (e.g., Notes field key)."""
    fields = api_request(
        config['url'], config['username'], config['password'],
        'GET', "get_case_fields", None
    )
    if not isinstance(fields, list):
        return {}

    field_map = {}
    for field in fields:
        name = (field.get('name') or '').strip().lower()
        system_name = (field.get('system_name') or '').strip()
        if not name or not system_name:
            continue
        # Prefer exact label matches
        if name == "notes":
            field_map['notes'] = system_name
        # Keep fallbacks if not already set
        if 'notes' not in field_map and 'notes' in name:
            field_map['notes'] = system_name

    return field_map

def ensure_safe_csv_content(csv_content):
    """Python-level safety net for CSV content encoding issues"""
    import re
    
    debug_print("Applying Python-level CSV content safety measures")
    
    try:
        # Handle any remaining encoding issues at the Python level
        if isinstance(csv_content, bytes):
            # If somehow we got bytes, try to decode them safely
            try:
                csv_content = csv_content.decode('utf-8', errors='replace')
            except:
                csv_content = csv_content.decode('windows-1252', errors='replace')
        
        # Replace problematic characters that commonly cause 'charmap' errors
        problematic_chars = {
            '\x9d': ' ',  # The specific byte causing the error
            '\x92': "'",  # Right single quotation mark
            '\x93': '"',  # Left double quotation mark  
            '\x94': '"',  # Right double quotation mark
            '\x96': '-',  # En dash
            '\x97': '-',  # Em dash
            '\x85': '...',  # Ellipsis
            '\x91': "'",  # Left single quotation mark
            '\x95': '*',  # Bullet
            '\x99': 'TM', # Trademark
        }
        
        for bad_char, replacement in problematic_chars.items():
            csv_content = csv_content.replace(bad_char, replacement)
        
        # Remove any remaining control characters except tab, LF, CR
        csv_content = re.sub(r'[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]', ' ', csv_content)
        
        # Normalize line endings
        csv_content = csv_content.replace('\r\n', '\n').replace('\r', '\n')
        
        # Remove any null bytes that could cause issues
        csv_content = csv_content.replace('\x00', '')
        
        debug_print("Python-level CSV content safety measures completed")
        return csv_content
        
    except Exception as e:
        debug_print(f"Error in ensure_safe_csv_content: {str(e)}")
        # If all else fails, try to clean it character by character
        safe_content = ''
        for char in csv_content:
            try:
                # Test if character can be encoded/decoded safely
                char.encode('utf-8')
                safe_content += char
            except:
                safe_content += ' '  # Replace problematic characters with space
        
        return safe_content

def create_universal_column_mapping(headers):
    """Create universal column mapping that works with any CSV format"""
    column_mapping = {}
    
    for header in headers:
        header_lower = header.lower().strip()
        # Match the required Jira field before generic "ID" or platform names.
        if is_builds_verified_header(header):
            column_mapping['builds_verified'] = header
            continue

        # Issue Key / ID mapping (flexible)
        if any(term in header_lower for term in ['issue key', 'key', 'id', 'ticket', 'bug id']):
            column_mapping['issue_key'] = header
        
        # Summary / Title mapping (flexible)
        elif any(term in header_lower for term in ['summary', 'title', 'name']):
            column_mapping['summary'] = header
        
        # Description / Steps mapping
        elif any(term in header_lower for term in ['description', 'steps']):
            column_mapping['steps'] = header
        
        # Platform mapping (flexible)
        elif any(term in header_lower for term in ['platform', 'section', 'console', 'system']):
            column_mapping['platform'] = header
        
        # Class / Priority mapping (flexible)
        elif any(term in header_lower for term in ['class', 'priority', 'severity', 'type']):
            column_mapping['class'] = header
        
        # Status mapping (flexible)
        elif any(term in header_lower for term in ['status', 'state']):
            column_mapping['status'] = header
        
        # Times in Confirmation mapping (low-frequency confirmation exception)
        elif any(term in header_lower for term in ['times in confirmation', 'times in confirm', 'confirmation']):
            column_mapping['times_in_confirmation'] = header
        
        # Labels mapping (for filtering out UTT bugs)
        elif any(term in header_lower for term in ['labels', 'label']):
            column_mapping['labels'] = header
    
    return column_mapping

def process_csv_data(csv_content):
    """Process CSV content universally - enhanced from working testrail.py logic"""
    debug_print("Processing CSV data")
    
    # Additional Python-level encoding safety net
    csv_content = ensure_safe_csv_content(csv_content)
    
    # Parse CSV content
    csv_reader = csv.DictReader(io.StringIO(csv_content))
    
    # Organize bugs by class - EXACT logic from working testrail.py
    bugs_by_class = defaultdict(list)
    processed_issues = set()
    
    # Create universal column mapping
    headers = csv_reader.fieldnames
    debug_print(f"CSV Headers: {headers}")
    
    column_mapping = create_universal_column_mapping(headers)
    debug_print(f"Column mapping: {column_mapping}")
    
    # Reset file pointer to start
    csv_reader = csv.DictReader(io.StringIO(csv_content))
    
    # Process rows - enhanced from working testrail.py
    row_count = 0
    for row in csv_reader:
        row_count += 1
        
        # Get values using our mapped column names (flexible)
        issue_key = row.get(column_mapping.get('issue_key', ''), f'unknown-{row_count}')
        
        # Skip duplicates
        if issue_key in processed_issues:
            continue
        
        # Mark this issue as processed
        processed_issues.add(issue_key)
        
        summary = row.get(column_mapping.get('summary', ''), f"Unknown Issue {issue_key}")
        steps = row.get(column_mapping.get('steps', ''), '')
        platform_field = row.get(column_mapping.get('platform', ''), '') or ''
        builds_verified = row.get(column_mapping.get('builds_verified', ''), '') or ''
        times_in_confirmation = row.get(column_mapping.get('times_in_confirmation', ''), '') or ''
        labels = row.get(column_mapping.get('labels', ''), '')
        
        # Skip UTT bugs (bugs with "UTT" in Labels field)
        if labels and 'utt' in labels.lower():
            debug_print(f"SKIPPING bug {issue_key} - Contains UTT label: '{labels}'")
            continue
        
        # Low-frequency bugs must repeat confirmation even on verified builds.
        if builds_verified and not has_confirmation_count(times_in_confirmation):
            original_platforms = platform_field
            platform_field = exclude_verified_platforms(platform_field, builds_verified)
            if platform_field != original_platforms:
                debug_print(f"MODIFIED platforms for {issue_key}:")
                debug_print(f"  Original: '{original_platforms}'")
                debug_print(f"  Modified: '{platform_field}' (Builds Verified: '{builds_verified}')")

            # Skip this bug entirely if no platforms remain after filtering
            if not platform_field.strip():
                debug_print(f"SKIPPING bug {issue_key} - All platforms have been verified (no platforms remaining)")
                continue
        
        # Get the class value with enhanced logic - from working testrail.py
        class_field = row.get(column_mapping.get('class', ''), '')
        if class_field and class_field.strip():
            # Extract just the first character if it's like "A - Priority"
            class_value = class_field.strip()[0].upper()
            if class_value not in ['A', 'B', 'C']:
                class_value = 'C'  # Default to C if not valid
        else:
            class_value = 'C'  # Default to C if field is empty
        
        debug_print(f"Processing bug: {issue_key} - {summary} (Class {class_value})")
        
        # Store the bug with its class - EXACT from working testrail.py
        bugs_by_class[class_value].append({
            'refs': issue_key,
            'title': summary,
            **normalize_steps_for_testrail(steps),
            'class': class_value,
            'platforms': platform_field,
            'builds_verified': builds_verified,
            'times_in_confirmation': times_in_confirmation
        })
    
    debug_print(f"Total rows processed: {row_count}")
    return bugs_by_class

def normalize_jira_text(text):
    """Normalize Jira export text into cleaner lines."""
    if not text:
        return ""
    s = str(text)
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = s.replace("\u00a0", " ")
    # Collapse excessive spaces but preserve newlines
    s = "\n".join([line.strip() for line in s.split("\n")])
    # Replace repeated blanks
    while "\n\n\n" in s:
        s = s.replace("\n\n\n", "\n\n")
    return s.strip()

def extract_jira_sections(text):
    """Extract key Jira sections from a description, including inline content."""
    if not text:
        return {}
    s = normalize_jira_text(text)
    sections = {}
    current = None
    buf = []

    def flush():
        nonlocal current, buf
        if current is not None:
            content = "\n".join(buf).strip()
            if content:
                sections[current] = content
        current = None
        buf = []

    headers = [
        ("prerequisites", r"^\*{0,2}\s*prerequisites?\s*\*{0,2}\s*:?\s*(.*)$"),
        ("steps", r"^\*{0,2}\s*(attempted\s+)?steps to reproduce\s*\*{0,2}\s*:?\s*(.*)$"),
        ("results", r"^\*{0,2}\s*results?\s*\*{0,2}\s*:?\s*(.*)$"),
        ("expected", r"^\*{0,2}\s*expected results?\s*\*{0,2}\s*:?\s*(.*)$"),
        ("additional", r"^\*{0,2}\s*additional info\s*\*{0,2}\s*:?\s*(.*)$"),
        ("recap", r"^\*{0,2}\s*(?:crash|softlock|freeze|video\s+)?recap\s*\*{0,2}\s*:?\s*(.*)$"),
        ("callstack", r"^\*{0,2}\s*.*call stack\s*\*{0,2}\s*:?\s*(.*)$"),
    ]

    import re
    for line in s.split("\n"):
        matched = False
        for key, pattern in headers:
            m = re.match(pattern, line, flags=re.IGNORECASE)
            if m:
                flush()
                current = key
                inline = (m.group(m.lastindex) if m.lastindex else "") or ""
                inline = inline.strip()
                if inline:
                    buf.append(inline)
                matched = True
                break
        if matched:
            continue
        if current is None:
            current = "description"
        buf.append(line)
    flush()
    return sections

def strip_jira_tables(text):
    """Remove Jira-style table rows to keep steps readable."""
    if not text:
        return ""
    lines = []
    for line in text.split("\n"):
        stripped = line.strip()
        if stripped.startswith("|") or stripped.startswith("||"):
            continue
        lines.append(line)
    return "\n".join(lines).strip()

def normalize_steps_for_testrail(steps_text):
    """Convert Jira-style steps into clean numbered steps for TestRail. Returns dict with steps and notes."""
    if not steps_text:
        return {"steps": "", "notes": ""}
    sections = extract_jira_sections(steps_text)
    steps_source = "steps" if sections.get("steps") else "description"
    steps_section = sections.get("steps", "") or sections.get("description", "")
    steps_section = strip_jira_tables(steps_section)
    steps_section = normalize_jira_text(steps_section)
    # Jira exports often inline numbered steps with " # " on a single line
    import re
    steps_section = re.sub(r"\s+#\s*", "\n# ", steps_section)

    step_lines = []
    inline_notes = []
    in_notes = False
    for line in steps_section.split("\n"):
        if not line:
            continue
        if line.lower().startswith("steps to reproduce"):
            continue
        # Jira export uses "# " for numbered steps
        if line.lstrip().startswith("#"):
            step_text = line.lstrip().lstrip("#").strip()
        elif line.lstrip().startswith("*"):
            step_text = line.lstrip().lstrip("*").strip()
        elif re.match(r"^\d+\.\s+", line.strip()):
            step_text = re.sub(r"^\d+\.\s+", "", line.strip())
        else:
            step_text = line.strip()

        # If Results/Additional Info appear inline, move everything from there to notes
        lowered = step_text.lower()
        cut_markers = ["results:", "additional info:", "expected results:", "recap:", "callstack:"]
        cut_index = None
        for marker in cut_markers:
            idx = lowered.find(marker)
            if idx != -1:
                cut_index = idx
                break

        if in_notes:
            inline_notes.append(step_text)
            continue

        if cut_index is not None:
            before = step_text[:cut_index].strip()
            after = step_text[cut_index:].strip()
            if before:
                step_lines.append(before)
            if after:
                inline_notes.append(after)
            in_notes = True
        else:
            step_lines.append(step_text)

    # Build a numbered list
    numbered = []
    for idx, step in enumerate(step_lines, start=1):
        if not step:
            continue
        numbered.append(f"{idx}. {step}")

    # Append remaining Jira sections as Notes
    def clean_note_line(line):
        if not line:
            return ""
        s = line.strip()
        # Remove common Jira bullets or list markers
        while s.startswith(("*", "-", "+")):
            s = s[1:].lstrip()
        # Remove leading numbering like "1." or "1)"
        s = re.sub(r"^\d+[\.\)]\s*", "", s)
        return s.strip()

    def split_inline_headers(line):
        """Split a line that may contain inline headers like 'Results: ... Additional Info: ...'."""
        lowered = line.lower()
        markers = ["results:", "additional info:", "expected results:", "recap:", "callstack:"]
        positions = []
        for marker in markers:
            idx = lowered.find(marker)
            if idx != -1:
                positions.append((idx, marker))
        if not positions:
            return [line]
        positions.sort()
        parts = []
        for i, (idx, marker) in enumerate(positions):
            next_idx = positions[i + 1][0] if i + 1 < len(positions) else len(line)
            parts.append(line[idx:next_idx].strip())
        return parts

    notes_lines = []
    note_sections = [
        ("Prerequisites", "prerequisites"),
        ("Expected Results", "expected"),
        ("Results", "results"),
        ("Additional Info", "additional"),
        ("Recap", "recap"),
        ("Callstack", "callstack"),
    ]

    if steps_source != "description" and sections.get("description"):
        note_sections.insert(0, ("Notes", "description"))

    for title, key in note_sections:
        content = sections.get(key, "")
        if not content:
            continue
        content = strip_jira_tables(content)
        content = normalize_jira_text(content)
        content_lines = [line for line in content.split("\n") if line.strip()]
        if not content_lines:
            continue
        notes_lines.append(f"**{title}:**")
        for line in content_lines:
            for part in split_inline_headers(line):
                cleaned = clean_note_line(part)
                if not cleaned:
                    continue
                # If line itself is a header, keep it as-is
                if cleaned.lower() in ["results:", "additional info:", "expected results:", "recap:", "callstack:"]:
                    notes_lines.append(f"**{cleaned}**")
                elif cleaned.endswith(":") and len(cleaned.split()) <= 3:
                    notes_lines.append(f"**{cleaned}**")
                else:
                    notes_lines.append(f"- {cleaned}")

    if inline_notes:
        for line in inline_notes:
            for part in split_inline_headers(line):
                cleaned = clean_note_line(part)
                if not cleaned:
                    continue
                if cleaned.lower() in ["results:", "additional info:", "expected results:", "recap:", "callstack:"]:
                    notes_lines.append(f"**{cleaned}**")
                elif cleaned.endswith(":") and len(cleaned.split()) <= 3:
                    notes_lines.append(f"**{cleaned}**")
                else:
                    notes_lines.append(f"- {cleaned}")

    notes_text = "\n".join(notes_lines).strip()
    steps_text = "\n".join(numbered).strip()

    return {"steps": steps_text, "notes": notes_text}

def create_test_runs_for_class(config, plan_id, bug_class, suite_id, case_platform_map, custom_name=None, run_platform_filter=None, excluded_platforms=None):
    """
    Create appropriate test runs based on bug class and platforms.
    
    IMPORTANT: 
    - Class A bugs: XBS and XBX are kept SEPARATE in different test runs
    - Class B bugs: XBS and XBX are COMBINED into one test run
    - Class C bugs: All platforms are consolidated into ONE unified test run
    
    Args:
        config (dict): TestRail configuration settings
        plan_id (int): TestRail test plan ID where runs will be added
        bug_class (str): Bug classification ('A', 'B', or 'C')
        suite_id (int): TestRail suite ID containing the test cases
        case_platform_map (dict): Mapping of case IDs to their platform and class info
        custom_name (str, optional): Custom name for test runs
    
    Returns:
        list: Metadata records for each created TestRail run.
    """
    run_filter_mode = str(run_platform_filter or '').upper()
    ps5_runs_only = run_filter_mode == 'PS5'
    nsw_runs_only = run_filter_mode == 'NSW'
    priority_platform_runs = run_filter_mode == 'PS5_XBOX_NSW'
    excluded_platforms = set(excluded_platforms or [])
    platform_filtered_runs = ps5_runs_only or nsw_runs_only or priority_platform_runs or bool(excluded_platforms)
    debug_print(f"=== Starting test run creation for Class {bug_class} bugs ===")
    if ps5_runs_only:
        debug_print("PS5-only run filter is enabled; only cases with PS5 in the source platform list can be added to runs")
    if nsw_runs_only:
        debug_print("NSW/NS2-only run filter is enabled; only Nintendo Switch-family cases can be added to NSW runs")
    if priority_platform_runs:
        debug_print("PS5/Xbox/NSW priority run filter is enabled")
    if excluded_platforms:
        debug_print(f"Run exclusions are enabled for: {', '.join(sorted(excluded_platforms))}")
    debug_print(f"Total cases to process: {len([c for c in case_platform_map.values() if c['class'] == bug_class])}")
    created_runs = []
    
    today = datetime.now().strftime("%Y-%m-%d")
    base_name = custom_name if custom_name else f"Imported Test Run ({today})"
    
    # Filter cases for this specific bug class
    class_case_ids = []
    platform_case_map = {}
    
    debug_print(f"Analyzing cases for Class {bug_class}:")
    
    for case_id, case_data in case_platform_map.items():
        if case_data['class'] != bug_class:
            continue
            
        platforms_str = str(case_data.get('platforms') or '').lower().strip()
        builds_verified_str = str(case_data.get('builds_verified') or '').lower().strip()
        confirmation_count = case_data.get('times_in_confirmation')
        times_in_confirmation_str = str(confirmation_count if confirmation_count is not None else '').strip()
        verified_platforms = set() if has_confirmation_count(confirmation_count) else platform_codes_from_text(builds_verified_str)
        debug_print(f"  Case {case_id}: platforms='{platforms_str}', builds_verified='{builds_verified_str}', times_in_confirmation='{times_in_confirmation_str}'")
        if ps5_runs_only and not platform_text_has_ps5(case_data.get('platforms', '')):
            debug_print(f"    SKIPPING case {case_id} for PS5-only runs - PS5 is not listed in source platforms")
            continue
        if nsw_runs_only and not platform_text_has_nsw(case_data.get('platforms', '')):
            debug_print(f"    SKIPPING case {case_id} for NSW/NS2-only runs - no Nintendo Switch platform is listed in source platforms")
            continue
        
        # Determine which platform runs this case can be added to.
        source_platforms = platform_codes_from_text(platforms_str)
        matched_platforms = [code for code in PLATFORM_CODE_ORDER if code in source_platforms]
        
        # Fallback logic for cases with unclear platform naming
        if not matched_platforms:
            debug_print(f"    No direct platform match, checking common variations...")
            # Check for common platform indicators
            if any(term in platforms_str for term in ['ps', '5']):
                matched_platforms.append('PS5')
                debug_print(f"      Inferred platform: PS5")
            if any(term in platforms_str for term in ['xbox', 'xb', 'series']):
                if 's' in platforms_str:
                    matched_platforms.append('XBS')
                    debug_print(f"      Inferred platform: XBS")
                elif 'x' in platforms_str:
                    matched_platforms.append('XBX') 
                    debug_print(f"      Inferred platform: XBX")
                else:
                    matched_platforms.extend(['XBS', 'XBX'])  # Add both if unclear
                    debug_print(f"      Inferred platforms: XBS, XBX (unclear variant)")
            if platform_text_has_nsw(platforms_str):
                matched_platforms.append('NSW')
                debug_print(f"      Inferred platform: NSW")
        
        # Preserve the legacy console fallback for unknown values (for example, NS2).
        # Do not place an unknown value into PC merely because PC is now a known group.
        if not matched_platforms:
            debug_print(f"    WARNING: No platform match found for case {case_id}, adding to legacy console platforms")
            matched_platforms = list(UNKNOWN_PLATFORM_FALLBACK_GROUPS)

        # Recheck at run creation, preserving the repeat-confirmation exception.
        for platform in matched_platforms:
            if platform in verified_platforms:
                debug_print(f"    ⚠️ SKIPPING platform {platform} - already verified in builds_verified field")
        matched_platforms = [platform for platform in matched_platforms if platform not in verified_platforms]
        if not matched_platforms:
            debug_print(f"    SKIPPING case {case_id} - all platforms were already verified")
            continue

        if excluded_platforms:
            matched_platforms = [platform for platform in matched_platforms if platform not in excluded_platforms]
            if not matched_platforms:
                debug_print(f"    SKIPPING case {case_id} - all eligible platforms were excluded")
                continue
            debug_print(f"    Run exclusions kept {', '.join(matched_platforms)} for case {case_id}")

        if ps5_runs_only:
            if 'PS5' in matched_platforms:
                matched_platforms = ['PS5']
                debug_print(f"    PS5-only run filter kept PS5 for case {case_id}")
            else:
                debug_print(f"    SKIPPING case {case_id} for PS5-only runs - PS5 was not in matched platforms after filtering")
                continue
        elif nsw_runs_only:
            if 'NSW' in matched_platforms:
                matched_platforms = ['NSW']
                debug_print(f"    NSW/NS2-only run filter kept NSW for case {case_id}")
            else:
                debug_print(f"    SKIPPING case {case_id} for NSW/NS2-only runs - NSW was not in matched platforms after filtering")
                continue
        elif priority_platform_runs:
            priority_platforms, priority_label = select_priority_run_platforms(case_data.get('platforms', ''), matched_platforms, verified_platforms)
            if priority_platforms:
                matched_platforms = priority_platforms
                debug_print(f"    Priority run filter selected {priority_label} for case {case_id}")
            else:
                debug_print(f"    SKIPPING case {case_id} for priority platform runs - no eligible PS5, Xbox, or NSW-only target remained")
                continue
        # For Class C bugs, keep the old consolidated run unless a platform filter is active.
        if bug_class == 'C' and not platform_filtered_runs:
            class_case_ids.append(case_id)
            debug_print(f"    Added to unified Class C list (total: {len(class_case_ids)})")
            continue
        
        # Distribute case to matched platforms
        # For Class B bugs, combine XBS and XBX into one group
        if bug_class == 'B' and not ({'XBS', 'XBX'} & verified_platforms):
            # Keep the shared Xbox run only when neither Xbox variant was verified.
            if 'XBS' in matched_platforms or 'XBX' in matched_platforms:
                matched_platforms = [p for p in matched_platforms if p not in ['XBS', 'XBX']]
                matched_platforms.append('XBS/XBX')
        
        for platform in matched_platforms:
            if platform not in platform_case_map:
                platform_case_map[platform] = []
            platform_case_map[platform].append(case_id)
            debug_print(f"    Added case {case_id} to {platform} platform list")
    
    # CREATE TEST RUNS BASED ON BUG CLASS
    if bug_class == 'C' and not platform_filtered_runs:
        # CONSOLIDATED APPROACH: Create ONE test run for ALL Class C bugs
        if class_case_ids:
            if custom_name:
                run_name = f"Class C {custom_name}"
            else:
                run_name = f"Class C Imported Test Run ({today})"
            
            # Remove duplicates and get final count
            unique_case_ids = list(set(class_case_ids))
            debug_print(f"=== Creating CONSOLIDATED Class C test run ===")
            debug_print(f"Run name: '{run_name}'")
            debug_print(f"Total Class C cases: {len(unique_case_ids)}")
            debug_print(f"Case IDs: {unique_case_ids}")
            
            run = add_run_to_plan(config, plan_id, suite_id, run_name, unique_case_ids)
            if run:
                debug_print(f"✅ Successfully created consolidated Class C run with {len(unique_case_ids)} cases")
                created_runs.append(build_created_run_record(run, run_name, bug_class, "All Platforms", unique_case_ids))
            else:
                debug_print(f"❌ Failed to create consolidated Class C run")
        else:
            debug_print(f"No Class C cases found to create run")
    
    else:
        # PLATFORM SEPARATION: Create separate runs by platform
        debug_print(f"=== Creating platform-separated Class {bug_class} test runs ===")
        
        for platform_code, case_ids in platform_case_map.items():
            if case_ids:
                # Create platform-specific run names
                # For B bugs with combined XBS/XBX, use a better display name
                display_platform = platform_code
                if bug_class == 'B' and platform_code == 'XBS/XBX':
                    display_platform = 'XBS/XBX'
                
                if custom_name:
                    run_name = f"{display_platform} Class {bug_class} {custom_name}"
                else:
                    run_name = f"{display_platform} Class {bug_class} Imported Test Run ({today})"
                
                # Remove duplicates and log details
                unique_case_ids = list(set(case_ids))
                debug_print(f"Creating {platform_code} run: '{run_name}'")
                debug_print(f"  Platform: {platform_code}")
                debug_print(f"  Class: {bug_class}")
                debug_print(f"  Cases: {len(unique_case_ids)}")
                debug_print(f"  Case IDs: {unique_case_ids}")
                
                run = add_run_to_plan(config, plan_id, suite_id, run_name, unique_case_ids)
                if run:
                    debug_print(f"✅ Successfully created {platform_code} Class {bug_class} run with {len(unique_case_ids)} cases")
                    created_runs.append(build_created_run_record(run, run_name, bug_class, platform_code, unique_case_ids))
                else:
                    debug_print(f"❌ Failed to create {platform_code} Class {bug_class} run")
    
    debug_print(f"=== Completed test run creation for Class {bug_class} bugs ===")
    return created_runs

def main():
    """Main function - enhanced from working testrail.py"""
    if len(sys.argv) != 2:
        error_print("Usage: python testrail_import.py <json_file>")
        sys.exit(1)
    
    json_file = sys.argv[1]
    
    try:
        # Read configuration from JSON file with explicit UTF-8 encoding
        with open(json_file, 'r', encoding='utf-8', errors='replace') as f:
            data = json.load(f)
        
        debug_print(f"Read temp file, size: {len(json.dumps(data))} chars")
        debug_print(f"Parsed JSON, keys: {list(data.keys())}")
        
        config = data['testrailConfig']
        csv_content = data['csvContent']
        platform_mappings = data.get('platformMappings', {})
        options = data.get('options', {})
        
        debug_print(f"TestRail config extracted: url={config['url']}, project={config['projectId']}")

        # Confirmation runs must know which platforms Jira has already verified.
        # Validate the CSV before contacting TestRail or creating an empty plan.
        headers = csv.DictReader(io.StringIO(ensure_safe_csv_content(csv_content))).fieldnames or []
        column_mapping = create_universal_column_mapping(headers)
        verified_header = column_mapping.get('builds_verified', '')
        if options.get('createTestPlan', True) and not is_builds_verified_header(verified_header):
            error_print("CSV is missing Builds Verified. Export a fresh Jira CSV from the app before creating confirmation runs.")
            sys.exit(1)

        bugs_by_class = process_csv_data(csv_content)
        if not bugs_by_class:
            error_print("No eligible cases found in CSV. Check Builds Verified, skipped issues, and whether the file has rows. No TestRail runs were created.")
            sys.exit(1)
        
        # Parse the destination before contacting TestRail or creating content.
        suite_id = parse_optional_suite_id(config.get('suiteId'))

        # Test connection first
        test_response = api_request(
            config['url'], config['username'], config['password'],
            'GET', f"get_project/{config['projectId']}", None
        )
        
        if not test_response:
            error_print("Connection error - check TestRail URL and network")
            sys.exit(1)
        
        debug_print("TestRail connection successful")

        if suite_id is not None:
            validate_existing_suite(config, suite_id)
        
        # Create test plan with custom name if provided
        today = datetime.now().strftime("%Y-%m-%d")
        custom_plan_name = options.get('customTestRunName')
        if custom_plan_name:
            plan_name = custom_plan_name
        else:
            plan_name = f"Imported Test Plan ({today})"
        
        plan_id = None
        if options.get('createTestPlan', True):
            test_plan = create_test_plan(config, plan_name)
            if not test_plan:
                error_print("Failed to create test plan")
                sys.exit(1)
            
            plan_id = test_plan['id']
            debug_print(f"Created test plan with ID: {plan_id}")
        
        # Honor the reviewed existing destination, or create a new suite.
        if suite_id is None:
            suite_name = f"Imported Suite ({today})"
            suite = create_suite(config, suite_name)
            if not suite:
                error_print("Failed to create suite")
                sys.exit(1)
            suite_id = suite['id']
            debug_print(f"Created suite with ID: {suite_id}")
        else:
            debug_print(f"Using existing suite ID: {suite_id}")
        
        # Resolve TestRail field system names for custom fields (e.g., Notes)
        case_field_map = get_case_field_map(config)
        debug_print(f"Resolved case field map: {case_field_map}")

        # Track case IDs with their platform and class info for creating runs
        case_platform_map = {}
        
        # Process each bug class with special handling for C bugs
        total_cases = 0
        for bug_class in ['A', 'B', 'C']:
            if bug_class in bugs_by_class:
                bugs = bugs_by_class[bug_class]
                debug_print(f"Processing {len(bugs)} Class {bug_class} bugs")
                
                if bug_class == 'C':
                    # SPECIAL HANDLING: Put ALL Class C bugs in ONE section regardless of platform
                    debug_print(f"=== CONSOLIDATING ALL CLASS C BUGS INTO ONE SECTION ===")
                    
                    section_name = "Class C Bugs (All Platforms)"
                    debug_print(f"Creating unified section: {section_name}")
                    section_id = get_or_create_section(config, suite_id, section_name)
                    
                    if section_id is not None:
                        # Add ALL C bugs to this one section
                        for bug in bugs:
                            test_case = create_test_case(config, section_id, bug, platform_mappings, case_field_map)
                            if test_case:
                                case_id = test_case['id']
                                # Store case with its platform and class info
                                case_platform_map[case_id] = {
                                    'platforms': bug['platforms'],
                                    'class': bug_class,
                                    'builds_verified': bug.get('builds_verified', ''),
                                    'times_in_confirmation': bug.get('times_in_confirmation', '')
                                }
                                total_cases += 1
                                debug_print(f"Created consolidated Class C test case: {bug['title']} (ID: {case_id})")
                                time.sleep(0.1)  # Brief pause to avoid API rate limits
                            else:
                                debug_print(f"Failed to create Class C test case: {bug['title']}")
                    else:
                        debug_print(f"Failed to create Class C consolidated section")
                
                else:
                    # NORMAL HANDLING: Group A and B bugs by platform sections
                    debug_print(f"=== CREATING PLATFORM-SEPARATED SECTIONS FOR CLASS {bug_class} ===")
                    
                    sections = defaultdict(list)
                    for bug in bugs:
                        platform = bug['platforms'] if bug['platforms'] else "Unknown Platform"
                        sections[platform].append(bug)
                    
                    # Create test cases for each platform section
                    for section_name, section_bugs in sections.items():
                        debug_print(f"Creating section: {section_name}")
                        section_id = get_or_create_section(config, suite_id, section_name)
                        
                        if section_id is None:
                            debug_print(f"Skipping section {section_name} due to creation failure")
                            continue
                        
                        for bug in section_bugs:
                            test_case = create_test_case(config, section_id, bug, platform_mappings, case_field_map)
                            if test_case:
                                case_id = test_case['id']
                                # Store case with its platform and class info
                                case_platform_map[case_id] = {
                                    'platforms': bug['platforms'],
                                    'class': bug_class,
                                    'builds_verified': bug.get('builds_verified', ''),
                                    'times_in_confirmation': bug.get('times_in_confirmation', '')
                                }
                                total_cases += 1
                                debug_print(f"Created test case: {bug['title']} (ID: {case_id})")
                                time.sleep(0.1)  # Brief pause to avoid API rate limits
                            else:
                                debug_print(f"Failed to create test case: {bug['title']}")
        
        # Create test runs with special handling for C-class bugs
        created_runs = []
        if plan_id:
            custom_test_run_name = options.get('customTestRunName')
            group_by_platform = options.get('groupByPlatform', False)
            ps5_runs_only = options.get('ps5RunsOnly', False)
            nsw_runs_only = options.get('nswRunsOnly', False)
            xbox_nsw_fallback_runs = options.get('xboxNswFallbackRuns', False)
            excluded_platforms = []
            if options.get('excludePs5Runs', False):
                excluded_platforms.append('PS5')
            if options.get('excludeXboxRuns', False):
                excluded_platforms.extend(['XBS', 'XBX'])
            if options.get('excludeNswRuns', False):
                excluded_platforms.append('NSW')
            run_platform_filter = resolve_run_platform_filter(options)
            if ps5_runs_only:
                debug_print("PS5 Runs Only option is enabled")
            if nsw_runs_only:
                debug_print("NSW/NS2 Runs Only option is enabled")
            if xbox_nsw_fallback_runs:
                debug_print("Xbox/NSW Fallback Runs option is enabled")
            if excluded_platforms:
                debug_print(f"Excluded run platforms: {', '.join(excluded_platforms)}")
            
            # Consolidate C-class bugs normally; platform filters create platform-specific C runs.
            if 'C' in bugs_by_class and bugs_by_class['C']:
                if run_platform_filter or excluded_platforms:
                    debug_print("=== Creating filtered C-class test runs ===")
                else:
                    debug_print("=== Creating consolidated C-class test run (always consolidated) ===")
                created_runs.extend(create_test_runs_for_class(config, plan_id, 'C', suite_id, case_platform_map, custom_test_run_name, run_platform_filter, excluded_platforms) or [])
            
            # For A and B class bugs, respect the groupByPlatform setting
            if group_by_platform or ps5_runs_only or nsw_runs_only or xbox_nsw_fallback_runs or excluded_platforms:
                for bug_class in ['A', 'B']:
                    if bug_class in bugs_by_class and bugs_by_class[bug_class]:
                        debug_print(f"=== Creating platform-separated {bug_class}-class test runs ===")
                        created_runs.extend(create_test_runs_for_class(config, plan_id, bug_class, suite_id, case_platform_map, custom_test_run_name, run_platform_filter, excluded_platforms) or [])
        
        success_print({
            "message": "TestRail import completed successfully",
            "plan_id": plan_id,
            "suite_id": suite_id,
            "run_count": len(created_runs),
            "created_runs": created_runs,
            "total_cases": total_cases,
            "url": f"{config['url']}index.php?/plans/view/{plan_id}" if plan_id else f"{config['url']}index.php?/suites/view/{suite_id}"
        })
        
    except Exception as e:
        error_print(f"Unexpected error: {str(e)}")
        import traceback
        debug_print(f"Traceback: {traceback.format_exc()}")
        sys.exit(1)

if __name__ == "__main__":
    main()

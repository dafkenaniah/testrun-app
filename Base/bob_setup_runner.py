from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import shutil
import tempfile
from datetime import datetime, timezone
from urllib.parse import urlparse


def clean(value, limit=2000):
    return str(value or '').strip()[:limit]


def validate_url(value, field):
    value = clean(value, 500)
    if not value:
        return ''
    parsed = urlparse(value)
    if parsed.scheme != 'https' or not parsed.netloc or parsed.username or parsed.password:
        raise ValueError(f'{field} must be an HTTPS URL without embedded credentials.')
    return value.rstrip('/')


def safe_payload(raw):
    blocked = re.compile(r'(token|password|secret|api.?key|cookie)', re.I)
    for key, value in raw.items():
        if blocked.search(str(key)) and clean(value):
            raise ValueError(f'Secrets are not accepted by the setup wizard ({key}).')
    project_key = clean(raw.get('jiraProjectKey'), 32).upper()
    if project_key and not re.fullmatch(r'[A-Z][A-Z0-9_]{1,31}', project_key):
        raise ValueError('Jira project key must contain only letters, numbers, and underscore.')
    project_id = clean(raw.get('testRailProjectId'), 20)
    if project_id and not project_id.isdigit():
        raise ValueError('TestRail project ID must be numeric.')
    return {
        'titleName': clean(raw.get('titleName'), 120),
        'workflow': clean(raw.get('appWorkflow'), 120),
        'workflowOutcome': clean(raw.get('workflowOutcome'), 500),
        'jiraBaseUrl': validate_url(raw.get('jiraBaseUrl'), 'Jira URL'),
        'jiraProjectKey': project_key,
        'jiraIssueTypes': clean(raw.get('jiraIssueTypes'), 300),
        'jiraCustomFields': clean(raw.get('jiraCustomFields'), 2000),
        'currentJql': clean(raw.get('currentJql'), 4000),
        'timeRule': clean(raw.get('timeRule'), 500),
        'locationRule': clean(raw.get('locationRule'), 500),
        'testRailBaseUrl': validate_url(raw.get('testRailBaseUrl'), 'TestRail URL'),
        'testRailProjectId': project_id,
        'reportNeeds': clean(raw.get('reportNeeds'), 2000),
    }


def file_hash(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else ''


def merge(profile, current, values):
    current = current if isinstance(current, dict) else {}
    setup = {key: value for key, value in values.items() if value}
    setup['appliedAt'] = datetime.now(timezone.utc).isoformat()
    setup['appliedBy'] = 'BOB guarded setup wizard'
    current['bobSetup'] = setup
    if profile == 'reports':
        current.setdefault('brand', {})
        current.setdefault('integrations', {})
        if values['titleName']:
            current['brand']['headline'] = values['titleName']
        if values['jiraBaseUrl']:
            current['integrations']['jiraBaseUrl'] = values['jiraBaseUrl']
        if values['testRailProjectId']:
            current['integrations']['testrailProjectId'] = values['testRailProjectId']
    elif profile == 'testrun':
        current.setdefault('jira', {})
        current.setdefault('testrail', {})
        if values['jiraBaseUrl']:
            current['jira']['baseUrl'] = values['jiraBaseUrl']
        if values['testRailBaseUrl']:
            current['testrail']['url'] = values['testRailBaseUrl'] + '/'
        if values['testRailProjectId']:
            current['testrail']['projectId'] = int(values['testRailProjectId'])
    elif profile != 'headcount':
        raise ValueError('Unsupported application setup profile.')
    return current, setup


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--profile', required=True, choices=['reports', 'testrun', 'headcount'])
    parser.add_argument('--config', required=True)
    parser.add_argument('--payload', required=True)
    parser.add_argument('--expected-hash', default='')
    args = parser.parse_args()
    config_path = pathlib.Path(args.config).resolve()
    payload_path = pathlib.Path(args.payload).resolve()
    config_path.parent.mkdir(parents=True, exist_ok=True)
    before_hash = file_hash(config_path)
    if args.expected_hash and before_hash != args.expected_hash:
        raise RuntimeError('Configuration changed after preview. Create a new preview before applying.')
    raw = json.loads(payload_path.read_text(encoding='utf-8-sig'))
    values = safe_payload(raw)
    current = json.loads(config_path.read_text(encoding='utf-8-sig')) if config_path.is_file() else {}
    updated, applied = merge(args.profile, current, values)
    backup = ''
    if config_path.is_file():
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
        backup_path = config_path.with_name(f'{config_path.name}.bob-backup-{stamp}')
        shutil.copy2(config_path, backup_path)
        backup = str(backup_path)
    handle, temporary = tempfile.mkstemp(prefix='.bob-setup-', suffix='.json', dir=str(config_path.parent))
    os.close(handle)
    temp_path = pathlib.Path(temporary)
    try:
        temp_path.write_text(json.dumps(updated, indent=2, ensure_ascii=False), encoding='utf-8')
        json.loads(temp_path.read_text(encoding='utf-8'))
        os.replace(temp_path, config_path)
    finally:
        if temp_path.exists():
            temp_path.unlink()
    print(json.dumps({'ok': True, 'configPath': str(config_path), 'backupPath': backup,
                      'beforeHash': before_hash, 'afterHash': file_hash(config_path),
                      'appliedFields': sorted(applied.keys())}))


if __name__ == '__main__':
    main()

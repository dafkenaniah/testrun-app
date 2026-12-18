import json
import sys
import os
import datetime
import csv
from pathlib import Path

def format_time(seconds):
    """Format seconds into human readable time"""
    if seconds < 60:
        return f"{seconds}s"
    elif seconds < 3600:
        minutes = seconds // 60
        remaining_seconds = seconds % 60
        if remaining_seconds > 0:
            return f"{minutes}m {remaining_seconds}s"
        return f"{minutes}m"
    else:
        hours = seconds // 3600
        remaining_minutes = (seconds % 3600) // 60
        if remaining_minutes > 0:
            return f"{hours}h {remaining_minutes}m"
        return f"{hours}h"

def calculate_weekly_stats(time_savings_data):
    """Calculate weekly statistics from time savings data"""
    now = datetime.datetime.now()
    week_start = now - datetime.timedelta(days=7)
    
    weekly_stats = {
        'totalTimeSaved': 0,
        'operationCounts': {
            'jiraExport': 0,
            'testrailImport': 0,
            'smokeTests': 0
        },
        'timeSavedByOperation': {
            'jiraExport': 0,
            'testrailImport': 0,
            'smokeTests': 0
        },
        'dailyBreakdown': {},
        'weekStart': week_start.strftime('%Y-%m-%d'),
        'weekEnd': now.strftime('%Y-%m-%d')
    }
    
    # Handle current timeSavings.json format
    if 'operations' in time_savings_data and isinstance(time_savings_data['operations'], dict):
        operations = time_savings_data['operations']
        
        operation_mapping = {
            'jiraExport': 'jiraExport',
            'testrailImport': 'testrailImport', 
            'smokeTests': 'smokeTests'
        }
        
        for op_key, op_data in operations.items():
            if op_key in operation_mapping:
                mapped_key = operation_mapping[op_key]
                count = op_data.get('count', 0)
                time_saved = op_data.get('timeSaved', 0)
                
                weekly_stats['operationCounts'][mapped_key] = count
                weekly_stats['timeSavedByOperation'][mapped_key] = time_saved
                weekly_stats['totalTimeSaved'] += time_saved
        
        if 'week' in time_savings_data:
            weekly_stats['totalTimeSaved'] = time_savings_data['week']
        
        today_key = now.strftime('%Y-%m-%d')
        if 'today' in time_savings_data and time_savings_data['today'] > 0:
            weekly_stats['dailyBreakdown'][today_key] = {
                'totalTimeSaved': time_savings_data['today'],
                'operations': sum(weekly_stats['operationCounts'].values())
            }
    
    return weekly_stats

def export_to_csv(config_data):
    """Export usage data to CSV file"""
    try:
        # Load time savings data
        time_savings_file = config_data.get('timeSavingsFile', '')
        
        if time_savings_file:
            import urllib.parse
            time_savings_file = urllib.parse.unquote(time_savings_file)
        
        if not time_savings_file or not os.path.exists(time_savings_file):
            script_dir = os.path.dirname(os.path.abspath(__file__))
            config_dir = os.path.join(os.path.dirname(script_dir), 'config')
            time_savings_file = os.path.join(config_dir, 'timeSavings.json')
            
            if not os.path.exists(time_savings_file):
                return {
                    'success': False,
                    'error': f'Time savings data file not found: {time_savings_file}'
                }
        
        with open(time_savings_file, 'r', encoding='utf-8') as f:
            time_savings_data = json.loads(f.read())
        
        # Calculate weekly stats
        weekly_stats = calculate_weekly_stats(time_savings_data)
        
        # Create export directory
        export_dir = config_data.get('exportPath', os.path.expanduser('~/Desktop'))
        os.makedirs(export_dir, exist_ok=True)
        
        # Generate filename with timestamp
        timestamp = datetime.datetime.now().strftime('%Y%m%d_%H%M%S')
        csv_filename = f"PlayStation_QA_Usage_Report_{timestamp}.csv"
        csv_path = os.path.join(export_dir, csv_filename)
        
        # Write CSV report
        with open(csv_path, 'w', newline='', encoding='utf-8') as csvfile:
            writer = csv.writer(csvfile)
            
            # Header
            writer.writerow(['PlayStation QA Automation Suite - Usage Report'])
            writer.writerow([f"Report Period: {weekly_stats['weekStart']} to {weekly_stats['weekEnd']}"])
            writer.writerow([f"Generated: {datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S')}"])
            writer.writerow([])
            
            # Summary
            writer.writerow(['SUMMARY'])
            writer.writerow(['Metric', 'Value'])
            writer.writerow(['Total Time Saved', format_time(weekly_stats['totalTimeSaved'])])
            writer.writerow(['Total Operations', sum(weekly_stats['operationCounts'].values())])
            writer.writerow(['Average Time Per Operation', format_time(int(weekly_stats['totalTimeSaved'] / max(1, sum(weekly_stats['operationCounts'].values()))))])
            writer.writerow([])
            
            # Operations breakdown
            writer.writerow(['OPERATIONS BREAKDOWN'])
            writer.writerow(['Operation Type', 'Count', 'Time Saved'])
            writer.writerow(['Jira Export', weekly_stats['operationCounts']['jiraExport'], format_time(weekly_stats['timeSavedByOperation']['jiraExport'])])
            writer.writerow(['TestRail Import', weekly_stats['operationCounts']['testrailImport'], format_time(weekly_stats['timeSavedByOperation']['testrailImport'])])
            writer.writerow(['Smoke Tests', weekly_stats['operationCounts']['smokeTests'], format_time(weekly_stats['timeSavedByOperation']['smokeTests'])])
            writer.writerow([])
            
            # Daily breakdown
            if weekly_stats['dailyBreakdown']:
                writer.writerow(['DAILY BREAKDOWN'])
                writer.writerow(['Date', 'Time Saved', 'Operations'])
                for day_date, day_data in sorted(weekly_stats['dailyBreakdown'].items()):
                    writer.writerow([day_date, format_time(day_data['totalTimeSaved']), day_data['operations']])
        
        return {
            'success': True,
            'message': f'Usage report exported successfully to {csv_path}',
            'filePath': csv_path,
            'stats': weekly_stats
        }
        
    except Exception as e:
        return {
            'success': False,
            'error': f'Failed to export usage data: {str(e)}'
        }

def export_to_json(config_data):
    """Export usage data to JSON file"""
    try:
        # Load time savings data
        time_savings_file = config_data.get('timeSavingsFile', '')
        
        if time_savings_file:
            import urllib.parse
            time_savings_file = urllib.parse.unquote(time_savings_file)
        
        if not time_savings_file or not os.path.exists(time_savings_file):
            script_dir = os.path.dirname(os.path.abspath(__file__))
            config_dir = os.path.join(os.path.dirname(script_dir), 'config')
            time_savings_file = os.path.join(config_dir, 'timeSavings.json')
            
            if not os.path.exists(time_savings_file):
                return {
                    'success': False,
                    'error': f'Time savings data file not found: {time_savings_file}'
                }
        
        with open(time_savings_file, 'r', encoding='utf-8') as f:
            time_savings_data = json.loads(f.read())
        
        # Calculate weekly stats
        weekly_stats = calculate_weekly_stats(time_savings_data)
        
        # Create export directory
        export_dir = config_data.get('exportPath', os.path.expanduser('~/Desktop'))
        os.makedirs(export_dir, exist_ok=True)
        
        # Generate filename with timestamp
        timestamp = datetime.datetime.now().strftime('%Y%m%d_%H%M%S')
        json_filename = f"PlayStation_QA_Usage_Report_{timestamp}.json"
        json_path = os.path.join(export_dir, json_filename)
        
        # Create comprehensive report
        report_data = {
            'reportInfo': {
                'title': 'PlayStation QA Automation Suite - Usage Report',
                'generatedAt': datetime.datetime.now().isoformat(),
                'reportPeriod': {
                    'start': weekly_stats['weekStart'],
                    'end': weekly_stats['weekEnd']
                }
            },
            'summary': {
                'totalTimeSaved': weekly_stats['totalTimeSaved'],
                'totalTimeSavedFormatted': format_time(weekly_stats['totalTimeSaved']),
                'totalOperations': sum(weekly_stats['operationCounts'].values()),
                'averageTimePerOperation': weekly_stats['totalTimeSaved'] / max(1, sum(weekly_stats['operationCounts'].values())),
                'activeDays': len(weekly_stats['dailyBreakdown'])
            },
            'operationsBreakdown': {
                'jiraExport': {
                    'count': weekly_stats['operationCounts']['jiraExport'],
                    'timeSaved': weekly_stats['timeSavedByOperation']['jiraExport'],
                    'timeSavedFormatted': format_time(weekly_stats['timeSavedByOperation']['jiraExport'])
                },
                'testrailImport': {
                    'count': weekly_stats['operationCounts']['testrailImport'],
                    'timeSaved': weekly_stats['timeSavedByOperation']['testrailImport'],
                    'timeSavedFormatted': format_time(weekly_stats['timeSavedByOperation']['testrailImport'])
                },
                'smokeTests': {
                    'count': weekly_stats['operationCounts']['smokeTests'],
                    'timeSaved': weekly_stats['timeSavedByOperation']['smokeTests'],
                    'timeSavedFormatted': format_time(weekly_stats['timeSavedByOperation']['smokeTests'])
                }
            },
            'dailyBreakdown': weekly_stats['dailyBreakdown'],
            'rawData': time_savings_data
        }
        
        # Write JSON report
        with open(json_path, 'w', encoding='utf-8') as f:
            json.dump(report_data, f, indent=2, ensure_ascii=False)
        
        return {
            'success': True,
            'message': f'Usage report exported successfully to {json_path}',
            'filePath': json_path,
            'stats': weekly_stats
        }
        
    except Exception as e:
        return {
            'success': False,
            'error': f'Failed to export usage data: {str(e)}'
        }

def main():
    """Main function for usage export"""
    if len(sys.argv) < 2:
        print(json.dumps({
            'success': False,
            'error': 'Usage: python usage_exporter.py <format> or python usage_exporter.py <config_file> [format]'
        }))
        sys.exit(1)
    
    # Handle both old and new calling conventions
    if len(sys.argv) == 2 and sys.argv[1].lower() in ['csv', 'json']:
        # Called with just format - use default config
        export_format = sys.argv[1].lower()
        config_data = {
            'exportPath': os.path.expanduser('~/Desktop'),
            'timeSavingsFile': ''  # Will be auto-detected
        }
    else:
        # Called with config file
        config_file = sys.argv[1]
        export_format = sys.argv[2] if len(sys.argv) > 2 else 'csv'
        
        try:
            with open(config_file, 'r', encoding='utf-8') as f:
                config_data = json.loads(f.read())
        except FileNotFoundError:
            print(json.dumps({
                'success': False,
                'error': f'Configuration file not found: {config_file}'
            }))
            sys.exit(1)
        except Exception as e:
            print(json.dumps({
                'success': False,
                'error': f'Failed to process configuration: {str(e)}'
            }))
            sys.exit(1)
    
    try:
        if export_format.lower() == 'json':
            result = export_to_json(config_data)
        else:
            result = export_to_csv(config_data)
        
        print(json.dumps(result))
        sys.exit(0 if result['success'] else 1)
        
    except Exception as e:
        print(json.dumps({
            'success': False,
            'error': f'Export failed: {str(e)}'
        }))
        sys.exit(1)

if __name__ == "__main__":
    main()

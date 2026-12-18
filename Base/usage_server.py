import json
import sys
import os
import datetime
from http.server import HTTPServer, BaseHTTPRequestHandler
import urllib.parse
import sqlite3
import threading
import time
from pathlib import Path

class UsageDataServer:
    def __init__(self, db_path="usage_analytics.db", port=8080):
        self.db_path = db_path
        self.port = port
        self.init_database()
        
    def init_database(self):
        """Initialize SQLite database for usage analytics"""
        conn = sqlite3.connect(self.db_path)
        cursor = conn.cursor()
        
        # Create tables
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS usage_data (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                username TEXT,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                operation_type TEXT NOT NULL,
                time_saved INTEGER NOT NULL,
                details TEXT,
                app_version TEXT,
                machine_name TEXT
            )
        ''')
        
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS daily_summaries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                date DATE NOT NULL,
                total_time_saved INTEGER DEFAULT 0,
                jira_export_count INTEGER DEFAULT 0,
                jira_export_time INTEGER DEFAULT 0,
                testrail_import_count INTEGER DEFAULT 0,
                testrail_import_time INTEGER DEFAULT 0,
                smoke_tests_count INTEGER DEFAULT 0,
                smoke_tests_time INTEGER DEFAULT 0,
                UNIQUE(user_id, date)
            )
        ''')
        
        cursor.execute('''
            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id TEXT PRIMARY KEY,
                username TEXT,
                first_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
                last_seen DATETIME DEFAULT CURRENT_TIMESTAMP,
                total_operations INTEGER DEFAULT 0,
                total_time_saved INTEGER DEFAULT 0
            )
        ''')
        
        conn.commit()
        conn.close()
        print(f"Database initialized: {self.db_path}")
    
    def record_usage(self, data):
        """Record usage data in database"""
        conn = sqlite3.connect(self.db_path)
        cursor = conn.cursor()
        
        try:
            # Insert usage record
            cursor.execute('''
                INSERT INTO usage_data 
                (user_id, username, operation_type, time_saved, details, app_version, machine_name)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            ''', (
                data.get('user_id', 'unknown'),
                data.get('username', 'Unknown User'),
                data.get('operation_type', 'unknown'),
                data.get('time_saved', 0),
                json.dumps(data.get('details', {})),
                data.get('app_version', '1.0.0'),
                data.get('machine_name', 'Unknown')
            ))
            
            # Update user profile
            cursor.execute('''
                INSERT OR REPLACE INTO user_profiles 
                (user_id, username, first_seen, last_seen, total_operations, total_time_saved)
                VALUES (
                    ?, ?, 
                    COALESCE((SELECT first_seen FROM user_profiles WHERE user_id = ?), CURRENT_TIMESTAMP),
                    CURRENT_TIMESTAMP,
                    COALESCE((SELECT total_operations FROM user_profiles WHERE user_id = ?), 0) + 1,
                    COALESCE((SELECT total_time_saved FROM user_profiles WHERE user_id = ?), 0) + ?
                )
            ''', (
                data.get('user_id'), data.get('username'),
                data.get('user_id'), data.get('user_id'), data.get('user_id'),
                data.get('time_saved', 0)
            ))
            
            # Update daily summary
            today = datetime.date.today().isoformat()
            operation_type = data.get('operation_type', 'unknown')
            time_saved = data.get('time_saved', 0)
            
            # Get current daily summary
            cursor.execute('''
                SELECT * FROM daily_summaries WHERE user_id = ? AND date = ?
            ''', (data.get('user_id'), today))
            
            existing = cursor.fetchone()
            
            if existing:
                # Update existing summary
                updates = {
                    'total_time_saved': existing[3] + time_saved
                }
                
                if operation_type == 'jiraExport':
                    updates['jira_export_count'] = existing[4] + 1
                    updates['jira_export_time'] = existing[5] + time_saved
                elif operation_type == 'testrailImport':
                    updates['testrail_import_count'] = existing[6] + 1
                    updates['testrail_import_time'] = existing[7] + time_saved
                elif operation_type == 'smokeTests':
                    updates['smoke_tests_count'] = existing[8] + 1
                    updates['smoke_tests_time'] = existing[9] + time_saved
                
                cursor.execute('''
                    UPDATE daily_summaries 
                    SET total_time_saved = ?, jira_export_count = ?, jira_export_time = ?,
                        testrail_import_count = ?, testrail_import_time = ?,
                        smoke_tests_count = ?, smoke_tests_time = ?
                    WHERE user_id = ? AND date = ?
                ''', (
                    updates['total_time_saved'],
                    updates.get('jira_export_count', existing[4]),
                    updates.get('jira_export_time', existing[5]),
                    updates.get('testrail_import_count', existing[6]),
                    updates.get('testrail_import_time', existing[7]),
                    updates.get('smoke_tests_count', existing[8]),
                    updates.get('smoke_tests_time', existing[9]),
                    data.get('user_id'), today
                ))
            else:
                # Create new summary
                jira_count = 1 if operation_type == 'jiraExport' else 0
                jira_time = time_saved if operation_type == 'jiraExport' else 0
                testrail_count = 1 if operation_type == 'testrailImport' else 0
                testrail_time = time_saved if operation_type == 'testrailImport' else 0
                smoke_count = 1 if operation_type == 'smokeTests' else 0
                smoke_time = time_saved if operation_type == 'smokeTests' else 0
                
                cursor.execute('''
                    INSERT INTO daily_summaries 
                    (user_id, date, total_time_saved, jira_export_count, jira_export_time,
                     testrail_import_count, testrail_import_time, smoke_tests_count, smoke_tests_time)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ''', (
                    data.get('user_id'), today, time_saved,
                    jira_count, jira_time, testrail_count, testrail_time, smoke_count, smoke_time
                ))
            
            conn.commit()
            return True
            
        except Exception as e:
            print(f"Error recording usage data: {e}")
            return False
        finally:
            conn.close()
    
    def get_analytics(self, days=30):
        """Get comprehensive analytics"""
        conn = sqlite3.connect(self.db_path)
        cursor = conn.cursor()
        
        try:
            # Date range
            end_date = datetime.date.today()
            start_date = end_date - datetime.timedelta(days=days)
            
            # Overall statistics
            cursor.execute('''
                SELECT 
                    COUNT(*) as total_operations,
                    SUM(time_saved) as total_time_saved,
                    COUNT(DISTINCT user_id) as active_users,
                    AVG(time_saved) as avg_time_per_operation
                FROM usage_data 
                WHERE DATE(timestamp) >= ?
            ''', (start_date.isoformat(),))
            
            overall_stats = cursor.fetchone()
            
            # Operations breakdown
            cursor.execute('''
                SELECT 
                    operation_type,
                    COUNT(*) as count,
                    SUM(time_saved) as total_time,
                    AVG(time_saved) as avg_time
                FROM usage_data 
                WHERE DATE(timestamp) >= ?
                GROUP BY operation_type
            ''', (start_date.isoformat(),))
            
            operations_breakdown = cursor.fetchall()
            
            # Daily trends
            cursor.execute('''
                SELECT 
                    DATE(timestamp) as date,
                    COUNT(*) as operations,
                    SUM(time_saved) as time_saved
                FROM usage_data 
                WHERE DATE(timestamp) >= ?
                GROUP BY DATE(timestamp)
                ORDER BY date
            ''', (start_date.isoformat(),))
            
            daily_trends = cursor.fetchall()
            
            # Top users
            cursor.execute('''
                SELECT 
                    username,
                    COUNT(*) as operations,
                    SUM(time_saved) as time_saved
                FROM usage_data 
                WHERE DATE(timestamp) >= ?
                GROUP BY user_id, username
                ORDER BY time_saved DESC
                LIMIT 10
            ''', (start_date.isoformat(),))
            
            top_users = cursor.fetchall()
            
            # User activity
            cursor.execute('''
                SELECT COUNT(DISTINCT user_id) as active_users
                FROM usage_data 
                WHERE DATE(timestamp) = ?
            ''', (end_date.isoformat(),))
            
            today_active = cursor.fetchone()[0]
            
            return {
                'period': {
                    'start_date': start_date.isoformat(),
                    'end_date': end_date.isoformat(),
                    'days': days
                },
                'overall': {
                    'total_operations': overall_stats[0] or 0,
                    'total_time_saved': overall_stats[1] or 0,
                    'active_users': overall_stats[2] or 0,
                    'avg_time_per_operation': round(overall_stats[3] or 0, 2),
                    'today_active_users': today_active
                },
                'operations': [
                    {
                        'type': op[0],
                        'count': op[1],
                        'total_time': op[2],
                        'avg_time': round(op[3], 2)
                    } for op in operations_breakdown
                ],
                'daily_trends': [
                    {
                        'date': day[0],
                        'operations': day[1],
                        'time_saved': day[2]
                    } for day in daily_trends
                ],
                'top_users': [
                    {
                        'username': user[0],
                        'operations': user[1],
                        'time_saved': user[2]
                    } for user in top_users
                ]
            }
            
        finally:
            conn.close()

class UsageRequestHandler(BaseHTTPRequestHandler):
    def __init__(self, *args, server_instance=None, **kwargs):
        self.server_instance = server_instance
        super().__init__(*args, **kwargs)
    
    def do_POST(self):
        """Handle POST requests for usage data"""
        if self.path == '/api/usage':
            try:
                content_length = int(self.headers['Content-Length'])
                post_data = self.rfile.read(content_length)
                data = json.loads(post_data.decode('utf-8'))
                
                # Record usage data
                success = self.server_instance.record_usage(data)
                
                if success:
                    self.send_response(200)
                    self.send_header('Content-type', 'application/json')
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.end_headers()
                    response = {'status': 'success', 'message': 'Usage data recorded'}
                    self.wfile.write(json.dumps(response).encode())
                else:
                    self.send_response(500)
                    self.send_header('Content-type', 'application/json')
                    self.send_header('Access-Control-Allow-Origin', '*')
                    self.end_headers()
                    response = {'status': 'error', 'message': 'Failed to record usage data'}
                    self.wfile.write(json.dumps(response).encode())
                    
            except Exception as e:
                self.send_response(400)
                self.send_header('Content-type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                response = {'status': 'error', 'message': str(e)}
                self.wfile.write(json.dumps(response).encode())
        else:
            self.send_response(404)
            self.end_headers()
    
    def do_GET(self):
        """Handle GET requests for analytics"""
        if self.path.startswith('/api/analytics'):
            try:
                # Parse query parameters
                parsed_url = urllib.parse.urlparse(self.path)
                query_params = urllib.parse.parse_qs(parsed_url.query)
                days = int(query_params.get('days', [30])[0])
                
                # Get analytics
                analytics = self.server_instance.get_analytics(days)
                
                self.send_response(200)
                self.send_header('Content-type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(json.dumps(analytics, indent=2).encode())
                
            except Exception as e:
                self.send_response(500)
                self.send_header('Content-type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                response = {'status': 'error', 'message': str(e)}
                self.wfile.write(json.dumps(response).encode())
        
        elif self.path.startswith('/api/user-stats'):
            # Handle user stats request for app synchronization
            try:
                # Get user stats from database
                conn = sqlite3.connect(self.server_instance.db_path)
                cursor = conn.cursor()
                
                # Get total stats for all users (or specific user if provided)
                cursor.execute('''
                    SELECT 
                        SUM(time_saved) as total_time_saved,
                        COUNT(*) as total_operations,
                        operation_type,
                        SUM(time_saved) as op_time_saved,
                        COUNT(*) as op_count
                    FROM usage_data 
                    GROUP BY operation_type
                ''')
                
                operations_data = cursor.fetchall()
                
                # Get overall totals
                cursor.execute('''
                    SELECT SUM(time_saved) as total_time_saved, COUNT(*) as total_operations
                    FROM usage_data
                ''')
                
                overall = cursor.fetchone()
                total_time_saved = overall[0] if overall[0] else 0
                total_operations = overall[1] if overall[1] else 0
                
                # Format response for app compatibility
                response_data = {
                    'total_time_saved': total_time_saved,
                    'total_operations': total_operations,
                    'operations': {}
                }
                
                # Add operations breakdown
                for op_data in operations_data:
                    op_type = op_data[2]
                    response_data['operations'][op_type] = {
                        'time_saved': op_data[3],
                        'count': op_data[4]
                    }
                
                conn.close()
                
                self.send_response(200)
                self.send_header('Content-type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                self.wfile.write(json.dumps(response_data).encode())
                
            except Exception as e:
                print(f"Error getting user stats: {e}")
                self.send_response(500)
                self.send_header('Content-type', 'application/json')
                self.send_header('Access-Control-Allow-Origin', '*')
                self.end_headers()
                response = {'error': str(e)}
                self.wfile.write(json.dumps(response).encode())
        
        elif self.path == '/':
            # Serve simple dashboard
            self.send_response(200)
            self.send_header('Content-type', 'text/html')
            self.end_headers()
            
            dashboard_html = self.generate_dashboard()
            self.wfile.write(dashboard_html.encode())
        else:
            self.send_response(404)
            self.end_headers()
    
    def do_OPTIONS(self):
        """Handle CORS preflight requests"""
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
    
    def generate_dashboard(self):
        """Generate simple HTML dashboard"""
        analytics = self.server_instance.get_analytics(30)
        
        # Calculate FUTL (First-Use Training Load)
        futl_hours = analytics['overall']['active_users'] * 4  # 4 hours per new user (2 trainee + 2 trainer)
        
        return f'''
        <!DOCTYPE html>
        <html>
        <head>
            <title>PlayStation QA Usage Analytics</title>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <style>
                * {{
                    margin: 0;
                    padding: 0;
                    box-sizing: border-box;
                }}
                
                body {{
                    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
                    background: linear-gradient(135deg, #f5f7fa 0%, #c3cfe2 100%);
                    min-height: 100vh;
                    padding: 20px;
                }}
                
                .container {{
                    max-width: 1400px;
                    margin: 0 auto;
                }}
                
                .header {{
                    background: linear-gradient(135deg, #003087, #0070D1);
                    color: white;
                    padding: 30px;
                    border-radius: 16px;
                    margin-bottom: 30px;
                    box-shadow: 0 8px 32px rgba(0, 48, 135, 0.3);
                    text-align: center;
                }}
                
                .header h1 {{
                    font-size: 2.5rem;
                    font-weight: 700;
                    margin-bottom: 10px;
                    text-shadow: 0 2px 4px rgba(0,0,0,0.3);
                }}
                
                .header p {{
                    font-size: 1.1rem;
                    opacity: 0.9;
                    font-weight: 300;
                }}
                
                .stats-grid {{
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
                    gap: 25px;
                    margin-bottom: 40px;
                }}
                
                .stat-card {{
                    background: white;
                    padding: 30px;
                    border-radius: 16px;
                    box-shadow: 0 4px 20px rgba(0,0,0,0.08);
                    text-align: center;
                    transition: transform 0.3s ease, box-shadow 0.3s ease;
                    border: 1px solid rgba(255,255,255,0.2);
                }}
                
                .stat-card:hover {{
                    transform: translateY(-5px);
                    box-shadow: 0 8px 30px rgba(0,0,0,0.12);
                }}
                
                .stat-value {{
                    font-size: 3rem;
                    font-weight: 800;
                    color: #003087;
                    margin-bottom: 10px;
                    line-height: 1;
                }}
                
                .stat-label {{
                    color: #666;
                    font-size: 1rem;
                    font-weight: 500;
                    text-transform: uppercase;
                    letter-spacing: 1px;
                }}
                
                .futl-card {{
                    background: linear-gradient(135deg, #FF6B35, #F7931E);
                    color: white;
                }}
                
                .futl-card .stat-value {{
                    color: white;
                }}
                
                .futl-card .stat-label {{
                    color: rgba(255,255,255,0.9);
                }}
                
                .section {{
                    background: white;
                    padding: 30px;
                    border-radius: 16px;
                    box-shadow: 0 4px 20px rgba(0,0,0,0.08);
                    margin-bottom: 30px;
                    border: 1px solid rgba(255,255,255,0.2);
                }}
                
                .section h3 {{
                    color: #003087;
                    font-size: 1.5rem;
                    font-weight: 600;
                    margin-bottom: 20px;
                    display: flex;
                    align-items: center;
                    gap: 10px;
                }}
                
                .operations-grid {{
                    display: grid;
                    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
                    gap: 20px;
                }}
                
                .operation-card {{
                    background: #f8f9fa;
                    padding: 20px;
                    border-radius: 12px;
                    border-left: 4px solid #00D4AA;
                }}
                
                .operation-title {{
                    font-weight: 600;
                    color: #003087;
                    font-size: 1.1rem;
                    margin-bottom: 8px;
                }}
                
                .operation-stats {{
                    color: #666;
                    font-size: 0.95rem;
                }}
                
                .user-list {{
                    display: grid;
                    gap: 15px;
                }}
                
                .user-item {{
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: 15px 20px;
                    background: #f8f9fa;
                    border-radius: 12px;
                    border-left: 4px solid #0070D1;
                    transition: background 0.3s ease;
                }}
                
                .user-item:hover {{
                    background: #e9ecef;
                }}
                
                .user-name {{
                    font-weight: 600;
                    color: #003087;
                }}
                
                .user-stats {{
                    color: #666;
                    font-size: 0.9rem;
                }}
                
                .controls {{
                    display: flex;
                    gap: 15px;
                    justify-content: center;
                    margin-top: 30px;
                }}
                
                .btn {{
                    background: linear-gradient(135deg, #0070D1, #003087);
                    color: white;
                    border: none;
                    padding: 12px 24px;
                    border-radius: 8px;
                    cursor: pointer;
                    font-size: 1rem;
                    font-weight: 500;
                    transition: all 0.3s ease;
                    box-shadow: 0 4px 15px rgba(0, 112, 209, 0.3);
                }}
                
                .btn:hover {{
                    transform: translateY(-2px);
                    box-shadow: 0 6px 20px rgba(0, 112, 209, 0.4);
                }}
                
                .btn-secondary {{
                    background: linear-gradient(135deg, #6c757d, #495057);
                    box-shadow: 0 4px 15px rgba(108, 117, 125, 0.3);
                }}
                
                .btn-secondary:hover {{
                    box-shadow: 0 6px 20px rgba(108, 117, 125, 0.4);
                }}
                
                .futl-info {{
                    background: linear-gradient(135deg, #fff3cd, #ffeaa7);
                    border: 1px solid #ffc107;
                    border-radius: 12px;
                    padding: 20px;
                    margin-bottom: 30px;
                }}
                
                .futl-info h4 {{
                    color: #856404;
                    margin-bottom: 10px;
                    font-size: 1.2rem;
                }}
                
                .futl-info p {{
                    color: #856404;
                    margin-bottom: 8px;
                    line-height: 1.5;
                }}
                
                .futl-formula {{
                    background: rgba(133, 100, 4, 0.1);
                    padding: 10px;
                    border-radius: 6px;
                    font-family: 'Courier New', monospace;
                    font-weight: bold;
                }}
                
                @media (max-width: 768px) {{
                    .stats-grid {{
                        grid-template-columns: 1fr;
                    }}
                    
                    .operations-grid {{
                        grid-template-columns: 1fr;
                    }}
                    
                    .header h1 {{
                        font-size: 2rem;
                    }}
                    
                    .stat-value {{
                        font-size: 2.5rem;
                    }}
                }}
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h1>🎮 PlayStation QA Usage Analytics</h1>
                    <p>Centralized usage tracking for PlayStation QA Automation Suite</p>
                </div>
                
                <div class="futl-info">
                    <h4>📚 First-Use Training Load (FUTL)</h4>
                    <p>Measures the total training hours required for new users accessing the system.</p>
                    <p><strong>Calculation:</strong> 4 hours per new user (2 hours trainee + 2 hours trainer)</p>
                    <div class="futl-formula">FUTL = {analytics['overall']['active_users']} users × 4 hours = {futl_hours} hours</div>
                </div>
                
                <div class="stats-grid">
                    <div class="stat-card">
                        <div class="stat-value">{analytics['overall']['total_operations']}</div>
                        <div class="stat-label">Total Operations</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">{analytics['overall']['total_time_saved']//60}h {analytics['overall']['total_time_saved']%60}m</div>
                        <div class="stat-label">Time Saved</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">{analytics['overall']['active_users']}</div>
                        <div class="stat-label">Active Users</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">{analytics['overall']['today_active_users']}</div>
                        <div class="stat-label">Today Active</div>
                    </div>
                    <div class="stat-card futl-card">
                        <div class="stat-value">{futl_hours}h</div>
                        <div class="stat-label">FUTL (Training Load)</div>
                    </div>
                </div>
                
                <div class="section">
                    <h3>📊 Operations Breakdown</h3>
                    <div class="operations-grid">
                        {''.join([f'''
                        <div class="operation-card">
                            <div class="operation-title">{op["type"].replace("jiraExport", "📤 Jira Export").replace("testrailImport", "📥 TestRail Import").replace("smokeTests", "🔥 Smoke Tests")}</div>
                            <div class="operation-stats">{op["count"]} operations • {op["total_time"]//60}h {op["total_time"]%60}m saved</div>
                        </div>
                        ''' for op in analytics['operations']])}
                    </div>
                </div>
                
                <div class="section">
                    <h3>👥 Top Users (Last 30 Days)</h3>
                    <div class="user-list">
                        {''.join([f'''
                        <div class="user-item">
                            <span class="user-name">{user["username"]}</span>
                            <span class="user-stats">{user["operations"]} operations • {user["time_saved"]//60}h {user["time_saved"]%60}m saved</span>
                        </div>
                        ''' for user in analytics['top_users']]) if analytics['top_users'] else '<p style="text-align: center; color: #666; font-style: italic;">No user data available yet</p>'}
                    </div>
                </div>
                
                <div class="controls">
                    <button class="btn" onclick="location.reload()">🔄 Refresh Data</button>
                    <button class="btn btn-secondary" onclick="window.open('/api/analytics', '_blank')">📊 View Raw Data</button>
                </div>
            </div>
            
            <script>
                // Auto-refresh every 5 minutes
                setTimeout(() => location.reload(), 300000);
                
                // Add some interactivity
                document.addEventListener('DOMContentLoaded', function() {{
                    console.log('PlayStation QA Analytics Dashboard loaded');
                    
                    // Add click handlers for stat cards
                    document.querySelectorAll('.stat-card').forEach(card => {{
                        card.addEventListener('click', function() {{
                            this.style.transform = 'scale(0.95)';
                            setTimeout(() => {{
                                this.style.transform = '';
                            }}, 150);
                        }});
                    }});
                }});
            </script>
        </body>
        </html>
        '''
    
    def log_message(self, format, *args):
        """Override to reduce log noise"""
        pass

def create_handler_class(server_instance):
    """Create handler class with server instance"""
    def handler(*args, **kwargs):
        return UsageRequestHandler(*args, server_instance=server_instance, **kwargs)
    return handler

def main():
    """Main function to start the usage analytics server"""
    if len(sys.argv) > 1:
        port = int(sys.argv[1])
    else:
        port = 8080
    
    # Create server instance
    usage_server = UsageDataServer(port=port)
    
    # Create HTTP server
    handler_class = create_handler_class(usage_server)
    httpd = HTTPServer(('0.0.0.0', port), handler_class)
    
    print("PlayStation QA Usage Analytics Server")
    print(f"Server running on http://localhost:{port}")
    print(f"Dashboard: http://localhost:{port}")
    print(f"API Endpoint: http://localhost:{port}/api/usage")
    print(f"Analytics API: http://localhost:{port}/api/analytics")
    print(f"Database: {usage_server.db_path}")
    print("Press Ctrl+C to stop the server")
    
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped")
        httpd.server_close()

if __name__ == "__main__":
    main()

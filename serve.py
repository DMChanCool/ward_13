#!/usr/bin/env python3
"""Simple HTTP server with CORS headers for Ward 13."""
import http.server, socketserver, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

class CORSHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()
    def log_message(self, fmt, *args):
        pass

socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('', PORT), CORSHandler) as s:
    print(f'Ward 13 - http://localhost:{PORT}')
    print('Press Ctrl+C to stop')
    s.serve_forever()

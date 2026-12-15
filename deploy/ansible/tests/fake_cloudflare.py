#!/usr/bin/env python3
"""Stands in for the parts of Cloudflare's API that deploying the Worker uses: uploading a Worker's code
and secrets, and reading its bindings. <Worker> starts with a key-value store bound as Paradigm, as if
created by hand. As on Cloudflare, uploading any other Worker creates it, with no bindings. Each request
is logged to a JSON Lines file, with a secret's settings parsed.

Usage: fake_cloudflare.py <port> <token> <log> <Worker>
"""
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SCRIPT = re.compile(r'^/client/v4/accounts/[^/]+/workers/scripts/([^/]+)(/secrets|/settings)?$')

port, token, log, worker = sys.argv[1:5]
workers = {worker: {'Paradigm': {'type': 'kv_namespace', 'name': 'Paradigm'}}}


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_request(self):
        length = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(length)
        match = SCRIPT.match(self.path)
        entry = {'method': self.command, 'path': self.path, 'length': len(body)}
        try:
            if self.headers.get('Authorization') != 'Bearer ' + token:
                return self.reply(403, {'success': False, 'errors': [{'code': 10000, 'message': 'Authentication error'}]})
            if not match:
                return self.reply(404, {'success': False, 'errors': [{'code': 7003, 'message': 'No route'}]})
            name, part = match.groups()
            if self.command == 'PUT' and part is None:
                workers.setdefault(name, {})
            elif name not in workers:
                return self.reply(404, {'success': False, 'errors': [{'code': 10007, 'message': 'This Worker does not exist on your account.'}]})
            bindings = workers.get(name)
            if self.command == 'PUT' and part == '/secrets':
                secret = json.loads(body)
                entry['secret'] = secret['name']
                entry['value'] = json.loads(secret['text'])
                bindings[secret['name']] = {'type': secret['type'], 'name': secret['name']}
            elif self.command == 'GET' and part == '/settings':
                return self.reply(200, {'success': True, 'errors': [], 'result': {'bindings': list(bindings.values())}})
            elif not (self.command == 'PUT' and part is None):
                return self.reply(405, {'success': False, 'errors': [{'code': 10405, 'message': 'Method not allowed'}]})
            self.reply(200, {'success': True, 'errors': [], 'result': {}})
        finally:
            with open(log, 'a') as file:
                file.write(json.dumps(entry) + '\n')

    do_GET = do_PUT = handle_request


ThreadingHTTPServer(('127.0.0.1', int(port)), Handler).serve_forever()

#!/usr/bin/env python3
"""Stands in for a managed OpenSearch cluster in tests: answers HTTPS requests with OpenSearch's
version, and echoes the request's method, path, Host and Authorization, so tests can see what reached it.

Usage: fake_opensearch.py <port> <certificate> <key>
It listens on IPv6 and IPv4, as a name under .localhost resolves to both ::1 and 127.0.0.1.
"""
import json
import socket
import ssl
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def answer(self):
        length = int(self.headers.get('Content-Length') or 0)
        self.rfile.read(length)
        body = json.dumps({
            'version': {'number': '2.19.0'},
            'received': {
                'method': self.command,
                'path': self.path,
                'host': self.headers.get('Host'),
                'authorization': self.headers.get('Authorization'),
                'length': length,
            },
        }).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    do_GET = do_POST = do_PUT = do_DELETE = answer


class DualStackServer(ThreadingHTTPServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


port, certificate, key = sys.argv[1:]
server = DualStackServer(('::', int(port)), Handler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(certificate, key)
server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()

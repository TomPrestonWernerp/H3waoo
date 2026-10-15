"""Authenticated HTTP relay from Docker Desktop to loopback model servers."""
from __future__ import annotations
import hmac
import http.client
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ.get('LOCAL_RUNTIME_TOKEN', '')
if not TOKEN:
    raise RuntimeError('LOCAL_RUNTIME_TOKEN is required')


class BridgeServer(ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


def handler_for(target_port: int):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def relay(self):
            if not hmac.compare_digest(self.headers.get('Authorization', ''), f'Bearer {TOKEN}'):
                self.send_response(401); self.send_header('Content-Length', '0'); self.end_headers(); return
            length = int(self.headers.get('Content-Length', '0'))
            if length < 0 or length > 64 * 1024 * 1024:
                self.send_error(413); return
            payload = self.rfile.read(length) if length else None
            connection = http.client.HTTPConnection('127.0.0.1', target_port, timeout=1800)
            headers = {key: value for key, value in self.headers.items() if key.lower() not in {'host', 'connection', 'transfer-encoding'}}
            try:
                connection.request(self.command, self.path, body=payload, headers=headers)
                response = connection.getresponse()
                self.send_response(response.status)
                for key, value in response.getheaders():
                    if key.lower() not in {'connection', 'transfer-encoding'}: self.send_header(key, value)
                self.send_header('Connection', 'close'); self.end_headers()
                while True:
                    chunk = response.read(256 * 1024)
                    if not chunk: break
                    self.wfile.write(chunk)
                self.close_connection = True
            except (OSError, http.client.HTTPException) as exception:
                self.log_error('Upstream failure: %s', exception)
                self.close_connection = True
            finally:
                connection.close()

        do_GET = relay
        do_POST = relay
        do_PUT = relay
    return Handler


if __name__ == '__main__':
    threads = []
    for port, target in [(18188, 8188), (18190, 8190)]:
        server = BridgeServer(('0.0.0.0', port), handler_for(target))
        thread = threading.Thread(target=server.serve_forever)
        thread.start(); threads.append(thread)
    for thread in threads: thread.join()

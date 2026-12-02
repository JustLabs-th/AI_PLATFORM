"""Exercise a disposable clone of canary routing against a local echo upstream.

Run on the gateway after verify_gateway.py. The live canary and nginx are untouched.
Only the clone permits the gateway IP through the two factory-client rules.
"""
import argparse
import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import socket
import ssl
import subprocess
import threading
import time

from verify_gateway import request

IMAGE = 'caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0'
NAME = 'gateway-caddy-route-probe'


class Echo(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def do_GET(self):
        if self.path == '/__migration_sse':
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.send_header('Connection', 'close')
            self.end_headers()
            self.wfile.write(b'data: first\n\n'); self.wfile.flush()
            time.sleep(1)
            self.wfile.write(b'data: last\n\n'); self.wfile.flush()
            self.close_connection = True
            return
        if self.path == '/__migration_ws':
            key = self.headers['Sec-WebSocket-Key']
            accept = base64.b64encode(hashlib.sha1((key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
            self.send_response(101)
            self.send_header('Upgrade', 'websocket')
            self.send_header('Connection', 'Upgrade')
            self.send_header('Sec-WebSocket-Accept', accept)
            self.end_headers()
            self.wfile.write(b'\x81\x02OK'); self.wfile.flush()
            self.close_connection = True
            return
        body = json.dumps({'path': self.path, 'host': self.headers.get('Host'),
                           'upstream': self.headers.get('X-Migration-Upstream'),
                           'xff': self.headers.get('X-Forwarded-For'),
                           'auth': self.headers.get('Authorization'),
                           'access_token': self.headers.get('X-Access-Token'),
                           'has_valid_token': False}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca', required=True)
    parser.add_argument('--break-ai-rewrite', action='store_true')
    args = parser.parse_args()
    args.address = '192.168.100.9'
    here = Path(__file__).resolve().parent
    config = json.loads(subprocess.check_output(['docker','exec','gateway-caddy-canary-caddy-1',
                                                'wget','-qO-','http://127.0.0.1:2019/config/']))
    config['admin']['listen'] = 'localhost:2021'
    config['logging'] = {'logs': {'default': {'writer': {'output': 'discard'}}}}
    for server in config['apps']['http']['servers'].values():
        server['listen'] = [':18088' if a.endswith(':80') else ':18443' for a in server['listen']]
        server.pop('logs', None)

    def replace(value):
        if isinstance(value, dict):
            # This relaxation applies ONLY to the disposable clone's factory routes.
            if set(value.get('ranges', [])) in ({'192.168.100.6', '192.168.100.15'}, {'192.168.89.222'}):
                value['ranges'] = ['192.168.100.9']
            if args.break_ai_rewrite and value.get('strip_path_prefix') == '/api/ai':
                value['strip_path_prefix'] = '/deliberately-broken-prefix'
            if value.get('handler') == 'reverse_proxy':
                target = value['upstreams'][0]['dial']
                value['upstreams'] = [{'dial': '127.0.0.1:18081'}]
                value['transport'].pop('tls', None)
                value.setdefault('headers', {}).setdefault('request', {}).setdefault('set', {})['X-Migration-Upstream'] = [target]
            for child in value.values(): replace(child)
        elif isinstance(value, list):
            for child in value: replace(child)
    replace(config)
    (here/'probe.json').write_text(json.dumps(config))
    echo = ThreadingHTTPServer(('127.0.0.1', 18081), Echo)
    threading.Thread(target=echo.serve_forever, daemon=True).start()
    results = []
    subprocess.run(['docker', 'run', '-d', '--name', NAME, '--network', 'host',
                    '-v', f'{here}:/work:ro', '-v', f'{here.parent}/nginx/certs:/etc/caddy/certs:ro',
                    IMAGE, 'caddy', 'run', '--config', '/work/probe.json'], check=True, stdout=subprocess.DEVNULL)
    try:
        for attempt in range(40):
            try:
                with socket.create_connection((args.address, 18443), timeout=1): break
            except OSError: time.sleep(.1)
        rows = json.loads((here/'routes.json').read_text())
        rewrites = {'/api/ai/': '/', '/api/material/': '/api/', '/api/curing/': '/api/v1/',
                    '/holiday/api/': '/api/', '/holiday/': '/',
                    '/api/inspection/idmetal/': '/inspection/', '/api/curing/idmetal/': '/idmetal/',
                    '/api/curing/static/uploads/': '/static/uploads/',
                    '/api/inspection/health/ready': '/health/ready',
                    '/api/curing/health/ready': '/health/ready', '/api/curing/files': '/files',
                    '/auth/api/login': '/api/login', '/api/session/is-auth-enabled': '/bifrost-admin/api/session/is-auth-enabled'}
        query = '?keep=a%2Fb&X-Amz-Signature=FAKE_MIGRATION_PROBE'
        for row in rows:
            if not row['upstream']: continue
            host = row['hosts'][0]
            path = row['path']
            suffix = 'migration%20probe' if path.endswith('/') else '/migration%20probe'
            supplied = path + (suffix if row['match'] == 'prefix' else '')
            expected = rewrites.get(path, path)
            if path == '/' and host in ('bifrost.digitalx.srt', 'key-portal.digitalx.srt'):
                expected = '/bifrost-admin/' if host.startswith('bifrost') else '/portal/'
            expected += suffix if row['match'] == 'prefix' else ''
            status, _, body = request(args, host, 18443, supplied+query, headers={
                'Authorization': 'Bearer FAKE_MIGRATION_PROBE', 'X-Access-Token': 'FAKE_MIGRATION_PROBE',
                'X-Forwarded-For': '203.0.113.1'})
            if status != 200:
                results.append({'host':host,'path':path,'pass':False,'status':status})
                continue
            value = json.loads(body)
            from urllib.parse import urlsplit
            original = urlsplit(row['upstream']).netloc
            if urlsplit(row['upstream']).scheme == 'https' and ':' not in original:
                original += ':443'
            names = {'frontend':'192.168.100.6:3002', 'admin_portal':'192.168.100.24:3000',
                     'ai_service':'192.168.100.5:8084', 'ai_object_storage':'192.168.100.5:9000',
                     'material_service':'192.168.89.222:8081', 'curing_service':'192.168.100.11:7200',
                     'curing_monitor':'192.168.100.11:3000', 'holiday_portal':'192.168.89.19:3002',
                     'factory_iam':'192.168.100.11:7300', 'threadline_service':'192.168.100.11:7310'}
            passed = (status == 200 and value['path'] == expected+query and
                      value['upstream'] == names.get(original,original) and value['xff'] == args.address)
            if row['allow']:
                passed = passed and value['auth'] is None and value['access_token'] is None
            if path == '/ai-bucket/': passed = passed and value['host'] == host
            if path == '/api/session/is-auth-enabled': passed = passed and value['has_valid_token'] is False
            result = {'host':host,'path':path,'pass':passed}
            if not passed: result.update({'expected_path':expected+query, 'actual':value})
            results.append(result)

        # Verify the first SSE event is delivered before the upstream finishes.
        context = ssl.create_default_context(cafile=args.ca)
        with socket.create_connection((args.address,18443),timeout=5) as raw:
            with context.wrap_socket(raw,server_hostname='tianyan.ai') as tls:
                start = time.monotonic()
                tls.sendall(b'GET /api/ai/__migration_sse HTTP/1.1\r\nHost: tianyan.ai\r\nConnection: close\r\n\r\n')
                import http.client
                response = http.client.HTTPResponse(tls); response.begin()
                line = response.readline()
                elapsed = time.monotonic()-start
                results.append({'check':'sse_first_event','pass':line == b'data: first\n' and elapsed < .8})
                response.read()
        with socket.create_connection((args.address,18443),timeout=5) as raw:
            with context.wrap_socket(raw,server_hostname='tianyan.ai') as tls:
                tls.sendall(b'GET /api/ai/__migration_ws HTTP/1.1\r\nHost: tianyan.ai\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n')
                data = b''
                try:
                    while b'\r\n\r\n' not in data or b'\x81\x02OK' not in data:
                        chunk = tls.recv(4096)
                        if not chunk: break
                        data += chunk
                except TimeoutError:
                    pass
                results.append({'check':'websocket_upgrade_and_frame','pass':b'101 Switching Protocols' in data and b'\x81\x02OK' in data})
        result = {'passed':sum(r['pass'] for r in results),'total':len(results),'results':results}
        (here/'probe-results.json').write_text(json.dumps(result,indent=2)+'\n')
        print(json.dumps(result,indent=2))
        raise SystemExit(0 if result['passed']==result['total'] else 1)
    finally:
        subprocess.run(['docker','rm','-f',NAME],check=False,stdout=subprocess.DEVNULL)
        echo.shutdown()


if __name__ == '__main__':
    main()

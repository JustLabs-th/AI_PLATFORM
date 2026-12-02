"""Read-only nginx/Caddy comparison; no credentials or response bodies are recorded."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import json
from pathlib import Path
import socket
import ssl
import subprocess


def request(args, host, port, path='/', method='GET', headers=None, source=None, address=None):
    context = ssl.create_default_context(cafile=args.ca)
    raw = socket.create_connection((address or args.address, port), timeout=12,
                                   source_address=(source, 0) if source else None)
    with context.wrap_socket(raw, server_hostname=host) as tls:
        tls.settimeout(12)
        fields = {'Host': host, 'Connection': 'close', **(headers or {})}
        message = f'{method} {path} HTTP/1.1\r\n'
        message += ''.join(f'{k}: {v}\r\n' for k, v in fields.items()) + '\r\n'
        tls.sendall(message.encode())
        response = http.client.HTTPResponse(tls)
        response.begin()
        body = response.read(2_000_000)
        return response.status, {k.lower(): v for k, v in response.getheaders()}, body


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--address', default='192.168.100.9')
    parser.add_argument('--baseline-port', type=int, default=443)
    parser.add_argument('--candidate-port', type=int, default=8443)
    parser.add_argument('--ca', required=True)
    parser.add_argument('--output', default='verification.json')
    parser.add_argument('--only-spoof', action='store_true')
    args = parser.parse_args()
    inventory = json.loads(Path(__file__).with_name('routes.json').read_text())
    hosts = sorted({h for row in inventory for h in row['hosts']})
    if args.only_spoof:
        hosts = []
    results = []

    def certificate(host):
        fingerprints = []
        for port in (args.baseline_port, args.candidate_port):
            context = ssl.create_default_context(cafile=args.ca)
            with socket.create_connection((args.address, port), timeout=8) as raw:
                with context.wrap_socket(raw, server_hostname=host) as tls:
                    fingerprints.append(hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest())
        return {'check': 'certificate', 'host': host, 'pass': fingerprints[0] == fingerprints[1]}

    with ThreadPoolExecutor(max_workers=6) as pool:
        for host, result in zip(hosts, pool.map(lambda h: safe(certificate, h), hosts)):
            results.append(result)
            print(json.dumps(result), flush=True)

    cases = [(host, '/', 'GET', {}) for host in hosts]
    for host in ('tianyan.ai', 'ai.dxfa.srt', '192.168.100.9'):
        cases += [(host, p, 'GET', {}) for p in (
            '/api/ai/health', '/api/ai/v1/projects', '/ai-bucket/', '/docs', '/docs/',
            '/admin/settings', '/admin/edge-registry', '/admin/workers', '/admin/python-packages',
            '/admin', '/curing', '/holiday/', '/api/material/', '/api/curing/')]
        for origin in ('https://tianyan.ai', 'https://ai.dxfa.srt', 'https://unapproved.example'):
            cases += [(host, '/api/ai/health', 'GET', {'Origin': origin}),
                      (host, '/api/ai/v1/projects', 'OPTIONS', {'Origin': origin,
                       'Access-Control-Request-Method': 'GET',
                       'Access-Control-Request-Headers': 'Authorization,Content-Type'})]
    cases += [('backend.digitaltransformation-fa.srt', p, 'GET', {}) for p in (
        '/health/live', '/api/inspection/idmetal/', '/api/curing/idmetal/',
        '/api/inspection/health/ready', '/api/curing/health/ready',
        '/api/curing/static/uploads/probe-not-found')]
    cases += [('llm.dxfa.srt', '/v1/models', 'GET', {}),
              ('llm.dxfa.srt', '/v1/models', 'DELETE', {}),
              ('ant-queen.digitalx.srt', '/v1/models', 'GET', {}),
              ('bifrost.digitalx.srt', '/mcp', 'PUT', {})]
    for host, path, limit in (
        ('tianyan.ai', '/api/ai/probe-size', 2*1024**3),
        ('tianyan.ai', '/ai-bucket/probe-size', 2*1024**3),
        ('peeko.ai', '/probe-size', 1024**2),
        ('peeko.ai', '/api/chat/images', 6*1024**2),
        ('ragflow.digitalx.srt', '/probe-size', 1024**3),
        ('ant-queen.digitalx.srt', '/probe-size', 20*1024**2)):
        cases.append((host, path, 'POST', {'Content-Length': str(limit+1)}))

    def compare(case):
        host, path, method, headers = case
        try:
            before, bh, _ = request(args, host, args.baseline_port, path, method, headers)
            after, ah, _ = request(args, host, args.candidate_port, path, method, headers)
        except Exception as error:
            return {'check': 'http', 'host': host, 'path': path, 'method': method,
                    'pass': False, 'error': type(error).__name__}
        selected = ['location', 'access-control-allow-origin', 'access-control-allow-methods',
                    'access-control-allow-headers', 'access-control-allow-credentials']
        different = [h for h in selected if bh.get(h) != ah.get(h)]
        return {'check': 'http', 'host': host, 'path': path, 'method': method,
                'baseline': before, 'candidate': after,
                'different_headers': different, 'pass': before == after and not different}

    if args.only_spoof:
        cases = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for result in pool.map(lambda c: safe(compare, c), cases):
            results.append(result)
            print(json.dumps(result), flush=True)

    # Connect from the Docker bridge gateway, which is outside the LAN allowlist.
    # Binding a loopback source to a published Docker port cannot traverse DNAT reliably.
    candidate_ip = subprocess.check_output(['docker','inspect','gateway-caddy-canary-caddy-1',
                                           '--format','{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}'],
                                          text=True).strip()
    for host in ('tianyan.ai', 'peeko.ai', 'admin-digitaltransformation-fa.srt',
                 'backend.digitaltransformation-fa.srt'):
        for forwarded in ('192.168.89.222', '192.168.100.6'):
            def denied():
                status, _, _ = request(args, host, 443,
                                       headers={'X-Forwarded-For': forwarded, 'X-Real-IP': forwarded},
                                       address=candidate_ip)
                return {'check': 'spoofed_ip_denied', 'host': host, 'status': status, 'pass': status == 403}
            result = safe(denied)
            results.append(result)
            print(json.dumps(result), flush=True)

    summary = {'passed': sum(r.get('pass', False) for r in results), 'total': len(results),
               'results': results}
    Path(args.output).write_text(json.dumps(summary, indent=2)+'\n')
    print(json.dumps({'passed': summary['passed'], 'total': summary['total']}), flush=True)
    raise SystemExit(0 if summary['passed'] == summary['total'] else 1)


def safe(function, *args):
    try:
        return function(*args)
    except Exception as error:
        # Do not include URLs, tokens, response bodies, or request headers in errors.
        return {'check': function.__name__, 'pass': False, 'error': type(error).__name__}


if __name__ == '__main__':
    main()

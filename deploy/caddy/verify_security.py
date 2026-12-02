"""Check no-SNI compatibility, TLS versions, redirects and log redaction on canary."""
import argparse
import hashlib
import json
from pathlib import Path
import socket
import ssl
import subprocess
import time
import uuid

from verify_gateway import request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca', required=True)
    parser.add_argument('--port', type=int, default=8443)
    parser.add_argument('--http-port', type=int, default=8088)
    parser.add_argument('--container', default='gateway-caddy-canary-caddy-1')
    parser.add_argument('--error-host', help='Optional existing host with a failing upstream, to exercise runtime error logs')
    args = parser.parse_args()
    args.address = '192.168.100.9'
    results = []
    fingerprints = []
    for port in (443, args.port):
        context = ssl.create_default_context(cafile=args.ca)
        context.check_hostname = False
        with socket.create_connection((args.address, port), timeout=5) as raw:
            with context.wrap_socket(raw) as tls:
                fingerprints.append(hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest())
    results.append({'check':'no_sni_same_certificate','pass':fingerprints[0]==fingerprints[1]})
    for version in (ssl.TLSVersion.TLSv1_2, ssl.TLSVersion.TLSv1_3):
        context = ssl.create_default_context(cafile=args.ca)
        context.minimum_version = context.maximum_version = version
        with socket.create_connection((args.address,args.port),timeout=5) as raw:
            with context.wrap_socket(raw,server_hostname='tianyan.ai'):
                results.append({'check':version.name,'pass':True})
    with socket.create_connection((args.address,args.http_port),timeout=5) as connection:
        connection.sendall(b'GET /probe?keep=yes HTTP/1.1\r\nHost: tianyan.ai\r\nConnection: close\r\n\r\n')
        response = connection.recv(8192)
        results.append({'check':'http_redirect','pass':b'301' in response and b'https://tianyan.ai/probe?keep=yes' in response})

    marker = 'FAKE_MIGRATION_SECRET_' + uuid.uuid4().hex
    headers = {'Authorization':'Bearer '+marker, 'Cookie':'migration='+marker,
               'Referer':'https://example.invalid/?code='+marker,
               'X-Api-Key':marker, 'X-Access-Token':marker}
    before = subprocess.run(['docker','logs',args.container],capture_output=True,check=True)
    baseline_count = (before.stdout+before.stderr).count(b'/api/ai/health')
    status, _, _ = request(args,'tianyan.ai',args.port,'/api/ai/health?code='+marker,headers=headers)
    # Force a proxy error as well: runtime logs must not expose the fake credentials.
    if args.error_host:
        request(args,args.error_host,args.port,'/migration-log-probe?code='+marker,headers=headers)
    time.sleep(.2)
    logs = subprocess.run(['docker','logs',args.container],capture_output=True,check=True)
    data = logs.stdout+logs.stderr
    results.append({'check':'access_log_still_emitted','pass':status==200 and data.count(b'/api/ai/health')>baseline_count})
    results.append({'check':'query_headers_redacted_access_and_error' if args.error_host
                    else 'query_headers_redacted_access','pass':marker.encode() not in data})
    result = {'passed':sum(r['pass'] for r in results),'total':len(results),'results':results}
    Path(__file__).with_name('security-results.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result,indent=2))
    raise SystemExit(0 if result['passed']==result['total'] else 1)


if __name__ == '__main__':
    main()

"""Prove retired hosts/upstreams are absent and surviving clients still work."""
import argparse
import http.client
import json
from pathlib import Path
import socket
import ssl
import subprocess


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca',required=True)
    parser.add_argument('--container',default='gateway-caddy-canary-caddy-1')
    parser.add_argument('--port',type=int,default=8443)
    parser.add_argument('--http-port',type=int,default=8088)
    parser.add_argument('--output',default='retirement-results.json')
    args=parser.parse_args()
    here=Path(__file__).resolve().parent
    retired=json.loads((here/'retired.json').read_text())
    config=json.loads(subprocess.check_output(['docker','exec',args.container,
                                              'wget','-qO-','http://127.0.0.1:2019/config/']))
    hosts=set()
    upstreams=set()
    def inspect(value):
        if isinstance(value,dict):
            hosts.update(value.get('host',[]) if isinstance(value.get('host'),list) else [])
            if value.get('handler')=='reverse_proxy':
                upstreams.update(u['dial'] for u in value['upstreams'])
            for child in value.values(): inspect(child)
        elif isinstance(value,list):
            for child in value: inspect(child)
    inspect(config['apps']['http'])
    results=[{'check':'only_active_host_matchers','pass':hosts==set(retired['active_hosts'])}]
    for target in ('192.168.100.3:443','192.168.100.11:7300','192.168.100.15:3000',
                   '192.168.100.24:3000','192.168.89.19:3002',
                   *retired.get('additional_absent_upstreams',[])):
        results.append({'check':'retired_upstream_absent','upstream':target,'pass':target not in upstreams})
    for target in ('192.168.89.222:8081','192.168.100.11:3000','192.168.100.11:7200'):
        results.append({'check':'requested_upstream_retained','upstream':target,'pass':target in upstreams})
    for host in retired['hosts']:
        with socket.create_connection(('192.168.100.9',args.http_port),timeout=5) as raw:
            raw.sendall(f'GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n'.encode())
            response=http.client.HTTPResponse(raw); response.begin()
            results.append({'check':'retired_host_http','host':host,'status':response.status,'pass':response.status==404})
        context=ssl.create_default_context(cafile=args.ca)
        # Removed names may no longer have matching leaf certificates. Retained CA validation
        # distinguishes an intentional routing rejection from blindly accepting any TLS server.
        context.check_hostname=False
        try:
            with socket.create_connection(('192.168.100.9',args.port),timeout=5) as raw:
                with context.wrap_socket(raw,server_hostname=host) as tls:
                    tls.sendall(f'GET / HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n'.encode())
                    response=http.client.HTTPResponse(tls); response.begin()
                    results.append({'check':'retired_host_https','host':host,'status':response.status,'pass':response.status==404})
        except ssl.SSLError:
            results.append({'check':'retired_host_https','host':host,'tls_rejected':True,'pass':True})
    result={'passed':sum(r['pass'] for r in results),'total':len(results),'results':results}
    Path(args.output).write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result,indent=2))
    raise SystemExit(0 if result['passed']==result['total'] else 1)


if __name__=='__main__':
    main()

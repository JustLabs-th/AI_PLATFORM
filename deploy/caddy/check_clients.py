"""Compare factory allowlist behavior from the actual permitted client hosts via SSH."""
import argparse
import json
from pathlib import Path
import subprocess
from types import SimpleNamespace

from verify_gateway import request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca', required=True)
    parser.add_argument('--production', action='store_true')
    parser.add_argument('--output', default='client-results.json')
    args = parser.parse_args()
    ca = Path(args.ca).read_text()
    program = '''import http.client,json,socket,ssl
ca = CA_DATA
results=[]
for path in ('/api/inspection/health/ready','/api/curing/health/ready'):
    statuses=[]
    for port in PROBE_PORTS:
        context=ssl.create_default_context(cadata=ca)
        with socket.create_connection(('192.168.100.9',port),timeout=8) as raw:
            with context.wrap_socket(raw,server_hostname='backend.digitaltransformation-fa.srt') as tls:
                tls.settimeout(8)
                tls.sendall(('GET '+path+' HTTP/1.1\\r\\nHost: backend.digitaltransformation-fa.srt\\r\\nConnection: close\\r\\n\\r\\n').encode())
                response=http.client.HTTPResponse(tls); response.begin(); statuses.append(response.status)
    results.append({'path':path,'statuses':statuses,'pass':all(status==200 for status in statuses)})
print(json.dumps(results))
'''.replace('CA_DATA',repr(ca)).replace('PROBE_PORTS',repr((443,) if args.production else (443,8443)))
    results = []
    for client in ('192.168.100.6','192.168.100.15'):
        completed = subprocess.run(['ssh','-o','BatchMode=yes','-o','ConnectTimeout=8',
                                    'jmadmin@'+client,'python3 -'],input=program,text=True,capture_output=True)
        if completed.returncode:
            results.append({'client':client,'pass':False,'error':'SSH or client probe failed',
                            'detail':completed.stderr[-500:]})
        else:
            for result in json.loads(completed.stdout):
                result['client']=client
                results.append(result)
    # Check the Peeko administrator only while its gateway publication is active.
    local = SimpleNamespace(address='192.168.100.9', ca=args.ca)
    try:
        retired_file=Path(__file__).with_name('retired.json')
        retired=json.loads(retired_file.read_text()).get('hosts',[]) if retired_file.exists() else []
        if 'admin-digitaltransformation-fa.srt' not in retired:
            statuses = [request(local,'admin-digitaltransformation-fa.srt',p)[0]
                        for p in ((443,) if args.production else (443,8443))]
            results.append({'client':'workstation','host':'admin-digitaltransformation-fa.srt',
                            'statuses':statuses,'pass':all(status==200 for status in statuses)})
    except Exception as error:
        results.append({'client':'workstation','pass':False,'error':type(error).__name__})
    Path(args.output).write_text(json.dumps(results,indent=2)+'\n')
    print(json.dumps(results,indent=2))
    raise SystemExit(0 if all(r['pass'] for r in results) else 1)


if __name__ == '__main__':
    main()

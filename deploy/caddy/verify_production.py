"""Check production certificate fingerprints and stable read-only baseline statuses."""
import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import socket
import ssl
import subprocess

from verify_gateway import request, safe


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca',required=True)
    args=parser.parse_args()
    args.address='192.168.100.9'
    here=Path(__file__).resolve().parent
    runtime=json.loads(subprocess.check_output(['docker','exec','gateway-caddy-caddy-1',
                                               'wget','-qO-','http://127.0.0.1:2019/config/']))
    tags={tag:row['certificate'] for row in runtime['apps']['tls']['certificates']['load_files']
          for tag in row['tags']}
    certificates={}
    for server in runtime['apps']['http']['servers'].values():
        for policy in server.get('tls_connection_policies',[]):
            for host in policy.get('match',{}).get('sni',[]):
                if not host:
                    continue
                certificates[host]=tags[policy['certificate_selection']['any_tag'][0]]
    hosts={h for row in json.loads((here/'routes.json').read_text()) for h in row['hosts']}
    assert hosts==set(certificates), 'TLS inventory mismatch'
    results=[]
    def certificate(host):
        expected_file=here.parent/'nginx'/'certs'/Path(certificates[host]).name
        expected=hashlib.sha256(ssl.PEM_cert_to_DER_cert(expected_file.read_text())).hexdigest()
        context=ssl.create_default_context(cafile=args.ca)
        with socket.create_connection((args.address,443),timeout=8) as raw:
            with context.wrap_socket(raw,server_hostname=host) as tls:
                actual=hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest()
        return {'check':'certificate','host':host,'pass':actual==expected}
    with ThreadPoolExecutor(max_workers=6) as pool:
        results.extend(pool.map(lambda h:safe(certificate,h),sorted(hosts)))

    groups=defaultdict(set)
    for row in json.loads((here/'verification.json').read_text())['results']:
        if row.get('check')=='http' and row.get('method')=='GET' and row.get('pass'):
            groups[(row['host'],row['path'])].add(row['baseline'])
    cases=[(h,p,next(iter(statuses))) for (h,p),statuses in groups.items() if len(statuses)==1]
    retired=json.loads((here/'retired.json').read_text()) if (here/'retired.json').exists() else {}
    cases=[case for case in cases if case[0] in hosts and
           not (case[0] in ('tianyan.ai','192.168.100.9') and
                case[1] in retired.get('ai_paths',[]))]
    def check(case):
        host,path,expected=case
        actual,_,_=request(args,host,443,path)
        return {'check':'http','host':host,'path':path,'expected':expected,'actual':actual,'pass':expected==actual}
    with ThreadPoolExecutor(max_workers=6) as pool:
        results.extend(pool.map(lambda c:safe(check,c),cases))
    result={'passed':sum(r.get('pass',False) for r in results),'total':len(results),'results':results}
    (here/'production-results.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result,indent=2))
    raise SystemExit(0 if result['passed']==result['total'] else 1)


if __name__=='__main__':
    main()

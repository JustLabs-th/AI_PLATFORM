"""Small production gate; read-only, verified TLS, no credentials."""
import argparse
import json
from pathlib import Path
import re

from verify_gateway import request


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ca', required=True)
    parser.add_argument('--port', type=int, default=443)
    parser.add_argument('--output', default='smoke-results.json')
    args = parser.parse_args()
    args.address = '192.168.100.9'
    cases = [('tianyan.ai','/',200),('192.168.100.9','/',200),
             ('192.168.100.9','/api/ai/health',200),
             ('tianyan.ai','/api/ai/health',200),('tianyan.ai','/api/ai/v1/projects',401),
             ('tianyan.ai','/ai-bucket/',403),
             ('backend.digitaltransformation-fa.srt','/health/live',200),
             ('ant-queen.digitalx.srt','/',303),
             ('backend.digitaltransformation-fa.srt','/api/curing/health/ready',403)]
    results=[]
    for host,path,expected in cases:
        status, _, body = request(args,host,args.port,path)
        results.append({'host':host,'path':path,'expected':expected,'actual':status,'pass':status==expected})
        if host=='tianyan.ai' and path=='/' and status==200:
            assets=re.findall(rb'<script[^>]+src="([^"]+)"',body)
            if assets:
                asset_status,_,_=request(args,host,args.port,assets[0].decode())
                results.append({'check':'frontend_asset','pass':asset_status==200,'actual':asset_status})
            else: results.append({'check':'frontend_asset','pass':False})
    result={'passed':sum(r['pass'] for r in results),'total':len(results),'results':results}
    Path(args.output).write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result,indent=2))
    raise SystemExit(0 if result['passed']==result['total'] else 1)


if __name__=='__main__':
    main()

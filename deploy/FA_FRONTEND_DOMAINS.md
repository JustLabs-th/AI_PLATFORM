# FA frontend gateway domains ? 2026-10-21

The user's final production/test mapping is:

| Public HTTPS name | DNS/hosts target | Gateway upstream |
|---|---|---|
| digitaltransformation-fa.srt | 192.168.100.9 | http://192.168.100.6:3003 |
| test.digitaltransformation-fa.srt | 192.168.100.9 | http://192.168.100.15:3000 |

Earlier assumptions about production `.6:3004` or test `.6:3003` are superseded.
Those containers were not renamed/redeployed; this change only configures the gateway.

The gateway has separate server blocks, HTTPS redirects and the existing internal IP
allowlist. Host, forwarded host/protocol and client address are passed to Next.js.
Request paths are preserved. The public certificate `digitaltransformation-fa.srt.crt`
covers both names and gateway IP `.9`, is signed by the original Root CA, expires
2028-11-26 06:41:03 UTC, and uses the existing gateway `server.key`.
No private keys were copied and existing user CA trust needs no reinstall.

The administrator Windows hosts file and eight reachable Linux/Worker hosts have
both names pointing to `.9`. Source helpers contain 18 aliases. Per-host backups are
in `E:\Projects\cert\migration-status.json`. Frontend `.6` SSH remains unreachable;
its host-internal alias rollout is pending. Central DNS and other users' hosts still
need rollout. `frontend.digitaltransformation-fa.srt` remains the direct `.6` machine
alias; the test service domain now points to the gateway rather than the `.15` host.

Validation:
- Isolated candidate/live Nginx checks passed and the gateway was gracefully reloaded.
- Production health, `/login`, and a Next.js static asset returned 200.
- Test TLS/hostname verification succeeds, but `/api/health` returns 504: gateway
  connection to `192.168.100.15:3000` times out. Test application availability is not verified.
- No app images, databases, frontend code or authentication behavior were changed.

To finish test availability, check that `.15` serves the frontend on port 3000 on an
interface reachable from `.9`, and that routing/firewall allows `.9` to that port.
Once available, verify health, login page and a static asset through the test domain.
Successful employee login was not exercised on either environment.

Gateway backup:
`/home/jmadmin/gateway/nginx/nginx.conf.bak-frontend-domains-20261021T043436Z`.
Rollback by restoring the reviewed backup contents into the mounted config inode,
then run live `nginx -t` and reload. Preserve any later gateway edits. Restore only
reviewed hosts entries if reversing DNS/hosts; timestamped backups are recorded.

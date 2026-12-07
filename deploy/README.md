# Production (Oracle VM)

Copies of what runs on the VM at jobingo.ihassn.com, kept here so the box can be rebuilt.

- `jobingo-web.service`, `jobingo-worker.service` → `/etc/systemd/system/`
- `cloudflared-jobingo.yml` → `/etc/cloudflared/jobingo.yml` (tunnel credentials `/etc/cloudflared/jobingo.json` are not in the repo)
- `jobingo-watch.sh`, `jobingo-backup.sh` → `/home/ubuntu/`, scheduled by `crontab.txt`
- Secrets live on the VM only: `~/jobingo.prod.env`, `~/jobingo/.env`, `~/.hnotis`

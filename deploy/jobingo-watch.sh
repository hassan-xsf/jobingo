#!/bin/bash
# Every 5 min: hNotis push when the site or worker goes down / comes back, or a job errored.
set -a; . ~/jobingo.prod.env; set +a
S=~/.jobingo-watch
noti() { curl -s -m10 -X POST https://noti.ihassn.com/api/noti/hit -H "Authorization: Bearer $(cat ~/.hnotis)" -d "{\"title\":\"Jobingo\",\"message\":\"$1\"}" >/dev/null || true; }
if curl -sf -m15 http://127.0.0.1:3100/api/health >/dev/null && systemctl is-active -q jobingo-worker; then
  [ -f $S.down ] && { rm $S.down; noti "back up"; }
else
  [ -f $S.down ] || { touch $S.down; noti "DOWN: health check or worker failed"; }
fi
E=$(psql "$DATABASE_URL" -tAc "select string_agg(distinct job, ', ') from job_runs where status = 'error' and \"startedAt\" > now() - interval '5 minutes'")
[ -n "$E" ] && noti "job failed: $E"
exit 0

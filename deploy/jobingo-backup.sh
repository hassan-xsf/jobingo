#!/bin/bash
# Nightly dump, one file per weekday (keeps 7).
set -a; . ~/jobingo.prod.env; set +a
pg_dump "$DATABASE_URL" | gzip > ~/backups/jobingo-$(date +%a).sql.gz

#!/bin/sh
# Restore a backup into the running database (BRD 12.2). Stops nothing by itself: stop the api first.
#   docker compose stop api
#   docker compose exec backup /backup/restore.sh /backups/yajai-YYYYMMDD-HHMMSS.dump
#   docker compose start api
# Everything in the database is replaced by the backup's contents.
set -eu

if [ "$(id -u)" = "0" ]; then exec gosu postgres "$0" "$@"; fi

file="${1:?usage: restore.sh /backups/<file>.dump}"
[ -f "$file" ] || { echo "restore: no such file $file" >&2; exit 1; }
: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}" "${PGDATABASE:?}"

pg_restore --list "$file" > /dev/null
pg_restore --clean --if-exists --no-owner --single-transaction --dbname="$PGDATABASE" "$file"
echo "restore: $PGDATABASE now holds $file"

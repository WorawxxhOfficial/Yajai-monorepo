#!/bin/sh
# Nightly database backup (BRD 12.2), run by the `backup` service in compose.yml.
# Writes a custom-format pg_dump to /backups every BACKUP_INTERVAL_HOURS and keeps BACKUP_KEEP_DAYS days.
# One backup now:  docker compose exec backup /backup/backup.sh once
# Copy them off the server: docker compose cp backup:/backups ./backups-copy
set -eu

# started as root: hand the backup volume to `postgres` and carry on as that user (gosu ships with the image)
if [ "$(id -u)" = "0" ]; then
  chown postgres:postgres /backups
  exec gosu postgres "$0" "$@"
fi

: "${PGHOST:?}" "${PGUSER:?}" "${PGPASSWORD:?}" "${PGDATABASE:?}"
INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"

dump() {
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  tmp="/backups/.yajai-$stamp.dump.part"
  pg_dump --format=custom --no-owner --file="$tmp"
  mv "$tmp" "/backups/yajai-$stamp.dump"
  find /backups -name 'yajai-*.dump' -mtime +"$KEEP_DAYS" -delete
  echo "backup: wrote yajai-$stamp.dump ($(du -h "/backups/yajai-$stamp.dump" | cut -f1))"
}

if [ "${1:-}" = "once" ]; then
  dump
  exit 0
fi

until pg_isready --quiet; do sleep 2; done
while true; do
  dump || echo "backup: FAILED, will try again next round" >&2
  sleep "$((INTERVAL_HOURS * 3600))"
done

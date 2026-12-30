#!/usr/bin/env bash
set -euo pipefail

# Backs up Postgres, Redis, and engine_snapshots from the Docker Compose stack.
# Set S3_BUCKET to upload the compressed archive to Amazon S3.

export PATH="${PATH:+$PATH:}/usr/local/bin:/usr/bin:/bin"

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_ROOT="${BACKUP_DIR:-$ROOT_DIR/backups}"
WORK_DIR="$BACKUP_ROOT/$TIMESTAMP"
ARCHIVE_PATH="$BACKUP_ROOT/perps-backup-$TIMESTAMP.tar.gz"
KEEP_LOCAL_BACKUPS="${KEEP_LOCAL_BACKUPS:-7}"

mkdir -p "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT

if [ "${SKIP_POSTGRES_BACKUP:-0}" != "1" ]; then
  echo "Backing up Postgres..."
  docker compose exec -T postgres sh -c 'pg_dump --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < /dev/null \
    | gzip > "$WORK_DIR/postgres.sql.gz"
fi

echo "Backing up Redis..."
bgsave_rc=0
bgsave_output="$(docker compose exec -T redis redis-cli BGSAVE < /dev/null 2>&1)" || bgsave_rc=$?
bgsave_output="${bgsave_output//$'\r'/}"
if [[ "$bgsave_output" == *"Background save already in progress"* ]]; then
  echo "Redis BGSAVE already in progress; waiting for completion..."
elif [ "$bgsave_rc" -ne 0 ] || [[ "$bgsave_output" != *"Background saving started"* ]]; then
  echo "Redis BGSAVE failed: ${bgsave_output:-exit code $bgsave_rc}" >&2
  exit 1
fi

bgsave_done=0
bgsave_status=""
for _ in $(seq 1 60); do
  info_output="$(docker compose exec -T redis redis-cli INFO persistence < /dev/null)"
  info_output="${info_output//$'\r'/}"
  in_progress="$(printf '%s\n' "$info_output" | awk -F: '/^rdb_bgsave_in_progress:/ {print $2; exit}')"
  bgsave_status="$(printf '%s\n' "$info_output" | awk -F: '/^rdb_last_bgsave_status:/ {print $2; exit}')"
  if [ -z "$in_progress" ]; then
    echo "Unexpected Redis INFO persistence output" >&2
    exit 1
  fi
  if [ "$in_progress" = "0" ]; then
    bgsave_done=1
    break
  fi
  sleep 1
done
if [ "$bgsave_done" != "1" ]; then
  echo "Timed out waiting for Redis BGSAVE to complete" >&2
  exit 1
fi
if [ "$bgsave_status" != "ok" ]; then
  echo "Redis BGSAVE failed with status: ${bgsave_status:-unknown}" >&2
  exit 1
fi
docker compose cp redis:/data/dump.rdb "$WORK_DIR/redis-dump.rdb" < /dev/null

echo "Backing up engine_snapshots..."
docker compose exec -T engine sh -c 'tar -czf - -C /app/apps/engine/src/infrastructure/snapshot/data --exclude="*.tmp" .' < /dev/null \
  > "$WORK_DIR/engine_snapshots.tar.gz"

echo "Creating archive $ARCHIVE_PATH..."
tar -czf "$ARCHIVE_PATH" -C "$WORK_DIR" .

if [ -n "${S3_BUCKET:-}" ]; then
  S3_PREFIX="${S3_PREFIX:-perps-backups}"
  S3_PREFIX="${S3_PREFIX#/}"
  S3_PREFIX="${S3_PREFIX%/}"
  s3_dest="s3://$S3_BUCKET/${S3_PREFIX:+$S3_PREFIX/}$(basename "$ARCHIVE_PATH")"
  echo "Uploading to $s3_dest..."
  aws s3 cp "$ARCHIVE_PATH" "$s3_dest" < /dev/null
fi

if [ "$KEEP_LOCAL_BACKUPS" -gt 0 ] 2>/dev/null; then
  old_backups="$(ls -1t "$BACKUP_ROOT"/perps-backup-*.tar.gz 2>/dev/null | tail -n +"$((KEEP_LOCAL_BACKUPS + 1))" || true)"
  if [ -n "$old_backups" ]; then
    while IFS= read -r old_file; do
      [ -n "$old_file" ] && rm -f -- "$old_file"
    done <<< "$old_backups"
  fi
fi

echo "Backup complete: $ARCHIVE_PATH"

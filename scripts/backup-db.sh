#!/usr/bin/env bash
set -euo pipefail
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_DIR="./backups"
mkdir -p "$BACKUP_DIR"
OUT_FILE="$BACKUP_DIR/msc_store_${TIMESTAMP}.sql"
docker exec msc_postgres pg_dump -U "${POSTGRES_USER:-msc_user}" "${POSTGRES_DB:-msc_store}" > "$OUT_FILE"
echo "Backup created: $OUT_FILE"

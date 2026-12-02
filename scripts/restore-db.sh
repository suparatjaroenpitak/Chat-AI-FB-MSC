#!/usr/bin/env bash
set -euo pipefail
if [ $# -lt 1 ]; then
  echo "Usage: ./scripts/restore-db.sh <backup.sql>"
  exit 1
fi
BACKUP_FILE="$1"
cat "$BACKUP_FILE" | docker exec -i msc_postgres psql -U "${POSTGRES_USER:-msc_user}" -d "${POSTGRES_DB:-msc_store}"
echo "Restore completed from: $BACKUP_FILE"

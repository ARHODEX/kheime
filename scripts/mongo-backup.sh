#!/usr/bin/env bash
# MongoDB backup: reads only the first MONGO_URI= line from .env (does not source .env; never put shell commands on that line).
set -eo pipefail

OUT_DIR="${MONGO_BACKUP_DIR:-/root/mongodb/backups}"
mkdir -p "$OUT_DIR"
LOG="$OUT_DIR/mongo-backup.log"
exec > >(tee -a "$LOG") 2>&1

echo "========================================"
echo "[$(date -u '+%Y-%m-%dT%H:%M:%SZ')] Backup start"
echo "========================================"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
echo "[info] ROOT=$ROOT"
cd "$ROOT"

ENV_FILE=".env"
if [[ ! -f "$ENV_FILE" ]]; then
  echo "[err] Missing $ROOT/$ENV_FILE"
  exit 1
fi

# First MONGO_URI= line only (do not execute the rest of .env)
line="$(grep -E '^[[:space:]]*MONGO_URI=' "$ENV_FILE" | head -1 || true)"
if [[ -z "$line" ]]; then
  echo "[err] No MONGO_URI= line in .env"
  exit 1
fi
val="${line#*=}"
val="${val#"${val%%[![:space:]]*}"}"
val="${val%"${val##*[![:space:]]}"}"
val="${val#\"}"
val="${val%\"}"
val="${val#\'}"
val="${val%\'}"
MONGO_URI="$val"

if [[ -z "$MONGO_URI" ]]; then
  echo "[err] MONGO_URI empty after parse"
  exit 1
fi
echo "[info] MONGO_URI OK (length ${#MONGO_URI})"

if ! command -v mongodump >/dev/null 2>&1; then
  echo "[err] mongodump not found. Install MongoDB Database Tools:"
  echo "      https://www.mongodb.com/try/download/database-tools (static tarball), or"
  echo "      your OS package (e.g. apt: mongodb-database-tools / mongodb-org-database-tools-extra), or"
  echo "      follow https://www.mongodb.com/docs/database-tools/installation/"
  exit 1
fi

FILE="$OUT_DIR/mongodump-$(date -u +%Y%m%d-%H%M%S).archive.gz"
echo "[info] Output: $FILE"
mongodump --uri="$MONGO_URI" --archive="$FILE" --gzip

echo "[ok] Done → $FILE"
echo "[ok] Restore: mongorestore --uri=\"\$MONGO_URI\" --gzip --archive=\"$FILE\""
ls -la "$OUT_DIR" | tail -n 8
echo "[$(date -u '+%Y-%m-%dT%H:%M:%SZ')] Backup end"
echo ""

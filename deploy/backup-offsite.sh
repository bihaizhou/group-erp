#!/usr/bin/env bash
# Enterprise Offsite Encrypted PostgreSQL Backup & Restore Integrity Verification
# Usage (cron daily 02:30):
#   OFFSITE_REMOTE="oss:qinwang-erp-backups/prod" \
#   BACKUP_PASSPHRASE_FILE="/etc/group-erp/backup.key" \
#   ALERT_WEBHOOK_URL="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=..." \
#   ./backup-offsite.sh
set -Eeuo pipefail

DB_CONTAINER=${DB_CONTAINER:-group-erp-db-1}
DB_NAME=${DB_NAME:-group_erp}
DB_USER=${DB_USER:-group_erp}
BACKUP_DIR=${BACKUP_DIR:-/home/qwkj/group-erp/deploy/backups/daily}
KEEP_LOCAL_DAYS=${KEEP_LOCAL_DAYS:-14}
OFFSITE_REMOTE=${OFFSITE_REMOTE:-}
BACKUP_PASSPHRASE_FILE=${BACKUP_PASSPHRASE_FILE:-}
ALERT_WEBHOOK_URL=${ALERT_WEBHOOK_URL:-}
VERIFY_RESTORE=${VERIFY_RESTORE:-false}

TS=$(date +%Y%m%d-%H%M%S)
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

notify_alert() {
  local level="$1"
  local msg="$2"
  printf '[%s] [%s] %s\n' "$(date -Is)" "$level" "$msg" >&2
  if [ -n "$ALERT_WEBHOOK_URL" ]; then
    curl -fsS -m 10 -H 'Content-Type: application/json' \
      -d "{\"msgtype\":\"text\",\"text\":{\"content\":\"[Group-ERP 备份告警][${level}] ${msg}\"}}" \
      "$ALERT_WEBHOOK_URL" >/dev/null || true
  fi
}

trap 'notify_alert "ERROR" "数据库异地备份失败（行号 $LINENO），请立即检查宿主机与容器状态。"' ERR

RAW_FILE="$BACKUP_DIR/db-${TS}.sql.gz"
TMP_FILE="$BACKUP_DIR/.db-${TS}.sql.gz.tmp"

(
  umask 077
  docker exec "$DB_CONTAINER" pg_dump --clean --if-exists -U "$DB_USER" "$DB_NAME" | gzip -9 >"$TMP_FILE"
)
gzip -t "$TMP_FILE"
[ -s "$TMP_FILE" ]
mv "$TMP_FILE" "$RAW_FILE"
sha256sum "$RAW_FILE" >"${RAW_FILE}.sha256"

TARGET_FILE="$RAW_FILE"
if [ -n "$BACKUP_PASSPHRASE_FILE" ] && [ -r "$BACKUP_PASSPHRASE_FILE" ]; then
  ENC_FILE="${RAW_FILE}.enc"
  openssl enc -aes-256-cbc -pbkdf2 -salt -in "$RAW_FILE" -out "$ENC_FILE" -pass "file:${BACKUP_PASSPHRASE_FILE}"
  sha256sum "$ENC_FILE" >"${ENC_FILE}.sha256"
  TARGET_FILE="$ENC_FILE"
fi

# Optional automated restore drill into an ephemeral scratch database
if [ "$VERIFY_RESTORE" = "true" ]; then
  DRILL_DB="erp_restore_drill_${TS//-/_}"
  docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -c "CREATE DATABASE \"${DRILL_DB}\";" >/dev/null
  gunzip -c "$RAW_FILE" | docker exec -i "$DB_CONTAINER" psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DRILL_DB" >/dev/null
  TABLE_COUNT=$(docker exec "$DB_CONTAINER" psql -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public';" -U "$DB_USER" -d "$DRILL_DB")
  docker exec "$DB_CONTAINER" psql -U "$DB_USER" -d postgres -c "DROP DATABASE IF EXISTS \"${DRILL_DB}\";" >/dev/null
  [ "${TABLE_COUNT:-0}" -gt 10 ] || { notify_alert "ERROR" "恢复演练校验失败：表数量异常（${TABLE_COUNT}）"; exit 1; }
fi

# Push to offsite object storage (Alibaba OSS / AWS S3 / MinIO via rclone)
if [ -n "$OFFSITE_REMOTE" ]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$TARGET_FILE" "$OFFSITE_REMOTE/" --transfers 2 --retries 3
    rclone copy "${TARGET_FILE}.sha256" "$OFFSITE_REMOTE/" --transfers 2 --retries 3
  else
    notify_alert "WARN" "已配置 OFFSITE_REMOTE=${OFFSITE_REMOTE}，但未安装 rclone，跳过异地上传。"
  fi
fi

# Prune old local backups
find "$BACKUP_DIR" -type f -name 'db-*' -mtime "+${KEEP_LOCAL_DAYS}" -delete

printf '[%s] Backup completed successfully: %s\n' "$(date -Is)" "$TARGET_FILE"

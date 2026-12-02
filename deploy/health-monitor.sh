#!/usr/bin/env bash
# SRE Health, Resource & Alerting Probe for Qinwang Group ERP
# Suggested cron: */5 * * * * ALERT_WEBHOOK_URL="..." /home/qwkj/group-erp/deploy/health-monitor.sh
set -Eeuo pipefail

HEALTH_URL=${HEALTH_URL:-http://127.0.0.1:13010/main/api/healthz}
DB_CONTAINER=${DB_CONTAINER:-group-erp-db-1}
APP_CONTAINER=${APP_CONTAINER:-group-erp-app-1}
DISK_THRESHOLD_PCT=${DISK_THRESHOLD_PCT:-85}
MEM_THRESHOLD_PCT=${MEM_THRESHOLD_PCT:-85}
ALERT_WEBHOOK_URL=${ALERT_WEBHOOK_URL:-}

ALERTS=()

# 1. HTTP Health Probe
HTTP_CODE=$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 5 --max-time 10 "$HEALTH_URL" || echo "000")
if [ "$HTTP_CODE" != "200" ]; then
  ALERTS+=("应用健康检查失败: ${HEALTH_URL} 返回 HTTP ${HTTP_CODE}")
fi

# 2. PostgreSQL Readiness
if ! docker exec "$DB_CONTAINER" pg_isready -U group_erp -d group_erp >/dev/null 2>&1; then
  ALERTS+=("PostgreSQL 容器 ${DB_CONTAINER} 就绪检查失败")
fi

# 3. Host Disk Space Usage
DISK_PCT=$(df -P / | awk 'NR==2 {gsub("%",""); print $5}')
if [ "${DISK_PCT:-0}" -ge "$DISK_THRESHOLD_PCT" ]; then
  ALERTS+=("宿主机根分区磁盘使用率过高: ${DISK_PCT}% (阈值 ${DISK_THRESHOLD_PCT}%)")
fi

# 4. App Container Memory Usage
APP_MEM_PCT=$(docker stats --no-stream --format '{{.MemPerc}}' "$APP_CONTAINER" 2>/dev/null | tr -d '%' | cut -d. -f1 || echo "0")
if [ "${APP_MEM_PCT:-0}" -ge "$MEM_THRESHOLD_PCT" ]; then
  ALERTS+=("ERP 应用容器内存使用率过高: ${APP_MEM_PCT}% (阈值 ${MEM_THRESHOLD_PCT}%)")
fi

if [ "${#ALERTS[@]}" -gt 0 ]; then
  SUMMARY=$(printf '%s\n' "${ALERTS[@]}")
  printf '[%s] ALERT:\n%s\n' "$(date -Is)" "$SUMMARY" >&2
  if [ -n "$ALERT_WEBHOOK_URL" ]; then
    ESCAPED=$(printf '%s' "$SUMMARY" | sed ':a;N;$!ba;s/\n/\\n/g; s/"/\\"/g')
    curl -fsS -m 10 -H 'Content-Type: application/json' \
      -d "{\"msgtype\":\"text\",\"text\":{\"content\":\"[Group-ERP 生产监控告警]\\n${ESCAPED}\"}}" \
      "$ALERT_WEBHOOK_URL" >/dev/null || true
  fi
  exit 1
fi

printf '[%s] OK (http=%s, disk=%s%%, app_mem=%s%%)\n' "$(date -Is)" "$HTTP_CODE" "$DISK_PCT" "$APP_MEM_PCT"

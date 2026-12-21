#!/bin/bash
# Udržuje frontend běžící (relativně k umístění skriptu)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
while true; do
    echo "[$(date)] Start frontendu..." >> /tmp/frontend_monitor.log
    npm run dev >> /tmp/frontend_monitor.log 2>&1
    echo "[$(date)] Frontend ukončen (exit: $?), restart..." >> /tmp/frontend_monitor.log
    sleep 2
done

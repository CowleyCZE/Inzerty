#!/bin/bash
# Stabilní spuštění backendu s automatickým restartem při pádu

LOG_FILE="/tmp/backend_stable.log"
MAX_RESTARTS=5
RESTART_COUNT=0

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "🚀 Spouštím backend stabilním způsobem..."
echo "Log: $LOG_FILE"

while [ $RESTART_COUNT -lt $MAX_RESTARTS ]; do
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Start backendu (pokus $((RESTART_COUNT + 1)))" >> $LOG_FILE

    export NODE_OPTIONS="--max-old-space-size=4096"
    cd "$ROOT/backend"

    npx tsx src/index.ts >> $LOG_FILE 2>&1
    EXIT_CODE=$?

    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Backend ukončen s kódem $EXIT_CODE" >> $LOG_FILE

    if [ $EXIT_CODE -eq 0 ]; then
        echo "✅ Backend ukončen normálně"
        break
    else
        RESTART_COUNT=$((RESTART_COUNT + 1))
        echo "⚠️  Backend spadl! Restart za 3s... ($RESTART_COUNT/$MAX_RESTARTS)"
        sleep 3
    fi
done

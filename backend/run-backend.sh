#!/bin/bash
# Spustí backend ve screen (relativně k umístění skriptu)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
screen -S backend -X quit 2>/dev/null
sleep 1
screen -dmS backend bash -c "
    cd '$ROOT'
    export NODE_OPTIONS='--max-old-space-size=4096'
    echo \"Backend spuštěn v \$(date)\" >> /tmp/backend_screen.log
    npx tsx src/index.ts >> /tmp/backend_screen.log 2>&1
"
echo "Backend spuštěn ve screen"
sleep 5
curl -s http://localhost:3001/health && echo " ✅ Backend běží" || echo " ❌ Backend selhal"

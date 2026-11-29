#!/bin/bash
# Spustí backend ve screen aby běžel stabilně
# Spouštěj z libovolného adresáře – cesta se zjistí z umístění skriptu.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Ukončení starého backendu podle portu
OLD_PID=$(lsof -t -i:3001 2>/dev/null || true)
if [ -n "$OLD_PID" ]; then
    kill $OLD_PID 2>/dev/null || true
    sleep 2
fi
screen -S backend -X quit 2>/dev/null
sleep 1

# Nový backend ve screen
screen -dmS backend bash -c "
    cd '$ROOT/backend'
    export NODE_OPTIONS=\"--max-old-space-size=4096\"
    echo \"Backend spuštěn v \$(date)\" >> /tmp/backend_screen.log
    npx tsx src/index.ts >> /tmp/backend_screen.log 2>&1
"

echo "Backend spuštěn ve screen"
sleep 5
if node -e "fetch('http://localhost:3001/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    echo " ✅ Backend běží"
else
    echo " ❌ Backend selhal (log: /tmp/backend_screen.log)"
fi

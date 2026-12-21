#!/bin/bash
# Kompletní spuštění serverů pro Inzerty (relativní cesty, PID soubory v /tmp)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "🚀 Spouštím Inzerty z $ROOT"

# Ollama (jen pokud neběží)
if ! curl -s http://localhost:11434/api/tags > /dev/null 2>&1; then
    nohup ollama serve > /tmp/ollama.log 2>&1 &
    echo $! > /tmp/inzerty-ollama.pid
    sleep 3
fi
echo "Ollama: http://localhost:11434"

cd "$ROOT/backend"
export NODE_OPTIONS="--max-old-space-size=4096"
nohup npx tsx src/index.ts > /tmp/backend.log 2>&1 &
echo $! > /tmp/inzerty-backend.pid
sleep 5
curl -s http://localhost:3001/health && echo " ✅ Backend běží" || echo "⚠️ Backend možná ještě startuje (log: /tmp/backend.log)"

cd "$ROOT"
nohup npm run dev > /tmp/frontend.log 2>&1 &
echo $! > /tmp/inzerty-frontend.pid
sleep 5
echo "Frontend: http://localhost:5173"
echo "Zastavení: ./stop.sh"

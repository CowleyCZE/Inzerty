#!/bin/bash
# Kompletní spuštění všech serverů pro Inzerty aplikaci
# Spouštěj z libovolného adresáře – kořen projektu se zjistí z umístění skriptu.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

stop_port() {
    local port=$1
    local name=$2
    local pid=$(lsof -t -i:"$port" 2>/dev/null || true)
    if [ -n "$pid" ]; then
        echo "⏹️  Zastavuji $name (port $port, PID: $pid) – SIGTERM..."
        kill $pid 2>/dev/null || true
        for _ in 1 2 3 4 5; do
            kill -0 $pid 2>/dev/null || return 0
            sleep 1
        done
        echo "⚠️  $name neodpovídá, posílám SIGKILL..."
        kill -9 $pid 2>/dev/null || true
    fi
}

check_url() {
    local url=$1
    node -e "fetch('$url').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
}

echo "=========================================="
echo "🚀 SPUŠTĚNÍ VŠECH SERVERŮ"
echo "=========================================="
echo ""
echo "Kořen projektu: $ROOT"

# 1. Ukončení starých procesů (podle portů, ne podle názvu procesu)
echo "=== 1. UKONČENÍ STARÝCH PROCESŮ ==="
stop_port 3002 "WebSocket backendu"
stop_port 3001 "Backend"
stop_port 5173 "Frontend"
echo "✅ Staré procesy ukončeny"
echo ""

# 2. Start Ollama (jen pokud neběží)
echo "=== 2. SPUŠTĚNÍ OLLAMA AI ==="
if node -e "fetch('http://localhost:11434/api/tags').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    echo "✅ Ollama už běží (http://localhost:11434)"
else
    nohup ollama serve > /tmp/ollama.log 2>&1 &
    OLLAMA_PID=$!
    sleep 5
    if node -e "fetch('http://localhost:11434/api/tags').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
        echo "✅ Ollama běží (PID: $OLLAMA_PID)"
    else
        echo "❌ Ollama se nepodařila spustit (log: /tmp/ollama.log)"
    fi
fi
echo ""

# 3. Start Backendu
echo "=== 3. SPUŠTĚNÍ BACKENDU ==="
cd "$ROOT/backend"
export NODE_OPTIONS="--max-old-space-size=4096"
nohup npx tsx src/index.ts > /tmp/backend.log 2>&1 &
BACKEND_PID=$!
echo "Backend PID: $BACKEND_PID"

sleep 10
if node -e "fetch('http://localhost:3001/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    echo "✅ Backend běží (http://localhost:3001, ws://localhost:3002)"
else
    echo "⚠️  Backend možná ještě startuje... (log: /tmp/backend.log)"
fi
echo ""

# 4. Start Frontendu
echo "=== 4. SPUŠTĚNÍ FRONTENDU ==="
cd "$ROOT"
nohup npm run dev > /tmp/frontend.log 2>&1 &
FRONTEND_PID=$!
echo "Frontend PID: $FRONTEND_PID"
sleep 10

if node -e "fetch('http://localhost:5173').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"; then
    echo "✅ Frontend běží (http://localhost:5173)"
else
    echo "⚠️  Frontend možná ještě startuje... (log: /tmp/frontend.log)"
fi
echo ""

echo "=========================================="
echo "📊 STATUS"
echo "=========================================="
echo "  Ollama:    http://localhost:11434"
echo "  Backend:   http://localhost:3001"
echo "  WebSocket: ws://localhost:3002"
echo "  Frontend:  http://localhost:5173"
echo ""
echo "📜 Logy: tail -f /tmp/backend.log /tmp/frontend.log /tmp/ollama.log"
echo "🛑 Zastavení: ./stop.sh"
echo "=========================================="

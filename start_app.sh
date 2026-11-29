#!/data/data/com.termux/files/usr/bin/bash
# Termux spuštění backendu + frontendu
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

# Start backend
echo "Starting backend..."
(
    cd "$ROOT/backend"
    node ./node_modules/.bin/tsx watch src/index.ts
) &
BACKEND_PID=$!

# Start frontend
echo "Starting frontend..."
node ./node_modules/.bin/vite

# Cleanup backend on exit
echo "Stopping backend..."
kill $BACKEND_PID 2>/dev/null

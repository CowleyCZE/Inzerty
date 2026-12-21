#!/bin/bash
# Zastaví jen procesy spuštěné přes start-vse.sh (PID soubory), SIGTERM a po timeoutu SIGKILL.
for name in frontend backend ollama; do
    pidfile="/tmp/inzerty-$name.pid"
    if [ -f "$pidfile" ]; then
        pid="$(cat "$pidfile")"
        if kill -0 "$pid" 2>/dev/null; then
            echo "Zastavuji $name (PID $pid)..."
            kill "$pid" 2>/dev/null || true
            for _ in 1 2 3 4 5; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
            kill -0 "$pid" 2>/dev/null && kill -9 "$pid" 2>/dev/null || true
        fi
        rm -f "$pidfile"
    else
        echo "$name: PID soubor nenalezen, přeskakuji (cizí procesy nezabíjím)."
    fi
done
echo "Hotovo."

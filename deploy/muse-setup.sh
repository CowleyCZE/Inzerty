#!/usr/bin/env bash
# Nastavení propojení Inzerty <-> Muse na notebooku (Tailscale Serve + MCP).
#
# Co skript udělá (idempotentně, lze spustit opakovaně):
#   1. zkontroluje prostředí (git, node, npm, openssl, curl, tailscale)
#   2. git pull --ff-only a npm install v backendu
#   3. vygeneruje chybějící klíče do backend/.env (existující nikdy nepřepíše,
#      klíče nikdy nevypíše) a nastaví HOST/PORT/MCP_ALLOWED_HOSTS
#   4. nainstaluje systemd user službu backendu a spustí ji
#   5. ověří /health a vystaví jen cestu /mcp přes Tailscale Serve
#
# Použití:
#   bash deploy/muse-setup.sh            ostrý běh
#   bash deploy/muse-setup.sh --dry-run  jen vypíše, co by udělal (nic nemění)
#
# Předpoklad: v Tailscale adminu (login.tailscale.com -> DNS) jsou zapnuté
# MagicDNS a HTTPS Certificates. Bez nich Serve nevydá certifikát.

set -euo pipefail

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help)
      sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Neznámý argument: $arg (použij --dry-run nebo --help)" >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKEND_DIR="$REPO_DIR/backend"
ENV_FILE="$BACKEND_DIR/.env"
FRONTEND_ENV="$REPO_DIR/.env.local"
UNIT_SRC="$REPO_DIR/deploy/inzerty-backend.service"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_DST="$UNIT_DIR/inzerty-backend.service"
BACKEND_PORT=3001
MAGICDNS=""

say()  { printf '\n==> %s\n' "$*"; }
info() { printf '    %s\n' "$*"; }
warn() { printf '    POZOR: %s\n' "$*" >&2; }

fail() {
  printf '\nCHYBA: %s\n' "$*" >&2
  exit 1
}

# Spustí příkaz, v dry-run ho jen vypíše.
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '    [dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

trap 'printf "\nSkript skončil chybou (řádek %s). Nic se neztratilo: oprav příčinu a spusť ho znovu, je idempotentní.\n" "$LINENO" >&2' ERR

# ---------------------------------------------------------------- prostředí
say "Kontrola prostředí (repo: $REPO_DIR)"
[ "$DRY_RUN" -eq 1 ] && info "Režim --dry-run: nic se nemění, jen se vypisuje plán."

for cmd in git node npm openssl curl; do
  if command -v "$cmd" >/dev/null 2>&1; then
    info "$cmd: $(command -v "$cmd")"
  elif [ "$DRY_RUN" -eq 1 ]; then
    warn "chybí $cmd — v ostrém běhu by skript skončil. Nainstaluj ho a spusť znovu."
  else
    fail "chybí příkaz '$cmd'. Nainstaluj ho (např. sudo apt install $cmd) a spusť skript znovu."
  fi
done

if [ -d "$REPO_DIR/.git" ]; then
  info "git repozitář: ano"
elif [ "$DRY_RUN" -eq 1 ]; then
  warn "$REPO_DIR není git repozitář — v ostrém běhu by skript skončil."
else
  fail "$REPO_DIR není git repozitář. Spusť skript z klonu Inzerty (deploy/muse-setup.sh)."
fi

# ---------------------------------------------------------------- tailscale
say "Kontrola Tailscale"
TAILSCALE_OK=0
if command -v tailscale >/dev/null 2>&1; then
  info "tailscale: $(command -v tailscale)"
  STATUS_JSON="$(tailscale status --json 2>/dev/null || true)"
  if [ -n "$STATUS_JSON" ] && command -v python3 >/dev/null 2>&1; then
    read -r TS_STATE MAGICDNS <<EOF
$(printf '%s' "$STATUS_JSON" | python3 -c '
import json, sys
try:
    data = json.load(sys.stdin)
except Exception:
    print("Neznamy -"); raise SystemExit
dns = (data.get("Self") or {}).get("DNSName", "").rstrip(".")
print(data.get("BackendState", "Neznamy"), dns or "-")
')
EOF
    [ "$MAGICDNS" = "-" ] && MAGICDNS=""
    if [ "$TS_STATE" = "Running" ] && [ -n "$MAGICDNS" ]; then
      TAILSCALE_OK=1
      info "přihlášeno, MagicDNS jméno notebooku: $MAGICDNS"
    else
      warn "Tailscale stav: $TS_STATE, MagicDNS jméno: ${MAGICDNS:-nezjištěno}"
    fi
  else
    warn "nepodařilo se přečíst 'tailscale status --json' (chybí python3, nebo tailscaled neběží)."
  fi
else
  warn "příkaz tailscale nenalezen."
fi

if [ "$TAILSCALE_OK" -ne 1 ]; then
  GUIDE="Tailscale není připravené. Postup:
    1. Nainstaluj Tailscale (https://tailscale.com/download/linux), pokud chybí.
    2. Přihlas se: sudo tailscale up
    3. V adminu https://login.tailscale.com/admin/dns zapni MagicDNS a HTTPS Certificates.
    4. Spusť tento skript znovu."
  if [ "$DRY_RUN" -eq 1 ]; then
    warn "v ostrém běhu by skript teď skončil:"
    printf '%s\n' "$GUIDE" >&2
    MAGICDNS="${MAGICDNS:-<plné-magicdns-jméno>}"
  else
    fail "$GUIDE"
  fi
fi

# ---------------------------------------------------------------- kód
say "Aktualizace kódu a závislostí"
if [ -d "$REPO_DIR/.git" ] && [ -n "$(git -C "$REPO_DIR" status --porcelain --untracked-files=no 2>/dev/null)" ]; then
  warn "v repozitáři jsou necommitnuté změny sledovaných souborů; git pull --ff-only může selhat."
  info "Když pull selže, změny nejdřív commitni nebo odlož (git stash) a spusť skript znovu."
fi
run git -C "$REPO_DIR" pull --ff-only
run npm --prefix "$BACKEND_DIR" install

# ---------------------------------------------------------------- .env
say "Konfigurace backend/.env (klíče se nikdy nevypisují)"

env_get() { # env_get SOUBOR KLÍČ -> hodnota nebo prázdno
  [ -f "$1" ] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n 1
}

env_set() { # env_set SOUBOR KLÍČ HODNOTA (hodnota se nevypisuje)
  local file="$1" key="$2" value="$3" tmp
  if [ "$DRY_RUN" -eq 1 ]; then
    info "[dry-run] nastavil bych $key v $file"
    return 0
  fi
  tmp="$(mktemp)"
  if [ -f "$file" ] && grep -q "^$key=" "$file"; then
    awk -v k="$key" -v v="$value" 'BEGIN{FS=OFS="="} $1==k{$0=k"="v} {print}' "$file" > "$tmp"
  else
    [ -f "$file" ] && cat "$file" > "$tmp"
    printf '%s=%s\n' "$key" "$value" >> "$tmp"
  fi
  cat "$tmp" > "$file"
  rm -f "$tmp"
}

if [ ! -f "$ENV_FILE" ]; then
  info "backend/.env neexistuje, vytvořím ho."
  run touch "$ENV_FILE"
fi
run chmod 600 "$ENV_FILE"

for key in API_KEY MCP_API_KEY MCP_WRITE_KEY MCP_ADMIN_KEY; do
  current="$(env_get "$ENV_FILE" "$key")"
  case "$current" in
    ""|"<"*">"|"change-me"*|"zmen-me"*)
      if [ "$DRY_RUN" -eq 1 ]; then
        info "[dry-run] vygeneroval bych nový $key (openssl rand -hex 32)"
      else
        env_set "$ENV_FILE" "$key" "$(openssl rand -hex 32)"
        info "$key: vygenerován nový"
      fi
      ;;
    *)
      info "$key: už nastaven, nechávám beze změny"
      ;;
  esac
done

env_set "$ENV_FILE" HOST "127.0.0.1"
env_set "$ENV_FILE" PORT "$BACKEND_PORT"
env_set "$ENV_FILE" WS_PORT "3002"
info "HOST=127.0.0.1, PORT=$BACKEND_PORT, WS_PORT=3002"

# MCP_ALLOWED_HOSTS: přidat MagicDNS jméno, stávající položky zachovat.
EXISTING_HOSTS="$(env_get "$ENV_FILE" MCP_ALLOWED_HOSTS)"
case ",$EXISTING_HOSTS," in
  *",$MAGICDNS,"*)
    info "MCP_ALLOWED_HOSTS už obsahuje $MAGICDNS"
    ;;
  *)
    if [ -n "$EXISTING_HOSTS" ]; then
      env_set "$ENV_FILE" MCP_ALLOWED_HOSTS "$EXISTING_HOSTS,$MAGICDNS"
    else
      env_set "$ENV_FILE" MCP_ALLOWED_HOSTS "$MAGICDNS"
    fi
    info "MCP_ALLOWED_HOSTS: přidáno $MAGICDNS"
    ;;
esac

# Frontend potřebuje stejnou hodnotu API_KEY jako VITE_BACKEND_API_KEY.
API_KEY_VALUE="$(env_get "$ENV_FILE" API_KEY)"
if [ "$DRY_RUN" -eq 1 ]; then
  info "[dry-run] srovnal bych VITE_BACKEND_API_KEY v .env.local s API_KEY z backend/.env"
elif [ -n "$API_KEY_VALUE" ]; then
  env_set "$FRONTEND_ENV" VITE_BACKEND_API_KEY "$API_KEY_VALUE"
  env_set "$FRONTEND_ENV" VITE_API_URL "http://localhost:$BACKEND_PORT"
  env_set "$FRONTEND_ENV" VITE_WS_URL "ws://localhost:3002"
  chmod 600 "$FRONTEND_ENV"
  info ".env.local: VITE_BACKEND_API_KEY srovnáno s backendem (hodnota se nevypisuje)"
fi
unset API_KEY_VALUE

# ---------------------------------------------------------------- systemd
say "Systemd user služba backendu"
if command -v systemctl >/dev/null 2>&1; then
  NPM_BIN="$(command -v npm || echo /usr/bin/npm)"
  if [ "$DRY_RUN" -eq 1 ]; then
    info "[dry-run] nainstaloval bych $UNIT_DST (cesta klonu: $REPO_DIR, npm: $NPM_BIN)"
    info "[dry-run] systemctl --user daemon-reload && systemctl --user enable --now inzerty-backend"
    info "[dry-run] systemctl --user restart inzerty-backend (načtení nového .env)"
  else
    mkdir -p "$UNIT_DIR"
    sed -e "s|%h/Documents/Github/Inzerty|$REPO_DIR|g" \
        -e "s|^ExecStart=/usr/bin/npm|ExecStart=$NPM_BIN|" \
        "$UNIT_SRC" > "$UNIT_DST"
    info "nainstalováno: $UNIT_DST"
    systemctl --user daemon-reload
    systemctl --user enable --now inzerty-backend
    systemctl --user restart inzerty-backend
    info "služba inzerty-backend povolena a (znovu)spuštěna"
    CURRENT_USER="${USER:-$(id -un)}"
    if loginctl enable-linger "$CURRENT_USER" 2>/dev/null; then
      info "linger zapnut: backend poběží i bez přihlášení do GUI"
    else
      warn "loginctl enable-linger se nepovedl; backend poběží jen po přihlášení. Zkus ručně: loginctl enable-linger $CURRENT_USER"
    fi
  fi
elif [ "$DRY_RUN" -eq 1 ]; then
  warn "systemctl nenalezen — v ostrém běhu by skript skončil s návodem na ruční spuštění."
else
  fail "systemctl nenalezen. Backend spusť ručně (cd backend && npm start) a pokračuj podle docs/muse-propojeni.md."
fi

# ---------------------------------------------------------------- health
say "Ověření backendu"
if [ "$DRY_RUN" -eq 1 ]; then
  info "[dry-run] curl http://127.0.0.1:$BACKEND_PORT/health (opakovaně až 30 s)"
else
  HEALTH_OK=0
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$BACKEND_PORT/health" >/dev/null 2>&1; then
      HEALTH_OK=1
      break
    fi
    sleep 1
  done
  if [ "$HEALTH_OK" -eq 1 ]; then
    info "backend odpovídá: $(curl -fsS "http://127.0.0.1:$BACKEND_PORT/health")"
  else
    fail "backend na http://127.0.0.1:$BACKEND_PORT/health neodpovídá. Zkontroluj: systemctl --user status inzerty-backend a journalctl --user -u inzerty-backend -n 50"
  fi
fi

# ---------------------------------------------------------------- serve
say "Tailscale Serve: vystavení jen cesty /mcp"
if [ "$DRY_RUN" -eq 1 ]; then
  info "[dry-run] sudo tailscale serve --bg --set-path=/mcp http://127.0.0.1:$BACKEND_PORT/mcp"
  info "[dry-run] tailscale serve status"
else
  if ! sudo tailscale serve --bg --set-path=/mcp "http://127.0.0.1:$BACKEND_PORT/mcp"; then
    fail "tailscale serve selhal. Nejčastější příčina: v adminu nejsou zapnuté HTTPS Certificates.
    Zapni v https://login.tailscale.com/admin/dns MagicDNS i HTTPS Certificates a spusť skript znovu.
    (Serve vystavuje jen uvnitř tailnetu, žádný veřejný Funnel.)"
  fi
  info "Serve nastaveno. Stav:"
  tailscale serve status || sudo tailscale serve status
fi

# ---------------------------------------------------------------- závěr
say "Hotovo"
cat <<EOF
    MagicDNS jméno notebooku: $MAGICDNS
    MCP endpoint pro Muse:   https://$MAGICDNS/mcp

    Další kroky:
    1. Řekni Muse: „Inzerty Serve běží, MagicDNS jméno je $MAGICDNS“
       (jen jméno, nikdy klíč). Muse dokončí registraci connectoru
       a pošle zabezpečenou stránku pro zadání klíče MCP_WRITE_KEY
       z backend/.env.
    2. V Tailscale adminu ověř: MagicDNS + HTTPS Certificates zapnuté
       a ACL omezující zařízení muse jen na tento notebook port 443
       (příklad v docs/muse-propojeni.md).
    3. Připomínka: free Tailscale Personal je jen pro nekomerční použití.
EOF
[ "$DRY_RUN" -eq 1 ] && info "(dry-run: ve skutečnosti se nic nezměnilo)"
exit 0

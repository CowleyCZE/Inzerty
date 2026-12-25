# Propojení Inzerty s Muse (Tailscale + MCP)

Cíl: Muse používá Inzerty na notebooku přes MCP endpoint `POST /mcp`,
vystavený jen uvnitř tailnetu přes Tailscale Serve na cestě `/mcp`.
REST API i GUI zůstávají lokální, nic se nevystavuje do internetu
(žádný Funnel).

## Aktuální stav (2026-12-25)

Propojení je živé od 2026-12-21: Serve jen na `/mcp`, host
`cowley-thinkbook-15-g2-itl.tail2e2abc.ts.net`, write scope R+W+X = 113
nástrojů (katalog 117), main i notebook na commitu `7f9ce39`. Přes tento
kanál běží i automatizace (ranní digest ~7:30, follow-up sweep ~8:00;
limity v `docs/manualni-kroky.md`). Návod níže je záložní/reinstalační
postup pro případ nového notebooku nebo rozbitého Serve.

## Předpoklady a rozhodnutí

- Tailscale Personal plán zdarma je jen pro **nekomerční** použití.
  Pokud Inzerty slouží ke komerční arbitráži, je potřeba placený plán,
  nebo jiné řešení — rozhodnutí bylo na Cowleym před zapnutím (propojení běží od 2026-12-21).
- Muse už je připojená k tailnetu a notebook je v něm vidět.
- Klíče se generují a ukládají jen lokálně do `backend/.env`,
  nikdy do chatu ani do gitu.

## Rychlá cesta: jeden skript

Většinu kroků udělá idempotentní skript `deploy/muse-setup.sh`
(lze spustit opakovaně, existující klíče nikdy nepřepíše a nikdy je
nevypíše). Předem jen v Tailscale adminu
(https://login.tailscale.com/admin/dns) zapni **MagicDNS** a
**HTTPS Certificates** a rozhodni o nekomerčnosti (viz výše), pak:

```bash
cd ~/Documents/Github/Inzerty   # cesta podle skutečného klonu
git pull
bash deploy/muse-setup.sh --dry-run   # volitelně: jen ukáže plán, nic nemění
bash deploy/muse-setup.sh
```

Skript zkontroluje prostředí a přihlášení Tailscale, stáhne kód,
nainstaluje závislosti backendu, vygeneruje chybějící klíče do
`backend/.env` (chmod 600) včetně `MCP_ALLOWED_HOSTS` podle skutečného
MagicDNS jména, srovná `VITE_BACKEND_API_KEY` v `.env.local`,
nainstaluje a spustí systemd user službu backendu, ověří `/health`,
vystaví jen cestu `/mcp` přes Tailscale Serve a na konci vypíše plné
MagicDNS jméno. To pak řekni Muse (jen jméno, nikdy klíč) a Muse
dokončí registraci connectoru.

Když skript skončí chybou, vypíše návod k nápravě; po opravě ho spusť
znovu. Ruční postup níže zůstává jako záloha a vysvětlení jednotlivých
kroků.

## Ruční cesta: kroky pro Cowleyho (v pořadí)

### 1. Aktualizovat kód a závislosti

```bash
cd ~/Documents/Github/Inzerty   # cesta podle skutečného klonu
git pull
cd backend && npm install
```

### 2. Vygenerovat klíče do backend/.env

Tři různé dlouhé náhodné klíče (read / write / admin). Příklad generování
a zápisu bez vypsání do terminálu historie chatu:

```bash
cd backend
for name in MCP_API_KEY MCP_WRITE_KEY MCP_ADMIN_KEY; do
  echo "$name=$(openssl rand -hex 32)" >> .env
done
```

Do `.env` dále patří plné MagicDNS jméno notebooku do allowlistu hostů
(krok 3), např. `MCP_ALLOWED_HOSTS=cowley-thinkbook-15-g2-itl.tail1234.ts.net`
(správný tvar zjistí `tailscale status`). Bez toho `/mcp` odmítne
požadavky přes Serve jako cizí Host (403).

### 3. Zapnout MagicDNS a HTTPS certifikáty

V Tailscale admin konzoli (login.tailscale.com → DNS): zapnout
**MagicDNS** a **HTTPS Certificates**. Bez toho Serve nevydá certifikát
pro `*.ts.net` jméno a Muse se nepřipojí (klient vyžaduje HTTPS/443
s veřejně důvěryhodným certifikátem).

### 4. Vystavit jen cestu /mcp přes Tailscale Serve

```bash
sudo tailscale serve --bg --set-path=/mcp http://127.0.0.1:3001/mcp
sudo tailscale serve status
```

Syntaxe ověřená podle aktuální dokumentace Tailscale Serve
(klient ≥ 1.52): `--bg` běží na pozadí i po restartu tailscaled,
`--set-path=/mcp` montuje jen tuto cestu, cíl s cestou `/mcp` zajistí
předání na backendový endpoint. Ostatní cesty backendu (REST, GUI)
přes Serve dostupné nejsou. Vypnutí: stejný příkaz s `off` na konci.

### 5. ACL: omezit zařízení muse jen na notebook:443

V Tailscale admin konzoli (Access Controls) omezit zařízení Muse tak,
aby dosáhlo jen na notebook na portu 443, např.:

```json
{
  "acls": [
    { "action": "accept", "src": ["muse"], "dst": ["cowley-thinkbook-15-g2-itl:443"] }
  ]
}
```

Přesná jména/tagů podle skutečného tailnetu; vlastní přístup Cowleyho
ponechat podle dosavadních pravidel. ACL měnit opatrně a ověřit, že si
neodřízneš vlastní zařízení.

### 6. Autostart backendu (systemd user service)

Připravený unit je v repu: `deploy/inzerty-backend.service`.
Uprav v něm cestu ke klonu, pak:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/inzerty-backend.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now inzerty-backend
loginctl enable-linger "$USER"   # běh i bez přihlášení do GUI
systemctl --user status inzerty-backend
```

### 7. Ověřit lokálně a přes Serve

```bash
curl -s http://127.0.0.1:3001/health
# MCP initialize přes Serve (klíč dosaď lokálně, neposílej do chatu):
curl -s https://<plné-magicdns-jméno>/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H "Authorization: Bearer $MCP_WRITE_KEY" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

### 8. Dokončit registraci na straně Muse

Pak řekni Muse: „Inzerty Serve běží, MagicDNS jméno je …“ (jen jméno,
ne klíč). Muse:

1. nahradí placeholder host v connectoru skutečným jménem,
2. pošle odkaz na zabezpečenou stránku pro zadání klíče
   (doporučeně `MCP_WRITE_KEY`; admin klíč jen když výslovně chceš
   destruktivní nástroje),
3. ověří naostro `inzerty_health` a `list-tools` přes Tailscale proxy.

Klíč se zadává jen na zabezpečené stránce Muse, nikdy do chatu.

## Vzdálená aktualizace backendu přes Muse

MCP nástroj `inzerty_system_update` (třída X, dostupný ve write scope)
umí backend na notebooku aktualizovat bez terminálu: `git pull --ff-only`
větve `main`, `npm install` v backendu jen při změně závislostí a restart
systemd user služby `inzerty-backend` (naplánovaný přes `systemd-run`
s prodlevou, aby odpověď stihla odejít).

Bezpečnostní omezení:

- Nástroj nemá žádný parametr s příkazem, cestou ani větví; cesta repa se
  odvozuje z umístění backendu a příkazy běží bez shellu.
- Dvoufázově jako destruktivní nástroje: bez `confirm_token` jen dry-run
  (aktuální a dostupný commit, seznam nových commitů), provedení až
  s jednorázovým tokenem platným 5 minut a s `expectedCommit` =
  dostupný commit z dry-run. Hash se ověří před stažením i po něm;
  při neshodě se neinstaluje ani nerestartuje.
- Při lokálních změnách v repu se aktualizace odmítne, nic se nepřepisuje.
  Divergovaná historie (nejde fast-forward) skončí chybou, ne mergem.
- Bez systemd se kód aktualizuje a nástroj vrátí návod na ruční restart.
- Aktualizace běží jen na výslovný pokyn uživatele; Muse nejdřív ukáže
  dry-run a po restartu ověří nový commit přes `inzerty_health`
  (pole `version`).

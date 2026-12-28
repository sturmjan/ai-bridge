# Běh v kontejneru

Jediné nastavení, kde AI od tvého disku odděluje operační systém. Použij ho, když dáváš klíč dalším lidem. Jen Claude; Codex a Gemini v obraze nejsou.

## Co je oddělené

| Uvnitř kontejneru | Nedostupné |
| --- | --- |
| jedna složka připojená jen pro čtení jako `/workspace`, data bridge, přihlášení Claude | zbytek disku, tvůj uživatelský profil, ostatní programy |

Běží bez roota a bez linuxových oprávnění navíc, systémový disk je jen pro čtení, paměť i počet procesů jsou omezené.

> [!WARNING]
> Kontejner omezuje soubory, ne síť: plný klíč uvnitř se pořád dostane na internet i do tvé místní sítě a přečte přihlášení Claude a klíče uložené v kontejneru. Ostatním dávej dál jen `chat` nebo `read` klíče.

## Spuštění

Potřebuje Docker s Compose.

```bash
cp .env.example .env      # nastav AIBRIDGE_PANEL_PASSWORD (12+ znaků) a AIBRIDGE_WORKSPACE
docker compose up -d --build
docker compose exec -it bridge claude     # přihlas se přes /login a ukonči
```

Otevři `http://127.0.0.1:7778/ui`, jméno libovolné, heslo panelu. Nová instalace začíná s hlavním tokenem v režimu `chat`. Čtecí klíč má jako složku `/workspace`.

Oba porty jsou zveřejněné jen na tomto počítači. Pro přístup zvenku použij záložku **Vzdálený přístup**: `cloudflared` v obraze je. Tailscale ne; spusť `tailscale serve` na hostiteli proti portu 7777. V kontejneru se každý požadavek s `X-Forwarded-For` bere jako z tunelu, takže plný klíč se odmítne, dokud ho nepovolíš. Přeposílání bez této hlavičky (SSH tunel) se nepozná.

Heslo panelu chrání před ostatními, ne před AI: plný klíč se k němu dostane a bridge ovládne.

Složka nesmí být tvůj domovský adresář ani obsahovat tajemství. Aby plný klíč mohl zapisovat, odeber `:ro` v `compose.yaml`.

V `.env` nastav `TZ` (např. `Europe/Prague`), jinak se platnost klíčů a denní stropy řídí časem UTC.

## Aktualizace a odstranění

```bash
docker compose build --pull --no-cache && docker compose up -d   # novější verze
docker compose down -v                                    # odstranit včetně dat a přihlášení
```

Obraz se sestavuje a spouští v CI (řízení přístupu, disk jen pro čtení, přítomnost nástrojů). Skutečné volání modelu uvnitř kontejneru zatím ověřené není.

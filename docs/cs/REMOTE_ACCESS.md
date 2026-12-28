# Klíče a vzdálený přístup

## Klíče: co smí volající

Režim určuje majitel u každého klíče (záložka **Klíče**). Požadavek ho může zúžit, nikdy rozšířit.

| Režim | Nástroje | Soubory | Poskytovatelé | Relace | Pracovní složka |
| --- | --- | --- | --- | --- | --- |
| `chat` (jen text) | žádné | žádné | Claude | ne | prázdná dočasná složka |
| `read` (čtení jedné složky) | `Read`, `Glob`, `Grep` | jen složka klíče | Claude | ne | uvnitř složky klíče |
| `full` (plný přístup) | podle oprávnění poskytovatele | podle oprávnění poskytovatele | všichni povolení | ano | podle whitelistu |

- Textové a čtecí klíče nedostanou nástroje tvé aplikace (CA přes MCP), dokud to nezaškrtneš, a nemůžou nastavit `user_id`.
- Plný klíč je totéž co přihlášení do počítače. Nedávej ho nikomu, komu bys nedal přihlášení.
- Další klíče se ukládají jen jako SHA-256 a ukážou se jednou. Smazáním klíče zaniká i jeho schválení.
- Každý klíč pořád potřebuje tvé schválení a všechny sdílejí limity tvého předplatného (viz [LIMITS.md](LIMITS.md)).
- Každému dalšímu klíči jde nastavit **platí do** (ten den včetně) a počet **dotazů za den**, při vytvoření i později. Vypršelý klíč dostane 401, vyčerpaný 429 s `key_limit: true`. Počítají se dotazy, které běžely (i neúspěšné), a počítadlo se nuluje o půlnoci podle počítače, kde bridge běží. Počítají se dotazy, ne tokeny. Hlavní token nemá ani jedno.
- Nová instalace začíná s hlavním tokenem v režimu `chat`. Aktualizovaná si nechá `full`.

### Co se textový klíč přesto může dozvědět

Claude CLI přidává do kontextu modelu e-mail přihlášeného účtu a volající se na něj může modelu zeptat. Obrana: dát sdíleným klíčům vlastní přihlášení. Spusť `claude setup-token` a token ulož do souboru `claude-shared-token` v datové složce. Bridge pak textové a čtecí klíče spouští s odděleným nastavením a tímto tokenem. Tahle volba zatím není ověřená.

> [!NOTE]
> Sdílení vlastního předplatného AI s jinými lidmi může porušovat podmínky poskytovatele. Nejdřív si je ověř. Ostatní si můžou bridge nainstalovat s vlastním přihlášením.

## Vzdálený přístup (záložka **Vzdálený přístup**)

Panel se nezveřejňuje nikdy, jen API port. Nová instalace poslouchá jen na `127.0.0.1`.

Plný klíč je při příchodu tunelem odmítnut, pokud to u něj nepovolíš.

### Tailscale (soukromé)

Potřebuje nainstalovaný a přihlášený Tailscale. Tlačítko **Zapnout** spustí `tailscale serve --bg http://127.0.0.1:<port>`, připojí se jen zařízení z tvého tailnetu. Jiné nastavení na portu 443 bridge nepřepíše.

### Cloudflare Tunnel (veřejné)

Potřebuje `cloudflared` (Windows: `winget install Cloudflare.cloudflared`). Bridge ho spouští a ukončuje spolu se sebou.

- **Rychlý tunel:** bez účtu, náhodná adresa `trycloudflare.com`, která se při každém startu změní. Na vyzkoušení.
- **Token tunelu:** v Cloudflare dashboardu vytvoř tunel, službu nastav na `http://localhost:<port>` a token vlož do panelu. Zůstane ti vlastní doména. Jako druhý zámek ji chraň přes Cloudflare Access (service token).

Adresa je veřejná, zkusit ji může kdokoli. Po 20 neplatných tokenech se adresa na 10 minut odmítá.

# API Reference — AI Bridge

> Klíče mají režimy (`chat`, `read`, `full`), viz [REMOTE_ACCESS.md](REMOTE_ACCESS.md). `GET /api/ping` vrací `key: {name, mode}` a vlastnost `key_modes`. Omezený klíč dostane 403 na nástroje, poskytovatele a složky mimo svůj režim a 400 na `session_id`. Plný klíč přicházející tunelem dostane 403, pokud to nemá povolené. Příliš mnoho neplatných tokenů nebo čekajících schválení vrací 429.

Přesná reference obou HTTP rozhraní. Všechny ukázky jsou **zkopírované ze skutečného
běhu** verze `0.1.0` (ověřeno 23. 9. 2026). Pole pro poskytovatele a limity přibyla ve verzi `1.0.0`.

> Chceš napojit vlastní aplikaci? Začni návodem [INTEGRATION.md](INTEGRATION.md) —
> tenhle dokument je jen suchá reference.

Dvě oddělené skupiny:

| | Externí API | Panel (interní) |
| --- | --- | --- |
| Cesty | `/api/*` | `/ui`, `/ui/api/*` |
| Bind | `0.0.0.0:<port>` (výchozí 7777) | `127.0.0.1:<port+1>` (výchozí 7778) |
| Auth | `Authorization: Bearer <token>` | **žádná** — chrání jen bind na localhost |
| Pro koho | integrující aplikace | tray panel na tom samém PC |

---

## Externí API

### `GET /api/ping`

Healthcheck. Typické použití: tlačítko „Otestovat spojení".

```bash
curl http://127.0.0.1:7777/api/ping -H "Authorization: Bearer cabr_..."
```

**200** — bez aktivního schválení:
```json
{"ok":true,"version":"0.1.0","approval_status":"unapproved","approval":null,"allowed_workdirs":[]}
```

**200** — se schválením:
```json
{"ok":true,"version":"0.1.0","approval_status":"approved",
 "approval":{"approvedAt":1790155692428,"expiresAt":1790156592428,"ttl":900,"source":"manual-preauth"},
 "allowed_workdirs":["C:/Users/you/AppData/Local/Temp/ccb-doc"]}
```

| Pole | Význam |
| --- | --- |
| `approval_status` | `"approved"` / `"unapproved"` |
| `approval` | `null`, nebo objekt; `ttl` je v **sekundách**, časy v epoch ms |
| `allowed_workdirs` | whitelist; **prázdné pole = povoleno cokoliv** |

Od verze 1.0.0 odpověď obsahuje i `features`, `default_provider` a `providers`: pro každého povoleného `id`, `available`, `features` a `usage` (`session`, `weekly`, `bridge_pct`).

**401**: `{"error":"Neplatny token."}`

---

### `POST /api/chat`

Hlavní endpoint. **Vrací jeden JSON objekt — nestreamuje.** Běží tak dlouho, jak trvá
Claude (běžně 10–60 s); při čekání na schválení drží spojení **až 300 s**.

**Tělo:**
```json
{
  "messages": [{"role":"user","content":"Přečti data.txt a vrať jen to číslo."}],
  "workdir": "C:/Users/you/projekty/web",
  "max_turns": 3,
  "auth_ttl": 28800,
  "session_id": null,
  "user_id": 12,
  "model": "claude-haiku-4-5-20251001"
}
```

| Pole | Typ | Povinné | Výchozí | Poznámka |
| --- | --- | --- | --- | --- |
| `messages` | array | **ano** | — | `{role, content}`. `system` se slepí do systémové instrukce, ostatní do historie. Prázdné → 400. |
| `workdir` | string | ne | cwd procesu bridge | Ověřuje se proti whitelistu. Prázdný při neprázdném whitelistu = první povolená složka. |
| `max_turns` | number | ne | `8` | Ořez 1–50. |
| `auth_ttl` | number | ne | `28800` | **SEKUNDY.** Ořez 60–604800. |
| `provider` | string | ne | z panelu | `claude`, `codex`, `gemini`. Nepovolený → 403. Viz [PROVIDERS.md](PROVIDERS.md). |
| `session_id` | string | ne | `null` | Navázání na konverzaci, jen u poskytovatele, který ho vydal. Znaky `[A-Za-z0-9_-]`. |
| `tools` | array | ne | — | Omezený režim, jen `Read`, `Glob`, `Grep`. Pouze `claude`, vyžaduje `workdir`, bez `session_id`. |
| `system_mode` | string | ne | `prefix` | `replace` nahradí system prompt, pouze `claude`. |
| `user_id` | number | ne | `0` | Předá se do MCP nástrojů. **Bridge neověřuje.** |
| `model` | string | ne | dle konfigurace CLI na stroji bridge | Předá se jako model do CLI poskytovatele (u Claude např. `claude-sonnet-5`, `claude-opus-5`, `claude-haiku-4-5-20251001`, nebo alias jako `sonnet`/`opus`/`haiku`). Povolené znaky `[a-zA-Z0-9._-]`, nesmí začínat pomlčkou → jinak 400. Neplatné/neznámé jméno modelu odmítne až samotné CLI chybou. |

**200:**
```json
{
  "success": true,
  "content": "7788",
  "model": "claude-sonnet-5",
  "usage": {"input":4,"output":261,"cache_creation":23859,"cache_read":79945,"total":104069},
  "tokens": 104069,
  "cost_usd": 0.115014,
  "session_id": "…",
  "tool_calls": [
    {"name":"Read","raw_name":"Read","is_mcp":false,
     "id":"toolu_01VNfmQJSAy63QvqnRJ1EP6v",
     "args":{"file_path":"C:\\Users\\you\\...\\data.txt"},
     "result":"1\tHeslo do trezoru: 7788.\n",
     "is_error":false,"started_at":1790155737350,"duration_ms":541}
  ]
}
```

| Pole odpovědi | Poznámka |
| --- | --- |
| `content` | Finální text. |
| `model` | Skutečně použitý model. |
| `usage` | Rozpad tokenů. **K účtování používej tohle**, ne `tokens` — cache má jinou sazbu. |
| `tokens` | Součet všech složek (zpětná kompatibilita). |
| `cost_usd` | Počítá Claude CLI. V režimu předplatného jde o orientační přepočet. |
| `tool_calls[].name` | U MCP nástrojů bez prefixu `mcp__<server>__`; celé jméno je v `raw_name`. |

**202** — čeká/čekalo na schválení (**není to úspěch**, i když je to 2xx):
```json
{"error":"Uzivatel neschvalil pripojeni do 5 minut.","pending_approval":true}
```
Text se liší podle příčiny: zamítnuto uživatelem, zrušeno během čekání, nebo vypršelo 5 minut.

Odpověď obsahuje i `provider`, `permission_mode` a `permission_denials`. `cost_usd` vrací jen `claude`.

**400:** `{"error":"messages je prazdne."}`, nepodporovaná funkce poskytovatele, neplatný formát pole
**401:** `{"error":"Neplatny token."}`
**403:** `{"error":"Working directory je mimo whitelist na bridge."}`
**429:** `{"error":"…","usage_limit":true,"provider":"claude","resets_at":1798360200000}` - zastaveno [ochranou limitů](LIMITS.md)
**500:** `{"error":"<text chyby z CLI>"}`

> Chybové tělo má vždy `error` (u 429 navíc pole výše).
> Větvi podle HTTP kódu, ne podle textu.

---

## Panel (interní API)

Bind na `127.0.0.1:<port+1>`, **bez hesla**. Od 1.0.0 navíc vyžaduje lokální `Host` i `Origin`
a u `POST` `Content-Type: application/json`, jinak 403. Používá ho `public/index.html`.
Nový je `POST /ui/api/refresh-usage` s `{"provider":"codex"}`; `save-config` přijímá i
`enabled_providers`, `default_provider`, `provider_models`, `codex_sandbox`, `gemini_mode`, `limits`.

### `GET /ui`
Statické HTML panelu.

### `GET /ui/api/state`
Kompletní stav pro panel; frontend ho volá každé 2 s.

```json
{
  "version": "0.1.0",
  "config": {
    "port": 7777, "host": "0.0.0.0", "tls_enabled": false,
    "token": "cabr_…",
    "allowed_workdirs": ["C:/…"],
    "ca_url": "", "ca_tool_token": ""
  },
  "pending": [
    {"id":"a1b2…","tokenHash":"ec72fe83c91327ed","fromIp":"::1","source":"CA chat",
     "summary":"…","workdir":"C:/…","ttl":28800,"createdAt":1790155000000}
  ],
  "approvals": [
    {"tokenHash":"ec72fe83c91327ed","approvedAt":1790155692428,"expiresAt":1790156592428,
     "ttl":900,"source":"manual-preauth","remainingSec":870}
  ],
  "log": [
    {"id":"rq_…","t":1790155737000,"status":"ok","summary":"…","tokens":104069,
     "cost_usd":0.115014,"duration_ms":13050,"tool_count":2,"workdir":"C:/…",
     "model":"claude-sonnet-5","fromIp":"::1","error":null}
  ]
}
```

### `GET /ui/api/events`
Log přístupů. Volitelné parametry: `kind`, `result` (`ok`, `blocked`, `error`, `waiting`), `provider`, `ip` (část adresy), `q` (text), `from` a `to` (epoch ms), `page`, `size` (max 200).
Vrací `{total, page, pages, rows}`. Token se do logu nikdy nezapisuje. Opakovaná stejná událost z jedné adresy se zapíše nejvýš jednou za minutu.

### `POST /ui/api/approve`
Schválí čekající požadavek, nebo předem autorizuje token.

```json
{ "id": "a1b2…", "ttl_sec": 28800 }
```

| Pole | Poznámka |
| --- | --- |
| `id` | Volitelné. Bez něj jde o předběžné schválení. **Dnes se `id` ve skutečnosti ignoruje** a schválí se token globálně — opraví P2. |
| `ttl_sec` | **Sekundy.** Ořez 60–604800, výchozí 28800. |

**200:** `{"ok":true}` · **404:** `{"error":"Pending request neexistuje."}`

### `POST /ui/api/deny`
`{"id":"a1b2…"}` → `{"ok":true}` nebo `{"ok":false}`, když už neexistuje.
Čekající požadavek dostane 202.

### `POST /ui/api/revoke`
Tělo `{}`. Okamžitě zruší aktivní schválení. → `{"ok":true}`

### `POST /ui/api/regen-token`
Tělo `{}`. → `{"ok":true,"token":"cabr_…"}`

> Starý token okamžitě přestane platit — integrující aplikace začne dostávat 401,
> dokud do ní nevložíš nový.

### `POST /ui/api/save-config`
Uloží whitelist, port, TLS a propojení na aplikaci s MCP nástroji. Přijímá i částečné tělo.

```json
{
  "allowed_workdirs": ["C:/projekty/web"],
  "port": 7777,
  "tls": {"enabled": false, "cert": null, "key": null},
  "ca_url": "https://app.example.cz",
  "ca_tool_token": "cabt_…"
}
```

**200:** `{"ok":true,"restart_required":false}`

> Změna `port` nebo `tls` se projeví až po restartu bridge (tray menu → *Restartovat
> bridge*); `restart_required` je ale dnes natvrdo `false`.

---

## Tok autorizace

```mermaid
sequenceDiagram
  participant App as Integrující aplikace
  participant Ext as Bridge :7777
  participant Ui as Panel :7778
  participant U as Uživatel
  participant C as claude CLI

  App->>Ext: POST /api/chat + Bearer
  Ext->>Ext: token == config.token?
  alt neplatný
    Ext-->>App: 401
  end
  Ext->>Ext: workdir ve whitelistu? (jen když je vyplněný)
  alt mimo
    Ext-->>App: 403
  end
  alt schválení neplatí
    Ext->>U: toast + červená tray ikona
    U->>Ui: POST /ui/api/approve
    Ui-->>Ext: schváleno
    Note over Ext,App: spojení drží max 300 s
  else nikdo neklikne
    Ext-->>App: 202 pending_approval
  end
  Ext->>C: spawn claude --print --output-format stream-json
  C-->>Ext: NDJSON na stdout (parsuje se interně)
  Ext-->>App: jeden JSON objekt
```

> Claude CLI streamuje NDJSON, ale **bridge ho parsuje a ven pošle jeden objekt**.
> Směrem k integrující aplikaci žádný stream není.

## Omezení, která dnes NEEXISTUJÍ

Pro pořádek, ať s nimi nikdo nepočítá:

- **Žádný rate limit** ani fronta. Každý souběžný požadavek spustí vlastní proces CLI.
- **Žádné kvóty na klienta** v tokenech ani penězích (je jen [strop podle limitu účtu](LIMITS.md)).
- **Žádné omezení podle IP.**
- **Žádná autentizace panelu** — jen bind na localhost.
- **TLS vypnuté** ve výchozím stavu.

## Viz také

- [INTEGRATION.md](INTEGRATION.md) — návod na napojení vlastní aplikace, s ukázkami
- [ARCHITECTURE.md](ARCHITECTURE.md) — jak to funguje uvnitř
- [SECURITY.md](SECURITY.md) — threat model, rotace tokenu, TLS
- [MCP_TOOLS.md](MCP_TOOLS.md) — jak Claude volá nástroje zpět do tvé aplikace

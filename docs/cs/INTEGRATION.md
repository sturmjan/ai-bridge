# Napojení vlastní aplikace na AI Bridge

Návod pro toho, kdo chce z **libovolné aplikace** (PHP web, Node služba, WordPress
plugin, skript…) posílat úkoly do `claude` CLI běžícího na Windows PC přes tenhle bridge.

Všechny ukázky odpovědí v tomhle dokumentu jsou **zkopírované ze skutečného běhu**,
ne vymyšlené. Ověřeno proti verzi bridge `0.1.0` dne 23. 9. 2026.

---

## Nejdřív to nepříjemné

> [!CAUTION]
> Bridge spouští Claude s přepínačem `--permission-mode bypassPermissions`. To znamená,
> že Claude **nic nepotvrzuje** — když se rozhodne smazat soubor nebo spustit příkaz
> v shellu, udělá to. Kdo má Bearer token a síťový přístup na port, může na tom PC dělat
> cokoliv, co umí uživatelský účet, pod kterým bridge běží.
>
> Whitelist pracovních adresářů **není sandbox**: omezuje jen výchozí adresář relace,
> ale Bash nástroj se z něj dostane ven (ověřeno — Claude při testu spustil `find`
> nad `/c/Users/you`). Ber token jako ekvivalent SSH klíče k tomu počítači.

Pokud tvoje aplikace běží na cizím hostingu a bridge doma, **neotvírej kvůli tomu port
na routeru**. Použij tunel (Tailscale Funnel, Cloudflare Tunnel). Viz [SECURITY.md](SECURITY.md).

---

## Co musí být připravené

| Věc | Kde se vezme |
| --- | --- |
| Běžící bridge | `npm start` na PC, nebo zástupce „AI Bridge" |
| **Bearer token** | Panel bridge → sekce „Bearer token" → *Kopírovat* |
| **URL** | `http://<ip-pc>:7777` (port se nastavuje v configu, výchozí 7777) |
| Pracovní adresář | Musí být ve whitelistu v panelu, jinak dostaneš 403 |
| `claude` CLI přihlášené | `claude auth login` na tom PC |

Panel běží na **`port + 1`** (výchozí `127.0.0.1:7778`) a je dostupný jen z localhostu.

---

## Rozhraní má jen dva endpointy

### `GET /api/ping` — je to živé a můžu posílat?

```bash
curl http://127.0.0.1:7777/api/ping -H "Authorization: Bearer cabr_..."
```

Bez aktivního schválení:
```json
{"ok":true,"version":"0.1.0","approval_status":"unapproved","approval":null,"allowed_workdirs":[]}
```

Se schválením:
```json
{"ok":true,"version":"0.1.0","approval_status":"approved",
 "approval":{"approvedAt":1790155692428,"expiresAt":1790156592428,"ttl":900,"source":"manual-preauth"},
 "allowed_workdirs":["C:/Users/you/AppData/Local/Temp/ccb-doc"]}
```

Použij ho jako „Otestovat spojení" ve svém nastavení. `allowed_workdirs` ti rovnou řekne,
jaké cesty smíš posílat.

### `POST /api/chat` — vlastní práce

**Vrací jeden JSON objekt, ne stream.** Požadavek běží tak dlouho, jak trvá Claude
(běžně 10–60 s, u složitějších úkolů i minuty) — počítej s tím u timeoutů.

Tělo požadavku:

```json
{
  "messages": [{"role": "user", "content": "Přečti data.txt a vrať jen to číslo."}],
  "workdir": "C:/Users/you/projekty/web",
  "max_turns": 3,
  "auth_ttl": 28800,
  "session_id": null,
  "user_id": 12,
  "model": "claude-haiku-4-5-20251001"
}
```

| Pole | Povinné | Výchozí | Poznámka |
| --- | --- | --- | --- |
| `messages` | **ano** | — | Pole `{role, content}`. Role `system` se slepí do systémové instrukce, `assistant` a `tool` se vloží jako historie. Prázdné pole → 400. |
| `workdir` | ne | pracovní adresář procesu | **Pozor:** když ho nepošleš, kontrola whitelistu se vůbec neprovede a Claude poběží tam, kde běží bridge. Posílej ho vždy. |
| `max_turns` | ne | `8` | Kolik kol s nástroji. Ořezáno na 1–50. |
| `auth_ttl` | ne | `28800` | **V SEKUNDÁCH**, ne v milisekundách. Ořezáno na 60–604 800. Jak dlouho platí schválení, které uživatel udělí kvůli tomuhle požadavku. |
| `session_id` | ne | `null` | Naváže na předchozí konverzaci (`claude --resume`). Vrácené `session_id` si ulož a pošli příště — ušetří to tokeny. |
| `user_id` | ne | `0` | Předá se do nástrojů na straně tvé aplikace. **Bridge ho dnes nijak neověřuje** — viz „Na co si dát pozor". |
| `model` | ne | model podle konfigurace `claude` CLI na stroji bridge | Předá se jako `--model <hodnota>` (plné jméno jako `claude-opus-5`, nebo alias `sonnet`/`opus`/`haiku` — alias vždy ukazuje na nejnovější verzi, takže pro reprodukovatelnost posílej plné jméno). Bridge validuje jen formát (`[a-zA-Z0-9._-]`, nesmí začínat pomlčkou) → 400 při špatném tvaru. **Bridge dnes neomezuje, jaké modely smí konkrétní klient volit** — kdo zná token, může si vybrat kterýkoli model dostupný na tom CLI. |
| `provider` | ne | výchozí z panelu | `claude`, `codex` nebo `gemini`, viz [PROVIDERS.md](PROVIDERS.md). Stav `429` s `usage_limit: true` znamená, že zasáhla [ochrana limitů](LIMITS.md): zkus to po `resets_at`. |
| `system_mode` | ne | `prefix` | `prefix` vloží systémovou instrukci do zprávy uživatele jako `[SYSTEM INSTRUKCE]` (původní chování). `replace` ji zapíše do dočasného souboru a předá přes `--system-prompt-file`: **nahradí** výchozí system prompt Claude Code. Pro chatboty, kterým Claude Code jinak vloženou instrukci s RAG kontextem odmítá jako „prompt injection“ a odpovídá „jsem Claude Code v repozitáři“. Pozor: s `replace` Claude Code ztratí i vlastní instrukce k nástrojům, takže pro agenty s nástroji nech `prefix`. |

Úspěšná odpověď (skutečná, zkrácené `tool_calls`):

```json
{
  "success": true,
  "content": "7788",
  "model": "claude-sonnet-5",
  "usage": { "input": 4, "output": 261, "cache_creation": 23859, "cache_read": 79945, "total": 104069 },
  "tokens": 104069,
  "cost_usd": 0.115014,
  "session_id": "…",
  "tool_calls": [
    {
      "name": "Read", "raw_name": "Read", "is_mcp": false,
      "id": "toolu_01VNfmQJSAy63QvqnRJ1EP6v",
      "args": { "file_path": "C:\\Users\\you\\...\\data.txt" },
      "result": "1\tHeslo do trezoru: 7788.\n",
      "is_error": false, "started_at": 1790155737350, "duration_ms": 541
    }
  ]
}
```

> [!TIP]
> **K účtování používej `usage`, ne `tokens`.** V ukázce výše je celkem 104 069 tokenů,
> ale skutečný nový obsah je jen 265 (`input` + `output`) — zbytek je cache, která má
> úplně jinou sazbu. Plochý součet `tokens` by tvoje statistiky nákladů zkreslil.
> `cost_usd` počítá Claude CLI sám a je to ta nejspolehlivější hodnota.

---

## Schvalování: to hlavní, co musíš ošetřit

Bridge je záměrně navržený tak, že **první požadavek počká, dokud ho člověk u toho PC
neodklikne**. Dokud schválení neplatí, dostaneš `202`:

```json
{"error":"Uzivatel neschvalil pripojeni do 5 minut.","pending_approval":true}
```

```mermaid
sequenceDiagram
  participant App as Tvoje aplikace
  participant B as Bridge :7777
  participant U as Uživatel u PC

  App->>B: POST /api/chat
  alt Schválení neplatí
    B->>U: toast + červená tray ikona
    Note over B,App: spojení drží až 5 minut
    U->>B: klik „Schválit (na 8 h)"
    B-->>App: 200 s výsledkem
  else Uživatel neklikne / zamítne
    B-->>App: 202 pending_approval
  end
  Note over App,B: dalších 8 h požadavky procházejí rovnou
```

**Co s tím ve tvé aplikaci:**

1. `202` **není chyba k zalogování a zapomenutí** — je to „řekni uživateli, ať otevře
   panel a klikne Schválit, pak to zkus znovu". Rozliš ho od `4xx`/`5xx`.
2. `202` přijde i po **5 minutách čekání** (bridge tak dlouho drží spojení). Timeout
   svého HTTP klienta nastav na **víc než 300 s**, jinak se odpojíš dřív než bridge odpoví.
3. Pro pravidelné automatické běhy (noční generování apod.) ať si uživatel předem klikne
   v tray menu **„Předem schválit na 8 h"** — jinak dávka v noci spadne na 202.

---

## Ukázky

### curl

```bash
TOKEN="cabr_..."
curl -m 400 -X POST http://127.0.0.1:7777/api/chat \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "messages": [{"role":"user","content":"Shrň mi README.md do tří vět."}],
        "workdir": "C:/projekty/web",
        "max_turns": 3
      }'
```

### PHP

```php
<?php
function bridgeChat(string $url, string $token, array $messages, array $opts = []): array
{
    $body = ['messages' => $messages] + [
        'workdir'   => $opts['workdir']   ?? null,
        'max_turns' => $opts['max_turns'] ?? 8,
        'auth_ttl'  => $opts['auth_ttl']  ?? 28800,   // SEKUNDY
    ];
    if (!empty($opts['session_id'])) $body['session_id'] = $opts['session_id'];
    $body = array_filter($body, fn($v) => $v !== null);

    $ch = curl_init(rtrim($url, '/') . '/api/chat');
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => json_encode($body, JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $token,
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 400,  // Claude klidně běží minuty; 202 čeká až 300 s
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_IPRESOLVE      => CURL_IPRESOLVE_V4, // viz „Na co si dát pozor"
    ]);
    $raw  = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err  = curl_error($ch);
    curl_close($ch);

    if ($raw === false) {
        return ['ok' => false, 'msg' => 'Spojení selhalo: ' . $err];
    }
    $j = json_decode($raw, true) ?: [];

    // Stavový kód řeš PŘED kontrolou úspěchu — 202 je 2xx, ale NENÍ to úspěch.
    if ($code === 202) {
        return ['ok' => false, 'pending' => true,
                'msg' => 'Čeká na schválení v panelu bridge. Schval a zkus znovu.'];
    }
    if ($code !== 200) {
        return ['ok' => false, 'msg' => $j['error'] ?? ('HTTP ' . $code)];
    }

    return [
        'ok'      => true,
        'text'    => $j['content'] ?? '',
        'model'   => $j['model'] ?? null,
        'usage'   => $j['usage'] ?? null,     // k účtování používej tohle
        'cost'    => $j['cost_usd'] ?? null,
        'session' => $j['session_id'] ?? null,
        'tools'   => $j['tool_calls'] ?? [],
    ];
}
```

### Node.js

```js
export async function bridgeChat(url, token, messages, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 400_000);
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        messages,
        workdir: opts.workdir,
        max_turns: opts.maxTurns ?? 8,
        auth_ttl: opts.authTtl ?? 28800,          // sekundy
        ...(opts.sessionId ? { session_id: opts.sessionId } : {}),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 202) {
      return { ok: false, pending: true, msg: 'Čeká na schválení v panelu bridge.' };
    }
    if (!res.ok) return { ok: false, msg: body.error || `HTTP ${res.status}` };
    return { ok: true, ...body };
  } finally {
    clearTimeout(timer);
  }
}
```

### Python

```python
import requests

def bridge_chat(url, token, messages, workdir=None, max_turns=8, session_id=None):
    payload = {"messages": messages, "max_turns": max_turns, "auth_ttl": 28800}
    if workdir:    payload["workdir"] = workdir
    if session_id: payload["session_id"] = session_id

    r = requests.post(
        url.rstrip("/") + "/api/chat",
        json=payload,
        headers={"Authorization": f"Bearer {token}"},
        timeout=(10, 400),          # connect, read — 202 čeká až 300 s
    )
    body = r.json() if r.content else {}

    if r.status_code == 202:
        return {"ok": False, "pending": True,
                "msg": "Čeká na schválení v panelu bridge."}
    if r.status_code != 200:
        return {"ok": False, "msg": body.get("error", f"HTTP {r.status_code}")}
    return {"ok": True, **body}
```

---

## Stavové kódy

| Kód | Tělo | Co to znamená a co s tím |
| --- | --- | --- |
| `200` | `{"success":true, …}` | Hotovo. |
| `202` | `{"error":"…","pending_approval":true}` | **Není to úspěch.** Čeká/čekal na schválení. Vyzvi uživatele a zopakuj. |
| `400` | `{"error":"messages je prazdne."}` | Chybné tělo požadavku. |
| `401` | `{"error":"Neplatny token."}` | Špatný nebo chybějící Bearer token. |
| `403` | `{"error":"Working directory je mimo whitelist na bridge."}` | Přidej cestu do whitelistu v panelu. |
| `500` | `{"error":"<text chyby>"}` | Claude CLI selhal (není nainstalovaný, neexistující workdir, vypršel limit…). |

Chybové tělo je **vždy jen `{"error": "text"}`** — žádné strojové kódy, žádné `details`.
Nespoléhej se na text, větvi podle HTTP kódu.

---

## Na co si dát pozor

| Past | Proč a co s tím |
| --- | --- |
| **`auth_ttl` je v sekundách** | Když pošleš `28800000` v domnění, že jsou to milisekundy, bridge to ořízne na maximum a udělí schválení na **7 dní** místo 8 hodin. |
| **Chybějící `workdir` obchází whitelist** | Kontrola se provede jen když `workdir` pošleš. Bez něj Claude poběží v adresáři bridge. Posílej ho vždy explicitně. |
| **Prázdný whitelist = povoleno všechno** | Když v panelu není žádná cesta, projde libovolný `workdir`. Nastav ho. |
| **Krátké timeouty** | Claude běžně běží 10–60 s, 202 drží spojení až 300 s. Timeout pod 300 s ti spolehlivě rozbije schvalovací tok. |
| **Dual-stack a IPv6** | Když tvůj server preferuje IPv6 a na bridge se později zapne omezení podle IP, pravidlo na IPv4 tiše nikdy nesedne. V PHP řeš `CURLOPT_IPRESOLVE_V4`. |
| **TLS je vypnuté** | Výchozí provoz je čisté HTTP. Přes internet posílej jen tunelem nebo se zapnutým TLS. |
| **Žádný rate limit** | Bridge nemá strop na počet souběžných požadavků — každý spustí vlastní `claude` proces. Omez si to na své straně. |
| **`user_id` se neověřuje** | Když ho pošleš, bridge ho beze změny předá do nástrojů tvé aplikace jako identitu volajícího. Kdokoliv s tokenem se tak může vydávat za kohokoliv. Na straně své aplikace mu **nevěř** — ověř si ho sám, nebo ho podepisuj. |
| **Regenerace tokenu** | Kliknutí na „Vygenerovat nový" v panelu okamžitě zneplatní starý. Tvoje aplikace začne dostávat 401, dokud nevložíš nový. |

---

## Rychlý kontrolní seznam

- [ ] Nastavení: URL bridge, Bearer token, výchozí pracovní adresář
- [ ] Tlačítko „Otestovat" volá `GET /api/ping` a ukáže `approval_status`
- [ ] HTTP timeout **nad 300 s**
- [ ] `202` má vlastní, srozumitelnou hlášku („schval v panelu a zkus znovu"), ne obecnou chybu
- [ ] Větvení podle HTTP kódu, ne podle textu chyby
- [ ] `workdir` se posílá vždy
- [ ] K nákladům se používá `usage` a `cost_usd`, ne plochý `tokens`
- [ ] `session_id` se ukládá a posílá zpět, pokud navazuješ na konverzaci
- [ ] Token je uložený šifrovaně, ne v repozitáři

---

## Viz také

- [API.md](API.md) — úplná reference obou rozhraní včetně panelu
- [SECURITY.md](SECURITY.md) — threat model, TLS, rotace tokenu
- [CA_INTEGRATION.md](CA_INTEGRATION.md) — konkrétní případ: Centrální aplikace
- [MCP_TOOLS.md](MCP_TOOLS.md) — jak Claude volá nástroje zpátky do tvé aplikace

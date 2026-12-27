# Poskytovatelé

V panelu zaškrtneš, které poskytovatele smí klient použít, a zvolíš výchozího. Požadavek může vybrat jiného polem `provider` (`claude`, `codex`, `gemini`). Nepovolený poskytovatel vrací `403`. Po instalaci je povolený jen `claude`.

## Instalace

| Poskytovatel | Instalace | Přihlášení |
| --- | --- | --- |
| `claude` | `npm i -g @anthropic-ai/claude-code` nebo nativní instalátor | `claude` |
| `codex` | `npm i -g @openai/codex` | `codex login` |
| `gemini` | [antigravity.google/docs/cli](https://antigravity.google/docs/cli), verze 1.1.11+ | `agy` |

CLI se hledá v `PATH` a v obvyklých složkách (`~/.local/bin`, npm global, nvm). Jinou cestu nastavíš proměnnou `CLAUDE_CODE_PATH`, `CODEX_PATH` nebo `AGY_PATH`.

> [!NOTE]
> Gemini CLI přestalo 18. 6. 2026 obsluhovat osobní Google účty. Bridge proto používá jeho nástupce Antigravity CLI (`agy`).

## Co který umí

| Funkce | claude | codex | gemini |
| --- | --- | --- | --- |
| Navázání konverzace (`session_id`) | ano | ano | ano |
| Omezený režim (`tools`) | ano | ne | ne |
| `system_mode: "replace"` | ano | ne | ne |
| Nástroje CA přes MCP | ano | ano | ne |
| `max_turns` | ano | ignoruje | ignoruje |
| `cost_usd` v odpovědi | ano | ne | ne |

Funkci, kterou poskytovatel neumí (`tools`, `system_mode: "replace"`), bridge odmítne s `400`. Tiché ignorování by klienta oklamalo, že běží omezeně.

`session_id` platí jen u poskytovatele, který ho vydal. Ulož si ho spolu s polem `provider` z odpovědi.

## Oprávnění

- **claude:** bez `tools` běží s `bypassPermissions` (plný přístup). S `tools` jen čtení.
- **codex:** v panelu `jen číst`, `zapisovat v pracovní složce` (výchozí) nebo `plný přístup`. Nikdy se neptá, co sandbox nedovolí, to zamítne. Tvůj `~/.codex/config.toml` se nenačítá, aby bridge nezdědil tvoje pluginy a MCP servery.
- **gemini:** `plánovat a číst`, `upravovat soubory` (výchozí) nebo `schvalovat všechno`. Uplatní se i pravidla z `~/.gemini/antigravity-cli/settings.json`.

## Model

Pořadí: pole `model` v požadavku, potom model z panelu, potom výchozí model CLI. Pokud klient posílá názvy modelů jednoho výrobce, nepřepínej mu výchozího poskytovatele na jiného.

## Ověřené verze

`claude` 2.1.346, `codex` 0.180.0, `agy` 1.1.16 (Windows, prosinec 2026). Formáty výstupu CLI se mění, po aktualizaci CLI ověř jeden skutečný požadavek.

## Přidání dalšího

Nový soubor v `src/providers/` s `id`, `label`, `install`, `features`, `freeProbe`, `resolve()`, `probe()`, `run()` a řádek v `src/providers/index.js`.

# Vývoj

```bash
git clone https://github.com/sturmjan/ai-bridge.git && cd ai-bridge
npm install
```

| Příkaz | Co dělá |
| --- | --- |
| `npm start` | Build CSS a tray aplikace |
| `npm run dev` | Totéž bez buildu CSS |
| `npm run headless` | Jen server, bez Electronu |
| `npm test` | Celý bridge přes HTTP s falešnými CLI (`tests/fake-cli.mjs`) |
| `npm run build:css` | Tailwind pro panel |
| `npm run build:win` | NSIS instalátor do `dist/` |
| `npm run build:linux` | AppImage a deb (na Linuxu) |

## Ladění

- Data ber z jiné složky, ať si nesaháš na ostrá: `AIBRIDGE_DATA_DIR=/tmp/aib npm run headless`. Port nastav v `bridge-config.json`, ostrý bridge běží na 7777.
- Cestu k CLI přepíšeš `CLAUDE_CODE_PATH`, `CODEX_PATH`, `AGY_PATH`.
- Po aktualizaci kteréhokoli CLI ověř skutečný požadavek, testy s falešnými CLI změnu formátu nepoznají.

## Testy

Testy pouštějí skutečný server na portu 17877. GitHub Actions je spouští na Ubuntu i Windows a na Ubuntu sestaví linuxové balíčky.

Struktura a tok požadavku: [ARCHITECTURE.md](ARCHITECTURE.md).

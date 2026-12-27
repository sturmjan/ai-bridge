# Development

```bash
git clone https://github.com/sturmjan/ai-bridge.git && cd ai-bridge
npm install
```

| Command | What it does |
| --- | --- |
| `npm start` | Builds CSS and starts the tray application |
| `npm run dev` | The same without the CSS build |
| `npm run headless` | Server only, without Electron |
| `npm test` | The whole bridge over HTTP with fake CLIs (`tests/fake-cli.mjs`) |
| `npm run build:css` | Tailwind for the panel |
| `npm run build:win` | NSIS installer into `dist/` |
| `npm run build:linux` | AppImage and deb (on Linux) |

## Debugging

- Use a different data folder so you do not touch your live data: `AIBRIDGE_DATA_DIR=/tmp/aib npm run headless`. Set the port in `bridge-config.json`, the live bridge runs on 7777.
- Override the CLI paths with `CLAUDE_CODE_PATH`, `CODEX_PATH`, `AGY_PATH`.
- After updating any of the CLIs, verify with a real request. Tests with fake CLIs will not detect a format change.

## Tests

The tests run a real server on port 17877. GitHub Actions runs them on Ubuntu and Windows, and builds the Linux packages on Ubuntu.

Structure and request flow: [ARCHITECTURE.md](ARCHITECTURE.md).

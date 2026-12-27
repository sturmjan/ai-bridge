# Release process — AI Bridge

Kroky pro vydání nové verze instalátoru.

## Versioning

Sémantické verzování (`major.minor.patch`):

- **patch** (0.2.0 → 0.2.1) — bugfix, žádný breaking change.
- **minor** (0.2.0 → 0.3.0) — nová feature, kompatibilní s předchozím configem.
- **major** (0.2.0 → 1.0.0) — breaking změna v API/configu (např. změna formátu `bridge-config.json`).

Aktuální verze: viz `package.json` → `version`.

## Pre-release checklist

Před každým releasem:

- [ ] **Funguje `npm run dev`** (smoke test).
- [ ] **Funguje `npm run build:css`** (žádný Tailwind error).
- [ ] **Funguje `npm run build:icons`** (sharp + png-to-ico OK).
- [ ] **Manual test plan** — viz [DEVELOPMENT.md](DEVELOPMENT.md#test-plan):
  - Instalace na čistém Win 11 VM
  - Tray ikona ✓
  - Token kopírování ✓
  - Whitelist save ✓
  - Pending → toast ✓
  - Approve → CA odpověď ✓
  - TTL expirace ✓
  - Autostart toggle ✓
  - Restart bridge ✓
  - Quit ✓
- [ ] **CHANGELOG aktualizován** (`docs/CHANGELOG.md` — TODO: vytvořit).
- [ ] **README.md odráží nové features**.
- [ ] **Dokumentace `docs/*.md` aktualizovaná** pro změny v API/config.

## Bump version

```bash
cd ai-bridge
npm version patch        # nebo minor / major
# nebo manuálně edituj package.json: "version": "0.2.1"
```

`npm version` vytvoří git commit + tag (pokud je to git repo). Pokud není repo, edituj ručně.

## Build

```bash
npm install              # ujisti se že deps jsou aktuální
npm run build:win        # → dist/AI-Bridge-Setup-1.0.0.exe
```

Trvá 1-3 min. Kontroluj output:

- `dist/AI-Bridge-Setup-1.0.0.exe` — instalátor (~85-120 MB)
- `dist/win-unpacked/` — raw app (pro debug)
- `dist/builder-effective-config.yaml` — konsolidovaný electron-builder config

### Verify build

```bash
# Velikost (cca 85-120 MB)
ls -lh dist/*.exe

# Spustit instalátor v VM (Win 10/11 čistý)
# Ověřit:
# - SmartScreen warning → More info → Run anyway
# - NSIS check Node ≥ 20 → OK / install prompt
# - NSIS check claude → OK / install prompt
# - NSIS check port 7777 → OK / fallback 7780
# - Firewall pravidlo přidáno
# - Start menu shortcut
# - Desktop shortcut
# - Autostart registered (regedit HKCU\...\Run)
# - Aplikace běží v tray po dokončení
```

## Code signing (optional)

Bez code signing → SmartScreen warning při prvním spuštění. Pro produkční distribuci doporučuju EV cert.

### S certem

```powershell
$env:CSC_LINK = "C:/path/to/cert.pfx"
$env:CSC_KEY_PASSWORD = "<password>"
npm run build:win
```

Electron-builder auto-signuje `.exe` + interní soubory.

### Bez certu (default)

`build:win` skončí úspěšně, ale SmartScreen warning se objeví uživatelům. Akceptovatelné pro interní distribuci.

## Release distribuce

### Option A — manuální upload

1. Upload `dist/AI-Bridge-Setup-1.0.0.exe` na sdílené úložiště (S3, OneDrive, vlastní server).
2. Pošli URL uživatelům.

### Option B — GitHub Releases

```bash
gh release create v0.2.1 \
  dist/AI-Bridge-Setup-1.0.0.exe \
  --title "v0.2.1" \
  --notes "$(cat docs/CHANGELOG.md | head -30)"
```

Uživatelé stahují instalátor z releases repa `sturmjan/ai-bridge`. Linuxové balíčky skládá GitHub Actions (artefakt `ai-bridge-linux`).

### Option C — vlastní download landing page

CA admin sekce → odkaz „Stáhnout Bridge" → server-side rewrite na latest `.exe` v storage.

## CHANGELOG template

Pokud zatím neexistuje, vytvoř `docs/CHANGELOG.md`:

```markdown
# Changelog

## [0.2.1] - 2026-05-15

### Fixed
- Tray ikona se neukáže při startu bez explicitního klikatí

### Changed
- Default TTL z 8h na 4h pro bezpečnější default

## [0.2.0] - 2026-04-30

### Added
- Electron tray aplikace s 3-state ikonou
- NSIS instalátor s pre-install kontrolami (Node, claude, ports)
- Auto-migrace configu z ROOT do %APPDATA%
- Toast notifikace pro pending requesty
- Autostart Windows přihlášení
- Lokální Tailwind build (místo CDN)

### Changed
- BREAKING: config se přesouvá z `ai-bridge/bridge-config.json` do `%APPDATA%\AIBridge\` (auto-migrace existuje)

### Migration
- Po prvním spuštění Electron appky se config automaticky přesune
- Starý soubor `bridge-config.json` se přejmenuje na `.migrated`

## [0.1.0] - 2026-03-XX

### Added
- Initial CLI bridge (`node src/server.js`)
- Web GUI (`http://127.0.0.1:7778/ui`)
- MCP server pro CA tools proxy
```

## Post-release

- [ ] Označ git tag (`git tag v0.2.1 && git push --tags`).
- [ ] Update download odkazu v CA admin sekci (pokud existuje).
- [ ] Pošli release notes uživatelům (mail / Slack).
- [ ] Sleduj feedback na první 48 h (instalační problémy, regrese).

## Rollback

Pokud release má kritickou regresi:

1. **Odstraň** `.exe` ze stažení (GitHub release → Edit → smaž asset).
2. **Označ** v CHANGELOG: `## [0.2.1] - YANKED 2026-05-15 - Critical bug X`.
3. **Pošli** uživatelům upozornění + odkaz na předchozí stabilní verzi.
4. **Hotfix** → bump na 0.2.2 → re-release.

> Auto-update neexistuje, takže rollback je jen pro nové instalace. Existující uživatelé musí ručně downgradovat (uninstall + install starší verze + config zůstane v `%APPDATA%`).

## Auto-update (TODO budoucnost)

Roadmap: `electron-updater` + GitHub Releases jako feed → app při startu zkontroluje novou verzi → notification → user souhlasí → download + apply.

Vyžadovalo by:
- Code signing (jinak SmartScreen každou update).
- GitHub Releases s `latest.yml` artifactem.
- `autoUpdater.checkForUpdatesAndNotify()` v `main.cjs`.

Aktuálně nezavedeno — manuální update je dostatečný pro malou cílovou skupinu.

## Viz také

- [DEVELOPMENT.md](DEVELOPMENT.md) — dev setup, scripts
- [INSTALLATION.md](INSTALLATION.md) — uživatelský pohled na instalaci
- [ARCHITECTURE.md](ARCHITECTURE.md) — co se buildí

# Release process - AI Bridge

Steps for releasing a new version of the installer.

## Versioning

Semantic versioning (`major.minor.patch`):

- **patch** (0.2.0 → 0.2.1): bug fix, no breaking change.
- **minor** (0.2.0 → 0.3.0): new feature, compatible with the previous config.
- **major** (0.2.0 → 1.0.0): breaking change in the API or config (e.g. a change of the `bridge-config.json` format).

Current version: see `package.json` → `version`.

## Pre-release checklist

Before every release:

- [ ] **`npm run dev` works** (smoke test).
- [ ] **`npm run build:css` works** (no Tailwind error).
- [ ] **`npm run build:icons` works** (sharp + png-to-ico OK).
- [ ] **Manual test plan**, see [DEVELOPMENT.md](DEVELOPMENT.md):
  - Installation on a clean Win 11 VM
  - Tray icon ✓
  - Token copying ✓
  - Whitelist save ✓
  - Pending → toast ✓
  - Approve → CA (the client application) gets a response ✓
  - TTL expiry ✓
  - Autostart toggle ✓
  - Restart bridge ✓
  - Quit ✓
- [ ] **CHANGELOG updated** (`docs/CHANGELOG.md`, TODO: create it).
- [ ] **README.md reflects new features**.
- [ ] **`docs/*.md` documentation updated** for API/config changes.

## Bump version

```bash
cd ai-bridge
npm version patch        # or minor / major
# or edit package.json manually: "version": "0.2.1"
```

`npm version` creates a git commit and tag (if it is a git repository). If it is not, edit the file manually.

## Build

```bash
npm install              # make sure dependencies are up to date
npm run build:win        # → dist/AI-Bridge-Setup-1.0.0.exe
```

Takes 1-3 min. Check the output:

- `dist/AI-Bridge-Setup-1.0.0.exe`: the installer (~85-120 MB)
- `dist/win-unpacked/`: the raw app (for debugging)
- `dist/builder-effective-config.yaml`: the consolidated electron-builder config

### Verify build

```bash
# Size (about 85-120 MB)
ls -lh dist/*.exe

# Run the installer in a VM (clean Win 10/11)
# Verify:
# - SmartScreen warning → More info → Run anyway
# - NSIS check Node ≥ 20 → OK / install prompt
# - NSIS check claude → OK / install prompt
# - NSIS check port 7777 → OK / fallback 7780
# - Firewall rule added
# - Start menu shortcut
# - Desktop shortcut
# - Autostart registered (regedit HKCU\...\Run)
# - Application runs in the tray after finishing
```

## Code signing (optional)

Without code signing → SmartScreen warning on first run. For production distribution an EV cert is recommended.

### With a cert

```powershell
$env:CSC_LINK = "C:/path/to/cert.pfx"
$env:CSC_KEY_PASSWORD = "<password>"
npm run build:win
```

Electron-builder signs the `.exe` and the internal files automatically.

### Without a cert (default)

`build:win` finishes successfully, but users will see the SmartScreen warning. Acceptable for internal distribution.

## Release distribution

### Option A - manual upload

1. Upload `dist/AI-Bridge-Setup-1.0.0.exe` to shared storage (S3, OneDrive, your own server).
2. Send the URL to users.

### Option B - GitHub Releases

```bash
gh release create v0.2.1 \
  dist/AI-Bridge-Setup-1.0.0.exe \
  --title "v0.2.1" \
  --notes "$(cat docs/CHANGELOG.md | head -30)"
```

Users download the installer from the releases of the `sturmjan/ai-bridge` repository. Linux packages are built by GitHub Actions (artifact `ai-bridge-linux`).

### Option C - your own download landing page

CA admin section → "Download Bridge" link → server-side rewrite to the latest `.exe` in storage.

## CHANGELOG template

If it does not exist yet, create `docs/CHANGELOG.md`:

```markdown
# Changelog

## [0.2.1] - 2026-05-15

### Fixed
- Tray icon does not show on start without an explicit click

### Changed
- Default TTL from 8h to 4h for a safer default

## [0.2.0] - 2026-04-30

### Added
- Electron tray application with a 3-state icon
- NSIS installer with pre-install checks (Node, claude, ports)
- Automatic config migration from ROOT to %APPDATA%
- Toast notifications for pending requests
- Autostart at Windows sign-in
- Local Tailwind build (instead of CDN)

### Changed
- BREAKING: config moves from `ai-bridge/bridge-config.json` to `%APPDATA%\AIBridge\` (automatic migration exists)

### Migration
- The config is moved automatically on the first start of the Electron app
- The old `bridge-config.json` file is renamed to `.migrated`

## [0.1.0] - 2026-03-XX

### Added
- Initial CLI bridge (`node src/server.js`)
- Web GUI (`http://127.0.0.1:7778/ui`)
- MCP server for the CA tools proxy
```

## Post-release

- [ ] Create a git tag (`git tag v0.2.1 && git push --tags`).
- [ ] Update the download link in the CA admin section (if there is one).
- [ ] Send release notes to users (mail / Slack).
- [ ] Watch for feedback during the first 48 h (installation problems, regressions).

## Rollback

If a release has a critical regression:

1. **Remove** the `.exe` from downloads (GitHub release → Edit → delete the asset).
2. **Mark** it in the CHANGELOG: `## [0.2.1] - YANKED 2026-05-15 - Critical bug X`.
3. **Send** users a warning with a link to the previous stable version.
4. **Hotfix** → bump to 0.2.2 → release again.

> There is no auto-update, so a rollback only affects new installations. Existing users have to downgrade manually (uninstall + install the older version, the config stays in `%APPDATA%`).

## Auto-update (future TODO)

Roadmap: `electron-updater` + GitHub Releases as the feed → the app checks for a new version on start → notification → the user agrees → download + apply.

It would require:
- Code signing (otherwise SmartScreen on every update).
- GitHub Releases with a `latest.yml` artifact.
- `autoUpdater.checkForUpdatesAndNotify()` in `main.cjs`.

Not implemented at the moment. Manual updates are sufficient for a small target group.

## See also

- [DEVELOPMENT.md](DEVELOPMENT.md): dev setup, scripts
- [INSTALLATION.md](INSTALLATION.md): the user's view of the installation
- [ARCHITECTURE.md](ARCHITECTURE.md): what gets built

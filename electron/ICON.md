# Icons

The repository contains `icon.svg` as the source. Electron + electron-builder need:

- `icon.ico` (Windows): multi-size: 16, 24, 32, 48, 64, 128, 256
- `icon.png` (macOS / Linux / fallback): 512×512 or 1024×1024

## How to create them

### Online (fastest)
1. Open `icon.svg` in https://convertio.co/svg-ico/ → download as `icon.ico`.
2. Open `icon.svg` in https://convertio.co/svg-png/ → 1024×1024 → `icon.png`.

### Locally with ImageMagick
```bash
magick convert icon.svg -define icon:auto-resize=16,24,32,48,64,128,256 icon.ico
magick convert -background none icon.svg -resize 1024x1024 icon.png
```

### Locally with Inkscape
```bash
inkscape icon.svg --export-type=png --export-filename=icon.png -w 1024
# then use ImageMagick for the .ico (see above) or an online converter
```

Once created, put both files into this directory (`electron/icon.ico`, `electron/icon.png`). `electron-builder` finds them automatically through the paths in `package.json` → `build.win.icon` / `build.mac.icon`.

Electron and the builder also work without icons, but the app gets the default gray icon.

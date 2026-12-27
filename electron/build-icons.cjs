/**
 * Generuje tray + app ikony z `electron/icon.svg`.
 *
 * Vystupy:
 *   electron/icon.png         (512x512, app icon pro mac/linux/win shortcut)
 *   electron/icon.ico         (multi-size: 16/32/48/64/128/256, hlavni ikona)
 *   electron/tray-idle.png    (16x16 + 32x32 retina; sedo-modra varianta)
 *   electron/tray-idle.ico
 *   electron/tray-pending.png (16x16 + 32x32; cervena varianta s tackou)
 *   electron/tray-pending.ico
 *   electron/tray-approved.png(16x16 + 32x32; zelena varianta)
 *   electron/tray-approved.ico
 *   build/icon.ico            (electron-builder buildResources)
 *   build/icon.png            (electron-builder buildResources)
 *
 * Tray ikony jsou maly bezny piktogram, jen prebarvene do stavove barvy
 * — uzivatel pozna podle barvy zda bridge ceka, je schvalen, nebo idle.
 *
 * Vyzaduje devDeps: sharp, png-to-ico
 */
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const pngToIco = require('png-to-ico');

const ROOT = path.resolve(__dirname, '..');
const SRC_SVG = path.join(__dirname, 'icon.svg');
const OUT_DIR = __dirname;
const BUILD_DIR = path.join(ROOT, 'build');

if (!fs.existsSync(BUILD_DIR)) fs.mkdirSync(BUILD_DIR, { recursive: true });

// Stavove SVG varianty - jen prebarvit gradient
function svgWithColors(stop1, stop2) {
  const raw = fs.readFileSync(SRC_SVG, 'utf8');
  return raw
    .replace(/stop-color="#6366f1"/g, `stop-color="${stop1}"`)
    .replace(/stop-color="#0ea5e9"/g, `stop-color="${stop2}"`);
}

const VARIANTS = {
  // Hlavni app ikona — puvodni modra/azurova
  app: { src: fs.readFileSync(SRC_SVG), name: 'icon' },
  // Tray ikony — jednotlive stavy
  trayIdle:     { src: Buffer.from(svgWithColors('#94a3b8', '#475569')), name: 'tray-idle' },
  trayPending:  { src: Buffer.from(svgWithColors('#ef4444', '#b91c1c')), name: 'tray-pending' },
  trayApproved: { src: Buffer.from(svgWithColors('#10b981', '#059669')), name: 'tray-approved' },
};

async function generatePng(svgBuffer, outPath, size) {
  await sharp(svgBuffer)
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(outPath);
}

async function generateIco(svgBuffer, outPath, sizes) {
  const tmpFiles = [];
  for (const s of sizes) {
    const tmp = outPath + `.tmp${s}.png`;
    await generatePng(svgBuffer, tmp, s);
    tmpFiles.push(tmp);
  }
  const buf = await pngToIco(tmpFiles);
  fs.writeFileSync(outPath, buf);
  for (const t of tmpFiles) {
    try { fs.unlinkSync(t); } catch {}
  }
}

async function main() {
  console.log('[build-icons] generuji ikony z', SRC_SVG);

  // App ikona — multi-size ICO + 512px PNG
  await generateIco(VARIANTS.app.src, path.join(OUT_DIR, 'icon.ico'),
    [16, 24, 32, 48, 64, 128, 256]);
  await generatePng(VARIANTS.app.src, path.join(OUT_DIR, 'icon.png'), 512);

  // Tray ikony — kazda 16/32/48 ICO + 32px PNG (retina trayy)
  for (const v of ['trayIdle', 'trayPending', 'trayApproved']) {
    const variant = VARIANTS[v];
    await generateIco(variant.src,
      path.join(OUT_DIR, variant.name + '.ico'),
      [16, 24, 32, 48]);
    await generatePng(variant.src,
      path.join(OUT_DIR, variant.name + '.png'),
      32);
  }

  // Buildres pro electron-builder (kopie hlavni ikony)
  fs.copyFileSync(path.join(OUT_DIR, 'icon.ico'), path.join(BUILD_DIR, 'icon.ico'));
  fs.copyFileSync(path.join(OUT_DIR, 'icon.png'), path.join(BUILD_DIR, 'icon.png'));

  console.log('[build-icons] hotovo.');
}

main().catch(err => {
  console.error('[build-icons] chyba:', err);
  process.exit(1);
});

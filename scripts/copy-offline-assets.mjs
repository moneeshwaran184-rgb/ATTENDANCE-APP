import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(src, dest) {
  if (!fs.existsSync(src)) {
    console.warn(`[prepare:assets] Missing optional asset: ${src}`);
    return false;
  }
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
  console.log(`[prepare:assets] Copied ${path.relative(rootDir, src)} -> ${path.relative(rootDir, dest)}`);
  return true;
}

function findFirstMatch(dir, predicate) {
  if (!fs.existsSync(dir)) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFirstMatch(full, predicate);
      if (found) return found;
    } else if (predicate(full, entry.name)) {
      return full;
    }
  }
  return null;
}

// 1. PDF.js worker
const pdfWorkerSrc = path.join(rootDir, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
copyFile(pdfWorkerSrc, path.join(publicDir, 'pdf.worker.min.mjs'));

// 2. Tesseract.js worker
const tesseractWorkerSrc = path.join(rootDir, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js');
copyFile(tesseractWorkerSrc, path.join(publicDir, 'tesseract', 'worker.min.js'));

// 3. Tesseract.js WASM core files (LSTM + SIMD-LSTM .js/.wasm only; drop unused base64 .wasm.js duplicates to save ~7.5 MB)
const coreDir = path.join(rootDir, 'node_modules', 'tesseract.js-core');
if (fs.existsSync(coreDir)) {
  const destCoreDir = path.join(publicDir, 'tesseract', 'core');
  if (fs.existsSync(destCoreDir)) {
    fs.rmSync(destCoreDir, { recursive: true, force: true });
  }
  ensureDir(destCoreDir);
  const wantedCores = new Set([
    'tesseract-core-lstm.js',
    'tesseract-core-lstm.wasm',
    'tesseract-core-simd-lstm.js',
    'tesseract-core-simd-lstm.wasm',
  ]);
  for (const file of fs.readdirSync(coreDir)) {
    if (wantedCores.has(file)) {
      copyFile(path.join(coreDir, file), path.join(destCoreDir, file));
    }
  }
} else {
  console.warn('[prepare:assets] tesseract.js-core directory not found.');
}

// 4. Local English traineddata from @tesseract.js-data/eng
const engPkgDir = path.join(rootDir, 'node_modules', '@tesseract.js-data', 'eng');
const trainedData = findFirstMatch(engPkgDir, (_full, name) => name === 'eng.traineddata.gz' || name === 'eng.traineddata');
if (trainedData) {
  const targetName = path.basename(trainedData);
  copyFile(trainedData, path.join(publicDir, 'tesseract', 'lang-data', targetName));
} else {
  console.warn('[prepare:assets] Could not locate eng.traineddata(.gz) inside @tesseract.js-data/eng');
}

// 5. Generate crisp rounded RollCall PNG icons (192, 512, maskable 512) locally
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function roundedRectDist(px, py, x0, y0, x1, y1, r) {
  const cx = Math.max(x0 + r, Math.min(x1 - r, px));
  const cy = Math.max(y0 + r, Math.min(y1 - r, py));
  return Math.hypot(px - cx, py - cy) - r;
}

function generateRollCallIconPng(size, maskable = false) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA

  const raw = Buffer.alloc((size * 4 + 1) * size);
  const scale = maskable ? 0.78 : 0.96; // safe zone padding for maskable icon
  const half = size / 2;

  function toLocal(v) {
    return (v - half) / (size * scale) + 0.5;
  }

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowOff + 1 + x * 4;
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;

      // Full-bleed warm dark brown/terracotta gradient for maskable; rounded squircle otherwise
      const bgAlpha = maskable
        ? 1
        : roundedRectDist(u, v, 0.02, 0.02, 0.98, 0.98, 0.22) <= 0
          ? 1
          : 0;

      // Background gradient (warm terracotta -> dark espresso-terracotta)
      const t = Math.min(1, Math.max(0, u * 0.45 + v * 0.55));
      let r = Math.round(168 * (1 - t) + 102 * t);
      let g = Math.round(86 * (1 - t) + 46 * t);
      let b = Math.round(63 * (1 - t) + 31 * t);
      let a = Math.round(bgAlpha * 255);

      if (maskable) {
        // Slightly darker outer ring matching RollCall dark background
        r = Math.round(r * 0.85 + 26 * 0.15);
        g = Math.round(g * 0.85 + 17 * 0.15);
        b = Math.round(b * 0.85 + 15 * 0.15);
      }

      const lu = toLocal(u * size);
      const lv = toLocal(v * size);

      if (a > 0) {
        // Rounded cream clipboard card
        const inCard = roundedRectDist(lu, lv, 0.22, 0.19, 0.78, 0.84, 0.08) <= 0;
        // Gold top clip bar
        const inClip = roundedRectDist(lu, lv, 0.37, 0.125, 0.63, 0.245, 0.045) <= 0;
        const inClipBorder = inClip && roundedRectDist(lu, lv, 0.39, 0.145, 0.61, 0.225, 0.03) > 0;

        // Three checklist rows
        const dot1 = Math.hypot(lu - 0.34, lv - 0.39) <= 0.04;
        const line1 = roundedRectDist(lu, lv, 0.42, 0.365, 0.69, 0.415, 0.025) <= 0;

        const dot2 = Math.hypot(lu - 0.34, lv - 0.53) <= 0.04;
        const line2 = roundedRectDist(lu, lv, 0.42, 0.505, 0.64, 0.555, 0.025) <= 0;

        const dot3 = Math.hypot(lu - 0.34, lv - 0.67) <= 0.04;
        const line3 = roundedRectDist(lu, lv, 0.42, 0.645, 0.67, 0.695, 0.025) <= 0;

        if (inClipBorder) {
          r = 108; g = 93; b = 47; // tertiary dark gold border
        } else if (inClip) {
          r = 245; g = 225; b = 167; // warm gold clip
        } else if (dot1 || dot2) {
          r = 13; g = 122; b = 95; // RollCall Present emerald-teal
        } else if (dot3) {
          r = 143; g = 76; b = 56; // RollCall primary terracotta
        } else if (line1 || line2) {
          r = 216; g = 194; b = 188; // warm outline line
        } else if (line3) {
          r = 143; g = 76; b = 56; // active row terracotta
        } else if (inCard) {
          r = 255; g = 248; b = 246; // RollCall cream card surface
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = a;
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

ensureDir(publicDir);
fs.writeFileSync(path.join(publicDir, 'icon-192.png'), generateRollCallIconPng(192, false));
fs.writeFileSync(path.join(publicDir, 'icon-512.png'), generateRollCallIconPng(512, false));
fs.writeFileSync(path.join(publicDir, 'icon-maskable-512.png'), generateRollCallIconPng(512, true));
console.log('[prepare:assets] Generated crisp RollCall icons: icon-192.png, icon-512.png, icon-maskable-512.png');

// 6. Sync RollCall launcher icons into Android mipmap folders when android/ exists
const androidResDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
if (fs.existsSync(androidResDir)) {
  const mipmapSizes = [
    ['mipmap-mdpi', 48, 108],
    ['mipmap-hdpi', 72, 162],
    ['mipmap-xhdpi', 96, 216],
    ['mipmap-xxhdpi', 144, 324],
    ['mipmap-xxxhdpi', 192, 432],
  ];
  for (const [folder, legacySize, fgSize] of mipmapSizes) {
    const dir = path.join(androidResDir, folder);
    if (!fs.existsSync(dir)) continue;
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), generateRollCallIconPng(legacySize, false));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), generateRollCallIconPng(legacySize, true));
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), generateRollCallIconPng(fgSize, true));
  }
  console.log('[prepare:assets] Updated Android launcher icons in android/app/src/main/res/mipmap-*');
}

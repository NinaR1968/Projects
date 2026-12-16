// Builds small WebP copies of the meal and category pictures (M10). The pictures are 800x800, but the screens show
// them at 44 to 96 pixels wide, so a 192x192 copy (twice 96, for sharp phone screens) is enough.
// The login picture is shown large and WebP saved only 7% of it, so it stays a JPEG.
// The shopping list icon (images-original/shopping-list.jpeg, by the product owner) is shown at 36px: a 96px copy,
// with its plain background made transparent, like the logo.
// Uses Playwright (already a dev dependency) with the Chrome or Edge installed on the computer: no new package.
// Run: node scripts/build-images.mjs   Output: images/thumbs/<name>.webp
import { readFileSync, readdirSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

async function launch() {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      return await chromium.launch(channel ? { channel } : {});
    } catch {
      // Try the next browser.
    }
  }
  throw new Error('No Chrome, Edge or Playwright Chromium found');
}

const IMAGES = fileURLToPath(new URL('../images/', import.meta.url));
const ORIGINALS = fileURLToPath(new URL('../images-original/', import.meta.url));
const ICON_SIZE = 96;
const THUMBS = `${IMAGES}thumbs/`;
const THUMB_SIZE = 192;
const QUALITY = 0.82;

mkdirSync(THUMBS, { recursive: true });
const browser = await launch();
const page = await browser.newPage();

// Draws the JPEG on a canvas at the given width and returns the WebP bytes.
// clearBackground: the color of the top-left corner (and colors close to it) becomes transparent, with a soft edge,
// so an icon on a plain background sits on the page like the logo does.
async function toWebp(file, width, clearBackground = false) {
  const dataUrl = `data:image/jpeg;base64,${readFileSync(file).toString('base64')}`;
  const out = await page.evaluate(async ({
    src, w, q, clear,
  }) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const h = Math.round((img.naturalHeight * w) / img.naturalWidth);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    if (!clear) return canvas.toDataURL('image/webp', q);

    // Icon: cleared at full size, then the empty margins are cut and the drawing fills a w x w square.
    const full = document.createElement('canvas');
    full.width = img.naturalWidth;
    full.height = img.naturalHeight;
    const fctx = full.getContext('2d');
    fctx.drawImage(img, 0, 0);
    const data = fctx.getImageData(0, 0, full.width, full.height);
    const px = data.data;
    const [r0, g0, b0] = px;
    // Distance from the background color: up to NEAR is fully clear, from FAR on fully kept.
    const NEAR = 18;
    const FAR = 60;
    let [left, top, right, bottom] = [full.width, full.height, 0, 0];
    for (let i = 0; i < px.length; i += 4) {
      const d = Math.hypot(px[i] - r0, px[i + 1] - g0, px[i + 2] - b0);
      if (d < FAR) px[i + 3] = Math.round(255 * Math.max(0, (d - NEAR) / (FAR - NEAR)));
      if (px[i + 3] > 0) {
        const x = (i / 4) % full.width;
        const y = Math.floor(i / 4 / full.width);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
    fctx.putImageData(data, 0, 0);
    const bw = right - left + 1;
    const bh = bottom - top + 1;
    const side = Math.max(bw, bh);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = w;
    const octx = out.getContext('2d');
    octx.imageSmoothingQuality = 'high';
    const scale = w / side;
    octx.drawImage(full, left, top, bw, bh, ((side - bw) / 2) * scale, ((side - bh) / 2) * scale, bw * scale, bh * scale);
    return out.toDataURL('image/webp', q);
  }, {
    src: dataUrl, w: width, q: QUALITY, clear: clearBackground,
  });
  if (!out.startsWith('data:image/webp')) throw new Error(`no WebP for ${file}`);
  return Buffer.from(out.split(',')[1], 'base64');
}

let before = 0;
let after = 0;
for (const name of readdirSync(IMAGES).filter((f) => f.endsWith('.jpg') && f !== 'login.jpg')) {
  const src = `${IMAGES}${name}`;
  const target = `${THUMBS}${name.replace('.jpg', '.webp')}`;
  const bytes = await toWebp(src, THUMB_SIZE);
  writeFileSync(target, bytes);
  before += statSync(src).size;
  after += bytes.length;
  console.log(`${name}: ${Math.round(statSync(src).size / 1024)}KB -> ${Math.round(bytes.length / 1024)}KB`);
}
console.log(`total: ${Math.round(before / 1024)}KB -> ${Math.round(after / 1024)}KB`);

// images-original is not in git, so the icon is built only where the original is.
try {
  const icon = await toWebp(`${ORIGINALS}shopping-list.jpeg`, ICON_SIZE, true);
  writeFileSync(`${THUMBS}shopping-list.webp`, icon);
  console.log(`shopping-list icon: ${Math.round(icon.length / 1024)}KB`);
} catch (err) {
  if (err.code !== 'ENOENT') throw err;
}
await browser.close();

// Draws icon.svg into the files packaging uses: icon.png (512 px, for Linux,
// macOS and the window icon) and icon.ico (16 to 256 px, for Windows: the
// app, the installer and the taskbar). Run it after changing icon.svg and
// commit what it writes:
//
//   node apps/desktop/icon/make-icon.mjs
//
// It renders with Playwright's Chromium, which is not a dependency of the
// repository: point NODE_PATH at a global install if `playwright` is not found
// (createRequire honours NODE_PATH).

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const dir = import.meta.dirname;
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const PNG_SIZE = 512;

const { chromium } = createRequire(import.meta.url)('playwright');
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  /** @param {number} size */
  const render = async (size) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<body style="margin:0">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`,
    );
    return page.locator('svg').screenshot({ omitBackground: true });
  };
  /** RGBA pixels of the icon drawn at `size`, top row first. */
  const pixels = async (size) =>
    Buffer.from(
      await page.evaluate(
        // Runs in the page, where these are browser globals.
        async ({ svg, size }) => {
          const image = new globalThis.Image();
          image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
          await image.decode();
          const canvas = new globalThis.OffscreenCanvas(size, size);
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0, size, size);
          return [...context.getImageData(0, 0, size, size).data];
        },
        { svg, size },
      ),
    );
  writeFileSync(join(dir, 'icon.png'), await render(PNG_SIZE));
  const images = [];
  for (const size of ICO_SIZES) {
    // NSIS and older Windows tools read only bitmap entries below 256 px.
    const data =
      size < 256 ? bitmap(size, await pixels(size)) : await render(size);
    images.push({ size, data });
  }
  writeFileSync(join(dir, 'icon.ico'), ico(images));
} finally {
  await browser.close();
}

/**
 * An .ico bitmap entry: a BITMAPINFOHEADER with twice the height, BGRA rows
 * bottom up, then an empty AND mask (the alpha channel does the masking).
 * @param {number} size
 * @param {Buffer} rgba
 */
function bitmap(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12); // planes
  header.writeUInt16LE(32, 14); // bits per pixel
  const colour = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const from = (y * size + x) * 4;
      const to = ((size - 1 - y) * size + x) * 4;
      colour[to] = rgba[from + 2];
      colour[to + 1] = rgba[from + 1];
      colour[to + 2] = rgba[from];
      colour[to + 3] = rgba[from + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  return Buffer.concat([header, colour, Buffer.alloc(maskRow * size)]);
}

/**
 * Packs icon entries (bitmaps, or PNG at 256 px) into one .ico file. A size
 * of 256 is written as 0 in the directory.
 * @param {{ size: number, data: Buffer }[]} images
 */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size % 256, 0);
    entry.writeUInt8(size % 256, 1);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

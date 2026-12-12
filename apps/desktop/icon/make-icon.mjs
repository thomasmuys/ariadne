// Draws icon.svg into the files packaging uses: icon.png (512 px, for Linux,
// macOS and the window icon) and icon.ico (16 to 256 px, for Windows: the
// app, the installer and the taskbar). It also draws tray.svg into the
// notification area's icons: tray-light.ico and tray-dark.ico (16 to 48 px,
// for a light and a dark taskbar) and a 32 px .png of each for Linux, each
// also with a red dot (-attention) and in grey (-away). Run it
// after changing either .svg and commit what it writes:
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
/** Windows picks the tray's size by display scale: 16 px at 100 %, 32 at 200 %. */
const TRAY_SIZES = [16, 20, 24, 32, 40, 48];
const TRAY_PNG_SIZE = 32;
/** The glyph's colour on each taskbar: the light and dark themes' text. */
const TRAY_COLOURS = { light: '#1f1f1c', dark: '#f7f7f2' };
/** Grey while the background service restarts: about half as strong. */
const TRAY_AWAY_COLOURS = { light: '#8c8c86', dark: '#8a8a84' };
/** The red dot while something needs the user, on both taskbars. */
const TRAY_DOT = '#e5484d';

const { chromium } = createRequire(import.meta.url)('playwright');
const appSvg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const traySvg = readFileSync(join(dir, 'tray.svg'), 'utf8');
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  /**
   * @param {string} svg
   * @param {number} size
   */
  const render = async (svg, size) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<body style="margin:0">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body>`,
    );
    return page.locator('svg').screenshot({ omitBackground: true });
  };
  /**
   * RGBA pixels of `svg` drawn at `size`, top row first.
   * @param {string} svg
   * @param {number} size
   */
  const pixels = async (svg, size) =>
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
  writeFileSync(join(dir, 'icon.png'), await render(appSvg, PNG_SIZE));
  /**
   * @param {string} svg
   * @param {number[]} sizes
   */
  const icoOf = async (svg, sizes) => {
    const images = [];
    for (const size of sizes) {
      // NSIS and older Windows tools read only bitmap entries below 256 px.
      const data =
        size < 256
          ? bitmap(size, await pixels(svg, size))
          : await render(svg, size);
      images.push({ size, data });
    }
    return ico(images);
  };
  writeFileSync(join(dir, 'icon.ico'), await icoOf(appSvg, ICO_SIZES));
  for (const [taskbar, colour] of Object.entries(TRAY_COLOURS)) {
    const states = {
      '': traySvg.replaceAll('currentColor', colour),
      '-attention': withDot(traySvg.replaceAll('currentColor', colour)),
      '-away': traySvg.replaceAll('currentColor', TRAY_AWAY_COLOURS[taskbar]),
    };
    for (const [state, svg] of Object.entries(states)) {
      writeFileSync(
        join(dir, `tray-${taskbar}${state}.ico`),
        await icoOf(svg, TRAY_SIZES),
      );
      writeFileSync(
        join(dir, `tray-${taskbar}${state}.png`),
        await render(svg, TRAY_PNG_SIZE),
      );
    }
  }
} finally {
  await browser.close();
}

/**
 * The tray glyph with a red dot in its lower right corner, the glyph cut
 * away around the dot so it reads at 16 px.
 * @param {string} svg
 */
function withDot(svg) {
  const [open, ...rest] = svg.split('>');
  const body = rest.join('>').replace(/<\/svg>\s*$/, '');
  return `${open}><defs><mask id="cut"><rect width="256" height="256" fill="white"/><circle cx="196" cy="196" r="78" fill="black"/></mask></defs><g mask="url(#cut)">${body}</g><circle cx="196" cy="196" r="58" fill="${TRAY_DOT}"/></svg>`;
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

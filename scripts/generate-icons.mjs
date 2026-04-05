/**
 * Generates PNG icons for the Chrome extension without any external dependencies.
 * Sizes: 16x16, 48x48, 128x128
 * Design: blue background (#2563eb) with a white camera icon
 */

import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '../extension/icons');

mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Minimal PNG encoder (no dependencies)
// ---------------------------------------------------------------------------

function crc32(buf) {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  let crc = 0xffffffff;
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crcBuf = Buffer.concat([typeBytes, data]);
  const crcVal = Buffer.alloc(4);
  crcVal.writeUInt32BE(crc32(crcBuf));
  return Buffer.concat([len, typeBytes, data, crcVal]);
}

function encodePNG(width, height, pixels) {
  // pixels: Uint8Array of RGBA values, row by row
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // color type: RGB (we'll drop alpha for simplicity, use RGBA=6)
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // Raw image data with filter byte per row
  const rowSize = width * 4;
  const raw = Buffer.alloc(height * (rowSize + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (rowSize + 1)] = 0; // filter type: None
    pixels.copy(raw, y * (rowSize + 1) + 1, y * rowSize, (y + 1) * rowSize);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Icon renderer
// ---------------------------------------------------------------------------

const BG_R = 0x25, BG_G = 0x63, BG_B = 0xeb; // #2563eb
const FG_R = 0xff, FG_G = 0xff, FG_B = 0xff; // white

function renderIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);

  // Fill background
  for (let i = 0; i < size * size; i++) {
    pixels[i * 4 + 0] = BG_R;
    pixels[i * 4 + 1] = BG_G;
    pixels[i * 4 + 2] = BG_B;
    pixels[i * 4 + 3] = 255;
  }

  // Draw a simple camera shape scaled to the icon size
  // Camera body: rounded rect in the center
  // Lens: circle in the center of the body
  // Viewfinder bump: small rect on top-center

  const s = size;
  const pad = Math.round(s * 0.15);

  // Camera body bounds
  const bodyX1 = pad;
  const bodyX2 = s - pad;
  const bodyY1 = Math.round(s * 0.30);
  const bodyY2 = Math.round(s * 0.78);

  // Viewfinder bump (top center)
  const bumpW = Math.round(s * 0.22);
  const bumpH = Math.round(s * 0.10);
  const bumpX1 = Math.round((s - bumpW) / 2);
  const bumpX2 = bumpX1 + bumpW;
  const bumpY1 = Math.round(s * 0.22);
  const bumpY2 = bodyY1;

  // Lens circle
  const cx = Math.round(s / 2);
  const cy = Math.round((bodyY1 + bodyY2) / 2);
  const outerR = Math.round(s * 0.18);
  const innerR = Math.round(s * 0.11);

  function setPixel(x, y, r, g, b) {
    if (x < 0 || x >= s || y < 0 || y >= s) return;
    const idx = (y * s + x) * 4;
    pixels[idx + 0] = r;
    pixels[idx + 1] = g;
    pixels[idx + 2] = b;
    pixels[idx + 3] = 255;
  }

  // Draw camera body (filled rect)
  for (let y = bodyY1; y < bodyY2; y++) {
    for (let x = bodyX1; x < bodyX2; x++) {
      setPixel(x, y, FG_R, FG_G, FG_B);
    }
  }

  // Draw viewfinder bump
  for (let y = bumpY1; y < bumpY2; y++) {
    for (let x = bumpX1; x < bumpX2; x++) {
      setPixel(x, y, FG_R, FG_G, FG_B);
    }
  }

  // Draw lens: outer circle (white), inner circle (blue = "hole")
  for (let y = cy - outerR - 1; y <= cy + outerR + 1; y++) {
    for (let x = cx - outerR - 1; x <= cx + outerR + 1; x++) {
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      if (dist <= outerR) {
        if (dist <= innerR) {
          setPixel(x, y, BG_R, BG_G, BG_B); // lens hole = bg color
        } else {
          setPixel(x, y, FG_R, FG_G, FG_B); // lens ring = white
        }
      }
    }
  }

  return pixels;
}

// ---------------------------------------------------------------------------
// Generate all sizes
// ---------------------------------------------------------------------------

for (const size of [16, 48, 128]) {
  const pixels = renderIcon(size);
  const png = encodePNG(size, size, pixels);
  const outPath = join(OUT_DIR, `icon${size}.png`);
  writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}

console.log('Done.');

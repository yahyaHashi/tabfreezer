// Generates the TabFreezer PNG icons without any native dependencies.
// Run with: npm run icons
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZES = [16, 32, 48, 96, 128];
const SUPERSAMPLE = 4;
const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icon');

const TILE_TOP = [26, 66, 105];
const TILE_BOTTOM = [11, 31, 53];
const FLAKE = [228, 242, 253];
const DEG = Math.PI / 180;

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function buildSegments(size) {
  const c = size / 2;
  const armLen = size * 0.36;
  const branchLen = size * 0.155;
  const segments = [];
  for (let k = 0; k < 6; k++) {
    const angle = (-90 + k * 60) * DEG;
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const tipX = c + ux * armLen;
    const tipY = c + uy * armLen;
    segments.push([c, c, tipX, tipY]);

    for (const along of [0.58, 0.84]) {
      const bx = c + ux * armLen * along;
      const by = c + uy * armLen * along;
      for (const sign of [-1, 1]) {
        const branchAngle = angle + sign * 58 * DEG;
        segments.push([
          bx,
          by,
          bx + Math.cos(branchAngle) * branchLen,
          by + Math.sin(branchAngle) * branchLen,
        ]);
      }
    }
  }
  return segments;
}

function insideRoundedTile(x, y, size, radius) {
  if (x < 0 || y < 0 || x > size || y > size) return false;
  const cx = Math.min(Math.max(x, radius), size - radius);
  const cy = Math.min(Math.max(y, radius), size - radius);
  return Math.hypot(x - cx, y - cy) <= radius;
}

function render(size) {
  const big = size * SUPERSAMPLE;
  const segments = buildSegments(big);
  const strokeRadius = big * 0.028;
  const centerRadius = big * 0.058;
  const tileRadius = big * 0.245;
  const c = big / 2;

  const samples = new Float64Array(big * big * 4);

  for (let y = 0; y < big; y++) {
    for (let x = 0; x < big; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const idx = (y * big + x) * 4;

      if (!insideRoundedTile(px, py, big, tileRadius)) continue;

      const t = py / big;
      let r = TILE_TOP[0] + (TILE_BOTTOM[0] - TILE_TOP[0]) * t;
      let g = TILE_TOP[1] + (TILE_BOTTOM[1] - TILE_TOP[1]) * t;
      let b = TILE_TOP[2] + (TILE_BOTTOM[2] - TILE_TOP[2]) * t;

      let onFlake = Math.hypot(px - c, py - c) <= centerRadius;
      if (!onFlake) {
        for (const [ax, ay, bx, by] of segments) {
          if (distToSegment(px, py, ax, ay, bx, by) <= strokeRadius) {
            onFlake = true;
            break;
          }
        }
      }
      if (onFlake) {
        r = FLAKE[0];
        g = FLAKE[1];
        b = FLAKE[2];
      }
      samples[idx] = r;
      samples[idx + 1] = g;
      samples[idx + 2] = b;
      samples[idx + 3] = 255;
    }
  }

  // Box-filter down to the target size using premultiplied alpha.
  const out = Buffer.alloc(size * size * 4);
  const area = SUPERSAMPLE * SUPERSAMPLE;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const idx = ((y * SUPERSAMPLE + sy) * big + (x * SUPERSAMPLE + sx)) * 4;
          const a = samples[idx + 3] / 255;
          sr += samples[idx] * a;
          sg += samples[idx + 1] * a;
          sb += samples[idx + 2] * a;
          sa += a;
        }
      }
      const outIdx = (y * size + x) * 4;
      if (sa > 0) {
        out[outIdx] = Math.round(sr / sa);
        out[outIdx + 1] = Math.round(sg / sa);
        out[outIdx + 2] = Math.round(sb / sa);
        out[outIdx + 3] = Math.round((sa / area) * 255);
      }
    }
  }
  return out;
}

// --- Minimal PNG encoder ----------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function encodePng(size, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // filter: none
    rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = encodePng(size, render(size));
  writeFileSync(resolve(OUT_DIR, `${size}.png`), png);
  console.log(`icon/${size}.png (${png.length} bytes)`);
}

// High-resolution icon for the Firefox Add-ons listing. AMO accepts larger
// PNGs and resizes them to 128x128 for the store page.
const STORE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'store', 'firefox');
mkdirSync(STORE_DIR, { recursive: true });
const storePng = encodePng(512, render(512));
writeFileSync(resolve(STORE_DIR, 'icon-512.png'), storePng);
console.log(`store/firefox/icon-512.png (${storePng.length} bytes)`);

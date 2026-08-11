import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTPUT = resolve(__dirname, '..', 'assets', 'web-chat.ico');
const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];
const SUPERSAMPLE = 4;

const BRAND_TOP = [236, 28, 39];
const BRAND_BOTTOM = [169, 0, 10];
const BUBBLE = [255, 255, 255];

function lerpChannel(from, to, t) {
  return Math.round(from + (to - from) * t);
}

function insideRoundedRect(x, y, x0, y0, x1, y1, radius) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const r = Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2);
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function insideTriangle(x, y, ax, ay, bx, by, cx, cy) {
  const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
  if (area === 0) return false;
  const s = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
  const t = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
  return s >= 0 && t >= 0 && s + t <= 1;
}

function insideCircle(x, y, cx, cy, radius) {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

// Layers are sampled top-down: dots over bubble over brand plate.
function sampleIcon(x, y, withDots) {
  const bubbleShape = insideRoundedRect(x, y, 0.205, 0.225, 0.795, 0.655, 0.115)
    || insideTriangle(x, y, 0.295, 0.60, 0.455, 0.60, 0.305, 0.805);

  if (bubbleShape) {
    if (withDots) {
      for (const dotX of [0.345, 0.5, 0.655]) {
        if (insideCircle(x, y, dotX, 0.44, 0.052)) {
          return [BRAND_BOTTOM[0], BRAND_BOTTOM[1], BRAND_BOTTOM[2], 255];
        }
      }
    }
    return [BUBBLE[0], BUBBLE[1], BUBBLE[2], 255];
  }

  if (insideRoundedRect(x, y, 0.02, 0.02, 0.98, 0.98, 0.225)) {
    const t = (y - 0.02) / 0.96;
    return [
      lerpChannel(BRAND_TOP[0], BRAND_BOTTOM[0], t),
      lerpChannel(BRAND_TOP[1], BRAND_BOTTOM[1], t),
      lerpChannel(BRAND_TOP[2], BRAND_BOTTOM[2], t),
      255,
    ];
  }

  return [0, 0, 0, 0];
}

export function renderIconRgba(size) {
  const withDots = size >= 32;
  const rgba = Buffer.alloc(size * size * 4);
  const step = 1 / (size * SUPERSAMPLE);
  const samples = SUPERSAMPLE * SUPERSAMPLE;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const x = (px * SUPERSAMPLE + sx + 0.5) * step;
          const y = (py * SUPERSAMPLE + sy + 0.5) * step;
          const [sr, sg, sb, sa] = sampleIcon(x, y, withDots);
          const alpha = sa / 255;
          r += sr * alpha;
          g += sg * alpha;
          b += sb * alpha;
          a += sa;
        }
      }

      const coverage = a / samples;
      const offset = (py * size + px) * 4;
      if (coverage <= 0) continue;

      // Un-premultiply so the stored colour stays correct on partially covered edges.
      const weight = a / 255;
      rgba[offset] = Math.round(r / weight);
      rgba[offset + 1] = Math.round(g / weight);
      rgba[offset + 2] = Math.round(b / weight);
      rgba[offset + 3] = Math.round(coverage);
    }
  }

  return rgba;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed), 0);
  return Buffer.concat([length, typed, crc]);
}

export function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let row = 0; row < size; row += 1) {
    raw[row * (stride + 1)] = 0;
    rgba.copy(raw, row * (stride + 1) + 1, row * stride, row * stride + stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function encodeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const image of images) {
    const entry = Buffer.alloc(16);
    // 256 px is stored as 0 in the ICONDIRENTRY width/height bytes.
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 0);
    entry.writeUInt8(image.size >= 256 ? 0 : image.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += image.png.length;
  }

  return Buffer.concat([header, ...entries, ...images.map((image) => image.png)]);
}

export function buildIcoBuffer(sizes = ICON_SIZES) {
  return encodeIco(sizes.map((size) => ({ size, png: encodePng(size, renderIconRgba(size)) })));
}

export function writeAppIcon(outputPath = DEFAULT_OUTPUT) {
  const buffer = buildIcoBuffer();
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, buffer);
  return { path: outputPath, bytes: buffer.length, sizes: ICON_SIZES };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outputIndex = process.argv.indexOf('--out');
  const outputPath = outputIndex >= 0 && process.argv[outputIndex + 1]
    ? resolve(process.cwd(), process.argv[outputIndex + 1])
    : DEFAULT_OUTPUT;
  const result = writeAppIcon(outputPath);
  console.log(`Icon written: ${result.path} (${result.bytes} bytes, sizes ${result.sizes.join('/')})`);
}

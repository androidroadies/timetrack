import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ASSETS_DIR = path.resolve(process.cwd(), 'assets');

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function setPixel(rgba, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const idx = (y * size + x) * 4;
  const srcA = a / 255;
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function drawAppIconRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const pad = size * 0.08;
  const radius = size * 0.22;
  const minX = pad;
  const maxX = size - pad;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Rounded square distance
      const dx = Math.max(minX + radius - x, 0, x - (maxX - radius));
      const dy = Math.max(minX + radius - y, 0, y - (maxX - radius));
      const dist = Math.hypot(dx, dy);
      if (dist <= radius + 1) {
        const edgeAlpha = dist <= radius - 0.5 ? 255 : Math.max(0, Math.min(255, Math.round((radius + 0.5 - dist) * 255)));
        const t = (x + y) / (2 * size);
        // Indigo-slate to vibrant sky-blue gradient
        const bgR = Math.round(15 + t * 22);
        const bgG = Math.round(23 + t * 88);
        const bgB = Math.round(42 + t * 185);
        setPixel(rgba, size, x, y, bgR, bgG, bgB, edgeAlpha);
      }

      // Outer lens ring
      const rDist = Math.hypot(x - cx, y - cy);
      const outerR = size * 0.27;
      const innerR = size * 0.19;
      if (rDist <= outerR + 1 && rDist >= innerR - 1) {
        const ringAlpha =
          Math.min(1, Math.max(0, outerR + 0.5 - rDist)) *
          Math.min(1, Math.max(0, rDist - (innerR - 0.5)));
        setPixel(rgba, size, x, y, 226, 242, 255, Math.round(ringAlpha * 245));
      }

      // Inner cyan pulse dot
      const dotR = size * 0.095;
      if (rDist <= dotR + 1) {
        const dotAlpha = Math.min(1, Math.max(0, dotR + 0.5 - rDist));
        setPixel(rgba, size, x, y, 56, 189, 248, Math.round(dotAlpha * 255));
      }

      // Status indicator dot at top-right inside icon
      const sx = size * 0.72;
      const sy = size * 0.28;
      const sDist = Math.hypot(x - sx, y - sy);
      const sR = size * 0.065;
      if (sDist <= sR + 1) {
        const sAlpha = Math.min(1, Math.max(0, sR + 0.5 - sDist));
        setPixel(rgba, size, x, y, 16, 185, 129, Math.round(sAlpha * 255));
      }
    }
  }
  return rgba;
}

function drawTrayIconRgba(size, accentRgb) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.44;
  const innerR = size * 0.27;
  const coreR = size * 0.17;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= outerR + 1 && dist >= innerR - 1) {
        const a = Math.min(1, Math.max(0, outerR + 0.5 - dist)) * Math.min(1, Math.max(0, dist - (innerR - 0.5)));
        setPixel(rgba, size, x, y, 241, 245, 249, Math.round(a * 255));
      }
      if (dist <= coreR + 1) {
        const a = Math.min(1, Math.max(0, coreR + 0.5 - dist));
        setPixel(rgba, size, x, y, accentRgb[0], accentRgb[1], accentRgb[2], Math.round(a * 255));
      }
    }
  }
  return rgba;
}

function rgbaToBmpDibEntry(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0); // biSize
  header.writeInt32LE(size, 4); // biWidth
  header.writeInt32LE(size * 2, 8); // biHeight (color + AND mask)
  header.writeUInt16LE(1, 12); // biPlanes
  header.writeUInt16LE(32, 14); // biBitCount
  header.writeUInt32LE(0, 16); // BI_RGB

  const xorBytes = Buffer.alloc(size * size * 4);
  // Bottom-up BGRA
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const s = (srcY * size + x) * 4;
      const d = (y * size + x) * 4;
      xorBytes[d] = rgba[s + 2];
      xorBytes[d + 1] = rgba[s + 1];
      xorBytes[d + 2] = rgba[s];
      xorBytes[d + 3] = rgba[s + 3];
    }
  }

  const andRowBytes = Math.ceil(size / 32) * 4;
  const andMask = Buffer.alloc(andRowBytes * size);
  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x++) {
      const alpha = rgba[(srcY * size + x) * 4 + 3];
      if (alpha === 0) {
        const byteIdx = y * andRowBytes + (x >> 3);
        andMask[byteIdx] |= 0x80 >> (x & 7);
      }
    }
  }

  return Buffer.concat([header, xorBytes, andMask]);
}

function encodeIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const entry of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
    dir.writeUInt32LE(entry.data.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += entry.data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)]);
}

fs.mkdirSync(ASSETS_DIR, { recursive: true });

const icon512 = encodePng(512, 512, drawAppIconRgba(512));
fs.writeFileSync(path.join(ASSETS_DIR, 'icon.png'), icon512);

const ico256Png = encodePng(256, 256, drawAppIconRgba(256));
const icoBuffer = encodeIco([
  { size: 16, data: rgbaToBmpDibEntry(16, drawAppIconRgba(16)) },
  { size: 32, data: rgbaToBmpDibEntry(32, drawAppIconRgba(32)) },
  { size: 48, data: rgbaToBmpDibEntry(48, drawAppIconRgba(48)) },
  { size: 256, data: ico256Png },
]);
fs.writeFileSync(path.join(ASSETS_DIR, 'icon.ico'), icoBuffer);

const trayStates = {
  'tray-idle.png': [148, 163, 184],
  'tray-monitoring.png': [16, 185, 129],
  'tray-paused.png': [245, 158, 11],
  'tray-offline.png': [239, 68, 68],
};

for (const [filename, color] of Object.entries(trayStates)) {
  const png = encodePng(32, 32, drawTrayIconRgba(32, color));
  fs.writeFileSync(path.join(ASSETS_DIR, filename), png);
}

console.log('Generated app and tray icons in assets/');

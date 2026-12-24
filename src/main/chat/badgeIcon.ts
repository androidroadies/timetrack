import { deflateSync } from 'node:zlib';

const GLYPHS: Record<string, string[]> = {
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
};

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    const byte = buf[i] ?? 0;
    const entry = CRC_TABLE[(c ^ byte) & 0xff] ?? 0;
    c = entry ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function drawGlyph(
  rgba: Buffer,
  size: number,
  glyph: string[],
  offsetX: number,
  offsetY: number,
): void {
  for (let gy = 0; gy < glyph.length; gy++) {
    const row = glyph[gy];
    if (!row) continue;
    for (let gx = 0; gx < row.length; gx++) {
      if (row[gx] !== '1') continue;
      const px = offsetX + gx;
      const py = offsetY + gy;
      if (px < 0 || px >= size || py < 0 || py >= size) continue;
      const idx = (py * size + px) * 4;
      rgba[idx] = 255;
      rgba[idx + 1] = 255;
      rgba[idx + 2] = 255;
      rgba[idx + 3] = 255;
    }
  }
}

/**
 * Generates a 16x16 RGBA PNG unread-count overlay badge suitable for Electron Windows
 * `BrowserWindow.setOverlayIcon(nativeImage.createFromBuffer(png), description)`.
 */
export function createUnreadBadgePng(count: number): Buffer {
  const safeCount = Math.max(1, Math.floor(count));
  const size = 16;
  const rgba = Buffer.alloc(size * size * 4, 0);
  const center = (size - 1) / 2;
  const radius = 7.4;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - center;
      const dy = y - center;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      const idx = (y * size + x) * 4;
      const alpha = dist > radius - 1 ? Math.max(0, Math.min(255, Math.round((radius - dist) * 255))) : 255;
      // Vibrant red (#ef4444) circle for clear taskbar contrast on dark and light taskbars
      rgba[idx] = 239;
      rgba[idx + 1] = 68;
      rgba[idx + 2] = 68;
      rgba[idx + 3] = alpha;
    }
  }

  const label = safeCount > 9 ? '9+' : String(safeCount);
  if (label.length === 1) {
    const glyph = GLYPHS[label];
    if (glyph) drawGlyph(rgba, size, glyph, 6, 5);
  } else {
    const firstChar = label[0];
    const secondChar = label[1];
    const first = firstChar ? GLYPHS[firstChar] : undefined;
    const second = secondChar ? GLYPHS[secondChar] : undefined;
    if (first) drawGlyph(rgba, size, first, 4, 5);
    if (second) drawGlyph(rgba, size, second, 8, 5);
  }

  // Encode raw PNG scanlines (filter type 0 per row)
  const stride = size * 4;
  const raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

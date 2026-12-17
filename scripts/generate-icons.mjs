import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const assetsDir = path.resolve('assets');
const logo = fs.readFileSync(path.resolve('src/Group.svg'), 'utf8')
  .replace('<svg width="450" height="778"', '<svg x="164" y="16" width="450" height="746"');

function renderLogo(size, statusColor) {
  const badge = statusColor
    ? `<circle cx="568" cy="642" r="105" fill="#18212b"/><circle cx="568" cy="642" r="72" fill="rgb(${statusColor.join(',')})"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 778 778">${logo}${badge}</svg>`;
  return new Resvg(svg).render();
}

function bitmapEntry(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(size * size * 4);
  const maskStride = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskStride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - 1 - y) * size + x) * 4;
      const dst = (y * size + x) * 4;
      pixels[dst] = rgba[src + 2];
      pixels[dst + 1] = rgba[src + 1];
      pixels[dst + 2] = rgba[src];
      pixels[dst + 3] = rgba[src + 3];
      if (!rgba[src + 3]) mask[y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([header, pixels, mask]);
}

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = 6 + entries.length * 16;
  const directory = entries.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry[0] = entry[1] = size >= 256 ? 0 : size;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...directory, ...entries.map(({ data }) => data)]);
}

fs.mkdirSync(assetsDir, { recursive: true });
fs.writeFileSync(path.join(assetsDir, 'icon.png'), renderLogo(512).asPng());
const entries = [16, 32, 48].map(size => ({ size, data: bitmapEntry(size, renderLogo(size).pixels) }));
entries.push({ size: 256, data: renderLogo(256).asPng() });
fs.writeFileSync(path.join(assetsDir, 'icon.ico'), encodeIco(entries));

const trayStates = {
  'tray-idle.png': [148, 163, 184],
  'tray-monitoring.png': [16, 185, 129],
  'tray-paused.png': [245, 158, 11],
  'tray-offline.png': [239, 68, 68],
};
for (const [filename, color] of Object.entries(trayStates)) {
  fs.writeFileSync(path.join(assetsDir, filename), renderLogo(32, color).asPng());
}
console.log('Generated app and tray icons in assets/');

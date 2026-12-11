// Minimal PNG decoder using only Node's built-in zlib.
// The container runs with no network, so I avoided npm dependencies.
// Supports bit depth 8 and 16, color types gray, RGB, palette, gray+alpha, RGBA.
// Returns { width, height, rgb } where rgb is a Uint8Array of width*height*3.

import {inflateSync} from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4};

export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');

  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null;
  const idat = [];

  // Walk the chunks: [length][type][data][crc]
  let pos = 8;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  if (interlace !== 0) throw new Error('interlaced PNGs are not supported');
  if (bitDepth !== 8 && bitDepth !== 16) throw new Error(`bit depth ${bitDepth} not supported`);

  const channels = CHANNELS[colorType];
  const bytesPerSample = bitDepth / 8;
  const bpp = channels * bytesPerSample; // bytes per pixel
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));

  // Undo the per-row filters (PNG spec section 9).
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    const prev = dst - stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[src + x];
      const a = x >= bpp ? pixels[dst + x - bpp] : 0;
      const b = y > 0 ? pixels[prev + x] : 0;
      const c = x >= bpp && y > 0 ? pixels[prev + x - bpp] : 0;
      let val;
      switch (filter) {
        case 0: val = cur; break;
        case 1: val = cur + a; break;
        case 2: val = cur + b; break;
        case 3: val = cur + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          val = cur + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`bad filter ${filter}`);
      }
      pixels[dst + x] = val & 0xff;
    }
  }

  // Convert everything to 8-bit RGB (alpha is ignored).
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const s = (k) => pixels[i * bpp + k * bytesPerSample]; // high byte of sample k
    let r, g, b;
    if (colorType === 0 || colorType === 4) {
      r = g = b = s(0);
    } else if (colorType === 3) {
      const idx = pixels[i * bpp];
      r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
    } else {
      r = s(0); g = s(1); b = s(2);
    }
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b;
  }
  return {width, height, rgb};
}

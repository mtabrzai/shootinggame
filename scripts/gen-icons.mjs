// Generates launcher icons (mipmap-*) and the TV banner (320x180) as PNGs. No dependencies.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'android', 'app', 'src');

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out;
}
function png(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function lerp(a, b, t) { return a + (b - a) * t; }
function sky(u, v) { // u,v in 0..1 ; returns [r,g,b]
  const stops = [[7, 3, 24], [27, 16, 80], [59, 26, 110], [91, 42, 142]];
  const t = v * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(t));
  const f = t - i;
  return [lerp(stops[i][0], stops[i + 1][0], f), lerp(stops[i][1], stops[i + 1][1], f), lerp(stops[i][2], stops[i + 1][2], f)];
}

function drawBalloon(px, cx, cy, r, color, highlight) {
  const d = r * 2;
  for (let y = 0; y < d; y++) {
    for (let x = 0; x < d; x++) {
      const nx = (x - r) / r, ny = (y - r) / (r * 1.12);
      const q = nx * nx + ny * ny;
      if (q <= 1) {
        const i = ((cy - r + y) * px.w + (cx - r + x)) * 4;
        const light = Math.max(0, 1 - q) * 0.9;
        px.d[i] = Math.min(255, color[0] * (1 - light * 0.4) + highlight[0] * light * 0.7);
        px.d[i + 1] = Math.min(255, color[1] * (1 - light * 0.4) + highlight[1] * light * 0.7);
        px.d[i + 2] = Math.min(255, color[2] * (1 - light * 0.4) + highlight[2] * light * 0.7);
        px.d[i + 3] = 255;
      }
    }
  }
  // knot
  for (let y = 0; y < r * 0.35; y++) for (let x = 0; x < r * 0.5; x++) {
    const nx = (x - r * 0.25) / (r * 0.25), ny = (y - r * 0.17) / (r * 0.17);
    if (nx * nx + ny * ny <= 1) {
      const i = ((cy + r * 1.12 + y) * px.w + (cx - r * 0.25 + x)) * 4;
      if (i >= 0 && i < px.d.length - 3) { px.d[i] = color[0] * 0.7; px.d[i + 1] = color[1] * 0.7; px.d[i + 2] = color[2] * 0.7; px.d[i + 3] = 255; }
    }
  }
  // string
  for (let t = 0; t < r * 1.4; t += 0.5) {
    const sx = Math.round(cx + Math.sin(t * 0.35) * r * 0.12);
    const sy = Math.round(cy + r * 1.3 + t);
    const i = (sy * px.w + sx) * 4;
    if (i >= 0 && i < px.d.length - 3) { px.d[i] = 220; px.d[i + 1] = 220; px.d[i + 2] = 240; px.d[i + 3] = 200; }
  }
}

function makeCanvas(w, h) {
  const d = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const [r, g, b] = sky(x / w, y / h);
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  return { w, h, d };
}

function star(px, x, y, r, a) {
  const i = (Math.round(y) * px.w + Math.round(x)) * 4;
  if (i >= 0 && i < px.d.length - 3) { px.d[i] = 255; px.d[i + 1] = 255; px.d[i + 2] = 255; px.d[i + 3] = a; }
}

function genIcon(size) {
  const px = makeCanvas(size, size);
  for (let s = 0; s < size / 6; s++) star(px, Math.random() * size, Math.random() * size * 0.7, 1, 120 + Math.random() * 120);
  drawBalloon(px, size * 0.5, size * 0.42, size * 0.26, [255, 109, 225], [255, 230, 250]);
  return png(size, size, px.d);
}

function genBanner() {
  const w = 320, h = 180;
  const px = makeCanvas(w, h);
  for (let s = 0; s < 40; s++) star(px, Math.random() * w, Math.random() * h * 0.8, 1, 100 + Math.random() * 130);
  drawBalloon(px, 60, 70, 34, [255, 109, 225], [255, 230, 250]);
  drawBalloon(px, 255, 85, 26, [77, 216, 255], [220, 245, 255]);
  drawBalloon(px, 160, 50, 18, [255, 225, 77], [255, 250, 210]);
  return png(w, h, px.d);
}

const sizes = { 'mipmap-mdpi': 48, 'mipmap-hdpi': 72, 'mipmap-xhdpi': 96, 'mipmap-xxhdpi': 144, 'mipmap-xxxhdpi': 192 };
for (const [dir, size] of Object.entries(sizes)) {
  const p = path.join(root, 'main', 'res', dir);
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, 'ic_launcher.png'), genIcon(size));
  console.log('wrote', p, size);
}
const tvRes = path.join(root, 'tv', 'res', 'drawable');
fs.mkdirSync(tvRes, { recursive: true });
fs.writeFileSync(path.join(tvRes, 'banner.png'), genBanner());
console.log('wrote', tvRes, '320x180');

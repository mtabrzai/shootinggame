// Paints the launcher icons and the Fire TV banner with the game's own artwork (public/js/art.js),
// so they always match what is on screen. Run: npm run icons   (needs Chrome)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome } from '../test/chrome.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const res = path.join(root, 'android', 'app', 'src');
const read = (f) => fs.readFileSync(path.join(root, 'public', f));

const browser = await launchChrome();
const page = await browser.newPage();
await page.setContent('<!DOCTYPE html><body></body>');
for (const f of ['js/proto.js', 'js/art.js']) await page.evaluate(read(f).toString());
await page.evaluate(async (font) => {
  const f = new FontFace('Lilita One', `url(data:font/woff2;base64,${font})`);
  document.fonts.add(await f.load());
}, read('fonts/lilita-one.woff2').toString('base64'));

await page.evaluate(() => {
  const A = window.BBArt;
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const png = (c) => c.toDataURL('image/png').split(',')[1];

  /** Night sky for the icons, in a 108x108 field. */
  function back(g) {
    const l = g.createLinearGradient(0, 0, 0, 108);
    l.addColorStop(0, '#120840'); l.addColorStop(0.6, '#4a1f96'); l.addColorStop(1, '#c0489a');
    g.fillStyle = l; g.fillRect(0, 0, 108, 108);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    [[18, 22, .9], [88, 18, 1.1], [30, 78, .7], [92, 62, .8], [12, 55, .7], [70, 10, .6], [50, 96, .6], [96, 88, .8], [40, 12, .7]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); });
  }
  /** Balloon in the cross-hairs; everything important is inside the 66-unit safe zone. */
  function front(g) {
    g.save();
    g.translate(54, 51);
    g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, 23); g.bezierCurveTo(3, 28, -4, 31, 0, 36); g.stroke();
    A.paintBalloon(g, 19, 7);
    g.restore();
    g.strokeStyle = '#ffe14d'; g.lineWidth = 3.4; g.lineCap = 'round';
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(54, 52, 28.5, i * Math.PI / 2 + 0.3, (i + 1) * Math.PI / 2 - 0.3); g.stroke(); }
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, c = Math.cos(a), s = Math.sin(a); g.beginPath(); g.moveTo(54 + c * 24, 52 + s * 24); g.lineTo(54 + c * 32, 52 + s * 32); g.stroke(); }
  }
  window.icon = (size, part) => {
    const c = canvas(size, size), g = c.getContext('2d');
    if (part) { g.scale(size / 108, size / 108); (part === 'back' ? back : front)(g); return png(c); }
    // old launchers (before Android 8) show the picture as it is: rounded square, less margin
    g.beginPath(); g.roundRect(size * 0.04, size * 0.04, size * 0.92, size * 0.92, size * 0.2); g.clip();
    g.scale(size / 78, size / 78); g.translate(-15, -14); back(g); front(g);
    return png(c);
  };
  window.banner = (k) => {
    const c = canvas(320 * k, 180 * k), g = c.getContext('2d');
    g.scale(k, k);
    const S = A.build(k / 3, 1920, 1080);
    g.drawImage(S.sky.img, -30, -26, 384, 216);
    const at = (x, y, rot, fn) => { g.save(); g.translate(x, y); g.rotate(rot); fn(); g.restore(); };
    at(40, 52, -0.12, () => A.paintBalloon(g, 25, 4));
    at(283, 48, 0.14, () => A.paintBalloon(g, 22, 0));
    at(24, 118, -0.05, () => A.paintGold(g, 15));
    at(299, 113, 0.1, () => A.paintBomb(g, 14));
    const line = (text, y, size, shift) => {
      g.font = `${size}px "Lilita One"`; g.textAlign = 'left'; g.lineJoin = 'round';
      const w = [...text].map((ch) => g.measureText(ch).width + 1.5), total = w.reduce((a, b) => a + b);
      let x = 160 - total / 2;
      [...text].forEach((ch, i) => {
        g.fillStyle = '#1a0a48'; g.strokeStyle = '#1a0a48'; g.lineWidth = 5; g.strokeText(ch, x, y + 2.5); g.fillText(ch, x, y + 3);
        g.fillStyle = A.COLORS[(i * 3 + shift) % 8][1]; g.fillText(ch, x, y);
        x += w[i];
      });
    };
    line('BALLOON', 84, 49, 4);
    line('BLITZ', 143, 62, 1);
    return png(c);
  };
});

const write = async (file, data) => {
  const f = file.startsWith('public/') ? path.join(root, file) : path.join(res, file);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.from(await data, 'base64'));
  console.log('wrote', path.relative(root, f));
};
for (const [d, s] of Object.entries({ mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 })) await write(`main/res/mipmap-${d}/ic_launcher.png`, page.evaluate((n) => window.icon(n), s));
for (const p of ['back', 'front']) await write(`main/res/drawable-xxxhdpi/ic_${p}.png`, page.evaluate((x) => window.icon(432, x), p));
await write('public/img/icon.png', page.evaluate(() => window.icon(128))); // browser tab, home screen shortcut
await write('tv/res/drawable-xhdpi/banner.png', page.evaluate(() => window.banner(1)));
await write('tv/res/drawable-xxxhdpi/banner.png', page.evaluate(() => window.banner(2)));
await browser.close();

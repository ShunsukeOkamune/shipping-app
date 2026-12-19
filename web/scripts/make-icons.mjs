// アプリのアイコン（PNG）を作る。外部の画像ツールを使わずに描く仮のアイコン。
// 正式なロゴができたら public/icons/ の画像を差し替えればよい。
// 使い方: npm run icons -w web
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const GREEN = [46, 125, 50];
const WHITE = [255, 255, 255];

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x / size, y / size);
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // ビット深度
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// 緑の背景に、白い箱の枠とチェックマーク。scale で中央に寄せる（maskable 用の余白）
function draw(scale) {
  return (u, v) => {
    const x = (u - 0.5) / scale + 0.5;
    const y = (v - 0.5) / scale + 0.5;
    const inBox = x > 0.2 && x < 0.8 && y > 0.2 && y < 0.8;
    const inInner = x > 0.27 && x < 0.73 && y > 0.27 && y < 0.73;
    const check =
      distToSeg(x, y, 0.34, 0.5, 0.46, 0.62) < 0.045 || distToSeg(x, y, 0.46, 0.62, 0.68, 0.38) < 0.045;
    return (inBox && !inInner) || check ? WHITE : GREEN;
  };
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', png(192, draw(1)));
writeFileSync('public/icons/icon-512.png', png(512, draw(1)));
writeFileSync('public/icons/apple-touch-icon.png', png(180, draw(1)));
writeFileSync('public/icons/icon-maskable-512.png', png(512, draw(0.75)));
console.log('public/icons/ にアイコンを出力しました');

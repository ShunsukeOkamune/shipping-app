// PDFの表示に使う文字の対応表と標準フォント（pdfjs-dist に入っている）を、画面と一緒に公開できる場所へ写す。
// npm run dev / build のたびに動く。写した先（web/public/pdfjs）はリポジトリに入れない。
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const from = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const to = join(dirname(fileURLToPath(import.meta.url)), '../public/pdfjs');
rmSync(to, { recursive: true, force: true });
for (const d of ['cmaps', 'standard_fonts']) cpSync(join(from, d), join(to, d), { recursive: true });

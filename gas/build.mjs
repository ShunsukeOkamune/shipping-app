// GAS 用のビルド。src/main.ts を1つの Code.js にまとめ、dist/ に出力する。
// GAS はモジュールを読めないため、main.ts が公開する関数を
// トップレベルの function として書き出す（GASのエディタや実行メニューから見えるようにするため）。
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

// main.ts の `export const GLOBALS = [...]` と一致させる
const src = readFileSync('src/main.ts', 'utf8');
const m = src.match(/export const GLOBALS = \[([^\]]*)\]/);
if (!m) throw new Error('src/main.ts に GLOBALS が見つかりません');
const names = [...m[1].matchAll(/'([A-Za-z_][A-Za-z0-9_]*)'/g)].map((x) => x[1]);

mkdirSync('dist', { recursive: true });

const result = await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  format: 'iife',
  globalName: '__app',
  target: 'es2019',
  write: false,
  charset: 'utf8',
  legalComments: 'none',
});

const stubs = names
  .map((n) => `function ${n}() { return __app.${n}.apply(this, arguments); }`)
  .join('\n');

writeFileSync(
  'dist/Code.js',
  `// このファイルは自動生成です。編集は gas/src で行ってください。\n${result.outputFiles[0].text}\n${stubs}\n`,
);
copyFileSync('appsscript.json', 'dist/appsscript.json');
console.log(`dist/Code.js を出力しました（公開関数: ${names.join(', ')}）`);

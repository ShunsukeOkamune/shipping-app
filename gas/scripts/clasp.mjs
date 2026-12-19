// 開発用・本番用の切り替え付きで clasp を実行する。
// 使い方: node scripts/clasp.mjs dev push --force
//   gas/.clasp.dev.json または gas/.clasp.prod.json を .clasp.json にコピーしてから clasp を呼ぶ。
import { copyFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const [env, ...args] = process.argv.slice(2);
if (env !== 'dev' && env !== 'prod') {
  console.error('最初の引数は dev か prod にしてください');
  process.exit(1);
}
const conf = `.clasp.${env}.json`;
if (!existsSync(conf)) {
  console.error(`${conf} がありません。.clasp.example.json を参考に作ってください（docs/setup.md 参照）`);
  process.exit(1);
}
copyFileSync(conf, '.clasp.json');
console.log(`接続先: ${env === 'dev' ? '開発用' : '本番用'}`);
const r = spawnSync('npx', ['clasp', ...args], { stdio: 'inherit', shell: true });
process.exit(r.status ?? 1);

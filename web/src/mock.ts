// 手元で画面を試すための仮のAPI（VITE_API_URL=mock のときだけ読み込まれる。本番には入らない）。
// 本物の GAS と同じ処理（gas/src/router.ts）を、ブラウザの中のデータで動かす。
// データはこのブラウザの localStorage に保存される。
import type { Crypto, Db, SelfCalendars, Table } from '../../gas/src/core/deps';
import type { Staff, Task, TaskItem } from '../../gas/src/core/types';
import type { DocFile, DocStore } from '../../gas/src/core/docs';
import { hashPin } from '../../gas/src/core/pin';
import { jstDate } from '../../gas/src/core/workflow';
import { handle, type Platform } from '../../gas/src/router';
import { INITIAL_DEPARTMENTS, INITIAL_SHIPPING_METHODS } from '../../gas/src/schema';

const KEY = 'shipping.mock.v4';
const PEPPER = 'mock-pepper';
/** 通知の案内の見た目を試すための仮の設定（実際には登録できない） */
const MOCK_PUSH = { firebase: { apiKey: 'mock', projectId: 'mock', messagingSenderId: '0', appId: 'mock' }, vapidKey: 'mock' };

class MemTable<T extends object> implements Table<T> {
  constructor(
    public rows: T[],
    private key: keyof T,
  ) {}
  all() {
    return this.rows.slice();
  }
  find(pred: (r: T) => boolean) {
    return this.rows.find(pred);
  }
  insert(row: T) {
    this.rows.push({ ...row });
  }
  insertMany(rows: T[]) {
    rows.forEach((r) => this.insert(r));
  }
  update(keyValue: string, patch: Partial<T>) {
    const i = this.rows.findIndex((r) => String(r[this.key]) === keyValue);
    if (i < 0) return false;
    this.rows[i] = { ...this.rows[i], ...patch };
    return true;
  }
  remove(pred: (r: T) => boolean) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !pred(r));
    return before - this.rows.length;
  }
}

// 試験用なので暗号の強さは要らない。同じ入力から同じ16進文字列が出ればよい
function weakHash(s: string): string {
  let out = '';
  for (let round = 0; round < 8; round++) {
    let h = 0x811c9dc5 ^ round;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += h.toString(16).padStart(8, '0');
  }
  return out;
}

const mockCrypto: Crypto = {
  hmacHex: (m, k) => weakHash(`${k}|${m}`),
  sha256Hex: (m) => weakHash(m),
  randomHex: (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join(''),
  randomInt: (max) => crypto.getRandomValues(new Uint32Array(1))[0] % max,
};

const KEYS: Record<keyof Db, string> = {
  staff: 'id',
  sessions: 'tokenHash',
  departments: 'id',
  shippingMethods: 'id',
  auditLog: 'at',
  tasks: 'id',
  taskItems: 'id',
  devices: 'id',
  voiceWords: 'id',
  notices: 'id',
  pushTokens: 'fcmToken',
  feedback: 'id',
};

type Store = Record<keyof Db, object[]>;

function staffRow(id: string, name: string, departments: string[], role: Staff['role'], pin: string): Staff {
  const now = new Date().toISOString();
  return {
    id,
    name,
    departments,
    role,
    pinHash: hashPin(mockCrypto, pin, id, PEPPER),
    pinSalt: id,
    active: true,
    failedCount: 0,
    lockedUntil: '',
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

/** 最初に入れておく試験用データ（今日の日付に合わせて作る） */
function seed(): Store {
  const now = new Date();
  const day = (n: number) => jstDate(new Date(now.getTime() + n * 86_400_000));
  const iso = now.toISOString();
  const task = (t: Partial<Task> & Pick<Task, 'id' | 'type' | 'status' | 'department' | 'shipDate'>): Task => ({
    title: '',
    startDate: '',
    deliveryDate: '',
    orderDate: '',
    customerName: '',
    shipToName: '',
    shippingMethod: '',
    deliveryTime: '',
    sortKey: 0,
    assignees: [],
    channel: '',
    sourceLink: '',
    fieldNote: '',
    freeeOrderId: '',
    freeeDeliveryId: '',
    freeeSyncStatus: '',
    calendarEventId: '',
    createdBy: 'S001',
    createdAt: iso,
    completedBy: '',
    completedAt: '',
    updatedAt: iso,
    version: 1,
    ...t,
  });
  const item = (taskId: string, n: number, itemName: string, packSize: number, unit: string, quantity: number, packageCount = 0): TaskItem => ({
    id: `${taskId}-${n}`,
    taskId,
    itemName,
    packSize,
    unit,
    quantity,
    packageCount,
    spare: 0,
    freeeOrderLineId: '',
  });
  return {
    staff: [
      staffRow('S001', '岡宗（試験用）', ['kaju', 'sanrin', 'ryokka'], 'admin', '1234'),
      staffRow('S002', '果樹 太郎（試験用）', ['kaju'], 'staff', '1111'),
      staffRow('S003', '山林 花子（試験用）', ['sanrin', 'ryokka'], 'lead', '2222'),
    ],
    sessions: [],
    departments: INITIAL_DEPARTMENTS.map((d) => ({ ...d })),
    shippingMethods: INITIAL_SHIPPING_METHODS.map((m) => ({ ...m })),
    auditLog: [],
    tasks: [
      task({ id: 'T00001', type: 'order', status: 'doing', department: 'kaju', shipDate: day(-1), customerName: '高知青果', shipToName: '高知青果 本店', shippingMethod: 'yamato', assignees: ['S002'], channel: 'fax', fieldNote: '箱は2L' }),
      task({ id: 'T00002', type: 'order', status: 'todo', department: 'kaju', shipDate: day(0), customerName: '山田商店', shipToName: '山田商店 安芸店', shippingMethod: 'yamato', deliveryDate: day(1), deliveryTime: '14-16', assignees: ['S002'], channel: 'phone' }),
      task({ id: 'T00003', type: 'order', status: 'done', department: 'kaju', shipDate: day(0), customerName: 'みどり直売所', shippingMethod: 'pickup', deliveryDate: day(0), deliveryTime: '15:00', fieldNote: '裏口で受け渡し' }),
      task({ id: 'T00008', type: 'own', status: 'todo', department: 'kaju', shipDate: day(0), title: '店舗客注 田中様', shipToName: '田中 一郎', shippingMethod: 'yamato_direct', assignees: ['S002'], createdAt: new Date(now.getTime() + 1000).toISOString() }),
      task({ id: 'T00009', type: 'order', status: 'draft', department: 'kaju', shipDate: '', customerName: '道の駅やす', orderDate: day(-1), fieldNote: '数量は電話で確認中' }),
      task({ id: 'T00004', type: 'own', status: 'todo', department: 'ryokka', shipDate: day(0), title: 'サンプル送付', shipToName: '△△造園', shippingMethod: 'sagawa', assignees: ['S003'] }),
      task({ id: 'T00005', type: 'work', status: 'todo', department: 'sanrin', shipDate: day(0), title: '苗木の植え付け準備', assignees: ['S003'] }),
      task({ id: 'T00006', type: 'order', status: 'todo', department: 'sanrin', shipDate: day(3), customerName: '森林組合', shippingMethod: 'sagawa', assignees: ['S003'] }),
      task({ id: 'T00007', type: 'order', status: 'shipped', department: 'kaju', shipDate: day(-2), customerName: '道の駅', shippingMethod: 'yamato', completedBy: 'S002', completedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString() }),
    ],
    taskItems: [
      item('T00001', 1, 'ゆず', 10, 'kg', 2, 2),
      item('T00002', 1, 'ミカン', 5, 'kg', 10, 5),
      item('T00002', 2, 'ゆず果汁', 0.5, 'L', 6),
      item('T00003', 1, '文旦', 10, 'kg', 5, 5),
      item('T00004', 1, 'ヤマモモ苗', 0, '本', 3, 1),
      item('T00006', 1, 'ヒノキ苗', 0, '本', 200, 4),
      item('T00007', 1, 'ゆず', 10, 'kg', 3, 3),
      item('T00008', 1, '文旦', 5, 'kg', 1, 1),
      item('T00008', 2, 'ゆず', 3, 'kg', 1, 1),
    ],
    devices: [],
    voiceWords: [],
    notices: [],
    pushTokens: [],
    feedback: [],
  };
}

/** 日本語の入った試験用のPDF（A4縦2ページ＋横1ページ。フォントは埋め込まない） */
function mockPdf(title: string): string {
  const hex = (s: string) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const sizes = [[595, 842], [595, 842], [842, 595]];
  const objs = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count 3/Kids[${sizes.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}]>>`,
    '<</Type/Font/Subtype/Type0/BaseFont/HeiseiKakuGo-W5/Encoding/UniJIS-UTF16-H/DescendantFonts[4 0 R]>>',
    '<</Type/Font/Subtype/CIDFontType0/BaseFont/HeiseiKakuGo-W5/CIDSystemInfo<</Registry(Adobe)/Ordering(Japan1)/Supplement 2>>/FontDescriptor 5 0 R/DW 1000>>',
    '<</Type/FontDescriptor/FontName/HeiseiKakuGo-W5/Flags 4/FontBBox[0 -200 1000 900]/ItalicAngle 0/Ascent 800/Descent -200/CapHeight 700/StemV 80>>',
    ...sizes.flatMap(([w, hh], i) => {
      const s = `0.9 0.96 0.9 rg 30 30 ${w - 60} ${hh - 60} re f 0 g BT /F1 34 Tf 60 ${hh - 110} Td <${hex(`${title} ${i + 1}ページ`)}> Tj 0 -60 Td /F1 20 Tf <${hex('みかん 5kg 袋詰め 企画一覧')}> Tj ET`;
      return [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${hh}]/Resources<</Font<</F1 3 0 R>>>>/Contents ${7 + i * 2} 0 R>>`, `<</Length ${s.length}>>\nstream\n${s}\nendstream`];
    }),
  ];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const p = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return p;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return btoa(out);
}

const doc = (id: string, name: string, folder: string, kind: DocFile['kind'] = 'pdf'): DocFile => ({ id, name, folder, kind, size: 1000, updatedAt: '2026-12-20T03:00:00.000Z' });
const mockDocs: DocStore = {
  list: () => [
    doc('d1', '温州みかん 5kg箱.pdf', '商品チラシ'),
    doc('d2', 'ゆず果汁.pdf', '商品チラシ'),
    doc('d3', '売場の写真.png', '商品チラシ', 'image'),
    doc('d4', '袋詰めみかん 企画一覧（2027年1月）', '企画一覧表'),
    doc('d5', '卸価格表.pdf', 'スマホだけ'),
    doc('d6', '古い企画表.xlsx', '企画一覧表', 'other'),
    doc('d7', '壊れたファイル.pdf', ''),
  ],
  read(f) {
    if (f.id === 'd7') return { mime: 'application/pdf', base64: btoa('broken') };
    if (f.kind !== 'image') return { mime: 'application/pdf', base64: mockPdf(f.name.replace(/\.pdf$/, '')) };
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 800;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f5a623';
    g.fillRect(0, 0, 1200, 800);
    g.fillStyle = '#fff';
    g.fillRect(100, 100, 1000, 600);
    return { mime: 'image/png', base64: c.toDataURL('image/png').split(',')[1] };
  },
};

/** 本人用カレンダーの仮のもの（設定画面を試すため。実際には作らない） */
const mockSelfCalendars: SelfCalendars = {
  find: (id) => (localStorage.getItem(`shipping.mock.selfcal.${id}`) ? `mock-${id}@group.calendar.google.com` : ''),
  share: (s) => localStorage.setItem(`shipping.mock.selfcal.${s.id}`, '1'),
  remove: (id) => localStorage.removeItem(`shipping.mock.selfcal.${id}`),
};

function loadStore(): Store {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as Store;
    } catch {
      // 壊れていたら作り直す
    }
  }
  return seed();
}

const platform: Platform = {
  withLock: (fn) => fn(),
  cacheGet: (k) => sessionStorage.getItem(`shipping.mock.req.${k}`),
  cachePut: (k, v) => sessionStorage.setItem(`shipping.mock.req.${k}`, v),
};

export async function mockHandle(body: string): Promise<any> {
  // 遅い通信・失敗を試すとき：localStorage の shipping.mock.delay（ミリ秒）と shipping.mock.fail（失敗させる操作の名前）
  await new Promise((r) => setTimeout(r, Number(localStorage.getItem('shipping.mock.delay')) || 200));
  // shipping.mock.offline を入れると、全部の通信が失敗する
  if (localStorage.getItem('shipping.mock.offline')) throw new Error('mock: 圏外');
  if (localStorage.getItem('shipping.mock.fail') === JSON.parse(body).action) throw new Error('mock: 通信の失敗');
  const store = loadStore();
  const tables = {} as Record<keyof Db, MemTable<object>>;
  for (const k of Object.keys(KEYS) as (keyof Db)[]) {
    tables[k] = new MemTable(store[k] ?? [], KEYS[k] as never);
  }
  const deps = { db: tables as unknown as Db, crypto: mockCrypto, now: () => new Date(), pepper: PEPPER, log: console.warn, outbox: [], push: MOCK_PUSH, docs: mockDocs, selfCalendars: mockSelfCalendars };
  const res = handle(body, deps, platform, console.error);
  const lost = localStorage.getItem('shipping.mock.lost') === JSON.parse(body).action;
  const next = {} as Store;
  for (const k of Object.keys(tables) as (keyof Db)[]) next[k] = tables[k].rows;
  localStorage.setItem(KEY, JSON.stringify(next));
  // shipping.mock.lost（操作の名前）：サーバーには届いたのに、返事だけが届かない
  if (lost) throw new Error('mock: 返事が届かない');
  return res;
}

/** 試験用データを最初の状態に戻す（画面の右下から呼ぶ） */
export function resetMock(): void {
  localStorage.removeItem(KEY);
}

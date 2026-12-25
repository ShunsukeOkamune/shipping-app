// 資料：分類ごとの一覧、現場モニターに出さないもの、資料フォルダの外を読ませないこと。
import { beforeEach, expect, it } from 'vitest';
import { docKind, type DocFile } from '../src/core/docs';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let n = 0;
let read: string[] = [];
const tok: Record<string, string> = {};
const call = (who: string, action: string, payload?: unknown) =>
  handle(JSON.stringify({ action, payload, token: tok[who] ?? '', clientRequestId: `d${++n}` }), env.deps, platform) as any;
const file = (id: string, name: string, folder: string, o: Partial<DocFile> = {}): DocFile => ({ id, name, folder, kind: 'pdf', size: 1000, updatedAt: '2026-12-20T00:00:00.000Z', ...o });
const files = [
  file('a', 'チラシ10.pdf', '商品チラシ'),
  file('b', 'チラシ2.pdf', '商品チラシ'),
  file('c', '価格表.pdf', 'スマホだけ/卸'),
  file('d', '企画一覧.xlsx', '企画一覧表', { kind: 'other' }),
  file('e', '袋詰め', '企画一覧表', { size: 0 }),
  file('f', '案内.png', '', { kind: 'image' }),
  file('g', '大きい.pdf', '商品チラシ', { size: 30 * 1024 * 1024 }),
];

beforeEach(() => {
  env = makeDeps();
  platform = makePlatform();
  read = [];
  env.deps.docs = {
    list: () => files.map((f) => ({ ...f })),
    read: (f) => {
      read.push(f.id);
      return { mime: 'application/pdf', base64: 'AAAA' };
    },
  };
  for (const role of ['admin', 'staff'] as const) {
    const r = createStaff(env.deps, null, { name: role, departments: ['kaju'], role });
    tok[role] = call('', 'auth.login', { staffId: r.staff.id, pin: r.pin }).data.token;
  }
  tok.monitor = call('', 'auth.monitor', { key: call('admin', 'admin.devices.create', { name: '店舗', department: 'kaju' }).data.key }).data.token;
});

it('分類ごとに名前の順で並べる。表示できない形式は、管理者にだけ名前を知らせる', () => {
  const r = call('staff', 'docs.list').data;
  expect(r.ready).toBe(true);
  expect(r.groups.map((g: any) => [g.folder, g.files.map((f: any) => f.id)])).toEqual([
    ['企画一覧表', ['e']],
    ['商品チラシ', ['b', 'a', 'g']],
    ['スマホだけ/卸', ['c']],
    ['', ['f']],
  ]);
  expect(r.skipped).toEqual([]);
  expect(call('admin', 'docs.list').data.skipped).toEqual(['企画一覧.xlsx']);
});

it('現場モニターには「スマホだけ」を出さず、番号を指定しても読ませない', () => {
  expect(call('monitor', 'docs.list').data.groups.map((g: any) => g.folder)).toEqual(['企画一覧表', '商品チラシ', '']);
  expect(call('monitor', 'docs.get', { id: 'c' }).error.code).toBe('NOT_FOUND');
  expect(call('monitor', 'docs.get', { id: 'a' }).data).toMatchObject({ name: 'チラシ10.pdf', mime: 'application/pdf', base64: 'AAAA' });
  expect(call('staff', 'docs.get', { id: 'c' }).ok).toBe(true);
});

it('資料フォルダにないもの・表示できない形式・大きすぎるもの・未ログインは読ませない', () => {
  expect(call('staff', 'docs.get', { id: 'secret' }).error.code).toBe('NOT_FOUND');
  expect(call('staff', 'docs.get', { id: 'd' }).error.code).toBe('NOT_FOUND');
  expect(call('staff', 'docs.get', { id: 'g' }).error.message).toContain('30MB');
  expect(call('', 'docs.list').error.code).toBe('AUTH_REQUIRED');
  expect(call('', 'docs.get', { id: 'a' }).error.code).toBe('AUTH_REQUIRED');
  expect(read).toEqual([]);
});

it('準備がまだなら、空の一覧を返す', () => {
  env.deps.docs = null;
  expect(call('staff', 'docs.list').data).toEqual({ ready: false, groups: [], skipped: [] });
  expect(call('staff', 'docs.get', { id: 'a' }).error.code).toBe('NOT_FOUND');
});

it('ファイルの種類の見分け', () => {
  expect(['application/pdf', 'image/png', 'application/vnd.google-apps.spreadsheet', 'application/vnd.ms-excel', 'image/heic'].map(docKind)).toEqual(['pdf', 'image', 'pdf', 'other', 'other']);
});

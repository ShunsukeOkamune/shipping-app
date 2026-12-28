// 「関係者だけ」の業務タスク：登録した人・担当者・管理者だけに見える（2026-12-23 岡宗さんの指示）。
import { beforeEach, describe, expect, it } from 'vitest';
import { calendarKeys } from '../src/core/calendar';
import { createStaff } from '../src/handlers/admin';
import { handle } from '../src/router';
import { makeDeps, makePlatform } from './helpers';

let env: ReturnType<typeof makeDeps>;
let platform: ReturnType<typeof makePlatform>;
let n = 0;
const tok: Record<string, string> = {};
const id: Record<string, string> = {};
const call = (who: string, action: string, payload?: unknown) =>
  handle(JSON.stringify({ action, payload, token: tok[who] ?? '', clientRequestId: `v${++n}` }), env.deps, platform) as any;
const seen = (who: string, scope: string) => call(who, 'tasks.list', { scope }).data.tasks.map((t: any) => t.id);
const work = { type: 'work', department: 'kaju', title: '面談の準備', shipDate: '2026-12-19', visibility: 'private' };

beforeEach(() => {
  env = makeDeps();
  platform = makePlatform();
  for (const [k, role] of [['admin', 'admin'], ['maker', 'staff'], ['worker', 'staff'], ['other', 'staff'], ['lead', 'lead']] as const) {
    const r = createStaff(env.deps, null, { name: k, departments: ['kaju'], role });
    id[k] = r.staff.id;
    tok[k] = call('', 'auth.login', { staffId: r.staff.id, pin: r.pin }).data.token;
  }
  const dev = call('admin', 'admin.devices.create', { name: '加工場', department: 'kaju' }).data;
  tok.monitor = call('', 'auth.monitor', { key: dev.key }).data.token;
});

describe('関係者だけのタスク', () => {
  it('本日・一覧・履歴のどれでも、関係者以外と現場モニターには出ない', () => {
    const t = call('maker', 'tasks.create', { ...work, assignees: [id.worker] }).data;
    const check = (scope: string) => {
      for (const w of ['admin', 'maker', 'worker']) expect(seen(w, scope)).toContain(t.id);
      for (const w of ['other', 'lead', 'monitor']) expect(seen(w, scope)).not.toContain(t.id);
    };
    check('today');
    check('open');
    expect(call('worker', 'tasks.transition', { id: t.id, action: 'set', to: 'done', from: 'todo' }).ok).toBe(true);
    check('closed');
    expect(call('other', 'tasks.list', { scope: 'closed', q: '面談' }).data.tasks).toEqual([]);
  });

  it('番号が分かっても、関係者以外は見る・変える・消すのどれもできない', () => {
    const t = call('maker', 'tasks.create', work).data;
    const tries: [string, string, object][] = [
      ['other', 'tasks.get', { id: t.id }],
      ['other', 'tasks.update', { ...t, title: 'x' }],
      ['other', 'tasks.transition', { id: t.id, action: 'set', to: 'done', from: 'todo' }],
      ['other', 'tasks.reorder', { ids: [t.id] }],
      ['lead', 'tasks.delete', { id: t.id, version: 1 }],
      ['monitor', 'tasks.transition', { id: t.id, action: 'set', to: 'done', from: 'todo' }],
      ['monitor', 'tasks.reorder', { ids: [t.id] }],
    ];
    for (const [w, a, p] of tries) expect(call(w, a, p).error?.code, `${w} ${a}`).toBe('NOT_FOUND');
    expect(call('maker', 'tasks.get', { id: t.id }).data.task.title).toBe('面談の準備');
    expect(call('admin', 'tasks.delete', { id: t.id, version: 1 }).ok).toBe(true);
  });

  it('自分だけ：登録した本人だけに見え、管理者にも見えない。担当者は本人になる', () => {
    const t = call('maker', 'tasks.create', { ...work, visibility: 'self', assignees: [id.worker] }).data;
    expect(t.assignees).toEqual([id.maker]);
    for (const scope of ['today', 'open']) {
      expect(seen('maker', scope)).toContain(t.id);
      for (const w of ['admin', 'worker', 'other', 'lead', 'monitor']) expect(seen(w, scope), `${w} ${scope}`).not.toContain(t.id);
    }
    for (const [a, p] of [['tasks.get', { id: t.id }], ['tasks.update', { ...t, title: 'x' }], ['tasks.delete', { id: t.id, version: 1 }]] as const) {
      expect(call('admin', a, p).error?.code, a).toBe('NOT_FOUND');
    }
    // 部門のカレンダーには載せず、本人用のカレンダーだけ
    expect(calendarKeys(t, env.deps.db.staff.all())).toEqual([`self:${id.maker}`]);
    const open = call('maker', 'tasks.update', { ...t, visibility: '' }).data;
    expect(open.visibility).toBe('');
    expect(seen('admin', 'open')).toContain(t.id);
  });

  it('ほかの人が登録したタスクは、管理者でも担当者でも「自分だけ」にできない', () => {
    const t = call('maker', 'tasks.create', { ...work, assignees: [id.worker] }).data;
    for (const w of ['admin', 'worker']) expect(call(w, 'tasks.update', { ...t, visibility: 'self' }).error.code).toBe('VALIDATION');
    expect(call('maker', 'tasks.update', { ...t, visibility: 'self' }).data.assignees).toEqual([id.maker]);
    expect(seen('worker', 'open')).not.toContain(t.id);
  });

  it('載せるカレンダーは、見える人それぞれの本人用だけ。無効の人は除く', () => {
    const t = call('maker', 'tasks.create', { ...work, assignees: [id.worker] }).data;
    const keys = () => calendarKeys(t, env.deps.db.staff.all());
    expect(keys()).toEqual([id.admin, id.maker, id.worker].map((s) => `self:${s}`));
    env.deps.db.staff.update(id.worker, { active: false });
    expect(keys()).toEqual([id.admin, id.maker].map((s) => `self:${s}`));
    expect(calendarKeys({ ...t, visibility: '' }, env.deps.db.staff.all())).toEqual(['kaju']);
  });

  it('担当でない人は、ほかの人のタスクを隠せない。担当に入れば切り替えられる', () => {
    const t = call('maker', 'tasks.create', { ...work, visibility: '' }).data;
    expect(call('other', 'tasks.update', { ...t, visibility: 'private' }).error.code).toBe('VALIDATION');
    expect(call('other', 'tasks.update', { ...t, visibility: 'private', assignees: [id.other] }).data.visibility).toBe('private');
  });

  it('共有範囲を送らない古い画面から直しても、全員には広がらない', () => {
    const t = call('maker', 'tasks.create', work).data;
    const { visibility: _v, ...old } = t;
    expect(call('maker', 'tasks.update', { ...old, title: '準備2' }).data.visibility).toBe('private');
  });

  it('列ができる前のタスクは全員に見え、直しても余計な履歴は残らない。受注は関係者だけにできない', () => {
    const t = call('maker', 'tasks.create', { ...work, visibility: '' }).data;
    delete (env.deps.db.tasks.find((x) => x.id === t.id) as any).visibility;
    expect(seen('other', 'open')).toContain(t.id);
    call('other', 'tasks.update', { ...t, title: '別名' });
    const h = call('other', 'tasks.get', { id: t.id }).data.history[0];
    expect(Object.keys(h.after)).toEqual(['title']);
    const o = call('maker', 'tasks.create', { type: 'order', department: 'kaju', customerName: 'A', shipDate: '2026-12-19', items: [{ itemName: '柿' }], visibility: 'private' }).data;
    expect(o.visibility).toBe('');
  });
});

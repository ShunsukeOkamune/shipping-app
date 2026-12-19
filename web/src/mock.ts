// 手元で画面だけ試すための仮のAPI（VITE_API_URL=mock のときだけ読み込まれる。本番には入らない）。
// データはこのブラウザの localStorage に保存される。PINのハッシュ化などは省略している。

interface MockStaff {
  id: string;
  name: string;
  departments: string[];
  role: 'admin' | 'lead' | 'staff';
  pin: string;
  active: boolean;
  failed: number;
  lockedUntil: number;
  version: number;
}

interface MockState {
  staff: MockStaff[];
  sessions: Record<string, string>;
}

const KEY = 'shipping.mock';
const DEPARTMENTS = [
  { id: 'kaju', name: '果樹', color: '#e8890c' },
  { id: 'sanrin', name: '山林', color: '#2e7d32' },
  { id: 'ryokka', name: '緑化', color: '#1565c0' },
];

function load(): MockState {
  const raw = localStorage.getItem(KEY);
  if (raw) return JSON.parse(raw);
  const s: MockState = {
    staff: [
      { id: 'S001', name: '岡宗（試験用）', departments: ['kaju', 'sanrin', 'ryokka'], role: 'admin', pin: '1234', active: true, failed: 0, lockedUntil: 0, version: 1 },
      { id: 'S002', name: '果樹 太郎（試験用）', departments: ['kaju'], role: 'staff', pin: '1111', active: true, failed: 0, lockedUntil: 0, version: 1 },
    ],
    sessions: {},
  };
  save(s);
  return s;
}

function save(s: MockState) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

const pub = (s: MockStaff) => ({
  id: s.id,
  name: s.name,
  departments: s.departments,
  role: s.role,
  active: s.active,
  locked: s.lockedUntil > Date.now(),
  version: s.version,
});

const fail = (code: string, message: string) => ({ ok: false, error: { code, message } });
const pin6 = () => String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');

export async function mockHandle(body: string): Promise<any> {
  await new Promise((r) => setTimeout(r, 250));
  const req = JSON.parse(body);
  const st = load();
  const p = req.payload ?? {};
  const me = st.staff.find((s) => s.id === st.sessions[req.token] && s.active);
  const needAdmin = String(req.action).startsWith('admin.');
  if (!['auth.staffList', 'auth.login', 'auth.logout'].includes(req.action)) {
    if (!me) return fail('AUTH_REQUIRED', 'ログインしてください');
    if (needAdmin && me.role !== 'admin') return fail('FORBIDDEN', 'この操作をする権限がありません');
  }
  const find = (id: string) => st.staff.find((s) => s.id === id);
  const done = (data: unknown) => {
    save(st);
    return { ok: true, data };
  };

  switch (req.action) {
    case 'auth.staffList':
      return done(st.staff.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, departments: s.departments })));
    case 'auth.login': {
      const s = find(p.staffId);
      if (!s || !s.active) return fail('AUTH_FAILED', '名前かPINが正しくありません');
      if (s.lockedUntil > Date.now()) return fail('LOCKED', 'PINを続けて間違えたため、しばらくログインできません');
      if (s.pin !== p.pin) {
        s.failed++;
        if (s.failed >= 5) {
          s.failed = 0;
          s.lockedUntil = Date.now() + 15 * 60_000;
          save(st);
          return fail('LOCKED', 'PINを5回間違えたため、15分間ログインできません');
        }
        save(st);
        return fail('AUTH_FAILED', '名前かPINが正しくありません');
      }
      s.failed = 0;
      const token = crypto.randomUUID();
      st.sessions[token] = s.id;
      return done({ token, staff: pub(s) });
    }
    case 'auth.logout':
      delete st.sessions[req.token];
      return done({});
    case 'auth.me':
      return done({ staff: pub(me!) });
    case 'masters.get':
      return done({
        departments: DEPARTMENTS,
        staff: st.staff.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, departments: s.departments })),
        shippingMethods: [
          { id: 'yamato', name: 'ヤマト運輸' },
          { id: 'sagawa', name: '佐川急便' },
          { id: 'pickup', name: '引き取り' },
        ],
      });
    case 'admin.staff.list':
      return done(st.staff.map(pub));
    case 'admin.staff.create': {
      if (!p.name?.trim()) return fail('VALIDATION', '名前を入力してください');
      const pin = pin6();
      const s: MockStaff = {
        id: `S${String(st.staff.length + 1).padStart(3, '0')}`,
        name: p.name.trim(),
        departments: p.departments,
        role: p.role,
        pin,
        active: true,
        failed: 0,
        lockedUntil: 0,
        version: 1,
      };
      st.staff.push(s);
      return done({ staff: pub(s), pin });
    }
    case 'admin.staff.update': {
      const s = find(p.id);
      if (!s) return fail('NOT_FOUND', '担当者が見つかりません');
      if (p.version !== undefined && p.version !== s.version) return fail('CONFLICT', 'ほかの人が先に変更しました');
      if (s.id === me!.id && p.role !== 'admin') return fail('VALIDATION', '自分自身の管理者権限は外せません');
      Object.assign(s, { name: p.name.trim(), departments: p.departments, role: p.role, version: s.version + 1 });
      return done({ staff: pub(s) });
    }
    case 'admin.staff.setActive': {
      const s = find(p.id);
      if (!s) return fail('NOT_FOUND', '担当者が見つかりません');
      if (s.id === me!.id && !p.active) return fail('VALIDATION', '自分自身は無効にできません');
      s.active = p.active;
      s.version++;
      if (!p.active) for (const [t, id] of Object.entries(st.sessions)) if (id === s.id) delete st.sessions[t];
      return done({ staff: pub(s), revoked: 0 });
    }
    case 'admin.staff.resetPin': {
      const s = find(p.id);
      if (!s) return fail('NOT_FOUND', '担当者が見つかりません');
      s.pin = pin6();
      s.lockedUntil = 0;
      s.failed = 0;
      s.version++;
      return done({ staff: pub(s), pin: s.pin });
    }
    default:
      return fail('UNKNOWN_ACTION', `不明な操作です: ${req.action}`);
  }
}

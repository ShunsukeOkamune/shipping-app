// 管理者向け：現場モニター端末と出荷方法の管理。
import type { Deps } from '../core/deps';
import { AppError, type Device } from '../core/types';
import { revokeDeviceSessions, type AuthContext } from './auth';

function audit(deps: Deps, ctx: AuthContext, action: string, before: unknown, after: unknown) {
  deps.db.auditLog.insert({
    at: deps.now().toISOString(),
    who: ctx.actor.id,
    action,
    taskId: '',
    before: before === undefined ? '' : JSON.stringify(before),
    after: after === undefined ? '' : JSON.stringify(after),
  });
}

function publicDevice(d: Device) {
  return { id: d.id, name: d.name, department: d.department, active: d.active, createdAt: d.createdAt };
}

function getDevice(deps: Deps, id: unknown): Device {
  const d = typeof id === 'string' ? deps.db.devices.find((x) => x.id === id) : undefined;
  if (!d) throw new AppError('NOT_FOUND', 'モニター端末が見つかりません');
  return d;
}

function newKey(deps: Deps): { key: string; keyHash: string } {
  const key = deps.crypto.randomHex(24);
  return { key, keyHash: deps.crypto.sha256Hex(key) };
}

export function listDevices(deps: Deps) {
  return deps.db.devices.all().map(publicDevice);
}

/** 端末を追加し、鍵を1回だけ返す（画面で、鍵入りのURLにして端末で開く） */
export function createDevice(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  if (!name) throw new AppError('VALIDATION', '端末の名前を入力してください（例：選果場1）');
  if (name.length > 40) throw new AppError('VALIDATION', '端末の名前は40文字以内にしてください');
  if (typeof p.department !== 'string' || !deps.db.departments.find((d) => d.id === p.department)) {
    throw new AppError('VALIDATION', '表示する部門を選んでください');
  }
  let max = 0;
  for (const d of deps.db.devices.all()) {
    const n = Number(/^D(\d+)$/.exec(d.id)?.[1] ?? 0);
    if (n > max) max = n;
  }
  const { key, keyHash } = newKey(deps);
  const device: Device = {
    id: `D${String(max + 1).padStart(2, '0')}`,
    name,
    department: p.department,
    keyHash,
    active: true,
    createdAt: deps.now().toISOString(),
  };
  deps.db.devices.insert(device);
  audit(deps, ctx, 'admin.devices.create', undefined, { id: device.id, name, department: device.department });
  return { device: publicDevice(device), key };
}

/** 無効にすると、その端末はすぐに表示できなくなる */
export function setDeviceActive(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const d = getDevice(deps, p.id);
  if (typeof p.active !== 'boolean') throw new AppError('BAD_REQUEST', 'active の指定がありません');
  deps.db.devices.update(d.id, { active: p.active });
  if (!p.active) revokeDeviceSessions(deps, d.id);
  audit(deps, ctx, p.active ? 'admin.devices.enable' : 'admin.devices.disable', { active: d.active }, { active: p.active });
  return { device: publicDevice({ ...d, active: p.active }) };
}

/** 鍵を作り直す。今までの鍵とログイン中の画面は使えなくなる */
export function resetDeviceKey(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const d = getDevice(deps, p.id);
  const { key, keyHash } = newKey(deps);
  deps.db.devices.update(d.id, { keyHash });
  revokeDeviceSessions(deps, d.id);
  audit(deps, ctx, 'admin.devices.resetKey', undefined, { id: d.id });
  return { device: publicDevice(d), key };
}

export function listShippingMethods(deps: Deps) {
  return deps.db.shippingMethods.all().sort((a, b) => a.sort - b.sort);
}

/** 出荷方法の追加・名前の変更・使う／使わないの切り替え（id がなければ追加） */
export function saveShippingMethod(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Record<string, unknown>;
  const name = typeof p.name === 'string' ? p.name.trim() : '';
  if (!name) throw new AppError('VALIDATION', '出荷方法の名前を入力してください');
  if (name.length > 30) throw new AppError('VALIDATION', '出荷方法の名前は30文字以内にしてください');
  const active = p.active !== false;
  const all = deps.db.shippingMethods.all();
  if (all.some((m) => m.name === name && m.id !== p.id)) {
    throw new AppError('VALIDATION', '同じ名前の出荷方法がすでにあります');
  }
  if (typeof p.id === 'string' && p.id) {
    const m = all.find((x) => x.id === p.id);
    if (!m) throw new AppError('NOT_FOUND', '出荷方法が見つかりません');
    deps.db.shippingMethods.update(m.id, { name, active });
    audit(deps, ctx, 'admin.shippingMethods.update', { name: m.name, active: m.active }, { name, active });
    return { ...m, name, active };
  }
  let max = 0;
  for (const m of all) {
    const n = Number(/^m(\d+)$/.exec(m.id)?.[1] ?? 0);
    if (n > max) max = n;
  }
  const row = {
    id: `m${max + 1}`,
    name,
    sort: Math.max(0, ...all.map((m) => m.sort)) + 1,
    active: true,
  };
  deps.db.shippingMethods.insert(row);
  audit(deps, ctx, 'admin.shippingMethods.create', undefined, { id: row.id, name });
  return row;
}

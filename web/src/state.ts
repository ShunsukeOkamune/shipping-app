// ログイン中の担当者と、画面の候補を覚えておく。
import { call, type Masters, type StaffPublic } from './api';

export const state: { me: StaffPublic | null; masters: Masters | null } = {
  me: null,
  masters: null,
};

const ME_KEY = 'shipping.me';

export function saveMe(me: StaffPublic | null): void {
  state.me = me;
  if (me) localStorage.setItem(ME_KEY, JSON.stringify(me));
  else localStorage.removeItem(ME_KEY);
}

export function loadCachedMe(): StaffPublic | null {
  try {
    const raw = localStorage.getItem(ME_KEY);
    return raw ? (JSON.parse(raw) as StaffPublic) : null;
  } catch {
    return null;
  }
}

export async function loadMasters(): Promise<Masters> {
  state.masters = await call<Masters>('masters.get');
  return state.masters;
}

export function deptName(id: string): string {
  return state.masters?.departments.find((d) => d.id === id)?.name ?? id;
}

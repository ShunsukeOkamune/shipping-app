// ログイン中の担当者と、画面の候補を覚えておく。
import { NS } from './ns';
import { call, type Masters, type StaffPublic } from './api';
import { forgetDocs } from './docs';
import { clearCache, getCached, removeCached, setCached } from './cache';

export const state: { me: StaffPublic | null; masters: Masters | null } = {
  me: null,
  masters: null,
};

const ME_KEY = `${NS}me`;

export function saveMe(me: StaffPublic | null): void {
  // 別の人になった・ログアウトしたときは、前の人の読み込み結果を消す
  if (!me || (state.me && state.me.id !== me.id)) {
    clearCache();
    forgetDocs();
  }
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

/** 候補（部門・担当者・出荷方法）をサーバーから読み、端末にも覚えておく */
export async function loadMasters(): Promise<Masters> {
  state.masters = await call<Masters>('masters.get');
  setCached('masters', state.masters);
  return state.masters;
}

/** 管理画面で候補を変えたときに呼ぶ。端末に覚えた古い候補も捨て、次の画面で読み直させる */
export function invalidateMasters(): void {
  state.masters = null;
  removeCached('masters');
}

/** 端末に覚えている候補。なければ null */
export function loadCachedMasters(): Masters | null {
  const m = getCached<Masters>('masters');
  // 古い形式（出荷方法に active がない）は使わない
  return m && m.shippingMethods.every((x) => typeof x.active === 'boolean') ? m : null;
}

export function deptName(id: string): string {
  return state.masters?.departments.find((d) => d.id === id)?.name ?? id;
}

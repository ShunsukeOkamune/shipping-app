// 資料の読み込み。一度開いたものは端末に覚えておき、次からすぐ開く（電波がなくても見られる）。
import type { DocFile } from '../../gas/src/core/docs';
import { call } from './api';
import { getCached, setCached } from './cache';
import { NS } from './ns';

export interface DocList {
  ready: boolean;
  groups: { folder: string; files: DocFile[] }[];
  /** 表示できない形式のファイル名（管理者にだけ届く） */
  skipped: string[];
}

const LIST_KEY = 'docs';
/** 端末に覚える場所の名前。空白を入れておくと、sw.js の片付けで消されない */
const STORE = `${NS}docs files`;
/** 覚えておく数。超えたら古いものから消す */
const MAX_KEEP = 30;

export const cachedDocs = (): DocList | null => getCached<DocList>(LIST_KEY);

export async function loadDocs(): Promise<DocList> {
  const r = await call<DocList>('docs.list');
  setCached(LIST_KEY, r);
  void tidy(r);
  return r;
}

/** 覚える名前。更新日時を入れて、差し替えたら読み直す */
const keyOf = (f: DocFile) => `${location.origin}/__docs/${encodeURIComponent(f.id)}/${encodeURIComponent(f.updatedAt)}`;

async function store(): Promise<Cache | null> {
  try {
    return 'caches' in window ? await caches.open(STORE) : null;
  } catch {
    return null; // 覚えられない端末では毎回読む
  }
}

/** なくなった資料・差し替え前の内容を端末から消す */
async function tidy(r: DocList): Promise<void> {
  try {
    const c = await store();
    if (!c) return;
    const live = new Set(r.groups.flatMap((g) => g.files.map(keyOf)));
    const keys = await c.keys();
    const old = keys.filter((k) => !live.has(k.url));
    const rest = keys.filter((k) => live.has(k.url));
    await Promise.all([...old, ...rest.slice(0, Math.max(0, rest.length - MAX_KEEP))].map((k) => c.delete(k)));
  } catch {
    // 片付けられなくても表示には困らない
  }
}

/** ログアウトしたときに、端末に覚えた資料を消す */
export function forgetDocs(): void {
  if ('caches' in window) void caches.delete(STORE).catch(() => {});
}

export async function loadDoc(f: DocFile): Promise<Blob> {
  const c = await store();
  const hit = await c?.match(keyOf(f)).catch(() => undefined);
  if (hit) return hit.blob();
  const r = await call<{ mime: string; base64: string }>('docs.get', { id: f.id });
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: r.mime });
  // 容量いっぱいなどで覚えられなくても、表示はできる
  await c?.put(keyOf(f), new Response(blob, { headers: { 'Content-Type': r.mime } })).catch(() => {});
  return blob;
}

export const docTitle = (f: DocFile): string => f.name.replace(/\.(pdf|jpe?g|png|webp|gif)$/i, '');

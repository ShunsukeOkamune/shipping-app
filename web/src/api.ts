// GAS の API を呼ぶ。本文は JSON を text/plain で送る（CORSの事前確認を避けるため）。

import type { PushConfig } from '../../gas/src/core/deps';
import { NS, resetIfApiChanged } from './ns';

export interface StaffPublic {
  id: string;
  name: string;
  departments: string[];
  role: 'admin' | 'lead' | 'staff';
  active: boolean;
  locked: boolean;
  version?: number;
}

export interface Masters {
  /** 通知の設定。会社側の準備ができていなければ null */
  push?: PushConfig | null;
  departments: { id: string; name: string; color: string; defaultShippingMethod?: string }[];
  staff: { id: string; name: string; departments: string[]; active: boolean }[];
  shippingMethods: { id: string; name: string; active: boolean }[];
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

const API_URL: string = import.meta.env.VITE_API_URL ?? '';
// つなぎ先が前と変わっていたら（開発用→本番用など）、前のつなぎ先のログインや保存分を消す
resetIfApiChanged(API_URL);
const TOKEN_KEY = `${NS}token`;

export function apiConfigured(): boolean {
  return !!API_URL;
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? '';
}

export function setToken(t: string): void {
  if (t) localStorage.setItem(TOKEN_KEY, t);
  else localStorage.removeItem(TOKEN_KEY);
}

let onAuthLost: () => void = () => {};
export function setOnAuthLost(fn: () => void): void {
  onAuthLost = fn;
}

export function newRequestId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// ---------- 電波の状態 ----------

let down = false;
const netListeners: (() => void)[] = [];
/** 電波がない、またはサーバーにつながらないか */
export const isDown = (): boolean => down || !navigator.onLine;
/** つながった・つながらなくなったときに呼ぶ */
export function onNet(fn: () => void): void {
  netListeners.push(fn);
}
function setDown(v: boolean): void {
  if (down === v) return;
  down = v;
  netListeners.forEach((f) => f());
}
window.addEventListener('offline', () => netListeners.forEach((f) => f()));
window.addEventListener('online', () => {
  down = false; // まずつながったものとして送ってみる
  netListeners.forEach((f) => f());
});

/** 返事をあきらめるまでの時間。電波が弱いと、いつまでも返らないことがあるため（GASの処理は長くて30秒ほど） */
const TIMEOUT_MS = 60_000;

async function send(body: string): Promise<{ ok: boolean; data?: unknown; error?: { code: string; message: string } }> {
  if (API_URL === 'mock') {
    const { mockHandle } = await import('./mock');
    return mockHandle(body);
  }
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS * (body.includes('"docs.get"') ? 3 : 1));
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      redirect: 'follow',
      signal: abort.signal,
    });
    if (!res.ok) throw new ApiError('NETWORK', `サーバーにつながりませんでした（${res.status}）`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * API を呼ぶ。書き込み（write=true）は clientRequestId を付け、通信に失敗したら同じIDで1回だけ再送する。
 * サーバー側は同じIDの2回目を無視するので、二重に登録されることはない。
 */
export async function call<T>(action: string, payload?: unknown, opts: { write?: boolean; requestId?: string } = {}): Promise<T> {
  if (!API_URL) throw new ApiError('CONFIG', 'APIのURLが設定されていません');
  const clientRequestId = opts.write ? (opts.requestId ?? newRequestId()) : undefined;
  const body = JSON.stringify({ action, token: getToken() || undefined, payload, clientRequestId });

  let r;
  try {
    r = await send(body);
  } catch (e) {
    if (!opts.write || !navigator.onLine) {
      setDown(true);
      throw networkError(e);
    }
    try {
      await new Promise((ok) => setTimeout(ok, 1500));
      r = await send(body);
    } catch (e2) {
      setDown(true);
      throw networkError(e2);
    }
  }
  setDown(false);
  if (!r.ok) {
    const err = r.error ?? { code: 'SERVER_ERROR', message: 'エラーが起きました' };
    if (err.code === 'AUTH_REQUIRED') {
      setToken('');
      onAuthLost();
    }
    throw new ApiError(err.code, err.message);
  }
  return r.data as T;
}

function networkError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  return new ApiError('NETWORK', '通信できませんでした。電波の良い場所でもう一度お試しください');
}

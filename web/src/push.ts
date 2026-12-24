// スマホへの通知（プッシュ通知）の登録。Firebase Cloud Messaging（FCM）を使う。
// 通知の表示は web/public/sw.js。Firebaseの部品は大きいので、登録するときだけ読み込む。
// 端末の番号は、廃止予定の登録トークンではなくFID（Firebase インストール ID）を使う（2026-12-23 docs/notes.md）。
import type { PushConfig } from '../../gas/src/core/deps';
import { call } from './api';
import { NS } from './ns';
import { state } from './state';
import { isIOS, isStandalone } from './views/install';

/** この端末の登録：だれの通知を受け取っているか */
const REG_KEY = `${NS}push`;
interface Registered {
  staffId: string;
  fid: string;
  /** サーバーに最後に知らせた日時 */
  at: number;
}
const DAY = 86_400_000;

function registered(): Registered | null {
  try {
    return JSON.parse(localStorage.getItem(REG_KEY) ?? 'null') as Registered | null;
  } catch {
    return null;
  }
}

/**
 * preparing=会社側の準備がまだ install=ホーム画面への追加が先 unsupported=使えない端末
 * denied=端末の設定で止めている off=受け取っていない on=受け取っている
 */
export type PushState = 'preparing' | 'install' | 'unsupported' | 'denied' | 'off' | 'on';

export function pushState(): PushState {
  if (!state.masters?.push) return 'preparing';
  // iPhoneは、ホーム画面に追加したアプリで開いたときだけ通知を使える
  if (isIOS() && !isStandalone()) return 'install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return Notification.permission === 'granted' && registered()?.staffId === state.me?.id ? 'on' : 'off';
}

export function deviceLabel(): string {
  const ua = navigator.userAgent;
  return isIOS() ? 'iPhone・iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'その他';
}

function timeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return Promise.race([p, new Promise<never>((_, ng) => setTimeout(() => ng(new Error(message)), ms))]);
}

/** Firebaseに端末を登録し、端末の番号（FID）をもらう */
async function getFid(c: PushConfig): Promise<string> {
  const [{ getApps, initializeApp }, m] = await Promise.all([import('firebase/app'), import('firebase/messaging')]);
  const sw = await timeout(navigator.serviceWorker.ready, 10_000, 'アプリの準備が終わっていません。アプリを開き直してから、もう一度お試しください');
  const messaging = m.getMessaging(getApps()[0] ?? initializeApp(c.firebase));
  let stop = () => {};
  const got = new Promise<string>((ok, ng) => {
    stop = m.onRegistered(messaging, { next: ok, error: ng, complete: () => {} });
  });
  try {
    const reg = m.register(messaging, { vapidKey: c.vapidKey, serviceWorkerRegistration: sw });
    return await timeout(
      reg.then(() => got),
      20_000,
      '通知の登録に時間がかかっています。電波の良い場所でもう一度お試しください',
    );
  } finally {
    stop();
  }
}

async function register(): Promise<void> {
  const c = state.masters?.push;
  const me = state.me;
  if (!c || !me) return;
  const fid = await getFid(c);
  await call('push.register', { token: fid, label: deviceLabel() }, { write: true });
  localStorage.setItem(REG_KEY, JSON.stringify({ staffId: me.id, fid, at: Date.now() } satisfies Registered));
}

/** 「通知を受け取る」を押したとき。許可の確認は、押した直後でないと出せない端末がある（iPhone） */
export async function enablePush(): Promise<void> {
  const answer = await Notification.requestPermission();
  // 一度「許可しない」を選ぶと、アプリからは聞き直せない。端末の設定で変えてもらう
  if (answer === 'denied') throw new Error('通知が許可されませんでした。受け取るには、スマホの設定で「タスク管理」の通知を許可してください');
  if (answer !== 'granted') throw new Error('通知を受け取るには、もう一度押して「許可」を選んでください');
  await register();
}

/** この端末で通知を受け取るのをやめる（ログアウトのときも） */
export async function disablePush(): Promise<void> {
  const r = registered();
  if (!r) return;
  await call('push.unregister', { token: r.fid }, { write: true });
  localStorage.removeItem(REG_KEY);
}

/**
 * アプリを開いたとき・ログインしたときに呼ぶ。
 * - 別の人がログインしたら、前の人の通知がこの端末に届かないように外す
 * - 端末の番号は変わることがあるので、1日1回登録し直す
 */
export async function syncPush(): Promise<void> {
  const r = registered();
  if (!r || !state.me) return;
  try {
    if (r.staffId !== state.me.id) await disablePush();
    else if (pushState() === 'on' && Date.now() - r.at > DAY) await register();
  } catch (e) {
    // 次に開いたときにもう一度試す
    console.warn('通知の登録を確かめられませんでした', e);
  }
}

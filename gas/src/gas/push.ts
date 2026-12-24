// スマホへの通知を Firebase Cloud Messaging（FCM）で送る（GAS専用）。
// 鍵はスクリプトプロパティ FCM_SERVICE_ACCOUNT（サービスアカウントのJSONの中身）に置く。未設定なら何もしない。
import { parseWebConfig, type Notice } from '../core/notify';
import type { Db, PushConfig } from '../core/deps';
import { createDb, gasPlatform, openSpreadsheet, PROP, props } from './platform';

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function parseProp<T>(name: string): T | null {
  const raw = props().getProperty(name);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    // 中身（鍵）はログに出さない
    throw new Error(`スクリプトプロパティ ${name} の形式が正しくありません`);
  }
}

/** 画面側で使う設定（公開してよい値だけ）。そろっていなければ null */
export function pushConfig(): PushConfig | null {
  const vapidKey = props().getProperty(PROP.FCM_VAPID_KEY);
  if (!vapidKey || !props().getProperty(PROP.FCM_SERVICE_ACCOUNT)) return null;
  const firebase = parseWebConfig(props().getProperty(PROP.FCM_WEB_CONFIG) ?? '');
  return firebase && { firebase, vapidKey };
}

/** 鍵で署名して、送信用の短期の許可証をもらう（1時間有効。50分覚えておく） */
function accessToken(sa: ServiceAccount): string {
  const cache = CacheService.getScriptCache();
  const key = `fcm:${sa.client_email}`.slice(0, 240);
  const hit = cache.get(key);
  if (hit) return hit;
  const b64 = (v: string | number[]) => (typeof v === 'string' ? Utilities.base64EncodeWebSafe(v, Utilities.Charset.UTF_8) : Utilities.base64EncodeWebSafe(v)).replace(/=+$/, '');
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(
    JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
  )}`;
  const jwt = `${body}.${b64(Utilities.computeRsaSha256Signature(body, sa.private_key))}`;
  const res = UrlFetchApp.fetch(TOKEN_URL, {
    method: 'post',
    payload: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error(`FCMの許可証を取れませんでした（${res.getResponseCode()}）`);
  const token = (JSON.parse(res.getContentText()) as { access_token: string }).access_token;
  cache.put(key, token, 3000);
  return token;
}

/** お知らせを、あて先の人の端末すべてに送る。もう使われていない端末の登録は消す */
export function sendPush(db: Db, notices: Notice[]): { sent: number; failed: number } {
  const r = { sent: 0, failed: 0 };
  if (!notices.length) return r;
  const sa = parseProp<ServiceAccount>(PROP.FCM_SERVICE_ACCOUNT);
  if (!sa) return r;
  const tokens = db.pushTokens.all();
  const targets = notices.flatMap((n) => tokens.filter((t) => t.staffId === n.staffId).map((t) => ({ n, token: t.fcmToken })));
  if (!targets.length) return r;
  const auth = accessToken(sa);
  const responses = UrlFetchApp.fetchAll(
    targets.map(({ n, token }) => ({
      url: `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
      method: 'post' as const,
      contentType: 'application/json',
      headers: { Authorization: `Bearer ${auth}` },
      payload: JSON.stringify({
        message: {
          fid: token,
          // 表示は端末側（web/public/sw.js）で行う
          data: { id: n.id, ...(n.kind === 'feedback' ? { taskId: '', hash: '#/help/report' } : { taskId: n.taskId }), title: n.title, body: n.body, tag: n.kind === 'status' ? `status-${n.taskId}` : n.id },
          webpush: { headers: { Urgency: 'high', TTL: '86400' } },
        },
      }),
      muteHttpExceptions: true,
    })),
  );
  const dead: string[] = [];
  const codes: number[] = [];
  responses.forEach((res, i) => {
    const code = res.getResponseCode();
    if (code === 200) {
      r.sent++;
      return;
    }
    r.failed++;
    codes.push(code);
    if (code === 404 && /UNREGISTERED/.test(res.getContentText())) dead.push(targets[i].token);
  });
  if (codes.length) console.error(`通知を送れなかった端末があります（${codes.join('、')}）`);
  if (dead.length) {
    // 行の位置がずれないよう、ロックを取ってから読み直して消す
    gasPlatform.withLock(() => createDb(openSpreadsheet()).pushTokens.remove((t) => dead.includes(t.fcmToken)));
  }
  return r;
}

/**
 * 通知の設定を確かめる（GASのエディタから手で実行する）。
 * 最初の1回は、外部への通信の承認画面が出る。
 */
export function checkPush(): void {
  for (const name of [PROP.FCM_SERVICE_ACCOUNT, PROP.FCM_WEB_CONFIG, PROP.FCM_VAPID_KEY]) {
    console.log(`${name}：${props().getProperty(name) ? '入っています' : '入っていません'}`);
  }
  // 承認画面を出すため、鍵がなくても一度だけ外へ通信する
  UrlFetchApp.fetch('https://fcm.googleapis.com/', { muteHttpExceptions: true });
  const sa = parseProp<ServiceAccount>(PROP.FCM_SERVICE_ACCOUNT);
  if (!sa) {
    console.log('外部への通信は承認できています。鍵を入れたら、もう一度実行してください');
    return;
  }
  accessToken(sa);
  const web = parseWebConfig(props().getProperty(PROP.FCM_WEB_CONFIG) ?? '');
  if (web && web.projectId !== sa.project_id) throw new Error('FCM_SERVICE_ACCOUNT と FCM_WEB_CONFIG のプロジェクトが違います');
  console.log(pushConfig() ? '通知の設定はそろっています' : 'FCM_WEB_CONFIG か FCM_VAPID_KEY を確かめてください');
  console.log(`通知を受け取る端末：${createDb(openSpreadsheet()).pushTokens.all().length}台`);
}

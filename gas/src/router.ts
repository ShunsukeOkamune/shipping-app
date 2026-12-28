// リクエストを受けて、権限を確かめてから各処理に振り分ける。GASに依存しない。
import type { Deps } from './core/deps';
import { hasRole } from './core/permissions';
import { AppError, type ApiRequest, type ApiResponse, type Role } from './core/types';
import * as admin from './handlers/admin';
import * as auth from './handlers/auth';
import * as devices from './handlers/devices';
import * as docs from './handlers/docs';
import * as feedback from './handlers/feedback';
import { getMasters, setDefaultShippingMethod } from './handlers/masters';
import * as notices from './handlers/notices';
import * as selfCalendar from './handlers/selfCalendar';
import * as tasks from './handlers/tasks';
import { voiceLearn, voiceNames } from './handlers/voice';

export interface Platform {
  /** 書き込みを直列化する（GASでは LockService） */
  withLock<T>(fn: () => T): T;
  /** 二重送信を見分けるための短期保存（GASでは CacheService） */
  cacheGet(key: string): string | null;
  cachePut(key: string, value: string): void;
}

// ctx の型はルートの設定で決まる：role が null なら未ログイン、monitor なら端末もありうる
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (deps: Deps, ctx: any, payload: unknown, req: ApiRequest) => unknown;

interface Route {
  /** null はログイン不要 */
  role: Role | null;
  write: boolean;
  /** 現場モニター端末からも使える */
  monitor?: boolean;
  /** 書き込みでも二重送信対策の保存をしない（応答にトークンが入るもの） */
  noReplay?: boolean;
  run: Handler;
}

const routes: Record<string, Route> = {
  'auth.staffList': { role: null, write: false, run: (d) => auth.staffList(d) },
  'auth.login': { role: null, write: true, noReplay: true, run: (d, _c, p) => auth.login(d, p) },
  'auth.logout': { role: null, write: true, run: (d, _c, _p, r) => auth.logout(d, r.token) },
  'auth.me': { role: 'staff', write: false, run: (d, c) => auth.me(d, c) },
  'auth.monitor': { role: null, write: true, noReplay: true, run: (d, _c, p) => auth.monitorLogin(d, p) },
  'auth.monitorMe': { role: 'staff', monitor: true, write: false, run: (_d, c) => auth.monitorMe(c) },
  'masters.get': { role: 'staff', monitor: true, write: false, run: (d) => getMasters(d) },
  'settings.defaultShippingMethod': { role: 'lead', write: true, run: (d, c, p) => setDefaultShippingMethod(d, c, p) },

  'tasks.list': { role: 'staff', monitor: true, write: false, run: (d, c, p) => tasks.listTasks(d, c, p) },
  'tasks.get': { role: 'staff', write: false, run: (d, c, p) => tasks.getTaskDetail(d, c, p) },
  'tasks.create': { role: 'staff', write: true, run: (d, c, p, r) => tasks.createTask(d, c, p, r.clientRequestId) },
  'tasks.update': { role: 'staff', write: true, run: (d, c, p) => tasks.updateTask(d, c, p) },
  'tasks.transition': { role: 'staff', monitor: true, write: true, run: (d, c, p) => tasks.transitionTask(d, c, p) },
  'tasks.delete': { role: 'lead', write: true, run: (d, c, p) => tasks.deleteTask(d, c, p) },
  'tasks.reorder': { role: 'staff', monitor: true, write: true, run: (d, c, p) => tasks.reorderTasks(d, c, p) },

  'notices.list': { role: 'staff', write: false, run: (d, c) => notices.listNotices(d, c) },
  'notices.read': { role: 'staff', write: true, run: (d, c, p) => notices.readNotices(d, c, p) },
  'push.register': { role: 'staff', write: true, run: (d, c, p) => notices.registerPush(d, c, p) },
  'push.unregister': { role: 'staff', write: true, run: (d, _c, p) => notices.unregisterPush(d, p) },
  'push.test': { role: 'staff', write: true, run: (d, c) => notices.testPush(d, c) },

  'calendar.self': { role: 'staff', write: false, run: (d, c) => selfCalendar.getSelfCalendar(d, c) },
  'calendar.setSelf': { role: 'staff', write: true, run: (d, c, p) => selfCalendar.setSelfCalendar(d, c, p) },
  'calendar.clearSelf': { role: 'staff', write: true, run: (d, c) => selfCalendar.clearSelfCalendar(d, c) },

  'docs.list': { role: 'staff', monitor: true, write: false, run: (d, c) => docs.listDocs(d, c) },
  'docs.get': { role: 'staff', monitor: true, write: false, run: (d, c, p) => docs.getDoc(d, c, p) },

  'feedback.create': { role: 'staff', write: true, run: (d, c, p) => feedback.createFeedback(d, c, p) },
  'feedback.list': { role: 'staff', write: false, run: (d, c) => feedback.listFeedback(d, c) },
  'feedback.update': { role: 'admin', write: true, run: (d, c, p) => feedback.updateFeedback(d, c, p) },

  'voice.names': { role: 'staff', write: false, run: (d) => voiceNames(d) },
  'voice.learn': { role: 'staff', write: true, run: (d, _c, p) => voiceLearn(d, p) },

  'admin.staff.list': { role: 'admin', write: false, run: (d) => admin.listStaff(d) },
  'admin.staff.create': { role: 'admin', write: true, run: (d, c, p) => admin.createStaff(d, c, p) },
  'admin.staff.update': { role: 'admin', write: true, run: (d, c, p) => admin.updateStaff(d, c, p) },
  'admin.staff.setActive': { role: 'admin', write: true, run: (d, c, p) => admin.setStaffActive(d, c, p) },
  'admin.staff.resetPin': { role: 'admin', write: true, run: (d, c, p) => admin.resetPin(d, c, p) },
  'admin.devices.list': { role: 'admin', write: false, run: (d) => devices.listDevices(d) },
  'admin.devices.create': { role: 'admin', write: true, run: (d, c, p) => devices.createDevice(d, c, p) },
  'admin.devices.setActive': { role: 'admin', write: true, run: (d, c, p) => devices.setDeviceActive(d, c, p) },
  'admin.devices.resetKey': { role: 'admin', write: true, run: (d, c, p) => devices.resetDeviceKey(d, c, p) },
  'admin.shippingMethods.list': { role: 'admin', write: false, run: (d) => devices.listShippingMethods(d) },
  'admin.shippingMethods.save': { role: 'admin', write: true, run: (d, c, p) => devices.saveShippingMethod(d, c, p) },
};

export const ACTIONS = Object.keys(routes);

function parse(body: string): ApiRequest {
  let req: unknown;
  try {
    req = JSON.parse(body);
  } catch {
    throw new AppError('BAD_REQUEST', '送信内容を読み取れませんでした');
  }
  if (!req || typeof req !== 'object' || typeof (req as ApiRequest).action !== 'string') {
    throw new AppError('BAD_REQUEST', 'action がありません');
  }
  return req as ApiRequest;
}

export function handle(
  body: string,
  deps: Deps,
  platform: Platform,
  log: (msg: string) => void = () => {},
): ApiResponse {
  try {
    const req = parse(body);
    const route = routes[req.action];
    if (!route) throw new AppError('UNKNOWN_ACTION', `不明な操作です: ${req.action}`);

    const exec = (): ApiResponse => {
      let ctx: auth.AnyContext | null = null;
      if (route.role) {
        ctx = route.monitor ? auth.authenticate(deps, req.token, true) : auth.authenticate(deps, req.token);
        if (ctx.staff && !hasRole(ctx.staff.role, route.role)) {
          throw new AppError('FORBIDDEN', 'この操作をする権限がありません');
        }
      }
      return { ok: true, data: route.run(deps, ctx, req.payload, req) };
    };

    if (!route.write) return exec();

    // 書き込みは1件ずつ処理し、同じ clientRequestId の再送には前回の結果を返す
    return platform.withLock(() => {
      const key =
        !route.noReplay && route.role && typeof req.clientRequestId === 'string' && req.clientRequestId
          ? `req:${req.clientRequestId}`
          : '';
      if (key) {
        const prev = platform.cacheGet(key);
        if (prev) return JSON.parse(prev) as ApiResponse;
      }
      let res: ApiResponse;
      try {
        res = exec();
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        res = { ok: false, error: { code: e.code, message: e.message } };
      }
      if (key) platform.cachePut(key, JSON.stringify(res));
      return res;
    });
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: { code: e.code, message: e.message } };
    log(`予期しないエラー: ${e instanceof Error ? e.stack || e.message : String(e)}`);
    return {
      ok: false,
      error: { code: 'SERVER_ERROR', message: 'サーバーでエラーが起きました。少し待ってからもう一度お試しください' },
    };
  }
}

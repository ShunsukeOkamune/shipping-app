// リクエストを受けて、権限を確かめてから各処理に振り分ける。GASに依存しない。
import type { Deps } from './core/deps';
import { hasRole } from './core/permissions';
import { AppError, type ApiRequest, type ApiResponse, type Role } from './core/types';
import * as admin from './handlers/admin';
import * as auth from './handlers/auth';
import { getMasters } from './handlers/masters';

export interface Platform {
  /** 書き込みを直列化する（GASでは LockService） */
  withLock<T>(fn: () => T): T;
  /** 二重送信を見分けるための短期保存（GASでは CacheService） */
  cacheGet(key: string): string | null;
  cachePut(key: string, value: string): void;
}

type Handler = (deps: Deps, ctx: auth.AuthContext, payload: unknown, req: ApiRequest) => unknown;

interface Route {
  /** null はログイン不要 */
  role: Role | null;
  write: boolean;
  run: Handler;
}

const routes: Record<string, Route> = {
  'auth.staffList': { role: null, write: false, run: (d) => auth.staffList(d) },
  'auth.login': { role: null, write: true, run: (d, _c, p) => auth.login(d, p) },
  'auth.logout': { role: null, write: true, run: (d, _c, _p, r) => auth.logout(d, r.token) },
  'auth.me': { role: 'staff', write: false, run: (d, c) => auth.me(d, c) },
  'masters.get': { role: 'staff', write: false, run: (d) => getMasters(d) },
  'admin.staff.list': { role: 'admin', write: false, run: (d) => admin.listStaff(d) },
  'admin.staff.create': { role: 'admin', write: true, run: (d, c, p) => admin.createStaff(d, c, p) },
  'admin.staff.update': { role: 'admin', write: true, run: (d, c, p) => admin.updateStaff(d, c, p) },
  'admin.staff.setActive': { role: 'admin', write: true, run: (d, c, p) => admin.setStaffActive(d, c, p) },
  'admin.staff.resetPin': { role: 'admin', write: true, run: (d, c, p) => admin.resetPin(d, c, p) },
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
      let ctx = null as unknown as auth.AuthContext;
      if (route.role) {
        ctx = auth.authenticate(deps, req.token);
        if (!hasRole(ctx.staff.role, route.role)) {
          throw new AppError('FORBIDDEN', 'この操作をする権限がありません');
        }
      }
      return { ok: true, data: route.run(deps, ctx, req.payload, req) };
    };

    if (!route.write) return exec();

    // 書き込みは1件ずつ処理し、同じ clientRequestId の再送には前回の結果を返す
    // （ログインの応答にはトークンが入るので保存しない）
    return platform.withLock(() => {
      const key =
        route.role && typeof req.clientRequestId === 'string' && req.clientRequestId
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

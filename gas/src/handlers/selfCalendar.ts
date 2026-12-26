// 「自分だけ」の業務タスクを、本人のGoogleカレンダーに出す設定（2026-12-26 岡宗さんの指示）。
// 会社のアカウントが1人に1つのカレンダーを作り、本人が登録したアドレスだけに「見るだけ」で共有する。
import { isSelfRef } from '../core/calendar';
import type { Deps } from '../core/deps';
import { AppError, type Task } from '../core/types';
import { isClosed, normalizeStatus } from '../core/workflow';
import type { AuthContext } from './auth';
import { runHooks } from './tasks';

/** 設定したときにすぐ載せる件数の上限（ほかの人の操作を長く待たせないため） */
const MAX_SYNC = 40;

function audit(deps: Deps, ctx: AuthContext, on: boolean): void {
  // アドレスは履歴に残さない
  deps.db.auditLog.insert({ at: deps.now().toISOString(), who: ctx.actor.id, action: 'staff.selfCalendar', taskId: '', before: '', after: JSON.stringify({ on }) });
}

function state(deps: Deps, ctx: AuthContext) {
  const email = deps.db.staff.find((s) => s.id === ctx.staff.id)?.googleEmail || '';
  const id = email ? (deps.selfCalendars?.find(ctx.staff.id) ?? '') : '';
  return {
    available: !!deps.selfCalendars,
    email: id ? email : '',
    /** 開くと、本人のGoogleカレンダーに追加できる */
    url: id ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(id)}` : '',
  };
}

export function getSelfCalendar(deps: Deps, ctx: AuthContext) {
  return state(deps, ctx);
}

/** 自分が登録した「自分だけ」のタスク */
function ownTasks(deps: Deps, staffId: string): Task[] {
  return deps.db.tasks
    .all()
    .filter((t) => t.visibility === 'self' && t.createdBy === staffId)
    .map((t) => ({ ...t, status: normalizeStatus(t.status) }));
}

export function setSelfCalendar(deps: Deps, ctx: AuthContext, payload: unknown) {
  const cals = deps.selfCalendars;
  if (!cals) throw new AppError('VALIDATION', 'カレンダーの準備ができていません。管理者に連絡してください');
  const raw = (payload as { email?: unknown } | null)?.email;
  const email = typeof raw === 'string' ? raw.normalize('NFKC').trim().toLowerCase() : '';
  if (email.length > 200 || !/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(email)) {
    throw new AppError('VALIDATION', 'メールアドレスの形が正しくありません');
  }
  cals.share(ctx.staff, email);
  deps.db.staff.update(ctx.staff.id, { googleEmail: email });
  audit(deps, ctx, true);
  // 今ある、終わっていないタスクを載せる
  for (const t of ownTasks(deps, ctx.staff.id).filter((x) => !isClosed(x) && x.status !== 'cancelled').slice(0, MAX_SYNC)) runHooks(deps, t, []);
  return state(deps, ctx);
}

/** やめる：本人用のカレンダーごと消す。タスクは消えない */
export function clearSelfCalendar(deps: Deps, ctx: AuthContext) {
  deps.selfCalendars?.remove(ctx.staff.id);
  deps.db.staff.update(ctx.staff.id, { googleEmail: '' });
  audit(deps, ctx, false);
  for (const t of ownTasks(deps, ctx.staff.id)) if (isSelfRef(t.calendarEventId)) deps.db.tasks.update(t.id, { calendarEventId: '' });
  return state(deps, ctx);
}

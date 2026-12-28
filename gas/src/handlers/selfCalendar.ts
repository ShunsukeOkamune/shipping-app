// 「自分だけ」と、自分に見える「関係者だけ」の業務タスクを、本人のGoogleカレンダーに出す設定（2026-12-26、2026-12-28 岡宗さんの指示）。
// 会社のアカウントが1人に1つのカレンダーを作り、本人が登録したアドレスだけに「見るだけ」で共有する。
import { dropSelfRef, hasSelfRef } from '../core/calendar';
import type { Deps } from '../core/deps';
import { canSee } from '../core/permissions';
import { AppError, type Staff, type Task } from '../core/types';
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

/** 部門のカレンダーに出さないタスクのうち、その人に見えるもの */
function visibleTasks(deps: Deps, staff: Pick<Staff, 'id' | 'role'>): Task[] {
  return deps.db.tasks
    .all()
    .filter((t) => t.visibility && canSee(t, staff))
    .map((t) => ({ ...t, status: normalizeStatus(t.status) }));
}

const isOpen = (t: Task) => !isClosed(t) && t.status !== 'cancelled';

/**
 * 役割や、有効・無効が変わったとき、その人のカレンダーの「関係者だけ」の予定を合わせる。
 * 見えなくなったものは消し、見えるようになったものは（終わっていなければ）足す
 */
export function resyncStaffCalendar(deps: Deps, staff: Pick<Staff, 'id' | 'role' | 'active'>): void {
  if (!deps.selfCalendars?.find(staff.id)) return;
  let added = 0;
  for (const raw of deps.db.tasks.all()) {
    if (raw.visibility !== 'private') continue;
    const t = { ...raw, status: normalizeStatus(raw.status) };
    const has = hasSelfRef(t.calendarEventId, staff.id);
    const should = staff.active && canSee(t, staff);
    if (has ? !should : should && isOpen(t) && added++ < MAX_SYNC) runHooks(deps, t, [], staff.id);
  }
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
  for (const t of visibleTasks(deps, ctx.staff).filter(isOpen).slice(0, MAX_SYNC)) runHooks(deps, t, [], ctx.staff.id);
  return state(deps, ctx);
}

/** やめる：本人用のカレンダーごと消す。タスクは消えない */
export function clearSelfCalendar(deps: Deps, ctx: AuthContext) {
  deps.selfCalendars?.remove(ctx.staff.id);
  deps.db.staff.update(ctx.staff.id, { googleEmail: '' });
  audit(deps, ctx, false);
  for (const t of deps.db.tasks.all()) {
    if (hasSelfRef(t.calendarEventId, ctx.staff.id)) deps.db.tasks.update(t.id, { calendarEventId: dropSelfRef(t.calendarEventId, ctx.staff.id) });
  }
  return state(deps, ctx);
}

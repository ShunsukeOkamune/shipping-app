// お知らせ（アプリ内の未確認の印と、スマホへの通知の登録）。だれに何を知らせるかは core/notify.ts。
import type { Deps } from '../core/deps';
import { planNotices, type Notice, type TaskChange } from '../core/notify';
import { canSee } from '../core/permissions';
import { AppError, type Staff, type Task } from '../core/types';
import type { AuthContext } from './auth';

/** お知らせを残す日数 */
const KEEP_DAYS = 30;
const MAX_NOTICES = 100;
/** 1人が登録できる端末の数。超えたら古いものから外す */
const MAX_DEVICES = 5;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** タスクが変わったあとに呼ぶ。お知らせを残し、スマホに送るもの（outbox）に積む。失敗してもタスクの操作は止めない */
export function notifyTask(deps: Deps, change: TaskChange): void {
  try {
    const { before, after } = change;
    // 同じタスクの状態のお知らせは、まだ見ていない分は最新の1件だけにする（続けて押したときや、押し間違いを戻したとき）
    if (before && before.status !== after.status) {
      deps.db.notices.remove((n) => n.taskId === after.id && n.kind === 'status' && !n.readAt);
    }
    const drafts = planNotices(change, deps.db.staff.all());
    if (!drafts.length) return;
    const now = deps.now();
    const limit = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString();
    deps.db.notices.remove((n) => n.at < limit);
    const rows: Notice[] = drafts.map((d) => ({ id: `N${deps.crypto.randomHex(8)}`, taskId: after.id, at: now.toISOString(), readAt: '', ...d }));
    deps.db.notices.insertMany(rows);
    deps.outbox?.push(...rows);
  } catch (e) {
    deps.log?.(`お知らせを作れませんでした（${change.after.id}）: ${message(e)}`);
  }
}

/** 不具合・要望のお知らせ。taskId の列には報告の番号（F0001 など）を入れる。失敗しても送信は止めない */
export function notifyFeedback(deps: Deps, feedbackId: string, to: string[], title: string, body: string): void {
  if (!to.length) return;
  try {
    const at = deps.now().toISOString();
    const rows: Notice[] = to.map((staffId) => ({ id: `N${deps.crypto.randomHex(8)}`, staffId, taskId: feedbackId, kind: 'feedback', title, body, at, readAt: '' }));
    deps.db.notices.insertMany(rows);
    deps.outbox?.push(...rows);
  } catch (e) {
    deps.log?.(`お知らせを作れませんでした（${feedbackId}）: ${message(e)}`);
  }
}

/** 完全に削除したタスクのお知らせを消す */
export function forgetNotices(deps: Deps, taskId: string): void {
  try {
    deps.db.notices.remove((n) => n.taskId === taskId);
  } catch (e) {
    deps.log?.(`お知らせを消せませんでした（${taskId}）: ${message(e)}`);
  }
}

/** 自分あてのお知らせ。あとから見られなくなったタスクの分は出さない */
function mine(deps: Deps, staff: Staff): Notice[] {
  const list = deps.db.notices.all().filter((n) => n.staffId === staff.id);
  if (!list.length) return list;
  const tasks = new Map<string, Task>(deps.db.tasks.all().map((t) => [t.id, t]));
  return list.filter((n) => {
    if (n.kind === 'feedback') return true;
    const t = tasks.get(n.taskId);
    return !!t && canSee(t, staff);
  });
}

/** 未確認の数（上の帯の印）。読めなくても一覧の表示は止めない */
export function unreadCount(deps: Deps, staff: Staff): number {
  try {
    return mine(deps, staff).filter((n) => !n.readAt).length;
  } catch (e) {
    deps.log?.(`お知らせを読めませんでした: ${message(e)}`);
    return 0;
  }
}

export function listNotices(deps: Deps, ctx: AuthContext) {
  const list = mine(deps, ctx.staff).sort((a, b) => b.at.localeCompare(a.at));
  return {
    unread: list.filter((n) => !n.readAt).length,
    notices: list.slice(0, MAX_NOTICES).map(({ id, taskId, kind, title, body, at, readAt }) => ({ id, taskId, kind, title, body, at, read: !!readAt })),
  };
}

/** 確認済みにする。taskId ならそのタスクの分、feedback なら不具合・要望の分、all なら全部 */
export function readNotices(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as { taskId?: unknown; feedback?: unknown; all?: unknown };
  if (p.all !== true && p.feedback !== true && typeof p.taskId !== 'string') throw new AppError('BAD_REQUEST', '確認するお知らせの指定がありません');
  const now = deps.now().toISOString();
  for (const n of deps.db.notices.all()) {
    if (n.staffId === ctx.staff.id && !n.readAt && (p.all === true || (p.feedback === true && n.kind === 'feedback') || n.taskId === p.taskId)) deps.db.notices.update(n.id, { readAt: now });
  }
  return { unread: unreadCount(deps, ctx.staff) };
}

function tokenOf(payload: unknown): string {
  const t = (payload as { token?: unknown } | null)?.token;
  if (typeof t !== 'string' || t.length < 10 || t.length > 1000) throw new AppError('BAD_REQUEST', '通知の登録情報が正しくありません');
  return t;
}

/** この端末に通知を送れるようにする。同じ端末をほかの人が使っていたら、今の人に付け替える */
export function registerPush(deps: Deps, ctx: AuthContext, payload: unknown) {
  const fcmToken = tokenOf(payload);
  const label = (payload as { label?: unknown }).label;
  const cur = deps.db.pushTokens.find((t) => t.fcmToken === fcmToken);
  if (cur?.staffId !== ctx.staff.id) {
    if (cur) deps.db.pushTokens.remove((t) => t.fcmToken === fcmToken);
    deps.db.pushTokens.insert({
      staffId: ctx.staff.id,
      fcmToken,
      deviceLabel: typeof label === 'string' ? label.slice(0, 40) : '',
      createdAt: deps.now().toISOString(),
    });
    const old = deps.db.pushTokens
      .all()
      .filter((t) => t.staffId === ctx.staff.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(MAX_DEVICES)
      .map((t) => t.fcmToken);
    if (old.length) deps.db.pushTokens.remove((t) => old.includes(t.fcmToken));
  }
  return {};
}

export function unregisterPush(deps: Deps, payload: unknown) {
  const fcmToken = tokenOf(payload);
  deps.db.pushTokens.remove((t) => t.fcmToken === fcmToken);
  return {};
}

/** 自分の端末に試しの通知を送る（お知らせの一覧には残さない） */
export function testPush(deps: Deps, ctx: AuthContext) {
  const devices = deps.db.pushTokens.all().filter((t) => t.staffId === ctx.staff.id).length;
  if (!devices) throw new AppError('VALIDATION', '通知を受け取る端末がまだありません');
  deps.outbox?.push({
    id: `N${deps.crypto.randomHex(8)}`,
    staffId: ctx.staff.id,
    taskId: '',
    kind: 'test',
    title: '試しの通知',
    body: 'この通知が見えれば、設定は終わりです',
    at: deps.now().toISOString(),
    readAt: '',
  });
  return { devices };
}

/** その人の端末への通知を止める（無効化・PINの再発行のとき） */
export function revokePush(deps: Deps, staffId: string): void {
  deps.db.pushTokens.remove((t) => t.staffId === staffId);
}

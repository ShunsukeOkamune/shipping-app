// ヘルプの「不具合・要望」。だれでも送れる。読めるのは送った本人と管理者だけで、対応の状態と返事は管理者が入れる。
import type { Deps } from '../core/deps';
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, type Feedback, type FeedbackKind, type FeedbackStatus } from '../core/feedback';
import { AppError } from '../core/types';
import type { AuthContext } from './auth';
import { notifyFeedback } from './notices';

const MAX_LIST = 200;
const MAX_BODY = 2000;
const MAX_REPLY = 1000;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isKey = <T extends string>(o: Record<T, string>, v: unknown): v is T => typeof v === 'string' && Object.prototype.hasOwnProperty.call(o, v);

/** 画面に返す形。送った人の名前は、画面の担当者一覧に出ない人（無効にした人）でも分かるようにここで付ける */
function view(deps: Deps, f: Feedback) {
  return { ...f, staffName: deps.db.staff.find((s) => s.id === f.staffId)?.name ?? '' };
}

export function createFeedback(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as { kind?: unknown; body?: unknown; device?: unknown };
  if (!isKey<FeedbackKind>(FEEDBACK_KINDS, p.kind)) throw new AppError('VALIDATION', '種類を選んでください');
  if (typeof p.body === 'string' && p.body.trim().length > MAX_BODY) throw new AppError('VALIDATION', `内容は${MAX_BODY}文字までです`);
  const body = text(p.body, MAX_BODY);
  if (!body) throw new AppError('VALIDATION', '内容を入力してください');
  const now = deps.now().toISOString();
  const last = deps.db.feedback.all().reduce((m, f) => Math.max(m, Number(/^F(\d+)$/.exec(f.id)?.[1] ?? 0)), 0);
  const row: Feedback = {
    id: `F${String(last + 1).padStart(4, '0')}`,
    kind: p.kind,
    body,
    device: text(p.device, 100),
    staffId: ctx.staff.id,
    status: 'open',
    reply: '',
    createdAt: now,
    updatedAt: now,
  };
  deps.db.feedback.insert(row);
  // 管理者に知らせる。ロック画面に出るので、書いた内容は通知に入れない
  const admins = deps.db.staff.all().filter((s) => s.active && s.role === 'admin' && s.id !== ctx.staff.id);
  notifyFeedback(deps, row.id, admins.map((s) => s.id), `${FEEDBACK_KINDS[row.kind]}が届きました`, `${ctx.staff.name}さんから`);
  return view(deps, row);
}

/** 管理者は全員の分、ほかの人は自分が送った分だけ。新しい順 */
export function listFeedback(deps: Deps, ctx: AuthContext) {
  const list = deps.db.feedback
    .all()
    .filter((f) => ctx.staff.role === 'admin' || f.staffId === ctx.staff.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return { items: list.slice(0, MAX_LIST).map((f) => view(deps, f)) };
}

/** 対応の状態と返事を入れる（管理者だけ）。変わったら送った人に知らせる */
export function updateFeedback(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as { id?: unknown; status?: unknown; reply?: unknown };
  const cur = deps.db.feedback.find((f) => f.id === p.id);
  if (!cur) throw new AppError('NOT_FOUND', '報告が見つかりません');
  if (!isKey<FeedbackStatus>(FEEDBACK_STATUSES, p.status)) throw new AppError('VALIDATION', '対応の状態を選んでください');
  const reply = text(p.reply, MAX_REPLY);
  if (p.status === cur.status && reply === cur.reply) return view(deps, cur);
  const patch = { status: p.status, reply, updatedAt: deps.now().toISOString() };
  deps.db.feedback.update(cur.id, patch);
  const to = deps.db.staff.find((s) => s.id === cur.staffId && s.active && s.id !== ctx.staff.id);
  const replied = !!reply && reply !== cur.reply;
  if (to) {
    notifyFeedback(
      deps,
      cur.id,
      [to.id],
      replied ? `${FEEDBACK_KINDS[cur.kind]}に返事が届きました` : `${FEEDBACK_KINDS[cur.kind]}：${FEEDBACK_STATUSES[p.status]}になりました`,
      'ヘルプの「不具合・要望」で確認できます',
    );
  }
  return view(deps, { ...cur, ...patch });
}

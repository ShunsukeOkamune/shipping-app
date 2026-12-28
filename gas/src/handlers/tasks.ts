// タスク（受注・社内注文・業務タスク）の登録・変更・一覧・詳細・工程の変更・並べ替え。
import type { Deps } from '../core/deps';
import { isVisibility, AppError, type Task, type TaskItem, type TaskStatus, type TaskType, type Visibility } from '../core/types';
import { byOrder } from '../core/due';
import { isClockTime, isValidTime, timeKind } from '../core/shipping';
import {
  canCancel,
  draftDate,
  INITIAL_STATUS,
  isClosed,
  isCompleted,
  isDateString,
  isStatus,
  isTaskType,
  jstDate,
  nextStatuses,
  normalizeStatus,
  previousStatus,
  selectableStatuses,
  STATUS_LABELS,
} from '../core/workflow';
import { canSee, hasRole } from '../core/permissions';
import type { Actor, AnyContext, AuthContext } from './auth';
import { forgetNotices, notifyTask, unreadCount } from './notices';

/** 受付経路 */
export const CHANNELS = ['phone', 'fax', 'mail', 'line', 'messenger', 'other'] as const;

const MAX_ITEMS = 50;
const MAX_LIST = 500;

export interface TaskView extends Task {
  items: TaskItem[];
}

// ---------- 入力の確認 ----------

type Input = Record<string, unknown>;

function str(v: unknown, label: string, max: number, required = false): string {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new AppError('VALIDATION', `${label}の形式が正しくありません`);
  const s = v.trim();
  if (required && !s) throw new AppError('VALIDATION', `${label}を入力してください`);
  if (s.length > max) throw new AppError('VALIDATION', `${label}は${max}文字以内にしてください`);
  return s;
}

function date(v: unknown, label: string, required = false): string {
  if (v === undefined || v === null || v === '') {
    if (required) throw new AppError('VALIDATION', `${label}を入れてください`);
    return '';
  }
  if (!isDateString(v)) throw new AppError('VALIDATION', `${label}の日付が正しくありません`);
  return v;
}

function num(v: unknown, label: string, opts: { int?: boolean } = {}): number {
  if (v === undefined || v === null || v === '') return 0;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) throw new AppError('VALIDATION', `${label}は0以上の数で入れてください`);
  if (opts.int && !Number.isInteger(n)) throw new AppError('VALIDATION', `${label}は整数で入れてください`);
  if (n > 1_000_000) throw new AppError('VALIDATION', `${label}が大きすぎます`);
  return n;
}

function department(deps: Deps, v: unknown): string {
  if (typeof v !== 'string' || !deps.db.departments.find((d) => d.id === v)) {
    throw new AppError('VALIDATION', '部門を選んでください');
  }
  return v;
}

function assignees(deps: Deps, v: unknown, keep: string[] = []): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new AppError('VALIDATION', '担当者の指定が正しくありません');
  const ids = Array.from(new Set(v.filter((x): x is string => typeof x === 'string')));
  for (const id of ids) {
    const s = deps.db.staff.find((x) => x.id === id);
    // 無効になった人は新しくは選べないが、すでに担当になっている分は残してよい
    if (!s || (!s.active && !keep.includes(id))) {
      throw new AppError('VALIDATION', '担当者の指定が正しくありません');
    }
  }
  return ids;
}

function shippingMethod(deps: Deps, v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || !deps.db.shippingMethods.find((m) => m.id === v)) {
    throw new AppError('VALIDATION', '出荷方法の指定が正しくありません');
  }
  return v;
}

function channel(v: unknown): string {
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string' || !(CHANNELS as readonly string[]).includes(v)) {
    throw new AppError('VALIDATION', '受付経路の指定が正しくありません');
  }
  return v;
}

function link(v: unknown): string {
  const s = str(v, '元資料のリンク', 500);
  if (s && !/^https:\/\//.test(s)) throw new AppError('VALIDATION', '元資料のリンクは https:// で始まるURLにしてください');
  return s;
}

interface ItemInput {
  itemName: string;
  packSize: number;
  unit: string;
  quantity: number;
  packageCount: number;
  spare: number;
}

/**
 * 品目の行。必須は品名だけで、入り量・単位・数量・梱包数・予備は任意（2026-12-21 岡宗さんの指示）。
 * 例：ミカン 入り量5 単位kg 数量10 梱包数5 →「ミカン 5kg×10（5梱包）」
 */
function items(v: unknown, type: TaskType, draft = false): ItemInput[] {
  if (type === 'work') return [];
  if (draft && (v === undefined || v === null)) return [];
  if (!Array.isArray(v)) throw new AppError('VALIDATION', '品目を入れてください');
  const list = v
    .map((raw, i): ItemInput | null => {
      const r = (raw ?? {}) as Input;
      const no = `品目${i + 1}行目の`;
      const itemName = str(r.itemName, `${no}品名`, 100);
      const packSize = num(r.packSize, `${no}入り量`);
      const unit = str(r.unit, `${no}単位`, 20);
      const quantity = num(r.quantity, `${no}数量`);
      const packageCount = num(r.packageCount, `${no}梱包数`, { int: true });
      const spare = num(r.spare, `${no}予備`);
      // 何も入っていない行は無視する
      if (!itemName && !packSize && !quantity && !unit && !packageCount && !spare) return null;
      // 必須は品名だけ（注文内容があいまいなときも登録できるように。2026-12-21 岡宗さんの指示）
      if (!itemName) throw new AppError('VALIDATION', `${no}品名を入力してください`);
      return { itemName, packSize, unit, quantity, packageCount, spare };
    })
    .filter((x): x is ItemInput => x !== null);
  // 仮登録は品目が決まっていなくてもよい
  if (!list.length && !draft) throw new AppError('VALIDATION', '品目を1つ以上入れてください');
  if (list.length > MAX_ITEMS) throw new AppError('VALIDATION', `品目は${MAX_ITEMS}行までです`);
  return list;
}

/** 共有範囲。送ってこない古い画面からの変更では、今の範囲のままにする（知らないうちに全員に見えないように） */
function visibility(v: unknown, keep: Visibility): Visibility {
  if (v === undefined) return keep;
  if (!isVisibility(v)) throw new AppError('VALIDATION', '共有範囲を選んでください');
  return v;
}

/** 業務タスクの時間（その日の何時まで・何時から）。空でもよい */
function workTime(v: unknown): string {
  const s = str(v, '時間', 10);
  if (s && !isClockTime(s)) throw new AppError('VALIDATION', '時間は 14:30 のように24時間の形で入れてください');
  return s;
}

/** 業務タスクの「何時から」と「何時まで」。「何時から」を送ってこない古い画面からの変更では、今の値のままにする */
function workTimes(start: unknown, end: unknown, keepStart: string): { startTime: string; deliveryTime: string } {
  const startTime = start === undefined ? keepStart : workTime(start);
  const deliveryTime = workTime(end);
  if (startTime && deliveryTime && deliveryTime <= startTime) {
    throw new AppError('VALIDATION', '「何時まで」は「何時から」より後の時刻にしてください');
  }
  return { startTime, deliveryTime };
}

/** 時間指定。出荷方法で選べるものが変わる（core/shipping.ts）。時間指定のない方法なら空にする */
function deliveryTime(v: unknown, method: string): string {
  const s = str(v, '時間指定', 10);
  if (timeKind(method) === 'none') return '';
  if (!isValidTime(method, s)) {
    throw new AppError('VALIDATION', timeKind(method) === 'free' ? '時間指定は 14:30 のように24時間の形で入れてください' : '時間指定の選び方が正しくありません');
  }
  return s;
}

/**
 * 種別ごとに使う項目だけを取り出す。
 * 受注・社内注文は同じ項目（2026-12-21 岡宗さんの指示）。必須は「注文主または件名」と品目で、出荷予定日は「未定」にできない。
 * 仮登録（draft）は「注文主または件名」だけ必須で、出荷予定日・品目は未定でよい。
 */
function fields(deps: Deps, type: TaskType, p: Input, keepAssignees: string[] = [], draft = false, keepVisibility: Visibility = '', keepStart = '') {
  const shipping = type !== 'work';
  if (shipping && !draft && !p.shipDate) {
    throw new AppError('VALIDATION', '出荷予定日を入れてください（決まっていないときは「仮登録」にしてください）');
  }
  const shipDate = date(p.shipDate, type === 'work' ? '予定日' : '出荷予定日', !draft);
  const method = shipping ? shippingMethod(deps, p.shippingMethod) : '';
  return {
    // 受注は「注文主」、社内注文・業務タスクは「件名」に入れる
    title: str(p.title, type === 'work' ? '件名' : '注文主または件名', 100, type !== 'order'),
    department: department(deps, p.department),
    shipDate,
    customerName: type === 'order' ? str(p.customerName, '注文主または件名', 100, true) : '',
    shipToName: shipping ? str(p.shipToName, '納品先', 100) : '',
    orderDate: shipping ? date(p.orderDate, '受注日') : '',
    // 出荷予定日が未定なら、納品日も未定
    deliveryDate: shipping && shipDate ? date(p.deliveryDate, '納品日') : '',
    shippingMethod: method,
    ...(shipping ? { startTime: '', deliveryTime: deliveryTime(p.deliveryTime, method) } : workTimes(p.startTime, p.deliveryTime, keepStart)),
    channel: shipping ? channel(p.channel) : '',
    sourceLink: shipping ? link(p.sourceLink) : '',
    assignees: assignees(deps, p.assignees, keepAssignees),
    fieldNote: str(p.fieldNote, '備考', 1000),
    visibility: shipping ? ('' as const) : visibility(p.visibility, keepVisibility),
  };
}

// ---------- 共通 ----------

function nextTaskId(deps: Deps): string {
  let max = 0;
  const see = (id: string) => {
    const n = Number(/^T(\d+)$/.exec(id)?.[1] ?? 0);
    if (n > max) max = n;
  };
  for (const t of deps.db.tasks.all()) see(t.id);
  // 完全に削除した番号は使い回さない（前のタスクの履歴と混ざるため）
  for (const e of deps.db.auditLog.all()) if (e.action === 'task.delete') see(e.taskId);
  return `T${String(max + 1).padStart(5, '0')}`;
}

/** 以前の状態名で保存された行も、今の状態名で扱う。共有範囲の列がないころの行は「全員」 */
function norm(t: Task): Task {
  return { ...t, status: normalizeStatus(t.status), visibility: isVisibility(t.visibility) ? t.visibility : '', startTime: t.startTime || '' };
}

/** 見られないタスクは「見つかりません」にする（あることも知らせない） */
function getTask(deps: Deps, ctx: AnyContext, id: unknown): Task {
  const t = typeof id === 'string' ? deps.db.tasks.find((x) => x.id === id) : undefined;
  if (!t || !canSee(t, ctx.staff)) throw new AppError('NOT_FOUND', 'タスクが見つかりません。削除されたか、まだ読み込まれていない可能性があります');
  return norm(t);
}

function itemsOf(deps: Deps, taskId: string): TaskItem[] {
  return deps.db.taskItems.all().filter((i) => i.taskId === taskId);
}

function writeItems(deps: Deps, taskId: string, list: ItemInput[]): TaskItem[] {
  const old = itemsOf(deps, taskId);
  if (old.length) deps.db.taskItems.remove((i) => i.taskId === taskId);
  const rows = list.map((it, i) => ({
    id: `${taskId}-${i + 1}`,
    taskId,
    ...it,
    // 段階4：freee の明細IDは同じ並びの行に引き継ぐ
    freeeOrderLineId: old[i]?.freeeOrderLineId ?? '',
  }));
  // まとめて書き込む（1行ずつ書くより速い）
  deps.db.taskItems.insertMany(rows);
  return rows;
}

/** 履歴に残す内容（住所・電話はそもそも持たないので、そのまま残す） */
function forAudit(t: Partial<Task> & { items?: ItemInput[] }) {
  return t;
}

function audit(deps: Deps, actor: Actor, action: string, taskId: string, before: unknown, after: unknown) {
  deps.db.auditLog.insert({
    at: deps.now().toISOString(),
    who: actor.id,
    action,
    taskId,
    before: before === undefined ? '' : JSON.stringify(before),
    after: after === undefined ? '' : JSON.stringify(after),
  });
}

/** カレンダーなど外への反映。失敗しても操作は成功のまま返す */
export function runHooks(deps: Deps, task: Task, list: TaskItem[], onlyStaff?: string): Task {
  if (!deps.hooks?.afterChange) return task;
  try {
    const r = deps.hooks.afterChange(task, list, onlyStaff);
    if (r && r.calendarEventId !== undefined && r.calendarEventId !== task.calendarEventId) {
      deps.db.tasks.update(task.id, { calendarEventId: r.calendarEventId });
      return { ...task, calendarEventId: r.calendarEventId };
    }
  } catch (e) {
    deps.log?.(`外部への反映に失敗しました（${task.id}）: ${e instanceof Error ? e.message : String(e)}`);
  }
  return task;
}

function view(task: Task, list: TaskItem[], ctx: AnyContext): TaskView {
  if (ctx.device) {
    // 現場モニターには受付経路・元資料を出さない（取引先と送り先名は出す）
    return { ...task, channel: '', sourceLink: '', items: list };
  }
  return { ...task, items: list };
}

function conflict(): never {
  throw new AppError('CONFLICT', 'ほかの人が先に変更しました。画面を読み込み直してからもう一度操作してください');
}

// ---------- 操作 ----------

export function createTask(deps: Deps, ctx: AuthContext, payload: unknown, requestId?: string): TaskView {
  const p = (payload ?? {}) as Input;
  if (!isTaskType(p.type)) throw new AppError('VALIDATION', '種別を選んでください');
  const type = p.type;
  // 仮登録（受注・社内注文だけ）
  const draft = p.draft === true && type !== 'work';
  const f = fields(deps, type, p, [], draft);
  if (f.visibility === 'self') f.assignees = [ctx.actor.id];
  const list = items(p.items, type, draft);
  // 端末にたまっていた登録の送り直し。前に届いていれば、その内容を返す（6時間を過ぎると router の二重送信対策では見分けられないため）
  const rid = typeof requestId === 'string' ? requestId.slice(0, 80) : '';
  const same = rid ? deps.db.tasks.find((t) => t.requestId === rid && t.createdBy === ctx.actor.id) : undefined;
  if (same) {
    const had = itemsOf(deps, same.id);
    // 前回が途中で止まり、品目を書けていなかったときは書き足す
    return view(norm(same), had.length || !list.length ? had : writeItems(deps, same.id, list), ctx);
  }
  const now = deps.now().toISOString();
  const task: Task = {
    id: nextTaskId(deps),
    type,
    status: draft ? 'draft' : INITIAL_STATUS[type],
    sortKey: 0,
    startDate: '',
    freeeOrderId: '',
    freeeDeliveryId: '',
    freeeSyncStatus: '',
    calendarEventId: '',
    createdBy: ctx.actor.id,
    createdAt: now,
    completedBy: '',
    completedAt: '',
    updatedAt: now,
    version: 1,
    requestId: rid,
    ...f,
  };
  deps.db.tasks.insert(task);
  const rows = writeItems(deps, task.id, list);
  audit(deps, ctx.actor, 'task.create', task.id, undefined, forAudit({ ...f, type, status: task.status, items: list }));
  const saved = runHooks(deps, task, rows);
  notifyTask(deps, { before: null, after: saved, items: rows, actor: ctx.actor });
  return view(saved, rows, ctx);
}

export function updateTask(deps: Deps, ctx: AuthContext, payload: unknown): TaskView {
  const p = (payload ?? {}) as Input;
  const task = getTask(deps, ctx, p.id);
  if (p.version !== task.version) conflict();
  if (task.status === 'cancelled') {
    throw new AppError('VALIDATION', 'キャンセルしたタスクは変更できません。1段戻してから変更してください');
  }
  // 仮登録は、register: true で本登録（未着手）にする。そのときは本登録と同じ確認をする
  const register = task.status === 'draft' && p.register === true;
  const draft = task.status === 'draft' && !register;
  const f = fields(deps, task.type, p, task.assignees, draft, task.visibility, task.startTime);
  // 自分に見えなくなる切り替えは止める（ほかの人が登録したタスクを、担当でない人が隠してしまわないように）
  if (f.visibility === 'self') f.assignees = [task.createdBy];
  if (f.visibility !== task.visibility && !canSee({ ...task, ...f }, ctx.staff)) {
    if (f.visibility === 'self') throw new AppError('VALIDATION', '「自分だけ」にできるのは、自分が登録したタスクだけです');
    throw new AppError('VALIDATION', 'ほかの人が登録したタスクです。「関係者だけ」にするには、自分も担当者に入れてください');
  }
  const list = items(p.items, task.type, draft);

  const before: Partial<Task> & { items?: ItemInput[] } = {};
  const after: Partial<Task> & { items?: ItemInput[] } = {};
  for (const k of Object.keys(f) as (keyof typeof f)[]) {
    if (JSON.stringify(task[k]) !== JSON.stringify(f[k])) {
      (before as Record<string, unknown>)[k] = task[k];
      (after as Record<string, unknown>)[k] = f[k];
    }
  }
  const oldItems = itemsOf(deps, task.id).map(({ itemName, packSize, unit, quantity, packageCount, spare }) => ({
    itemName,
    packSize: packSize || 0,
    unit,
    quantity,
    packageCount,
    spare,
  }));
  const itemsChanged = JSON.stringify(oldItems) !== JSON.stringify(list);
  if (itemsChanged) {
    before.items = oldItems;
    after.items = list;
  }

  const patch: Partial<Task> = { ...f, updatedAt: deps.now().toISOString(), version: task.version + 1 };
  if (register) {
    patch.status = INITIAL_STATUS[task.type];
    before.status = task.status;
    after.status = patch.status;
  }
  // 本登録したときと、出荷予定日を変えたときは、その日のまとまりの一番下に入れる
  if (register || f.shipDate !== task.shipDate) patch.sortKey = deps.now().getTime();
  deps.db.tasks.update(task.id, patch);
  const rows = itemsChanged ? writeItems(deps, task.id, list) : itemsOf(deps, task.id);
  if (Object.keys(after).length) audit(deps, ctx.actor, 'task.update', task.id, forAudit(before), forAudit(after));
  const saved = runHooks(deps, { ...task, ...patch }, rows);
  notifyTask(deps, { before: task, after: saved, items: rows, itemsChanged, actor: ctx.actor });
  return view(saved, rows, ctx);
}

/** キャンセルする前の状態を履歴から探す */
function cancelledFrom(deps: Deps, taskId: string): TaskStatus | null {
  const entries = deps.db.auditLog.all().filter((e) => e.taskId === taskId && e.action === 'task.transition');
  for (let i = entries.length - 1; i >= 0; i--) {
    try {
      const a = JSON.parse(entries[i].after) as { status?: string };
      const b = JSON.parse(entries[i].before) as { status?: string };
      const prev = b.status ? normalizeStatus(b.status) : '';
      if (a.status === 'cancelled' && isStatus(prev)) return prev;
    } catch {
      // 読めない行は飛ばす
    }
  }
  return null;
}

/**
 * 状態を変える。action:
 * - set：工程の中の好きな状態にする（to で指定。スマホの横並びボタン）
 * - advance：次の状態に進める（現場モニター）
 * - back：1段戻す（キャンセルからは、キャンセル前の状態に戻す）
 * - cancel：キャンセルにする
 * from には画面に表示していた状態を送る。ほかの人が先に変えていたら CONFLICT にする
 * （モニターとスマホで同時に押したときに、二重に進まないようにするため）。
 */
export function transitionTask(deps: Deps, ctx: AnyContext, payload: unknown): TaskView {
  const p = (payload ?? {}) as Input;
  const task = getTask(deps, ctx, p.id);
  if (ctx.device && task.department !== ctx.device.department) {
    throw new AppError('FORBIDDEN', 'このモニターの部門のタスクではありません');
  }
  if (typeof p.from !== 'string' || normalizeStatus(p.from) !== task.status) {
    throw new AppError('CONFLICT', `ほかの人が先に「${STATUS_LABELS[task.status]}」にしています。画面を読み込み直しました`);
  }

  let to: TaskStatus | null = null;
  if (p.action === 'set') {
    if (!isStatus(p.to) || !selectableStatuses(task).includes(p.to)) {
      throw new AppError(
        'VALIDATION',
        task.status === 'cancelled'
          ? 'キャンセル中です。先に「キャンセルを取り消す」で戻してください'
          : task.status === 'draft'
            ? 'まだ仮登録です。詳細の「内容を変更」から本登録してください'
            : 'その状態にはできません',
      );
    }
    if (p.to === task.status) return view(task, itemsOf(deps, task.id), ctx);
    to = p.to;
  } else if (p.action === 'advance') {
    const options = nextStatuses(task.type, task.status);
    to = p.to === undefined ? (options[0] ?? null) : isStatus(p.to) && options.includes(p.to) ? p.to : null;
    if (!to) throw new AppError('VALIDATION', 'この状態からは進められません');
  } else if (p.action === 'back') {
    to = previousStatus(task, {
      cancelledFrom: task.status === 'cancelled' ? cancelledFrom(deps, task.id) : null,
    });
    if (!to) throw new AppError('VALIDATION', 'これより前には戻せません');
  } else if (p.action === 'cancel') {
    if (ctx.device) throw new AppError('FORBIDDEN', 'キャンセルはスマホかPCから行ってください');
    if (!canCancel(task)) throw new AppError('VALIDATION', 'この状態ではキャンセルできません');
    to = 'cancelled';
  } else {
    throw new AppError('BAD_REQUEST', '操作の指定が正しくありません');
  }

  const now = deps.now();
  const patch: Partial<Task> = { status: to, updatedAt: now.toISOString(), version: task.version + 1 };
  if (isCompleted({ type: task.type, status: to })) {
    patch.completedBy = ctx.actor.id;
    patch.completedAt = now.toISOString();
  } else if (task.completedAt) {
    patch.completedBy = '';
    patch.completedAt = '';
  }
  // 作業を始めた日（カレンダーで作業中の期間を出すため）
  if (to === 'doing' && !task.startDate) patch.startDate = jstDate(now);
  if (to === 'todo') patch.startDate = '';
  deps.db.tasks.update(task.id, patch);
  audit(deps, ctx.actor, 'task.transition', task.id, { status: task.status }, { status: to, op: p.action });
  const next = { ...task, ...patch };
  const rows = itemsOf(deps, task.id);
  const saved = runHooks(deps, next, rows);
  notifyTask(deps, { before: task, after: saved, items: rows, actor: ctx.actor });
  return view(saved, rows, ctx);
}

/** 終わった日（発送済・完了は完了日時、キャンセルは最後に更新した日時）の日本時間の日付 */
function closedDate(t: Task): string {
  const at = t.completedAt || t.updatedAt;
  return at ? jstDate(new Date(at)) : '';
}

/**
 * 一覧。scope:
 * - open：終わっていないもの（出荷予定日順）
 * - today：予定日が今日のもの（終わったものも含む）と、予定日を過ぎて終わっていないもの・今日終わったもの
 * - closed：発送済・完了・キャンセル（履歴。終わった日の新しい順）
 * today のとき tomorrow: true を付けると、予定日が明日のものも一緒に返し、明日の日付を tomorrow に入れる
 */
export function listTasks(deps: Deps, ctx: AnyContext, payload: unknown) {
  const p = (payload ?? {}) as Input;
  const today = jstDate(deps.now());
  let scope = p.scope === 'today' || p.scope === 'closed' ? p.scope : 'open';
  let dept = typeof p.department === 'string' && p.department ? p.department : '';
  if (ctx.device) {
    // 現場モニターは自分の部門だけ。本日・これからの予定（open）・履歴（closed）を見られる。指定がなければ本日
    if (p.scope === undefined) scope = 'today';
    dept = ctx.device.department;
  }
  const tomorrow = scope === 'today' && p.tomorrow === true ? jstDate(new Date(deps.now().getTime() + 86_400_000)) : '';
  const types = Array.isArray(p.types) ? p.types.filter(isTaskType) : [];
  const from = isDateString(p.from) ? p.from : '';
  const to = isDateString(p.to) ? p.to : '';
  const q = typeof p.q === 'string' ? p.q.trim().toLowerCase() : '';

  const all = deps.db.tasks.all().map(norm);
  const itemMap = new Map<string, TaskItem[]>();
  for (const it of deps.db.taskItems.all()) {
    const l = itemMap.get(it.taskId);
    if (l) l.push(it);
    else itemMap.set(it.taskId, [it]);
  }

  let list = all.filter((t) => {
    if (!canSee(t, ctx.staff)) return false;
    if (dept && t.department !== dept) return false;
    if (types.length && !types.includes(t.type)) return false;
    if (scope === 'open') return !isClosed(t);
    if (scope === 'today') {
      // 仮登録は、受注日（なければ登録した日）から本登録するまで毎日出す
      if (t.status === 'draft') return draftDate(t) <= today;
      if (t.shipDate === today || (tomorrow && t.shipDate === tomorrow)) return true;
      // 予定日を過ぎたものは、終わっていないか、今日終わったものを出す（遅れて今日発送した分が消えないように）
      return t.shipDate < today && (!isClosed(t) || closedDate(t) === today);
    }
    // closed
    if (!isClosed(t)) return false;
    const d = closedDate(t);
    if (from && d < from) return false;
    if (to && d > to) return false;
    if (q) {
      const names = (itemMap.get(t.id) ?? []).map((i) => i.itemName).join(' ');
      const hay = `${t.title} ${t.customerName} ${t.shipToName} ${names}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (scope === 'closed') {
    list.sort((a, b) => (closedDate(b) + b.updatedAt).localeCompare(closedDate(a) + a.updatedAt));
  } else {
    // 仮登録を先に、あとは出荷予定日ごとに、時刻の早い順、並べ替えた順（新しく登録したものは下）
    const rank = (t: Task) => (t.status === 'draft' ? 0 : 1);
    list.sort((a, b) => rank(a) - rank(b) || a.shipDate.localeCompare(b.shipDate) || byOrder(a, b));
  }
  const truncated = list.length > MAX_LIST;
  if (truncated) list = list.slice(0, MAX_LIST);
  return {
    today,
    ...(tomorrow ? { tomorrow } : {}),
    truncated,
    tasks: list.map((t) => view(t, itemMap.get(t.id) ?? [], ctx)),
    // 未確認のお知らせの数（上の帯の印）
    ...(ctx.staff ? { unread: unreadCount(deps, ctx.staff) } : {}),
  };
}

/**
 * 並べ替え。ids に画面のまとまり（同じ日付など）の新しい並びを送ると、全員の画面でこの順番になる。
 * 手で並べたものは 1, 2, 3… になるので、あとから登録したもの（登録時刻の値）はその下に入る。
 * 内容の変更ではないので version は上げない（編集中の人とぶつからないように）。
 */
export function reorderTasks(deps: Deps, ctx: AnyContext, payload: unknown) {
  const p = (payload ?? {}) as Input;
  if (!Array.isArray(p.ids) || !p.ids.length || p.ids.length > MAX_LIST || !p.ids.every((x) => typeof x === 'string')) {
    throw new AppError('BAD_REQUEST', '並べ替えの指定が正しくありません');
  }
  const ids = Array.from(new Set(p.ids as string[]));
  const tasks = ids.map((id) => getTask(deps, ctx, id));
  if (ctx.device && tasks.some((t) => t.department !== ctx.device!.department)) {
    throw new AppError('FORBIDDEN', 'このモニターの部門のタスクではありません');
  }
  tasks.forEach((t, i) => {
    if (t.sortKey !== i + 1) deps.db.tasks.update(t.id, { sortKey: i + 1 });
  });
  return { ids };
}

/**
 * 完全に削除する（テストの注文や、間違えて登録したもの）。元に戻せない。
 * 管理者はどの部門でも、主担当は自分の部門だけ。カレンダーの予定を消せなければ、削除もしない（予定だけ残さないため）。
 * だれがいつ何を消したかは AuditLog に残す。
 */
export function deleteTask(deps: Deps, ctx: AuthContext, payload: unknown): { id: string } {
  const p = (payload ?? {}) as Input;
  const task = getTask(deps, ctx, p.id);
  if (!hasRole(ctx.staff.role, 'admin') && !ctx.staff.departments.includes(task.department)) {
    throw new AppError('FORBIDDEN', '自分の部門のタスクだけ削除できます');
  }
  if (p.version !== task.version) conflict();
  const list = itemsOf(deps, task.id);
  try {
    deps.hooks?.beforeDelete?.(task);
  } catch (e) {
    deps.log?.(`カレンダーの予定を消せませんでした（${task.id}）: ${e instanceof Error ? e.message : String(e)}`);
    throw new AppError('SERVER_ERROR', 'カレンダーの予定を消せなかったため、削除しませんでした。少し待ってからもう一度お試しください');
  }
  audit(deps, ctx.actor, 'task.delete', task.id, { ...task, items: list }, undefined);
  deps.db.taskItems.remove((i) => i.taskId === task.id);
  deps.db.tasks.remove((t) => t.id === task.id);
  forgetNotices(deps, task.id);
  return { id: task.id };
}

/** 詳細。明細と変更履歴（操作した人の名前つき）を返す */
export function getTaskDetail(deps: Deps, ctx: AuthContext, payload: unknown) {
  const p = (payload ?? {}) as Input;
  const task = getTask(deps, ctx, p.id);
  const names = new Map<string, string>();
  deps.db.staff.all().forEach((s) => names.set(s.id, s.name));
  deps.db.devices.all().forEach((d) => names.set(d.id, `モニター：${d.name}`));
  const history = deps.db.auditLog
    .all()
    .filter((e) => e.taskId === task.id)
    .map((e) => ({
      at: e.at,
      who: e.who,
      whoName: names.get(e.who) ?? e.who,
      action: e.action,
      before: safeJson(e.before),
      after: safeJson(e.after),
    }))
    .reverse();
  return {
    task: view(task, itemsOf(deps, task.id), ctx),
    history,
    canBack: !!previousStatus(task, {
      cancelledFrom: task.status === 'cancelled' ? cancelledFrom(deps, task.id) : null,
    }),
  };
}

function safeJson(s: string): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

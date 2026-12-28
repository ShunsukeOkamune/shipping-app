// 詳細：全項目、明細、状態の変更（横並びボタン・キャンセル・キャンセルの取り消し）、変更履歴。
// 前回開いたときの内容をすぐ表示し、裏で最新に読み直す。
import { workTimeText } from '../../../gas/src/core/due';
import { deliveryText } from '../../../gas/src/core/shipping';
import type { Visibility } from '../../../gas/src/core/types';
import { finalStatus, isStatus, normalizeStatus } from '../../../gas/src/core/workflow';
import { ApiError, call, isDown } from '../api';
import { forgetTask, getCached, setCached } from '../cache';
import { goHome } from '../nav';
import { readTaskNotices } from '../notices';
import { deptName, state } from '../state';
import {
  canCancel,
  cancelInBackground,
  CHANNEL_LABELS,
  deleteInBackground,
  deptBadge,
  fmtDate,
  fmtDateTime,
  itemsList,
  methodName,
  staffName,
  STATUS_LABELS,
  statusBar,
  statusPill,
  taskHeading,
  TYPE_LABELS,
  VISIBILITY_LABELS,
  waitingCancelFrom,
  waitSaving,
  withPending,
  type TaskView,
} from '../tasks';
import { confirmDialog, h, mount, toast } from '../ui';

interface HistoryEntry {
  at: string;
  whoName: string;
  action: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface Detail {
  task: TaskView;
  history: HistoryEntry[];
  canBack: boolean;
}

/** 詳細を端末に覚えておく（登録直後や一覧から開いたとき、すぐ出すため） */
export function cacheDetail(d: Detail): void {
  setCached(`detail.${d.task.id}`, d);
}

const FIELD_LABELS: Record<string, string> = {
  title: '件名',
  department: '部門',
  shipDate: '予定日',
  customerName: '注文主',
  shipToName: '納品先',
  orderDate: '受注日',
  deliveryDate: '納品日',
  shippingMethod: '出荷方法',
  startTime: '何時から',
  deliveryTime: '時間指定・何時まで',
  channel: '受付経路',
  sourceLink: '元資料',
  assignees: '担当者',
  visibility: '共有範囲',
  fieldNote: '備考',
  items: '品目',
  status: '状態',
};

function fieldValue(k: string, v: unknown): string {
  if (k === 'visibility') return VISIBILITY_LABELS[(v || '') as Visibility] ?? '';
  if (v === '' || v === null || v === undefined) return '（なし）';
  if (k === 'department') return deptName(String(v));
  if (k === 'status') return statusLabel(v);
  if (k === 'shippingMethod') return methodName(String(v));
  if (k === 'channel') return CHANNEL_LABELS[String(v)] ?? String(v);
  if (k === 'assignees' && Array.isArray(v)) return v.length ? v.map((x) => staffName(String(x))).join('・') : '（なし）';
  if (k === 'items' && Array.isArray(v)) return `${v.length}行`;
  if (k.endsWith('Date')) return fmtDate(String(v));
  return String(v);
}

function statusLabel(v: unknown): string {
  return typeof v === 'string' ? (STATUS_LABELS[normalizeStatus(v)] ?? v) : '';
}

function historyText(e: HistoryEntry): string {
  const a = e.after ?? {};
  const b = e.before ?? {};
  if (e.action === 'task.create') return '登録';
  if (e.action === 'task.transition') {
    const op = a.op === 'back' ? '（戻す）' : a.op === 'cancel' ? '（キャンセル）' : '';
    return `${statusLabel(b.status)} → ${statusLabel(a.status)}${op}`;
  }
  if (e.action === 'task.update') {
    if (b.status === 'draft' && a.status && a.status !== 'draft') return '本登録';
    return Object.keys(a)
      .map((k) => (k === 'items' || k === 'fieldNote' || k === 'shipTo' ? `${FIELD_LABELS[k] ?? '送り先'}を変更` : `${FIELD_LABELS[k] ?? k}：${fieldValue(k, b[k])} → ${fieldValue(k, a[k])}`))
      .join('、');
  }
  return e.action;
}

function row(label: string, value: string | Node | null | undefined): HTMLElement | null {
  if (value === null || value === undefined || value === '') return null;
  return h('div', { class: 'dl-row' }, h('dt', {}, label), h('dd', {}, value));
}

export function renderDetail(main: HTMLElement, id: string): void {
  let current = getCached<Detail>(`detail.${id}`);
  let refreshTimer = 0;
  if (current) draw(current, true);
  else mount(main, h('p', { class: 'center muted' }, '読み込み中…'));

  function load() {
    // 変更を裏で保存している間は、保存が終わってから読む（古い内容に戻って見えないように）
    waitSaving(id)
      .then(() => call<Detail>('tasks.get', { id }))
      .then((d) => {
        if (!main.isConnected) return;
        current = d;
        cacheDetail(d);
        void readTaskNotices(id);
        draw(d, false);
      })
      .catch((e: unknown) => {
        if (!main.isConnected) return;
        // 削除された・自分には見えなくなったタスクは、覚えている内容も消す
        if (e instanceof ApiError && e.code === 'NOT_FOUND') {
          forgetTask(id);
          current = null;
        }
        // 電波がないときは、上の帯で知らせている
        if (current && isDown()) draw(current, true);
        else if (current) toast(e instanceof Error ? e.message : '最新の内容を読み込めませんでした', 'error');
        else mount(main, h('div', { class: 'page' }, h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした')));
      });
  }

  /** 状態を変えたら、その場で表示を変え、少し置いてから履歴ごと読み直す */
  function onChanged(updated?: TaskView) {
    if (updated && current) {
      current = { ...current, task: updated, canBack: false };
      draw(current, true);
    }
    clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(load, updated ? 2500 : 0);
  }

  function draw({ task, history: entries, canBack }: Detail, stale: boolean) {
    const t = withPending(task); // 保存待ちの変更を重ねる
    const unsentCancel = waitingCancelFrom(id);
    const draft = t.status === 'draft';
    // 状態を戻すときは横並びのボタンを押せばよいので「1段戻す」は置かない（岡宗さんの指示）。
    // キャンセル中は横並びのボタンが使えないので、「キャンセルを取り消す」だけ出す
    const backBtn =
      (canBack || unsentCancel) && t.status === 'cancelled'
        ? h(
            'button',
            {
              class: 'btn',
              onclick: async () => {
                const ok = await confirmDialog('キャンセルを取り消して、元の状態に戻しますか？', 'キャンセルを取り消す');
                if (!ok) return;
                // 戻る先の状態は、履歴の中のいちばん新しいキャンセルの、前の状態
                const from = entries.find((e) => e.action === 'task.transition' && e.after?.status === 'cancelled')?.before?.status;
                const to = unsentCancel ?? (typeof from === 'string' ? normalizeStatus(from) : null);
                cancelInBackground(t, 'back', isStatus(to) ? to : null);
                goHome();
              },
            },
            'キャンセルを取り消す',
          )
        : null;
    const cancelBtn = canCancel(t)
      ? h(
          'button',
          {
            class: 'btn danger-outline',
            onclick: async () => {
              const ok = await confirmDialog(
                `「${taskHeading(t)}」をキャンセルにしますか？\n間違えた場合は詳細画面の「キャンセルを取り消す」で元に戻せます。`,
                'キャンセルにする',
                true,
              );
              if (!ok) return;
              cancelInBackground(t, 'cancel', 'cancelled');
              goHome();
            },
          },
          'キャンセルにする',
        )
      : null;

    // 完全に削除：管理者はすべて、主担当は自分の部門だけ（サーバーでも確かめる）。押し間違えないよう一番下に置く
    const me = state.me;
    const mayDelete = me?.role === 'admin' || (me?.role === 'lead' && me.departments.includes(t.department));
    const deleteBtn = h('button', { type: 'button', class: 'btn danger-outline block' }, '完全に削除する') as HTMLButtonElement;
    deleteBtn.addEventListener('click', async () => {
      const yes = await confirmDialog(
        `「${taskHeading(t)}」（${t.id}）を完全に削除しますか？\n元に戻せません。カレンダーの予定も消えます。`,
        '完全に削除する',
        true,
        'キャンセル',
      );
      if (!yes) return;
      clearTimeout(refreshTimer);
      deleteInBackground(withPending(current?.task ?? t));
      goHome();
    });

    mount(
      main,
      h(
        'div',
        { class: 'page narrow' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn link back-link',
            onclick: goHome,
          },
          '← 戻る',
        ),
        h('div', { class: 'row-between' }, h('div', {}, deptBadge(t.department), h('span', { class: 'badge' }, TYPE_LABELS[t.type])), statusPill(t.status)),
        h('h1', { class: 'page-title' }, taskHeading(t)),
        statusBar(t, onChanged, { big: true }),
        draft
          ? h(
              'div',
              { class: 'note-box' },
              h('p', {}, '仮登録です。出荷予定日・品目などが決まったら本登録してください。'),
              h('a', { class: 'btn primary block', href: `#/task/${t.id}/edit` }, '内容を変更して本登録する'),
            )
          : null,
        // 仮登録は上の緑のボタンから変更するので「内容を変更」は出さない（2026-12-21 岡宗さんの指示）
        h(
          'div',
          { class: 'detail-actions' },
          backBtn,
          cancelBtn,
          t.status !== 'cancelled' && t.status !== 'draft' ? h('a', { class: 'btn', href: `#/task/${t.id}/edit` }, '内容を変更') : null,
        ),
        t.items.length ? h('div', { class: 'card' }, h('h2', { class: 'section-title first' }, '品目'), itemsList(t, 'task-items big')) : null,
        h(
          'dl',
          { class: 'card dl' },
          row(t.type === 'work' ? '予定日' : '出荷予定日', t.shipDate ? fmtDate(t.shipDate) : '未定'),
          row('時間', t.type === 'work' ? workTimeText(t) : ''),
          row('開始日', t.startDate ? fmtDate(t.startDate) : ''),
          row('件名', t.type === 'order' ? t.title : ''),
          row('納品先', t.shipToName),
          row('出荷方法', t.type === 'work' ? '' : deliveryText(t, t.shippingMethod ? methodName(t.shippingMethod) : '')),
          row('担当者', t.assignees.map(staffName).join('・')),
          row('共有範囲', t.visibility === 'private' ? '関係者だけ（登録した人・担当者・管理者）' : t.visibility === 'self' ? '自分だけ（ほかの人には見えません）' : ''),
          row('備考', t.fieldNote),
          row('受注日', t.orderDate ? fmtDate(t.orderDate) : ''),
          row('納品日', t.deliveryDate ? fmtDate(t.deliveryDate) : ''),
          row('受付経路', CHANNEL_LABELS[t.channel] ?? ''),
          row('元資料', t.sourceLink ? h('a', { href: t.sourceLink, target: '_blank', rel: 'noopener' }, '開く') : ''),
          row('登録', `${staffName(t.createdBy)}　${fmtDateTime(t.createdAt)}`),
          row(STATUS_LABELS[finalStatus(t.type)], t.completedAt ? `${staffName(t.completedBy)}　${fmtDateTime(t.completedAt)}` : ''),
          row('番号', t.id),
        ),
        h(
          'div',
          { class: 'card' },
          h('h2', { class: 'section-title first' }, '変更履歴'),
          entries.length
            ? h(
                'ol',
                { class: 'history' },
                entries.map((e) => h('li', {}, h('span', { class: 'muted' }, `${fmtDateTime(e.at)} ${e.whoName}`), h('br'), historyText(e))),
              )
            : stale
              ? null
              : h('p', { class: 'muted' }, '履歴はありません'),
          stale ? h('p', { class: 'muted small' }, isDown() ? '電波がないため、前回読み込んだ内容を出しています' : '最新の内容を読み込み中…') : null,
        ),
        mayDelete ? deleteBtn : null,
      ),
    );
  }

  load();
}

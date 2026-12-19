// 詳細：全項目、明細、工程の変更（進める・1段戻す・キャンセル）、変更履歴。
import { call } from '../api';
import { deptName } from '../state';
import {
  advanceButtons,
  canCancel,
  cancelTask,
  CHANNEL_LABELS,
  deptBadge,
  fmtDate,
  fmtDateTime,
  itemText,
  methodName,
  staffName,
  STATUS_LABELS,
  statusPill,
  taskHeading,
  transition,
  TYPE_LABELS,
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

interface Detail {
  task: TaskView;
  history: HistoryEntry[];
  canBack: boolean;
}

const FIELD_LABELS: Record<string, string> = {
  title: '件名',
  department: '部門',
  shipDate: '予定日',
  customerName: '取引先・送り先の名前',
  shipTo: '送り先',
  orderDate: '受注日',
  deliveryDate: '納品日',
  shippingMethod: '出荷方法',
  channel: '受付経路',
  sourceLink: '元資料',
  assignees: '担当者',
  fieldNote: '現場メモ',
  items: '品目',
};

function fieldValue(k: string, v: unknown): string {
  if (v === '' || v === null || v === undefined) return '（なし）';
  if (k === 'department') return deptName(String(v));
  if (k === 'shippingMethod') return methodName(String(v));
  if (k === 'channel') return CHANNEL_LABELS[String(v)] ?? String(v);
  if (k === 'assignees' && Array.isArray(v)) return v.length ? v.map((x) => staffName(String(x))).join('・') : '（なし）';
  if (k === 'items' && Array.isArray(v)) return `${v.length}行`;
  if (k.endsWith('Date')) return fmtDate(String(v));
  return String(v);
}

function historyText(e: HistoryEntry): string {
  const a = e.after ?? {};
  const b = e.before ?? {};
  if (e.action === 'task.create') return '登録';
  if (e.action === 'task.transition') {
    const op = a.op === 'back' ? '（1段戻す）' : a.op === 'cancel' ? '（キャンセル）' : '';
    const from = STATUS_LABELS[b.status as keyof typeof STATUS_LABELS] ?? b.status;
    const to = STATUS_LABELS[a.status as keyof typeof STATUS_LABELS] ?? a.status;
    return `${from} → ${to}${op}`;
  }
  if (e.action === 'task.update') {
    return Object.keys(a)
      .map((k) => (k === 'items' || k === 'shipTo' || k === 'fieldNote' ? `${FIELD_LABELS[k] ?? k}を変更` : `${FIELD_LABELS[k] ?? k}：${fieldValue(k, b[k])} → ${fieldValue(k, a[k])}`))
      .join('、');
  }
  return e.action;
}

function row(label: string, value: string | Node | null | undefined): HTMLElement | null {
  if (value === null || value === undefined || value === '') return null;
  return h('div', { class: 'dl-row' }, h('dt', {}, label), h('dd', {}, value));
}

export function renderDetail(main: HTMLElement, id: string): void {
  mount(main, h('p', { class: 'center muted' }, '読み込み中…'));
  const reload = () => renderDetail(main, id);

  call<Detail>('tasks.get', { id })
    .then(({ task: t, history: entries, canBack }) => {
      const backBtn = canBack
        ? h(
            'button',
            {
              class: 'btn',
              onclick: async () => {
                const ok = await confirmDialog(`「${STATUS_LABELS[t.status]}」から1段戻しますか？`, '1段戻す');
                if (!ok) return;
                const r = await transition(t, 'back');
                if (r) toast(`${STATUS_LABELS[r.status]}に戻しました`);
                reload();
              },
            },
            '1段戻す',
          )
        : null;
      const cancelBtn = canCancel(t.type, t.status)
        ? h(
            'button',
            {
              class: 'btn danger-outline',
              onclick: async () => {
                const r = await cancelTask(t);
                if (r) toast('キャンセルにしました');
                reload();
              },
            },
            'キャンセルにする',
          )
        : null;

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
              onclick: () => (history.length > 1 ? history.back() : (location.hash = '#/')),
            },
            '← 戻る',
          ),
          h('div', { class: 'row-between' }, h('div', {}, deptBadge(t.department), h('span', { class: 'badge' }, TYPE_LABELS[t.type])), statusPill(t.status)),
          h('h1', { class: 'page-title' }, taskHeading(t)),
          advanceButtons(t, reload, { big: true }),
          h('div', { class: 'detail-actions' }, backBtn, cancelBtn, t.status !== 'cancelled' ? h('a', { class: 'btn', href: `#/task/${t.id}/edit` }, '内容を変更') : null),
          t.items.length
            ? h('div', { class: 'card' }, h('h2', { class: 'section-title first' }, '品目'), h('ul', { class: 'task-items big' }, t.items.map((i) => h('li', {}, itemText(i)))))
            : null,
          h(
            'dl',
            { class: 'card dl' },
            row(t.type === 'work' ? '予定日' : '出荷予定日', fmtDate(t.shipDate)),
            row('開始日', t.startDate ? fmtDate(t.startDate) : ''),
            row('件名', t.type === 'order' ? t.title : ''),
            t.type === 'own' ? row('送り先の名前', t.customerName) : null,
            row('送り先', t.shipTo),
            row('出荷方法', t.shippingMethod ? methodName(t.shippingMethod) : ''),
            row('担当者', t.assignees.map(staffName).join('・')),
            row('現場メモ', t.fieldNote),
            row('受注日', t.orderDate ? fmtDate(t.orderDate) : ''),
            row('納品日', t.deliveryDate ? fmtDate(t.deliveryDate) : ''),
            row('受付経路', CHANNEL_LABELS[t.channel] ?? ''),
            row('元資料', t.sourceLink ? h('a', { href: t.sourceLink, target: '_blank', rel: 'noopener' }, '開く') : ''),
            row('登録', `${staffName(t.createdBy)}　${fmtDateTime(t.createdAt)}`),
            row(t.type === 'work' ? '完了' : '発送', t.completedAt ? `${staffName(t.completedBy)}　${fmtDateTime(t.completedAt)}` : ''),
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
              : h('p', { class: 'muted' }, '履歴はありません'),
          ),
        ),
      );
    })
    .catch((e: unknown) => {
      mount(main, h('div', { class: 'page' }, h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした')));
    });
}

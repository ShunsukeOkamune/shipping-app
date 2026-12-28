// 履歴：発送済・完了・キャンセルを、期間・部門・種別・注文主や品目で探す。
import { jstDate } from '../../../gas/src/core/workflow';
import { call, isDown } from '../api';
import { NS } from '../ns';
import { state } from '../state';
import { applyPending, isClosed, onSaved, taskCard, TYPE_LABELS, type TaskList } from '../tasks';
import { busy, h, mount, toast } from '../ui';

/** 探す条件。詳細を見て戻ったときに同じ条件で出す（アプリを開いている間だけ覚える） */
const COND_KEY = `${NS}historyCond`;

/** 直前に探した結果。同じ条件で開き直したとき、読み込みを待たずに出す（アプリを開いている間だけ） */
let last: { key: string; list: TaskList } | null = null;

export function renderHistory(main: HTMLElement): () => void {
  const now = new Date();
  const from = h('input', { type: 'date', value: jstDate(new Date(now.getTime() - 30 * 86_400_000)), 'aria-label': 'いつから' }) as HTMLInputElement;
  const to = h('input', { type: 'date', value: jstDate(now), 'aria-label': 'いつまで' }) as HTMLInputElement;
  const dept = h(
    'select',
    { 'aria-label': '部門' },
    h('option', { value: '' }, 'すべての部門'),
    (state.masters?.departments ?? []).map((d) => h('option', { value: d.id }, d.name)),
  ) as HTMLSelectElement;
  const type = h(
    'select',
    { 'aria-label': '種別' },
    h('option', { value: '' }, 'すべての種別'),
    Object.entries(TYPE_LABELS).map(([v, l]) => h('option', { value: v }, l)),
  ) as HTMLSelectElement;
  const q = h('input', { type: 'search', placeholder: '注文主・件名・納品先・品目で探す', 'aria-label': 'キーワード' }) as HTMLInputElement;
  const submit = h('button', { type: 'submit', class: 'btn primary' }, '探す');
  // 本日・一覧と同じく、終わったものは消し線と「済」のハンコで出す
  const body = h('div', { class: 'checklist' });

  const inputs = { from, to, dept, type, q };
  try {
    const kept = JSON.parse(sessionStorage.getItem(COND_KEY) ?? '{}') as Record<string, string>;
    for (const [k, el] of Object.entries(inputs)) if (kept[k] !== undefined) el.value = kept[k];
  } catch {
    // 読めなければ最初の条件のまま
  }

  let current: TaskList | null = null;
  function draw() {
    if (!current) return;
    const r = current;
    // 削除したもの・キャンセルを取り消したものは、保存が終わる前から出さない
    const tasks = applyPending(r.tasks).filter(isClosed);
    mount(
      body,
      h('p', { class: 'muted' }, `${tasks.length}件${r.truncated ? '（多いため先頭の500件）' : ''}`),
      ...tasks.map((t) => taskCard(t, r.today, () => void search())),
    );
  }

  let seq = 0;
  async function search() {
    const cond = JSON.stringify(Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value])));
    sessionStorage.setItem(COND_KEY, cond);
    const key = `${state.me?.id}|${cond}`;
    const mine = ++seq;
    if (last?.key === key) {
      current = last.list;
      draw();
    } else if (!current) {
      mount(body, h('p', { class: 'center muted' }, '読み込み中…'));
    }
    try {
      const r = await call<TaskList>('tasks.list', {
        scope: 'closed',
        from: from.value || undefined,
        to: to.value || undefined,
        department: dept.value || undefined,
        types: type.value ? [type.value] : undefined,
        q: q.value || undefined,
      });
      if (mine !== seq || !main.isConnected) return; // あとから探し直した
      last = { key, list: r };
      current = r;
      draw();
    } catch (e) {
      if (mine !== seq || !main.isConnected) return;
      if (last?.key === key) {
        if (!isDown()) toast(e instanceof Error ? e.message : '読み込めませんでした', 'error');
        return;
      }
      current = null;
      mount(body, h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした'));
    }
  }

  mount(
    main,
    h(
      'div',
      { class: 'page' },
      h('h1', { class: 'page-title' }, '履歴'),
      h('p', { class: 'muted' }, '処理済・作業完了（業務タスク）・キャンセルになったものを探せます（終わった日で絞り込みます）'),
      h(
        'form',
        {
          class: 'filters history-form',
          onsubmit: (ev: Event) => {
            ev.preventDefault();
            void busy(submit, search);
          },
        },
        h('div', { class: 'two' }, from, to),
        dept,
        type,
        q,
        submit,
      ),
      body,
    ),
  );
  void search();
  // 裏の保存が終わったら読み直す。決まった間隔では読み直さない（探している途中で結果が動かないように）
  return onSaved(() => void search(), draw);
}

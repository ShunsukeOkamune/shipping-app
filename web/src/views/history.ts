// 履歴：発送済・完了・キャンセルを、期間・部門・種別・注文主や品目で探す。
import { jstDate } from '../../../gas/src/core/workflow';
import { call } from '../api';
import { state } from '../state';
import { taskCard, TYPE_LABELS, type TaskList } from '../tasks';
import { busy, h, mount } from '../ui';

export function renderHistory(main: HTMLElement): void {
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

  async function search() {
    try {
      const r = await call<TaskList>('tasks.list', {
        scope: 'closed',
        from: from.value || undefined,
        to: to.value || undefined,
        department: dept.value || undefined,
        types: type.value ? [type.value] : undefined,
        q: q.value || undefined,
      });
      mount(
        body,
        h('p', { class: 'muted' }, `${r.tasks.length}件${r.truncated ? '（多いため先頭の500件）' : ''}`),
        ...r.tasks.map((t) => taskCard(t, r.today, () => void search())),
      );
    } catch (e) {
      mount(body, h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした'));
    }
  }

  mount(
    main,
    h(
      'div',
      { class: 'page' },
      h('h1', { class: 'page-title' }, '履歴'),
      h('p', { class: 'muted' }, '発送済・完了・キャンセルになったものを探せます（終わった日で絞り込みます）'),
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
}

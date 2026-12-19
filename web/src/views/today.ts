// 本日：予定日が今日のもの。大きなボタンで工程を進める。予定日を過ぎて終わっていないものも上に出す。
import { call } from '../api';
import { autoRefresh, filterMine, fmtDate, isClosed, mineToggle, taskCard, type TaskList } from '../tasks';
import { h, mount } from '../ui';
import { installGuide } from './install';

export function renderToday(main: HTMLElement): () => void {
  const body = h('div', {}, h('p', { class: 'center muted' }, '読み込み中…'));
  const title = h('h1', { class: 'page-title' }, '本日');
  mount(
    main,
    h(
      'div',
      { class: 'page' },
      installGuide(),
      h('div', { class: 'row-between' }, title, mineToggle(() => void load())),
      body,
    ),
  );

  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const r = await call<TaskList>('tasks.list', { scope: 'today' });
      title.textContent = `本日 ${fmtDate(r.today)}`;
      const tasks = filterMine(r.tasks);
      const late = tasks.filter((t) => t.shipDate < r.today && !isClosed(t.status));
      const open = tasks.filter((t) => t.shipDate === r.today && !isClosed(t.status));
      // 今日の予定で終わったものと、遅れていた分を今日終わらせたもの
      const closed = tasks.filter((t) => isClosed(t.status));
      const card = (t: (typeof tasks)[number]) => taskCard(t, r.today, () => void load());
      mount(
        body,
        late.length ? h('h2', { class: 'section-title late' }, `予定日を過ぎたもの（${late.length}件）`) : null,
        ...late.map(card),
        h('h2', { class: 'section-title' }, `今日の予定（${open.length}件）`),
        open.length ? h('div', {}, open.map(card)) : h('p', { class: 'muted' }, '今日の予定で残っているものはありません。'),
        closed.length ? h('h2', { class: 'section-title' }, `終わったもの（${closed.length}件）`) : null,
        ...closed.map(card),
        h('p', { class: 'muted small updated' }, `30秒ごとに自動で更新します`),
      );
    } catch (e) {
      mount(body, h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした'));
    } finally {
      loading = false;
    }
  }

  void load();
  return autoRefresh(() => void load());
}

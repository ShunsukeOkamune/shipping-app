// 本日：予定日が今日のもの。予定日を過ぎて終わっていないものも上に出す。
// 前回の内容をすぐ表示し、裏で最新に読み直す。状態のボタンは押した瞬間に表示を変える。
import { call } from '../api';
import { getCached, setCached } from '../cache';
import { applyPending, autoRefresh, filterMine, fmtDate, isClosed, mineToggle, replaceTask, taskCard, type TaskList, type TaskView } from '../tasks';
import { h, mount, toast } from '../ui';
import { installGuide } from './install';

const CACHE_KEY = 'list.today';

export function renderToday(main: HTMLElement): () => void {
  const body = h('div', {}, h('p', { class: 'center muted' }, '読み込み中…'));
  const title = h('h1', { class: 'page-title' }, '本日');
  const status = h('p', { class: 'muted small updated' });
  mount(
    main,
    h(
      'div',
      { class: 'page' },
      installGuide(),
      h('div', { class: 'row-between' }, title, mineToggle(() => current && draw(current))),
      body,
      status,
    ),
  );

  let current = getCached<TaskList>(CACHE_KEY);
  if (current) {
    draw(current);
    status.textContent = '最新の内容を読み込み中…';
  }

  function onChanged(updated?: TaskView) {
    if (updated && current) {
      current = { ...current, tasks: replaceTask(current.tasks, updated) };
      setCached(CACHE_KEY, current);
      draw(current);
    } else {
      void load();
    }
  }

  function draw(r: TaskList) {
    title.textContent = `本日 ${fmtDate(r.today)}`;
    const tasks = filterMine(applyPending(r.tasks));
    const late = tasks.filter((t) => t.shipDate < r.today && !isClosed(t));
    const open = tasks.filter((t) => t.shipDate === r.today && !isClosed(t));
    // 今日の予定で終わったものと、遅れていた分を今日終わらせたもの
    const closed = tasks.filter((t) => isClosed(t));
    const card = (t: TaskView) => taskCard(t, r.today, onChanged);
    mount(
      body,
      late.length ? h('h2', { class: 'section-title late' }, `予定日を過ぎたもの（${late.length}件）`) : null,
      ...late.map(card),
      h('h2', { class: 'section-title' }, `今日の予定（${open.length}件）`),
      open.length ? h('div', {}, open.map(card)) : h('p', { class: 'muted' }, '今日の予定で残っているものはありません。'),
      closed.length ? h('h2', { class: 'section-title' }, `終わったもの（${closed.length}件）`) : null,
      ...closed.map(card),
    );
  }

  let loading = false;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const r = await call<TaskList>('tasks.list', { scope: 'today' });
      if (!main.isConnected) return;
      current = r;
      setCached(CACHE_KEY, r);
      draw(r);
      status.textContent = '30秒ごとに自動で更新します';
    } catch (e) {
      if (!main.isConnected) return;
      const msg = e instanceof Error ? e.message : '読み込めませんでした';
      if (current) {
        status.textContent = '最新の内容を読み込めませんでした（前回の内容を表示しています）';
        toast(msg, 'error');
      } else {
        mount(body, h('p', { class: 'error-box' }, msg));
      }
    } finally {
      loading = false;
    }
  }

  void load();
  return autoRefresh(() => void load());
}

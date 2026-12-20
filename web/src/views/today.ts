// 本日：予定日が今日のもの。予定日を過ぎて終わっていないものも上に出す。
// 前回の内容をすぐ表示し、裏で最新に読み直す。状態のボタンは押した瞬間に表示を変える。
import { call } from '../api';
import { getCached, setCached } from '../cache';
import {
  applyPending,
  autoRefresh,
  filterMine,
  fmtDate,
  isClosed,
  mineToggle,
  replaceTask,
  stickyPlaces,
  taskCard,
  type TaskList,
  type TaskView,
} from '../tasks';
import { h, mount, toast } from '../ui';
import { installGuide } from './install';

const CACHE_KEY = 'list.today';

export function renderToday(main: HTMLElement): () => void {
  const body = h('div', { class: 'checklist' }, h('p', { class: 'center muted' }, '読み込み中…'));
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

  // 押したカードは、アプリを開き直すまで元の欄・元の順番にとどめる
  const sticky = stickyPlaces('today');
  let current = getCached<TaskList>(CACHE_KEY);
  if (current) {
    draw(current);
    status.textContent = '最新の内容を読み込み中…';
  }

  function onChanged(updated?: TaskView) {
    if (updated) sticky.keep(updated.id);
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
    // 欄：予定日を過ぎたもの・今日の予定・終わったもの（今日終わらせた分）。押したカードは元の欄のまま
    const section = (t: TaskView) =>
      sticky.place(t.id, isClosed(t) ? 'closed' : t.shipDate < r.today ? 'late' : 'open');
    const placed = tasks.map((t) => ({ t, s: section(t) }));
    const late = placed.filter((x) => x.s === 'late').map((x) => x.t);
    const open = placed.filter((x) => x.s === 'open').map((x) => x.t);
    const closed = placed.filter((x) => x.s === 'closed').map((x) => x.t);
    const card = (t: TaskView) => taskCard(t, r.today, onChanged);
    const count = (list: TaskView[]) => {
      const left = list.filter((t) => !isClosed(t)).length;
      return left === list.length ? `${list.length}件` : `残り${left}件／全${list.length}件`;
    };
    const openLeft = open.filter((t) => !isClosed(t)).length;
    mount(
      body,
      late.length ? h('h2', { class: 'section-title late' }, `予定日を過ぎたもの（${count(late)}）`) : null,
      ...late.map(card),
      h('h2', { class: 'section-title' }, `今日の予定（${count(open)}）`),
      open.length ? h('div', {}, open.map(card)) : null,
      openLeft ? null : h('p', { class: 'muted' }, '今日の予定で残っているものはありません。'),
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

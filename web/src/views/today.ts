// 本日：予定日が今日のもの。予定日を過ぎて終わっていないものと、仮登録も上に出す。
// 「今日の予定」「明日の予定」は横に並んだタブで切り替える（2026-12-23 岡宗さんの指示）。
// カードは長押しで並べ替えられる（全員で同じ順。新しく登録したものは下に入る）。
// 前回の内容をすぐ表示し、裏で最新に読み直す。状態のボタンは押した瞬間に表示を変える。
import { call, isDown } from '../api';
import { getCached, setCached } from '../cache';
import { isDragging, sortable } from '../reorder';
import {
  applyPending,
  autoRefresh,
  draftDate,
  byOrder,
  filterMine,
  fmtDate,
  isClosed,
  isLate,
  mineToggle,
  replaceTask,
  saveOrder,
  settle,
  stickyPlaces,
  taskCard,
  withAdded,
  type TaskList,
  type TaskView,
} from '../tasks';
import { setUnread } from '../notices';
import { NS } from '../ns';
import { state } from '../state';
import { h, mount, toast } from '../ui';
import { installGuide } from './install';
import { pushGuide } from './notices';

const CACHE_KEY = 'list.today';

export function renderToday(main: HTMLElement): () => void {
  const body = h('div', { class: 'checklist' }, h('p', { class: 'center muted' }, '読み込み中…'));
  const title = h('h1', { class: 'page-title' }, '本日');
  const status = h('p', { class: 'muted small updated' });
  const moveBtn = h('button', { type: 'button', class: 'btn block move-closed', onclick: moveClosed }, '終了タスクを移動') as HTMLButtonElement;
  moveBtn.disabled = true;
  mount(
    main,
    h(
      'div',
      { class: 'page' },
      installGuide(),
      pushGuide(),
      h('div', { class: 'row-between' }, title, mineToggle(() => current && draw(current))),
      body,
      status,
      moveBtn,
    ),
  );

  // 終わったカードは、アプリを開き直すか「終了タスクを移動」を押すまで、元の欄・元の順番にとどめる。
  // 覚えるのはこの端末の、ログインしている人の分だけなので、ほかの人の画面には影響しない（2026-12-23 岡宗さんの指示）
  const who = state.me?.id ?? '';
  const sticky = stickyPlaces(`today.${who}`);
  /** アプリを開いてから一度でも最新を読んだか（開き直した直後は、終わったものをとどめない） */
  const LOADED_KEY = `${NS}todayLoaded.${who}`;
  /** 「明日の予定」を選んだ日。日付が変わったら今日の予定に戻す */
  const DAY_KEY = `${NS}todayTab.${who}`;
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
    if (isDragging()) return; // 並べ替えの最中は描き直さない
    title.textContent = `本日 ${fmtDate(r.today)}`;
    // 登録したばかりのものは、サーバーと同じ決まりで本日に出すかを決める
    const here = (t: TaskView) => (t.status === 'draft' ? draftDate(t) <= r.today : t.shipDate <= (r.tomorrow ?? r.today));
    const tasks = filterMine(applyPending(withAdded(r.tasks, here))).sort(byOrder);
    // 欄：仮登録・予定日を過ぎたもの・今日の予定・終わったもの（今日終わらせた分）。押したカードは元の欄のまま
    const section = (t: TaskView) =>
      sticky.place(t.id, t.status === 'draft' ? 'draft' : isClosed(t) ? 'closed' : isLate(t, r.today) ? 'late' : 'open');
    const placed = tasks.map((t) => ({ t, s: section(t) }));
    const pick = (s: string) => placed.filter((x) => x.s === s).map((x) => x.t);
    const drafts = pick('draft');
    const late = pick('late');
    // 今日・明日の予定は、選んでいるタブの分だけを出す（両方とも読み込み済みなので、すぐ切り替わる）
    const isNext = (t: TaskView) => !!r.tomorrow && t.shipDate === r.tomorrow;
    const showNext = sessionStorage.getItem(DAY_KEY) === r.today;
    const dayOf = (s: string, next: boolean) => pick(s).filter((t) => isNext(t) === next);
    const open = dayOf('open', showNext);
    const closed = dayOf('closed', showNext);
    const dayName = showNext ? '明日' : '今日';
    const dayTab = (next: boolean) =>
      h(
        'button',
        {
          type: 'button',
          class: `day-tab${next === showNext ? ' active' : ''}`,
          'aria-pressed': String(next === showNext),
          onclick: () => {
            if (next) sessionStorage.setItem(DAY_KEY, r.today);
            else sessionStorage.removeItem(DAY_KEY);
            draw(current ?? r);
          },
        },
        h('span', {}, next ? '明日の予定' : '今日の予定'),
        h('span', { class: 'day-count' }, count(dayOf('open', next))),
      );
    const card = (t: TaskView) => taskCard(t, r.today, onChanged);
    // 長押しで並べ替えられるまとまり。並べた順は全員の画面で同じになる
    const group = (list: TaskView[]) => sortable(h('div', {}, list.map(card)), reorder);
    const count = (list: TaskView[]) => {
      const left = list.filter((t) => !isClosed(t)).length;
      return left === list.length ? `${list.length}件` : `残り${left}件／全${list.length}件`;
    };
    moveBtn.disabled = !placed.some((x) => isClosed(x.t) && x.s !== 'closed');
    const openLeft = open.filter((t) => !isClosed(t)).length;
    mount(
      body,
      drafts.length ? h('h2', { class: 'section-title draft' }, `仮登録（${drafts.length}件）`) : null,
      drafts.length ? group(drafts) : null,
      late.length ? h('h2', { class: 'section-title late' }, `予定日を過ぎたもの（${count(late)}）`) : null,
      late.length ? group(late) : null,
      h('div', { class: 'day-tabs' }, dayTab(false), dayTab(true)),
      open.length ? group(open) : null,
      openLeft ? null : h('p', { class: 'muted' }, `${dayName}の予定で残っているものはありません。`),
      closed.length ? h('h2', { class: 'section-title' }, `終わったもの（${closed.length}件）`) : null,
      ...closed.map(card),
    );
  }

  /** 終わったカードを「終わったもの」へまとめる。アプリを開き直したときと同じなので、一覧にとどめた分も片付ける */
  function moveClosed() {
    sticky.clear();
    stickyPlaces(`list.${who}`).clear();
    if (current) draw(current);
    toast('終わったタスクを「終わったもの」に移しました');
  }

  function reorder(ids: string[]) {
    saveOrder(ids, current?.tasks ?? [], () => current && draw(current));
  }

  let loading = false;
  /** 読み込み中に、裏の保存が終わった。終わりしだいもう一度読む */
  let again = false;
  async function load() {
    if (loading) {
      again = true;
      return;
    }
    loading = true;
    const startedAt = Date.now();
    try {
      const r = await call<TaskList>('tasks.list', { scope: 'today', tomorrow: true });
      if (!main.isConnected) return;
      // 見ている間にほかの人が終わらせたカードも、勝手に動かさずその場に残す
      if (sessionStorage.getItem(LOADED_KEY)) r.tasks.filter(isClosed).forEach((t) => sticky.keep(t.id));
      sessionStorage.setItem(LOADED_KEY, '1');
      current = r;
      settle(startedAt);
      setUnread(r.unread);
      setCached(CACHE_KEY, r);
      draw(r);
      status.textContent = '30秒ごとに自動で更新します';
    } catch (e) {
      if (!main.isConnected) return;
      const msg = e instanceof Error ? e.message : '読み込めませんでした';
      if (current) {
        status.textContent = '最新の内容を読み込めませんでした（前回の内容を表示しています）';
        if (!isDown()) toast(msg, 'error'); // 電波がないときは、上の帯で知らせている
      } else {
        mount(body, h('p', { class: 'error-box' }, msg));
      }
    } finally {
      loading = false;
      if (again) {
        again = false;
        if (main.isConnected) void load();
      }
    }
  }

  void load();
  return autoRefresh(
    () => void load(),
    () => current && draw(current),
  );
}

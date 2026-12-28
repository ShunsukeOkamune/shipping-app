// タスク一覧：終わっていないものを出荷予定日順に。種別・状態・部門で絞り込む。
import { setUnread } from '../notices';
import { NS } from '../ns';
import { call, isDown } from '../api';
import { getCached, setCached } from '../cache';
import { isDragging, sortable } from '../reorder';
import { state } from '../state';
import {
  applyPending,
  autoRefresh,
  byOrder,
  compareTasks,
  filterMine,
  FLOWS,
  fmtDate,
  isClosed,
  isLate,
  mineToggle,
  replaceTask,
  saveOrder,
  settle,
  STATUS_LABELS,
  stickyPlaces,
  taskCard,
  withAdded,
  TYPE_LABELS,
  type TaskList,
  type TaskStatus,
  type TaskType,
  type TaskView,
} from '../tasks';
import { h, mount, toast } from '../ui';

const FILTER_KEY = `${NS}listFilter`;

interface Filter {
  type: TaskType | '';
  status: TaskStatus | '';
  department: string;
}

function loadFilter(): Filter {
  try {
    return { type: '', status: '', department: '', ...JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}') };
  } catch {
    return { type: '', status: '', department: '' };
  }
}

function select(options: [string, string][], value: string, onChange: (v: string) => void, label: string): HTMLSelectElement {
  const el = h(
    'select',
    { 'aria-label': label },
    options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)),
  ) as HTMLSelectElement;
  el.addEventListener('change', () => onChange(el.value));
  return el;
}

export function renderList(main: HTMLElement): () => void {
  const f = loadFilter();
  // 押したカードは、終わったり絞り込みの状態から外れたりしても、アプリを開き直すまでその場に残す
  const sticky = stickyPlaces(`list.${state.me?.id ?? ''}`);
  const save = () => {
    localStorage.setItem(FILTER_KEY, JSON.stringify(f));
    // 絞り込みを変えたら、その条件で前回読んだ内容をすぐ出し、最新を読み直す
    current = getCached<TaskList>(cacheKey());
    if (current) draw(current);
    else mount(body, h('p', { class: 'center muted' }, '読み込み中…'));
    loading = false;
    void load();
  };
  // 一覧は終わっていないものなので、処理済は選択肢に出さない（作業の「作業完了」は終わり扱い）
  const openStatuses: TaskStatus[] = ['draft', ...FLOWS.order.filter((s) => s !== 'shipped')];
  const body = h('div', { class: 'checklist' }, h('p', { class: 'center muted' }, '読み込み中…'));
  const status = h('p', { class: 'muted small updated' });
  mount(
    main,
    h(
      'div',
      { class: 'page' },
      h('div', { class: 'row-between' }, h('h1', { class: 'page-title' }, 'タスク一覧'), mineToggle(() => current && draw(current))),
      h(
        'div',
        { class: 'filters' },
        select(
          [['', 'すべての種別'], ...(Object.entries(TYPE_LABELS) as [string, string][])],
          f.type,
          (v) => {
            f.type = v as Filter['type'];
            save();
          },
          '種別',
        ),
        select(
          [['', 'すべての状態'], ...openStatuses.map((s): [string, string] => [s, STATUS_LABELS[s]])],
          f.status,
          (v) => {
            f.status = v as Filter['status'];
            save();
          },
          '状態',
        ),
        select(
          [['', 'すべての部門'], ...(state.masters?.departments ?? []).map((d): [string, string] => [d.id, d.name])],
          f.department,
          (v) => {
            f.department = v;
            save();
          },
          '部門',
        ),
      ),
      body,
      status,
    ),
  );

  // 絞り込み（部門・種別）ごとに前回の内容を覚えておき、すぐ表示する
  const cacheKey = () => `list.open.${f.department}.${f.type}`;
  let current = getCached<TaskList>(cacheKey());
  if (current) {
    draw(current);
    status.textContent = '最新の内容を読み込み中…';
  }

  function onChanged(updated?: TaskView) {
    if (updated) sticky.keep(updated.id);
    if (updated && current) {
      current = { ...current, tasks: replaceTask(current.tasks, updated) };
      setCached(cacheKey(), current);
      draw(current);
    } else {
      void load();
    }
  }

  function draw(r: TaskList) {
    if (isDragging()) return; // 並べ替えの最中は描き直さない
    const here = (t: TaskView) => (!f.department || t.department === f.department) && (!f.type || t.type === f.type);
    const tasks = filterMine(applyPending(withAdded(r.tasks, here)))
      .sort(compareTasks)
      .filter((t) => {
        const match = !isClosed(t) && (!f.status || t.status === f.status);
        return sticky.place(t.id, match ? 'show' : 'hide') === 'show';
      });
    if (!tasks.length) {
      mount(body, h('p', { class: 'muted center' }, '条件に合うタスクはありません。'));
      return;
    }
    // 仮登録・予定日を過ぎたもの・出荷予定日ごとに見出しを付ける。まとまりの中は長押しで並べ替えられる
    const groups = new Map<string, TaskView[]>();
    for (const t of tasks) {
      const key = t.status === 'draft' ? 'draft' : isLate(t, r.today) ? 'late' : t.shipDate;
      groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    const heading = (d: string) =>
      d === 'draft' ? '仮登録' : d === 'late' ? '予定日を過ぎたもの' : d === r.today ? `${fmtDate(d)} 今日` : fmtDate(d);
    mount(
      body,
      ...Array.from(groups.entries()).flatMap(([d, list]) => [
        h(
          'h2',
          { class: `section-title${d === 'late' ? ' late' : d === 'draft' ? ' draft' : ''}` },
          heading(d),
          h('span', { class: 'count' }, `${list.length}件`),
        ),
        sortable(
          h('div', {}, list.sort(byOrder).map((t) => taskCard(t, r.today, onChanged))),
          (ids) => saveOrder(ids, current?.tasks ?? [], () => current && draw(current)),
        ),
      ]),
      r.truncated ? h('p', { class: 'muted' }, '件数が多いため、先頭の500件だけ表示しています。') : null,
    );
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
    const key = cacheKey();
    try {
      const r = await call<TaskList>('tasks.list', {
        scope: 'open',
        department: f.department || undefined,
        types: f.type ? [f.type] : undefined,
      });
      if (!main.isConnected || key !== cacheKey()) return;
      // 一覧は終わっていないものだけが返ってくるので、押して終わらせたカードは手元の内容を残す
      const ids = new Set(r.tasks.map((t) => t.id));
      const keep = (current?.tasks ?? []).filter((t) => isClosed(t) && !ids.has(t.id) && sticky.has(t.id));
      if (keep.length) r.tasks = [...r.tasks, ...keep].sort(compareTasks);
      current = r;
      settle(startedAt);
      setUnread(r.unread);
      setCached(key, r);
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

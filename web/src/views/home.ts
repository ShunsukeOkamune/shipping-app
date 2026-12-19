// ホーム。段階2でタスク一覧・本日の出荷をここに入れる。
import { deptName, state } from '../state';
import { h, ROLE_LABELS } from '../ui';
import { installGuide } from './install';

export function renderHome(): HTMLElement {
  const me = state.me!;
  return h(
    'div',
    { class: 'page' },
    installGuide(),
    h(
      'div',
      { class: 'card' },
      h('h2', {}, `${me.name} さん`),
      h('p', {}, `役割：${ROLE_LABELS[me.role]}`),
      h('p', {}, `所属：${me.departments.map(deptName).join('・') || 'なし'}`),
    ),
    h(
      'div',
      { class: 'card muted' },
      h('p', {}, 'タスク一覧・本日の出荷・新規登録は、次の段階（段階2）で追加します。'),
    ),
  );
}

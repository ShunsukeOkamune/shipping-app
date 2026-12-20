// 管理：担当者の追加・変更・無効化・PIN再発行。
import { ApiError, call, type StaffPublic } from '../api';
import { deptName, invalidateMasters, loadMasters, state } from '../state';
import { busy, confirmDialog, h, mount, ROLE_LABELS, showPinDialog, toast } from '../ui';
import { defaultsSection, devicesSection, methodsSection } from './adminExtra';

function errMsg(e: unknown): string {
  return e instanceof ApiError || e instanceof Error ? e.message : 'エラーが起きました';
}

export async function renderAdmin(root: HTMLElement): Promise<void> {
  // 主担当は「出荷方法の初期値」（自分の部門）だけ
  if (state.me?.role !== 'admin') {
    mount(root, h('div', { class: 'page' }, h('h1', { class: 'page-title' }, '設定'), defaultsSection()));
    return;
  }
  mount(root, h('div', { class: 'center muted' }, '読み込み中…'));
  let list: StaffPublic[];
  try {
    if (!state.masters) await loadMasters();
    list = await call<StaffPublic[]>('admin.staff.list');
  } catch (e) {
    mount(root, h('div', { class: 'page' }, h('p', { class: 'error-box' }, errMsg(e))));
    return;
  }
  const reload = () => renderAdmin(root);

  const active = list.filter((s) => s.active);
  const inactive = list.filter((s) => !s.active);

  mount(
    root,
    h(
      'div',
      { class: 'page' },
      h('h1', { class: 'page-title' }, '設定'),
      defaultsSection(),
      h(
        'div',
        { class: 'row-between' },
        h('h2', { class: 'page-title' }, '担当者'),
        h('button', { class: 'btn primary', onclick: () => openForm(root, null, reload) }, '＋ 担当者を追加'),
      ),
      h('p', { class: 'muted' }, `有効 ${active.length}名 ／ 無効 ${inactive.length}名`),
      h('div', { class: 'staff-list' }, active.map((s) => staffRow(s, reload))),
      inactive.length
        ? h(
            'details',
            { class: 'inactive' },
            h('summary', {}, `無効にした担当者（${inactive.length}名）`),
            h('div', { class: 'staff-list' }, inactive.map((s) => staffRow(s, reload))),
          )
        : null,
      devicesSection(),
      methodsSection(),
    ),
  );
}

function staffRow(s: StaffPublic, reload: () => void): HTMLElement {
  const isMe = s.id === state.me?.id;
  const toggleBtn = h('button', { class: s.active ? 'btn danger-outline' : 'btn' }, s.active ? '無効にする' : '有効に戻す');
  toggleBtn.addEventListener('click', async () => {
    const ok = await confirmDialog(
      s.active
        ? `${s.name} さんを無効にします。すぐにログインできなくなり、通知も止まります。過去の記録は名前付きで残ります。`
        : `${s.name} さんを有効に戻します。以前のPINでまたログインできるようになります。`,
      s.active ? '無効にする' : '有効に戻す',
      s.active,
    );
    if (!ok) return;
    await busy(toggleBtn, async () => {
      try {
        await call('admin.staff.setActive', { id: s.id, active: !s.active, version: s.version }, { write: true });
        toast(s.active ? `${s.name} さんを無効にしました` : `${s.name} さんを有効に戻しました`);
        reload();
      } catch (e) {
        toast(errMsg(e), 'error');
      }
    });
  });

  const pinBtn = h('button', { class: 'btn' }, 'PIN再発行');
  pinBtn.addEventListener('click', async () => {
    const ok = await confirmDialog(
      `${s.name} さんのPINを新しく発行します。今のPINは使えなくなり、${isMe ? '' : 'ログイン中の端末もログアウトされます。'}`,
      '再発行する',
    );
    if (!ok) return;
    await busy(pinBtn, async () => {
      try {
        const r = await call<{ pin: string }>('admin.staff.resetPin', { id: s.id }, { write: true });
        await showPinDialog(s.name, r.pin);
        reload();
      } catch (e) {
        toast(errMsg(e), 'error');
      }
    });
  });

  return h(
    'div',
    { class: `staff-row${s.active ? '' : ' is-inactive'}` },
    h(
      'div',
      { class: 'staff-info' },
      h('div', { class: 'staff-name' }, s.name, isMe ? h('span', { class: 'badge' }, '自分') : null),
      h(
        'div',
        { class: 'staff-meta' },
        h('span', { class: `badge role-${s.role}` }, ROLE_LABELS[s.role]),
        ' ',
        s.departments.map(deptName).join('・') || '部門なし',
        s.locked ? h('span', { class: 'badge warn' }, 'ロック中') : null,
      ),
    ),
    h(
      'div',
      { class: 'staff-actions' },
      s.active ? h('button', { class: 'btn', onclick: () => openForm(document.getElementById('main')!, s, reload) }, '編集') : null,
      s.active ? pinBtn : null,
      isMe ? null : toggleBtn,
    ),
  );
}

/** 追加・編集のフォーム。s が null なら追加 */
function openForm(_root: HTMLElement, s: StaffPublic | null, reload: () => void): void {
  const depts = state.masters?.departments ?? [];
  const nameInput = h('input', { type: 'text', value: s?.name ?? '', maxlength: 40, required: true, autocomplete: 'off' });
  const deptChecks = depts.map((d) =>
    h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', value: d.id, checked: s ? s.departments.includes(d.id) : false }),
      d.name,
    ),
  );
  const roleSelect = h(
    'select',
    {},
    (['staff', 'lead', 'admin'] as const).map((r) =>
      h('option', { value: r, selected: (s?.role ?? 'staff') === r }, ROLE_LABELS[r]),
    ),
  );
  const message = h('p', { class: 'error-text', role: 'alert' });
  const save = h('button', { type: 'submit', class: 'btn primary' }, s ? '保存' : '追加してPINを発行');
  const close = () => overlay.remove();

  const form = h(
    'form',
    {
      class: 'dialog form',
      onsubmit: (ev: Event) => {
        ev.preventDefault();
        message.textContent = '';
        const name = nameInput.value.trim();
        const departments = deptChecks
          .map((l) => l.querySelector('input')!)
          .filter((i) => i.checked)
          .map((i) => i.value);
        if (!name) {
          message.textContent = '名前を入力してください';
          return;
        }
        void busy(save, async () => {
          try {
            if (s) {
              await call('admin.staff.update', { id: s.id, version: s.version, name, departments, role: roleSelect.value }, { write: true });
              toast('保存しました');
              close();
            } else {
              const r = await call<{ staff: StaffPublic; pin: string }>(
                'admin.staff.create',
                { name, departments, role: roleSelect.value },
                { write: true },
              );
              close();
              await showPinDialog(r.staff.name, r.pin);
            }
            invalidateMasters();
            reload();
          } catch (e) {
            message.textContent = errMsg(e);
          }
        });
      },
    },
    h('h2', {}, s ? '担当者を編集' : '担当者を追加'),
    h('label', { class: 'field' }, h('span', {}, '名前'), nameInput),
    h('fieldset', { class: 'field' }, h('legend', {}, '所属部門（複数可）'), h('div', { class: 'checks' }, deptChecks)),
    h(
      'label',
      { class: 'field' },
      h('span', {}, '役割'),
      roleSelect,
      h('small', { class: 'muted' }, '管理者：担当者の管理 ／ 主担当：要確認の確定・担当者の割り当て ／ スタッフ：閲覧・登録・状態の変更'),
    ),
    message,
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'btn', onclick: close }, 'やめる'), save),
  );
  const overlay = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' }, form);
  document.body.append(overlay);
  nameInput.focus();
}

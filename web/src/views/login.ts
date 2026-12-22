// ログイン：名前を選んでPINを入力する。選んだ名前は端末に記憶する。
import { IS_DEV_SCREEN, NS } from '../ns';
import { ApiError, call, setToken, type StaffPublic } from '../api';
import { saveMe } from '../state';
import { busy, h, mount, toast } from '../ui';

const LAST_STAFF_KEY = `${NS}lastStaffId`;

interface StaffOption {
  id: string;
  name: string;
}

export async function renderLogin(root: HTMLElement, onDone: () => void): Promise<void> {
  mount(root, h('div', { class: 'center muted' }, '読み込み中…'));
  let list: StaffOption[];
  try {
    list = await call<StaffOption[]>('auth.staffList');
  } catch (e) {
    mount(
      root,
      h(
        'div',
        { class: 'page narrow' },
        h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした'),
        h('button', { class: 'btn primary block', onclick: () => renderLogin(root, onDone) }, 'もう一度読み込む'),
      ),
    );
    return;
  }

  let selected = localStorage.getItem(LAST_STAFF_KEY) ?? '';
  if (!list.some((s) => s.id === selected)) selected = '';

  const pinInput = h('input', {
    type: 'password',
    inputmode: 'numeric',
    autocomplete: 'current-password',
    pattern: '[0-9]*',
    maxlength: 6,
    class: 'pin-input',
    placeholder: '••••',
    'aria-label': 'PIN',
  });
  // 入力中のPINを数字で見られるようにする切り替え（初期は隠す）
  const pinToggle = h(
    'button',
    {
      type: 'button',
      class: 'pin-toggle',
      'aria-pressed': 'false',
      onclick: () => {
        const show = pinInput.type === 'password';
        pinInput.type = show ? 'text' : 'password';
        pinToggle.textContent = show ? 'PINを隠す' : 'PINを表示';
        pinToggle.setAttribute('aria-pressed', String(show));
        pinInput.focus();
      },
    },
    'PINを表示',
  );
  const submit = h('button', { type: 'submit', class: 'btn primary block big' }, 'ログイン');
  const message = h('p', { class: 'error-text', role: 'alert' });

  const nameButtons = list.map((s) =>
    h(
      'button',
      {
        type: 'button',
        class: `name-btn${s.id === selected ? ' selected' : ''}`,
        'data-id': s.id,
        onclick: () => {
          selected = s.id;
          for (const b of nameGrid.querySelectorAll('.name-btn')) {
            b.classList.toggle('selected', (b as HTMLElement).dataset.id === s.id);
          }
          message.textContent = '';
          pinInput.focus();
        },
      },
      s.name,
    ),
  );
  const nameGrid = h('div', { class: 'name-grid' }, nameButtons);

  const form = h(
    'form',
    {
      class: 'page narrow',
      onsubmit: (ev: Event) => {
        ev.preventDefault();
        message.textContent = '';
        if (!selected) {
          message.textContent = '名前を選んでください';
          return;
        }
        const pin = pinInput.value.trim();
        if (!/^[0-9]{4,6}$/.test(pin)) {
          message.textContent = 'PINは4〜6桁の数字です';
          return;
        }
        void busy(submit, async () => {
          try {
            const r = await call<{ token: string; staff: StaffPublic }>('auth.login', { staffId: selected, pin });
            setToken(r.token);
            saveMe(r.staff);
            localStorage.setItem(LAST_STAFF_KEY, selected);
            toast(`${r.staff.name} さん、おつかれさまです`);
            onDone();
          } catch (e) {
            pinInput.value = '';
            message.textContent = e instanceof ApiError ? e.message : 'ログインできませんでした';
          }
        });
      },
    },
    h('h1', { class: 'app-title' }, 'タスク管理', IS_DEV_SCREEN ? h('span', { class: 'dev-badge' }, '開発用') : null),
    h('h2', { class: 'section-title' }, '1. 名前を選ぶ'),
    list.length ? nameGrid : h('p', { class: 'muted' }, '担当者が登録されていません。管理者に連絡してください。'),
    h('h2', { class: 'section-title' }, '2. PINを入力'),
    pinInput,
    pinToggle,
    message,
    submit,
  );
  mount(root, form);
  if (selected) pinInput.focus();
}

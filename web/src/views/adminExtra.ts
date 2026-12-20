// 設定：出荷方法の初期値（部門ごと）、現場モニター端末、出荷方法。
import { ApiError, call } from '../api';
import { setCached } from '../cache';
import { deptName, invalidateMasters, loadMasters, state } from '../state';
import type { Masters } from '../api';

function setCachedMasters(m: Masters): void {
  setCached('masters', m);
}
import { busy, confirmDialog, h, mount, toast } from '../ui';

interface DeviceRow {
  id: string;
  name: string;
  department: string;
  active: boolean;
}

interface MethodRow {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}

function errMsg(e: unknown): string {
  return e instanceof ApiError || e instanceof Error ? e.message : 'エラーが起きました';
}

function monitorUrl(key: string): string {
  return `${location.origin}${location.pathname}#/monitor/${key}`;
}

/** 鍵入りのURLを1回だけ表示する */
function showMonitorUrl(name: string, key: string): Promise<void> {
  return new Promise((resolve) => {
    const url = monitorUrl(key);
    const input = h('input', { type: 'text', value: url, readonly: true, class: 'url-box', 'aria-label': 'モニター用のURL' }) as HTMLInputElement;
    const overlay = h(
      'div',
      { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
      h(
        'div',
        { class: 'dialog' },
        h('h2', {}, `「${name}」のURL`),
        h('p', {}, 'モニターにするタブレットやPCのブラウザで、このURLを開いてください。開いた端末は、そのままモニター専用の画面になります。'),
        input,
        h(
          'button',
          {
            class: 'btn',
            onclick: async () => {
              try {
                await navigator.clipboard.writeText(url);
                toast('URLをコピーしました');
              } catch {
                input.select();
                toast('URLを選択しました。長押しでコピーしてください');
              }
            },
          },
          'URLをコピー',
        ),
        h('p', { class: 'muted small' }, 'このURLはこの画面でしか表示されません。URLを知っている人は誰でもモニター画面を開けるので、端末で開いたら、送ったメッセージなどは消してください。'),
        h(
          'div',
          { class: 'dialog-actions' },
          h(
            'button',
            {
              class: 'btn primary',
              onclick: () => {
                overlay.remove();
                resolve();
              },
            },
            '閉じる',
          ),
        ),
      ),
    );
    document.body.append(overlay);
    input.select();
  });
}

export function devicesSection(): HTMLElement {
  const box = h('section', { class: 'admin-section' }, h('p', { class: 'muted' }, '読み込み中…'));
  const reload = () => void draw();

  async function draw() {
    let list: DeviceRow[];
    try {
      list = await call<DeviceRow[]>('admin.devices.list');
    } catch (e) {
      mount(box, h('p', { class: 'error-box' }, errMsg(e)));
      return;
    }
    const nameInput = h('input', { type: 'text', placeholder: '端末の名前（例：選果場1）', maxlength: 40, 'aria-label': '端末の名前' }) as HTMLInputElement;
    const deptSelect = h(
      'select',
      { 'aria-label': '表示する部門' },
      (state.masters?.departments ?? []).map((d) => h('option', { value: d.id }, d.name)),
    ) as HTMLSelectElement;
    const addBtn = h('button', { type: 'submit', class: 'btn primary' }, '追加してURLを発行');
    mount(
      box,
      h('h2', { class: 'page-title' }, '現場モニター'),
      h('p', { class: 'muted' }, '選果場や店舗に置く端末です。担当部門の本日分を表示し、タップで工程を進められます。'),
      h(
        'div',
        { class: 'staff-list' },
        list.length
          ? list.map((d) => deviceRow(d, reload))
          : h('p', { class: 'muted' }, 'まだ登録されていません。'),
      ),
      h(
        'form',
        {
          class: 'inline-form',
          onsubmit: (ev: Event) => {
            ev.preventDefault();
            void busy(addBtn, async () => {
              try {
                const r = await call<{ device: DeviceRow; key: string }>(
                  'admin.devices.create',
                  { name: nameInput.value, department: deptSelect.value },
                  { write: true },
                );
                await showMonitorUrl(r.device.name, r.key);
                reload();
              } catch (e) {
                toast(errMsg(e), 'error');
              }
            });
          },
        },
        nameInput,
        deptSelect,
        addBtn,
      ),
    );
  }

  void draw();
  return box;
}

function deviceRow(d: DeviceRow, reload: () => void): HTMLElement {
  const keyBtn = h('button', { class: 'btn' }, 'URLを発行し直す');
  keyBtn.addEventListener('click', async () => {
    const ok = await confirmDialog(`「${d.name}」のURLを作り直します。今のURLと、表示中のモニター画面は使えなくなります。`, '作り直す');
    if (!ok) return;
    await busy(keyBtn, async () => {
      try {
        const r = await call<{ key: string }>('admin.devices.resetKey', { id: d.id }, { write: true });
        await showMonitorUrl(d.name, r.key);
        reload();
      } catch (e) {
        toast(errMsg(e), 'error');
      }
    });
  });
  const toggle = h('button', { class: d.active ? 'btn danger-outline' : 'btn' }, d.active ? '無効にする' : '有効に戻す');
  toggle.addEventListener('click', async () => {
    const ok = await confirmDialog(
      d.active ? `「${d.name}」を無効にします。モニター画面はすぐに表示できなくなります。` : `「${d.name}」を有効に戻します。表示するにはURLを発行し直してください。`,
      d.active ? '無効にする' : '有効に戻す',
      d.active,
    );
    if (!ok) return;
    await busy(toggle, async () => {
      try {
        await call('admin.devices.setActive', { id: d.id, active: !d.active }, { write: true });
        reload();
      } catch (e) {
        toast(errMsg(e), 'error');
      }
    });
  });
  return h(
    'div',
    { class: `staff-row${d.active ? '' : ' is-inactive'}` },
    h('div', {}, h('div', { class: 'staff-name' }, d.name), h('div', { class: 'staff-meta' }, `${deptName(d.department)}の本日分を表示${d.active ? '' : '（無効）'}`)),
    h('div', { class: 'staff-actions' }, d.active ? keyBtn : null, toggle),
  );
}

/**
 * 出荷方法の初期値（部門ごと）。登録画面で、その部門を選ぶと最初からこの出荷方法が選ばれる（例：果樹はヤマト）。
 * 管理者はすべての部門、主担当は自分の部門だけ。選んだらすぐ画面に反映し、保存は裏で行う。
 */
export function defaultsSection(): HTMLElement {
  const box = h('section', { class: 'admin-section' }, h('p', { class: 'muted' }, '読み込み中…'));
  async function draw() {
    let masters = state.masters;
    try {
      masters = await loadMasters();
    } catch (e) {
      if (!masters) {
        mount(box, h('p', { class: 'error-box' }, errMsg(e)));
        return;
      }
    }
    const me = state.me!;
    const depts = masters!.departments.filter((d) => me.role === 'admin' || me.departments.includes(d.id));
    const methods = masters!.shippingMethods.filter((m) => m.active);
    mount(
      box,
      h('h2', { class: 'page-title' }, '出荷方法の初期値'),
      h('p', { class: 'muted small' }, '登録画面で、その部門を選んだときに最初から選んでおく出荷方法です（受注・社内注文）。'),
      h(
        'div',
        { class: 'staff-list' },
        depts.map((d) => {
          const sel = h(
            'select',
            { 'aria-label': `${d.name}の出荷方法の初期値` },
            h('option', { value: '' }, '未定'),
            methods.map((m) => h('option', { value: m.id, selected: m.id === (d.defaultShippingMethod ?? '') }, m.name)),
          ) as HTMLSelectElement;
          sel.addEventListener('change', () => {
            const before = d.defaultShippingMethod ?? '';
            d.defaultShippingMethod = sel.value;
            if (state.masters) setCachedMasters(state.masters);
            toast(`${d.name}の初期値を「${sel.selectedOptions[0]?.textContent ?? ''}」にしました`);
            call('settings.defaultShippingMethod', { department: d.id, shippingMethod: sel.value }, { write: true }).catch((e: unknown) => {
              d.defaultShippingMethod = before;
              sel.value = before;
              if (state.masters) setCachedMasters(state.masters);
              toast(errMsg(e), 'error');
            });
          });
          return h('div', { class: 'staff-row' }, h('div', { class: 'staff-name' }, deptName(d.id)), h('div', { class: 'staff-actions' }, sel));
        }),
      ),
    );
  }
  void draw();
  return box;
}

export function methodsSection(): HTMLElement {
  const box = h('section', { class: 'admin-section' }, h('p', { class: 'muted' }, '読み込み中…'));
  const reload = () => {
    invalidateMasters(); // 登録画面の候補も読み直す
    void draw();
  };

  async function save(payload: Partial<MethodRow>, btn: HTMLButtonElement) {
    await busy(btn, async () => {
      try {
        await call('admin.shippingMethods.save', payload, { write: true });
        toast('保存しました');
        reload();
      } catch (e) {
        toast(errMsg(e), 'error');
      }
    });
  }

  async function draw() {
    let list: MethodRow[];
    try {
      list = await call<MethodRow[]>('admin.shippingMethods.list');
    } catch (e) {
      mount(box, h('p', { class: 'error-box' }, errMsg(e)));
      return;
    }
    const nameInput = h('input', { type: 'text', placeholder: '出荷方法の名前（例：日本郵便）', maxlength: 30, 'aria-label': '出荷方法の名前' }) as HTMLInputElement;
    const addBtn = h('button', { type: 'submit', class: 'btn primary' }, '追加');
    mount(
      box,
      h('h2', { class: 'page-title' }, '出荷方法'),
      h(
        'div',
        { class: 'staff-list' },
        list.map((m) => {
          const rename = h('button', { class: 'btn' }, '名前を変更');
          rename.addEventListener('click', () => {
            const name = prompt('新しい名前', m.name);
            if (name && name.trim() !== m.name) void save({ id: m.id, name, active: m.active }, rename);
          });
          const toggle = h('button', { class: m.active ? 'btn danger-outline' : 'btn' }, m.active ? '使わない' : '使う');
          toggle.addEventListener('click', () => void save({ id: m.id, name: m.name, active: !m.active }, toggle));
          return h(
            'div',
            { class: `staff-row${m.active ? '' : ' is-inactive'}` },
            h('div', { class: 'staff-name' }, m.name, m.active ? null : h('span', { class: 'badge' }, '使わない')),
            h('div', { class: 'staff-actions' }, rename, toggle),
          );
        }),
      ),
      h(
        'form',
        {
          class: 'inline-form',
          onsubmit: (ev: Event) => {
            ev.preventDefault();
            void save({ name: nameInput.value }, addBtn);
          },
        },
        nameInput,
        addBtn,
      ),
      h('p', { class: 'muted small' }, '「使わない」にしても、過去のタスクの表示はそのまま残ります。'),
    );
  }

  void draw();
  return box;
}

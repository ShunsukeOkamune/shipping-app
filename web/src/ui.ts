// 画面づくりの小さな道具。

type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;
type Child = Node | string | number | false | null | undefined;

/** 要素を作る。文字は textContent として入れるので、HTMLとして解釈されない */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'class') {
      el.className = String(v);
    } else if (v === true) {
      el.setAttribute(k, '');
    } else {
      el.setAttribute(k, String(v));
    }
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function mount(root: HTMLElement, ...nodes: (Node | null | undefined | false)[]): void {
  root.replaceChildren(...nodes.filter((n): n is Node => !!n));
}

let toastTimer = 0;
export function toast(message: string, kind: 'info' | 'error' = 'info'): void {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(el);
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), kind === 'error' ? 6000 : 3000);
}

/** 確認ダイアログ。OKなら true */
export function confirmDialog(message: string, okLabel = 'OK', danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const close = (v: boolean) => {
      overlay.remove();
      resolve(v);
    };
    const overlay = h(
      'div',
      { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
      h(
        'div',
        { class: 'dialog' },
        h('p', { class: 'dialog-msg' }, message),
        h(
          'div',
          { class: 'dialog-actions' },
          h('button', { class: 'btn', onclick: () => close(false) }, 'やめる'),
          h('button', { class: danger ? 'btn danger' : 'btn primary', onclick: () => close(true) }, okLabel),
        ),
      ),
    );
    document.body.append(overlay);
  });
}

/** 新しいPINを大きく表示する（1回しか見られない） */
export function showPinDialog(name: string, pin: string): Promise<void> {
  return new Promise((resolve) => {
    const overlay = h(
      'div',
      { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
      h(
        'div',
        { class: 'dialog' },
        h('p', {}, `${name} さんのPIN`),
        h('p', { class: 'pin-big' }, pin),
        h('p', { class: 'muted' }, 'このPINはこの画面でしか表示されません。本人に伝えてから閉じてください。'),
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
            '伝えたので閉じる',
          ),
        ),
      ),
    );
    document.body.append(overlay);
  });
}

/** ボタンを押している間は二度押しできないようにする */
export async function busy<T>(btn: HTMLButtonElement, fn: () => Promise<T>): Promise<T | undefined> {
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '処理中…';
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

export const ROLE_LABELS: Record<string, string> = { admin: '管理者', lead: '主担当', staff: 'スタッフ' };

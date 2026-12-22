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
    const box = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    swipeToDismiss(box, () => box.classList.remove('show'));
    document.body.append(box);
    el = box;
  }
  el.textContent = message;
  el.className = `toast show ${kind}`;
  resetSwipe(el);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), kind === 'error' ? 6000 : 3000);
}

/**
 * お知らせを左右にはじくと、その方向へ飛ばして消す（岡宗さんの指示）。
 * 位置は CSS 変数 --swipe-x で動かす（お知らせ自体の位置決めの transform と重ねるため）。
 * 中のボタン（「元に戻す」）はふつうに押せる。
 */
export function swipeToDismiss(el: HTMLElement, dismiss: () => void): void {
  let id = -1;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let t0 = 0;
  let dragging = false;
  el.style.touchAction = 'pan-y';
  el.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    id = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    dx = 0;
    t0 = Date.now();
    dragging = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    const mx = e.clientX - startX;
    if (!dragging) {
      // 横に動かしたときだけはじく操作にする（縦はふつうのスクロール）
      if (Math.abs(mx) < 8 || Math.abs(mx) < Math.abs(e.clientY - startY)) return;
      dragging = true;
      try {
        el.setPointerCapture(id);
      } catch {
        // 取れなくても動かせる
      }
      el.classList.add('swiping');
    }
    dx = mx;
    el.style.setProperty('--swipe-x', `${dx}px`);
    el.style.opacity = String(Math.max(0.15, 1 - Math.abs(dx) / 260));
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    if (!dragging) return;
    dragging = false;
    el.classList.remove('swiping');
    const speed = Math.abs(dx) / Math.max(1, Date.now() - t0);
    if (Math.abs(dx) > 70 || (Math.abs(dx) > 24 && speed > 0.4)) {
      // はじいた方向へ画面の外まで飛ばしてから消す
      el.style.setProperty('--swipe-x', `${(dx > 0 ? 1 : -1) * window.innerWidth}px`);
      el.style.opacity = '0';
      window.setTimeout(() => {
        dismiss();
        resetSwipe(el);
      }, 200);
    } else {
      resetSwipe(el);
    }
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}

function resetSwipe(el: HTMLElement): void {
  el.style.removeProperty('--swipe-x');
  el.style.opacity = '';
}

/** 確認ダイアログ。OKなら true */
export function confirmDialog(message: string, okLabel = 'OK', danger = false, cancelLabel = 'やめる'): Promise<boolean> {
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
          h('button', { class: 'btn', onclick: () => close(false) }, cancelLabel),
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

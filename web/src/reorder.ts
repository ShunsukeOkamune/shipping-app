// 長押ししてから指を動かすと、カードの順番を入れ替えられる（2026-12-21 岡宗さんの指示）。
// 同じまとまり（sortable にした要素の直下のカード）の中だけで動かせる。
// 指を離したら、新しい並び（カードの data-id の順）を onDrop に渡す。
// スマホ・現場モニター・PCのマウスのどれでも動く。

/** 長押しと判定するまでの時間。これより前に指が動いたら、ふつうのスクロールにする */
const HOLD_MS = 450;
const MOVE_TOLERANCE = 8;
/** 画面の端に近づけたら自動でスクロールする幅と速さ */
const EDGE = 70;
const SPEED = 14;

let dragging = false;
let swallowClickUntil = 0;

/** 並べ替えの最中か（最中は自動更新で描き直さない） */
export function isDragging(): boolean {
  return dragging;
}

// 並べ替えで指を離したときの「タップ」で詳細画面が開かないようにする
document.addEventListener(
  'click',
  (e) => {
    if (Date.now() < swallowClickUntil) {
      e.stopPropagation();
      e.preventDefault();
    }
  },
  true,
);

// 長押しで出るメニュー（画像の保存など）を、カードの上では出さない
document.addEventListener('contextmenu', (e) => {
  if ((e.target as HTMLElement).closest?.('.sort-group > [data-id]')) e.preventDefault();
});

export function sortable(group: HTMLElement, onDrop: (ids: string[]) => void): HTMLElement {
  group.classList.add('sort-group');
  group.addEventListener('pointerdown', (e) => hold(e, group, onDrop));
  return group;
}

function hold(e: PointerEvent, group: HTMLElement, onDrop: (ids: string[]) => void): void {
  if (dragging || (e.pointerType === 'mouse' && e.button !== 0)) return;
  const target = e.target as HTMLElement;
  // 状態のボタンなどは長押ししても動かさない（押し間違いを防ぐ）
  if (target.closest('button, a, input, select, textarea, label')) return;
  const found = target.closest<HTMLElement>('[data-id]');
  if (!found || found.parentElement !== group) return;
  const card: HTMLElement = found;
  // 動かせるのは2枚以上あるときだけ
  if (group.querySelectorAll(':scope > [data-id]').length < 2) return;

  const pid = e.pointerId;
  const sx = e.clientX;
  const sy = e.clientY;
  card.classList.add('sort-pressing');
  const timer = window.setTimeout(() => {
    stop();
    lift(card, group, pid, sx, sy, onDrop);
  }, HOLD_MS);
  const move = (ev: PointerEvent) => {
    if (ev.pointerId === pid && Math.hypot(ev.clientX - sx, ev.clientY - sy) > MOVE_TOLERANCE) stop();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId === pid) stop();
  };
  function stop() {
    clearTimeout(timer);
    card.classList.remove('sort-pressing');
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  }
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

function idsOf(group: HTMLElement): string[] {
  return Array.from(group.children)
    .map((el) => (el as HTMLElement).dataset.id ?? '')
    .filter(Boolean);
}

/** スクロールしている箱（なければページ全体） */
function scroller(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return document.scrollingElement as HTMLElement;
}

function lift(card: HTMLElement, group: HTMLElement, pid: number, sx: number, sy: number, onDrop: (ids: string[]) => void): void {
  dragging = true;
  const before = idsOf(group);
  const rect = card.getBoundingClientRect();
  const offX = sx - rect.left;
  const offY = sy - rect.top;
  let px = sx;
  let py = sy;

  // 元の場所には同じ大きさの空きを置き、カードは指についていく
  const gap = document.createElement('div');
  gap.className = 'sort-gap';
  gap.style.height = `${rect.height}px`;
  group.insertBefore(gap, card);
  card.classList.add('sort-lifted');
  card.style.width = `${rect.width}px`;
  card.style.height = `${rect.height}px`;
  card.style.left = `${rect.left}px`;
  card.style.top = `${rect.top}px`;
  navigator.vibrate?.(15);

  // 指でのスクロールを止める（止めないと、動かしたときに画面が流れてしまう）
  const noScroll = (ev: TouchEvent) => ev.preventDefault();
  document.addEventListener('touchmove', noScroll, { passive: false });

  const box = scroller(group);
  const isPage = box === document.scrollingElement;

  function place() {
    card.style.left = `${px - offX}px`;
    card.style.top = `${py - offY}px`;
    const cards = Array.from(group.children).filter(
      (el): el is HTMLElement => el !== card && el !== gap && !!(el as HTMLElement).dataset.id,
    );
    if (!cards.length) return;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (px < r.left || px > r.right || py < r.top || py > r.bottom) continue;
      // 横に2枚並んでいるときは左右で、1列のときは上下で、前に入れるか後ろに入れるかを決める
      const twoCols = r.width < group.clientWidth * 0.75;
      const ahead = twoCols ? px < r.left + r.width / 2 : py < r.top + r.height / 2;
      if (ahead) {
        if (c.previousElementSibling !== gap) group.insertBefore(gap, c);
      } else if (c.nextElementSibling !== gap) {
        group.insertBefore(gap, c.nextElementSibling);
      }
      return;
    }
    // まとまりの上や下にはみ出したら、先頭・最後に入れる
    const first = cards[0].getBoundingClientRect();
    const last = cards[cards.length - 1].getBoundingClientRect();
    if (py < first.top) group.insertBefore(gap, cards[0]);
    else if (py > last.bottom) group.insertBefore(gap, cards[cards.length - 1].nextElementSibling);
  }

  // 画面の端に寄せたら自動でスクロールする
  let raf = 0;
  const tick = () => {
    const top = isPage ? 0 : box.getBoundingClientRect().top;
    const bottom = isPage ? window.innerHeight : box.getBoundingClientRect().bottom;
    let dy = 0;
    if (py < top + EDGE) dy = -SPEED;
    else if (py > bottom - EDGE) dy = SPEED;
    if (dy) {
      box.scrollTop += dy;
      place();
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pid) return;
    px = ev.clientX;
    py = ev.clientY;
    place();
  };
  const end = (ev: PointerEvent) => {
    if (ev.pointerId !== pid) return;
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    document.removeEventListener('touchmove', noScroll);
    group.insertBefore(card, gap);
    gap.remove();
    card.classList.remove('sort-lifted');
    for (const k of ['width', 'height', 'left', 'top'] as const) card.style[k] = '';
    dragging = false;
    swallowClickUntil = Date.now() + 400;
    const after = idsOf(group);
    if (after.join() !== before.join()) onDrop(after);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}

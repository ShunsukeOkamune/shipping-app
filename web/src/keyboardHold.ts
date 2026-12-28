// 画面のキーボードが閉じても、見ていた位置を保つ（2026-12-28 岡宗さんの指示）。
// Androidでは、文字を入れたあと下にスクロールしてからキーボードを閉じると、
// ブラウザが入力欄を決まった位置に出し直し、画面が戻ってしまう。
// 閉じる直前の位置を覚えておき、動かされたらすぐに戻す。

/** キーボードを出す入力欄か（日付や一覧は、別の画面が開くので含めない） */
export function isTextBox(el: EventTarget | null): el is HTMLElement {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && ['text', 'url', 'email', 'number', 'tel', 'search', 'password'].includes(el.type);
}

/** キーボードが出ていると見なす、画面の高さの減り（px） */
const KEYBOARD_MIN = 120;
/** 欄の外を押してから、キーボードが閉じきってブラウザが画面を動かし終えるまで見張る時間 */
const HOLD_MS = 1000;
/** 閉じる直前の位置とみなす、さかのぼる時間 */
const BEFORE_MS = 250;

interface Viewport extends EventTarget {
  height: number;
  offsetTop: number;
}
const viewport = () => window.visualViewport as Viewport | null;

/** いま画面の一番上に見えている、ページの中の位置（キーボードで画面の中がずれている分も足す） */
export const pageTop = () => window.scrollY + (viewport()?.offsetTop ?? 0);

/** キーボードがないときの高さ。向きを変えたら測り直す（端末によっては、画面全体の高さごと縮むため、見た中で一番高いものを使う） */
let full = { width: 0, height: 0 };
function keyboardOpen(): boolean {
  const vv = viewport();
  if (!vv) return false;
  const width = window.innerWidth;
  const height = Math.max(vv.height, document.documentElement.clientHeight);
  if (full.width !== width) full = { width, height };
  else if (height > full.height) full.height = height;
  return full.height - vv.height > KEYBOARD_MIN;
}

/** 上の見出しにもキーボードにも隠れず、全部見えているか */
function inSight(el: HTMLElement): boolean {
  const vv = viewport();
  if (!vv) return false;
  const r = el.getBoundingClientRect();
  const head = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
  return r.top >= Math.max(head, vv.offsetTop) && r.bottom <= vv.offsetTop + vv.height;
}

/**
 * form を出している間、キーボードを閉じたときに画面の位置を保つ。
 * makeRoom(top)：top の位置を保てるよう、ページの下に足りない分の余白を足す
 */
export function holdOnKeyboardClose(form: HTMLElement, makeRoom: (top: number) => void): void {
  const vv = viewport();
  if (!vv) return;
  const off = new AbortController();
  const on = (target: EventTarget, type: string, fn: (e: Event) => void) =>
    target.addEventListener(
      type,
      (e) => {
        // 別の画面に移ったら、見張りをやめる
        if (form.isConnected) fn(e);
        else off.abort();
      },
      { capture: true, passive: true, signal: off.signal },
    );

  /** 最近の位置（古い順） */
  let trail: { at: number; top: number }[] = [{ at: 0, top: pageTop() }];
  /** 指で押したときの位置。スクロールの指なら null */
  let tapped: number | null = null;
  let tappedAt = 0;
  let tappedOn: Element | null = null;
  let open = keyboardOpen();
  let holding = 0;
  let until = 0;
  let want = 0;
  /** 登録するボタンなど、押したあと自分で画面を動かすものを押した直後は、保たない */
  let skipUntil = 0;

  const stop = () => {
    cancelAnimationFrame(holding);
    holding = 0;
  };
  const restore = () => {
    const moved = pageTop() - want;
    if (Math.abs(moved) > 1) window.scrollTo(0, Math.max(0, window.scrollY - moved));
  };
  const step = () => {
    if (!form.isConnected || performance.now() > until) return stop();
    restore();
    holding = requestAnimationFrame(step);
  };
  const hold = () => {
    const now = performance.now();
    if (now < skipUntil) return;
    if (!holding) {
      const old = trail.filter((x) => x.at <= now - BEFORE_MS).pop() ?? trail[0];
      want = tapped !== null && now - tappedAt < HOLD_MS ? tapped : old.top;
    }
    makeRoom(want);
    until = now + HOLD_MS;
    stop();
    step();
  };

  const record = () => {
    // 保っている間に動かされたら、次の描画を待たずに戻す
    if (holding) return performance.now() > until ? stop() : restore();
    trail.push({ at: performance.now(), top: pageTop() });
    // 「閉じる直前」を選ぶのに要る分だけ残す
    if (trail.length > 60) trail = trail.slice(-40);
  };
  on(window, 'scroll', record);
  on(vv, 'scroll', record);

  on(document, 'pointerdown', (e) => {
    tappedOn = e.target as Element;
    stop();
    tapped = pageTop();
    tappedAt = performance.now();
  });
  // 指で動かし始めたら、その人の操作を優先する
  for (const type of ['touchmove', 'wheel']) {
    on(document, type, () => {
      stop();
      tapped = null;
    });
  }
  on(form, 'click', (e) => {
    const t = e.target as Element;
    if (t.closest('button, a') && !t.closest('.field')) {
      stop();
      skipUntil = performance.now() + HOLD_MS;
    }
  });

  // 欄の外を押した：閉じ始める前から保つ
  on(form, 'focusout', (e) => {
    if (open && isTextBox(e.target) && !isTextBox((e as FocusEvent).relatedTarget)) hold();
  });
  on(form, 'focusin', (e) => {
    const el = e.target;
    if (!isTextBox(el)) return;
    stop();
    // 入力中に別の欄を押した：キーボードは開いたまま。押した欄が見えていれば、画面を動かさない
    // （隠れていれば、ブラウザが見える位置へ出すのに任せる）
    const byTap = tapped !== null && performance.now() - tappedAt < HOLD_MS && (tappedOn === el || !!tappedOn?.closest('label')?.contains(el));
    if (open && byTap && inSight(el)) hold();
  });
  // キーボードが閉じた（端末の戻る操作など、欄から外れないまま閉じたときも）
  const resized = () => {
    const was = open;
    open = keyboardOpen();
    if (!was || open) return;
    hold();
    const el = document.activeElement;
    // 入力欄に印が残っていると、ブラウザがまた入力欄の位置へ戻すので外す
    if (isTextBox(el) && el.closest('.field') && form.contains(el)) el.blur();
  };
  on(vv, 'resize', resized);
  on(window, 'resize', resized);
}

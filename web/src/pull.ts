// 画面のいちばん上で下に引っ張ると、読み込み直す（2026-12-21 岡宗さんの指示）。
// Android やブラウザは自前でできるが、iPhone・iPad で「ホーム画面に追加」したアプリにはこの動きがないため、
// iPhone・iPad のホーム画面アプリのときだけ、この仕組みを使う。
import { isDragging } from './reorder';

/** 指をこれだけ（px。引っ張った見た目の量）下げてから離すと読み込み直す */
const TRIGGER = 70;
const MAX = 100;

function isIosHomeScreenApp(): boolean {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;
  return ios && standalone;
}

export function enablePullToRefresh(force = false): void {
  if (!force && !isIosHomeScreenApp()) return;

  const bar = document.createElement('div');
  bar.className = 'pull-refresh';
  bar.setAttribute('aria-hidden', 'true');
  const icon = document.createElement('span');
  icon.className = 'pull-icon';
  icon.textContent = '↓';
  const label = document.createElement('span');
  label.textContent = '引っ張って更新';
  bar.append(icon, label);
  document.body.append(bar);

  let startY = 0;
  let startX = 0;
  let pulling = false;
  let shown = 0;

  const show = (px: number) => {
    shown = px;
    bar.style.transform = `translate(-50%, ${px - 56}px)`;
    bar.style.opacity = String(Math.min(1, px / 40));
    const ready = px >= TRIGGER;
    bar.classList.toggle('ready', ready);
    label.textContent = ready ? '離すと更新' : '引っ張って更新';
  };
  const hide = () => {
    pulling = false;
    bar.classList.add('back');
    show(0);
    window.setTimeout(() => bar.classList.remove('back'), 200);
  };

  document.addEventListener(
    'touchstart',
    (e) => {
      // いちばん上にいるとき、指1本、確認の画面が出ていないときだけ
      if (e.touches.length !== 1 || window.scrollY > 0 || document.querySelector('.overlay, .doc-viewer')) return;
      startY = e.touches[0].clientY;
      startX = e.touches[0].clientX;
      pulling = true;
    },
    { passive: true },
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!pulling) return;
      // 並べ替え（長押し）が始まったら、こちらはやめる
      if (isDragging() || window.scrollY > 0) return hide();
      const dy = e.touches[0].clientY - startY;
      const dx = Math.abs(e.touches[0].clientX - startX);
      if (dy <= 0 || dx > dy) {
        if (shown) show(0);
        return;
      }
      // 引っ張った量の半分だけ動かす（重みのある感じ）。画面全体が一緒に伸びないよう止める
      e.preventDefault();
      show(Math.min(MAX, dy * 0.5));
    },
    { passive: false },
  );

  const end = () => {
    if (!pulling) return;
    if (shown >= TRIGGER && !isDragging()) {
      label.textContent = '更新しています…';
      bar.classList.add('loading');
      location.reload();
      return;
    }
    hide();
  };
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', hide);
}

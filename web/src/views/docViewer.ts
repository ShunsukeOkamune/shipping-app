// 資料を画面いっぱいに表示する（スマホ・現場モニター共通）。PDFは pdf.js で描く。
// iPhoneのホーム画面アプリでは、ブラウザ任せだとPDFの1ページ目しか出ないため。
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { DocFile } from '../../../gas/src/core/docs';
import { docTitle, loadDoc } from '../docs';
import { h, mount } from '../ui';

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;
/** 1ページを描く細かさの上限（画素数）。iPhoneは大きすぎると真っ白になる */
const MAX_PIXELS = 12_000_000;

interface Page {
  box: HTMLElement;
  /** 横÷縦 */
  ratio: number;
  /** 表示幅に合わせて描き直す */
  draw?: (width: number) => Promise<void>;
  clear?: () => void;
  visible: boolean;
}

export function openDocViewer(root: HTMLElement, file: DocFile, onClose: () => void): () => void {
  let closed = false;
  let zoom = 1;
  let pages: Page[] = [];
  let task: PDFDocumentLoadingTask | null = null;
  let imageUrl = '';
  let timer = 0;

  const inner = h('div', { class: 'doc-pages' }, h('p', { class: 'doc-msg' }, '読み込み中…（はじめて開くときは時間がかかります）'));
  const body = h('div', { class: 'doc-body' }, inner);
  const count = h('span', { class: 'doc-count' });
  const btn = (label: string, aria: string, run: () => void) => h('button', { type: 'button', class: 'doc-btn', 'aria-label': aria, onclick: run }, label) as HTMLButtonElement;
  const prev = btn('▲', '前のページ', () => go(-1));
  const next = btn('▼', '次のページ', () => go(1));
  const foot = h(
    'footer',
    { class: 'doc-foot' },
    h('div', { class: 'doc-tools' }, btn('−', '小さくする', () => setZoom(zoom / 1.3)), btn('全体', '元の大きさに戻す', () => setZoom(1)), btn('＋', '大きくする', () => setZoom(zoom * 1.3))),
    h('div', { class: 'doc-tools' }, prev, count, next),
  );
  foot.hidden = true;
  const el = h(
    'div',
    { class: 'doc-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': docTitle(file) },
    h('header', { class: 'doc-head' }, h('button', { type: 'button', class: 'doc-btn', onclick: onClose }, '← 戻る'), h('strong', { class: 'doc-title' }, docTitle(file))),
    body,
    foot,
  );
  root.append(el);
  document.documentElement.classList.add('doc-open');

  /** ズームしていないときの幅。横長の画面では1ページが丸ごと入る大きさにする */
  function fitWidth(p: Page): number {
    const w = Math.max(100, body.clientWidth - 16);
    return body.clientWidth > body.clientHeight ? Math.min(w, (body.clientHeight - 16) * p.ratio) : w;
  }

  function layout(): void {
    for (const p of pages) {
      p.box.style.width = `${Math.round(fitWidth(p) * zoom)}px`;
      p.box.style.aspectRatio = String(p.ratio);
    }
    clearTimeout(timer);
    timer = window.setTimeout(drawVisible, 150);
  }

  function drawVisible(): void {
    if (closed) return;
    for (const p of pages) if (p.visible) void p.draw?.(fitWidth(p) * zoom);
  }

  /** 画面の (x, y) に見えている場所を動かさずに、大きさを変える */
  function setZoom(z: number, x = body.clientWidth / 2, y = body.clientHeight / 2): void {
    const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
    const fx = (body.scrollLeft + x) / inner.offsetWidth;
    const fy = (body.scrollTop + y) / inner.offsetHeight;
    zoom = to;
    layout();
    body.scrollLeft = fx * inner.offsetWidth - x;
    body.scrollTop = fy * inner.offsetHeight - y;
    mark();
  }

  /** 今見ているページ（画面の中ほどにあるもの） */
  function currentPage(): number {
    // 端まで動かしたら、短いページでも先頭・最後のページとする
    if (body.scrollTop <= 2) return 0;
    if (body.scrollTop + body.clientHeight >= body.scrollHeight - 2) return pages.length - 1;
    const mid = body.getBoundingClientRect().top + body.clientHeight / 2;
    const i = pages.findIndex((p) => p.box.getBoundingClientRect().bottom >= mid);
    return i < 0 ? pages.length - 1 : i;
  }
  function mark(): void {
    if (!pages.length) return;
    const i = currentPage();
    count.textContent = `${i + 1}／${pages.length}`;
    prev.disabled = i === 0;
    next.disabled = i === pages.length - 1;
  }
  function go(step: number): void {
    const p = pages[currentPage() + step];
    if (p) body.scrollTop += p.box.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
    mark();
  }

  // 2本の指で広げる・縮める
  let pinch: { dist: number; zoom: number } | null = null;
  const distance = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  body.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) pinch = { dist: distance(e.touches), zoom };
  }, { passive: true });
  body.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const r = body.getBoundingClientRect();
    setZoom((pinch.zoom * distance(e.touches)) / pinch.dist, (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top);
  }, { passive: false });
  const endPinch = (e: TouchEvent) => {
    if (e.touches.length < 2) pinch = null;
  };
  body.addEventListener('touchend', endPinch);
  body.addEventListener('touchcancel', endPinch);
  // iPhoneが画面全体を拡大しないようにする
  const noGesture = (e: Event) => e.preventDefault();
  el.addEventListener('gesturestart', noGesture);
  body.addEventListener('scroll', mark, { passive: true });
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
  };
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', layout);

  // 見えているページと、その前後だけを描く（ページの多いPDFでも重くならないように）
  const watcher = new IntersectionObserver(
    (list) => {
      for (const e of list) {
        const p = pages.find((x) => x.box === e.target);
        if (!p) continue;
        p.visible = e.isIntersecting;
        if (p.visible) void p.draw?.(fitWidth(p) * zoom);
        else p.clear?.();
      }
    },
    { root: body, rootMargin: '60% 0px' },
  );

  function show(list: Page[]): void {
    pages = list;
    mount(inner, ...pages.map((p) => p.box));
    foot.hidden = false;
    prev.hidden = next.hidden = count.hidden = pages.length < 2;
    layout();
    pages.forEach((p) => watcher.observe(p.box));
    mark();
  }

  function pdfPage(doc: PDFDocumentProxy, no: number, ratio: number): Page {
    let job: RenderTask | null = null;
    let drawn = 0;
    let turn = 0;
    const p: Page = {
      box: h('div', { class: 'doc-page' }),
      ratio,
      visible: false,
      async draw(width) {
        const want = Math.round(width);
        if (want === drawn) return;
        const my = ++turn;
        job?.cancel();
        try {
          const page = await doc.getPage(no);
          if (my !== turn || closed) return;
          const base = page.getViewport({ scale: 1 });
          const real = base.width / base.height;
          if (Math.abs(real - p.ratio) > 0.005) {
            // ページごとに向きや大きさが違うPDF
            p.ratio = real;
            layout();
          }
          const cssWidth = fitWidth(p) * zoom;
          let scale = (cssWidth * Math.min(3, window.devicePixelRatio || 1)) / base.width;
          scale = Math.min(scale, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
          const viewport = page.getViewport({ scale });
          const canvas = h('canvas', { width: Math.floor(viewport.width), height: Math.floor(viewport.height) });
          job = page.render({ canvasContext: canvas.getContext('2d')!, viewport });
          await job.promise;
          if (my !== turn || closed) return;
          wipe(p.box);
          mount(p.box, canvas);
          drawn = Math.round(cssWidth);
        } catch (e) {
          if ((e as Error)?.name === 'RenderingCancelledException' || my !== turn || closed) return;
          mount(p.box, h('p', { class: 'doc-msg' }, 'このページを表示できませんでした'));
        }
      },
      clear() {
        turn++;
        job?.cancel();
        drawn = 0;
        wipe(p.box);
      },
    };
    return p;
  }

  async function start(): Promise<void> {
    const blob = await loadDoc(file);
    if (closed) return;
    if (blob.type.startsWith('image/')) {
      imageUrl = URL.createObjectURL(blob);
      const img = h('img', { src: imageUrl, alt: docTitle(file) }) as HTMLImageElement;
      await img.decode();
      if (!closed) show([{ box: h('div', { class: 'doc-page' }, img), ratio: img.naturalWidth / img.naturalHeight, visible: true }]);
      return;
    }
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    const data = new Uint8Array(await blob.arrayBuffer());
    if (closed) return;
    const assets = new URL('pdfjs/', document.baseURI.split('#')[0]).href;
    // isEvalSupported: false … PDFの中身からプログラムを作らせない（安全のため）
    task = pdfjs.getDocument({ data, cMapUrl: `${assets}cmaps/`, cMapPacked: true, standardFontDataUrl: `${assets}standard_fonts/`, isEvalSupported: false });
    const doc = await task.promise;
    const first = (await doc.getPage(1)).getViewport({ scale: 1 });
    if (!closed) show(Array.from({ length: doc.numPages }, (_, i) => pdfPage(doc, i + 1, first.width / first.height)));
  }

  function run(): void {
    start().catch((e: unknown) => {
      if (closed) return;
      const name = (e as Error)?.name;
      const text =
        name === 'PasswordException'
          ? 'パスワードの付いたPDFは開けません。パスワードを外したものを入れてください。'
          : name === 'InvalidPDFException'
            ? 'PDFが壊れているため開けません。'
            : name === 'ApiError' || e instanceof Error
              ? (e as Error).message
              : '開けませんでした';
      mount(
        inner,
        h('p', { class: 'doc-msg' }, text),
        h('p', { class: 'doc-msg' }, h('button', { type: 'button', class: 'btn', onclick: () => {
          mount(inner, h('p', { class: 'doc-msg' }, '読み込み中…'));
          run();
        } }, 'もう一度')),
      );
    });
  }
  run();

  return () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    watcher.disconnect();
    pages.forEach((p) => p.clear?.());
    void task?.destroy();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', layout);
    document.documentElement.classList.remove('doc-open');
    el.remove();
  };
}

/** 描いた絵の記憶をすぐ手放す（iPhoneは、たまると描けなくなる） */
function wipe(box: HTMLElement): void {
  box.querySelectorAll('canvas').forEach((c) => {
    c.width = 0;
    c.height = 0;
  });
  box.replaceChildren();
}

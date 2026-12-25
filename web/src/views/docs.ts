// 資料：チラシや一覧表の一覧（2026-12-26 岡宗さんの指示）。スマホの #/docs と、現場モニターの「資料」で使う。
import type { DocFile } from '../../../gas/src/core/docs';
import { cachedDocs, docTitle, loadDocs, type DocList } from '../docs';
import { goHome } from '../nav';
import { fmtDate } from '../tasks';
import { jstDate } from '../../../gas/src/core/workflow';
import { h, mount, toast } from '../ui';
import { openDocViewer } from './docViewer';

const errText = (e: unknown) => (e instanceof Error ? e.message : '読み込めませんでした');

/** 一覧を box に出す。押したら open を呼ぶ */
export function docList(box: HTMLElement, open: (f: DocFile) => void): void {
  const q = h('input', { type: 'search', class: 'doc-search', placeholder: '資料の名前で探す', 'aria-label': '資料の名前で探す' }) as HTMLInputElement;
  const list = h('div', {}, h('p', { class: 'center muted' }, '読み込み中…'));
  mount(box, q, list);
  let current = cachedDocs();

  function draw(): void {
    if (!current) return;
    if (!current.ready) return mount(list, h('p', { class: 'muted center' }, '資料フォルダの準備がまだできていません。'));
    const words = q.value.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
    const match = (folder: string, f: DocFile) => {
      const s = `${folder} ${f.name}`.normalize('NFKC').toLowerCase();
      return words.every((w) => s.includes(w));
    };
    const groups = current.groups.map((g) => ({ ...g, files: g.files.filter((f) => match(g.folder, f)) })).filter((g) => g.files.length);
    mount(
      list,
      groups.length ? null : h('p', { class: 'muted center' }, words.length ? '見つかりませんでした。' : '資料はまだありません。'),
      ...groups.map((g) =>
        h(
          'section',
          { class: 'doc-group' },
          h('h2', { class: 'section-title' }, g.folder.split('/').join(' › ') || 'その他', h('span', { class: 'count' }, `${g.files.length}件`)),
          h(
            'div',
            { class: 'doc-grid' },
            g.files.map((f) =>
              h(
                'button',
                { type: 'button', class: 'doc-card', onclick: () => open(f) },
                h('span', { class: 'doc-icon', 'aria-hidden': 'true' }, f.kind === 'image' ? '🖼' : '📄'),
                h('span', { class: 'doc-name' }, h('strong', {}, docTitle(f)), h('small', { class: 'muted' }, `${fmtDate(jstDate(new Date(f.updatedAt)))} 更新`)),
              ),
            ),
          ),
        ),
      ),
      current.skipped.length
        ? h('p', { class: 'note-box' }, `次のファイルはアプリで表示できません。PDFで保存して入れ直してください：${current.skipped.join('、')}`)
        : null,
    );
  }

  q.addEventListener('input', draw);
  draw();
  loadDocs()
    .then((r) => {
      current = r;
      if (list.isConnected) draw();
    })
    .catch((e: unknown) => {
      if (!list.isConnected) return;
      if (current) toast(errText(e), 'error');
      else mount(list, h('p', { class: 'error-box' }, errText(e)));
    });
}

export function renderDocs(main: HTMLElement, id: string | undefined): () => void {
  if (!id) {
    const box = h('div', {});
    mount(main, h('div', { class: 'page' }, h('h1', { class: 'page-title' }, '資料'), box));
    docList(box, (f) => (location.hash = `#/docs/${encodeURIComponent(f.id)}`));
    return () => {};
  }
  let close = () => {};
  let left = false;
  const show = (r: DocList): boolean => {
    const f = r.groups.flatMap((g) => g.files).find((x) => x.id === decodeURIComponent(id));
    if (f && !left) close = openDocViewer(main, f, goHome);
    return !!f;
  };
  const cached = cachedDocs();
  if (!cached || !show(cached)) {
    mount(main, h('p', { class: 'center muted' }, '読み込み中…'));
    const fail = (text: string) => {
      if (!left) mount(main, h('div', { class: 'page' }, h('p', { class: 'error-box' }, text), h('a', { class: 'btn', href: '#/docs' }, '資料の一覧へ')));
    };
    loadDocs()
      .then((r) => {
        if (!show(r)) fail('資料が見つかりません。削除されたか、別の場所に移されています。');
      })
      .catch((e: unknown) => fail(errText(e)));
  }
  return () => {
    left = true;
    close();
  };
}

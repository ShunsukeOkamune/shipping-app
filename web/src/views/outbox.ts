// 未送信：電波がなくて端末に残っている操作と、受け付けられなかったものの一覧（2026-12-28 岡宗さんの指示）。
import { isDown } from '../api';
import { discardEntry, entries, isLive, isSending, kick, OUTBOX_EVENT, resendEntry, type Entry } from '../outbox';
import { fmtDateTime, notifyChanged } from '../tasks';
import { confirmDialog, h, mount } from '../ui';
import { openFix } from './taskForm';

// ---------- 上の帯のすぐ下に出すお知らせ ----------

let bar: HTMLElement | null = null;

function drawBar(): void {
  if (!bar) return;
  const list = entries();
  const failed = list.filter((e) => e.error).length;
  const held = list.filter((e) => e.held && !e.error).length;
  const live = list.filter(isLive);
  const down = isDown();
  // ふだんの保存（数秒で終わる）では出さない
  const late = live.some((e) => e.tries > 0);
  const text = failed
    ? `送れなかったものが${failed}件あります。押して確認してください`
    : down
      ? live.length
        ? `電波がありません。未送信${live.length}件は、つながったら自動で送ります`
        : '電波がありません。前回の内容を出しています（登録や変更はできます）'
      : late
        ? `端末にたまっていたものを送っています…（残り${live.length}件）`
        : held
          ? `直している途中のものが${held}件あります`
          : '';
  bar.hidden = !text;
  bar.textContent = text;
  bar.className = `sync-bar${failed ? ' failed' : ''}`;
  if (list.length) bar.setAttribute('href', '#/outbox');
  else bar.removeAttribute('href');
}

export function syncBar(): HTMLElement {
  bar = h('a', { class: 'sync-bar', role: 'status' });
  drawBar();
  return bar;
}
window.addEventListener(OUTBOX_EVENT, drawBar);

// ---------- 未送信の画面 ----------

function stateText(e: Entry): string {
  if (e.error) return `送れませんでした：${e.error}`;
  if (e.held) return '直している途中です（送っていません）';
  if (isSending(e.id)) return '送っています…';
  return isDown() ? '電波を待っています' : '順番を待っています';
}

function row(e: Entry): HTMLElement {
  const btn = (label: string, cls: string, onclick: () => void) => h('button', { type: 'button', class: `btn small ${cls}`, onclick }, label);
  const fixable = e.form && (e.error || e.action === 'tasks.create');
  return h(
    'section',
    { class: `card outbox-row${e.error ? ' failed' : ''}` },
    h('strong', {}, e.label || e.what),
    h('p', { class: 'muted small' }, `${e.label ? `${e.what}　` : ''}${fmtDateTime(new Date(e.at).toISOString())}`),
    h('p', { class: e.error ? 'error-text' : 'small' }, stateText(e)),
    isSending(e.id)
      ? null
      : h(
          'div',
          { class: 'push-buttons' },
          fixable ? btn('内容を直す', 'primary', () => openFix(e)) : null,
          // 「ほかの人が先に変更した」などは、送り直しても同じ結果になるので出さない
          e.held || e.errorCode === 'SERVER_ERROR' ? btn(e.held ? 'このまま送る' : 'もう一度送る', '', () => resendEntry(e.id)) : null,
          btn(e.error ? '消す' : 'やめる', 'danger-outline', async () => {
            const input = e.form || e.action === 'feedback.create';
            const text = `${e.label ? `「${e.label}」の` : ''}${e.what}を${e.error ? '消し' : 'やめ'}ますか？${input ? '\n入力した内容は残りません。' : ''}`;
            if (!(await confirmDialog(text, e.error ? '消す' : 'やめる', true, '戻る'))) return;
            discardEntry(e.id);
            notifyChanged(false);
          }),
        ),
  );
}

export function renderOutbox(main: HTMLElement): void {
  const body = h('div', {});
  const draw = () => {
    if (!main.isConnected) return window.removeEventListener(OUTBOX_EVENT, draw);
    const list = entries();
    const waiting = list.some((e) => isLive(e) && !isSending(e.id));
    mount(
      body,
      h('p', { class: 'muted' }, list.length ? '電波がつながると、上から順に自動で送ります。' : '未送信のものはありません。'),
      waiting ? h('button', { type: 'button', class: 'btn block', onclick: kick }, '今すぐ送ってみる') : null,
      ...list.map(row),
    );
  };
  mount(main, h('div', { class: 'page narrow' }, h('h1', { class: 'page-title' }, '未送信'), body));
  draw();
  window.addEventListener(OUTBOX_EVENT, draw);
}

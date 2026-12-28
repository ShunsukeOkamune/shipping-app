// 「自分だけ」と、自分に見える「関係者だけ」のタスクを、本人のGoogleカレンダーに出す設定（🔔の画面の下に出す。2026-12-26 岡宗さんの指示）。
import { call } from '../api';
import { busy, confirmDialog, h, mount, toast } from '../ui';

interface SelfCalendar {
  available: boolean;
  email: string;
  url: string;
}

const text = (e: unknown) => (e instanceof Error ? e.message : 'うまくいきませんでした');

/** 設定のカード。準備ができていない環境では何も出さない */
export function selfCalendarCard(): HTMLElement {
  const box = h('div', {});
  const show = (r: SelfCalendar, changing = false) => {
    if (!r.available) return mount(box);
    mount(
      box,
      h(
        'section',
        { class: 'card push-card' },
        h('h2', {}, '自分のGoogleカレンダー'),
        h('p', {}, '「自分だけ」と、自分に見える「関係者だけ」の業務タスクを、自分のGoogleカレンダーに出せます。このカレンダーは、ほかのスタッフには見えません（会社のGoogleアカウントを開ける管理者を除く）。'),
        ...(r.email && !changing ? ready(r) : form(r)),
      ),
    );
  };

  function form(r: SelfCalendar): HTMLElement[] {
    const email = h('input', { type: 'email', name: 'googleEmail', value: r.email, autocomplete: 'email', placeholder: 'example@gmail.com', maxlength: 200 }) as HTMLInputElement;
    const save = h('button', { type: 'button', class: 'btn primary' }, r.email ? 'このアドレスに変える' : 'カレンダーを作る') as HTMLButtonElement;
    save.addEventListener('click', () => {
      const v = email.value.normalize('NFKC').trim();
      if (!/^\S+@\S+\.\S+$/.test(v)) return toast('Googleのメールアドレスを入れてください', 'error');
      void busy(save, async () => {
        if (!(await confirmDialog(`${v}\n\nこのアドレスの人に「自分だけ」と「関係者だけ」の予定が見えるようになります。自分のアドレスで間違いありませんか？`, '間違いない'))) return;
        try {
          show(await call<SelfCalendar>('calendar.setSelf', { email: v }, { write: true }));
          toast('カレンダーを用意しました');
        } catch (e) {
          toast(text(e), 'error');
        }
      });
    });
    return [
      h('label', { class: 'field' }, h('span', {}, 'いつもGoogleカレンダーを見ているメールアドレス'), email),
      h('div', { class: 'push-buttons' }, save, r.email ? h('button', { type: 'button', class: 'btn', onclick: () => show(r) }, '戻る') : null),
    ];
  }

  function ready(r: SelfCalendar): HTMLElement[] {
    const stop = h('button', { type: 'button', class: 'btn' }, 'やめる') as HTMLButtonElement;
    stop.addEventListener('click', () =>
      void busy(stop, async () => {
        if (!(await confirmDialog('自分用のカレンダーを消しますか？\nアプリのタスクは消えません。', 'カレンダーを消す', true))) return;
        try {
          show(await call<SelfCalendar>('calendar.clearSelf', undefined, { write: true }));
          toast('自分用のカレンダーを消しました');
        } catch (e) {
          toast(text(e), 'error');
        }
      }),
    );
    return [
      h('p', {}, '出す先：', h('strong', { class: 'break' }, r.email)),
      h('p', { class: 'muted small' }, '最初の1回だけ、下のボタンでGoogleカレンダーを開き、このアドレスで「追加」を押してください。そのあとは自動で変わります。'),
      h(
        'div',
        { class: 'push-buttons' },
        h('a', { class: 'btn primary', href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'Googleカレンダーに表示する'),
        h('button', { type: 'button', class: 'btn', onclick: () => show(r, true) }, 'アドレスを変える'),
        stop,
      ),
    ];
  }

  void call<SelfCalendar>('calendar.self')
    .then(show)
    .catch(() => mount(box)); // 読めないときは出さない（お知らせの画面はそのまま使える）
  return box;
}

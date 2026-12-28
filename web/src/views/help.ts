// ヘルプ：使い方の説明（#/help）と、不具合・要望の送信（#/help/report）。2026-12-24 岡宗さんの指示。
// 画面の動きや名前を変えたら、ここの説明も直す。
import { FEEDBACK_KINDS, FEEDBACK_STATUSES, type Feedback, type FeedbackKind, type FeedbackStatus } from '../../../gas/src/core/feedback';
import { call } from '../api';
import { getCached, setCached } from '../cache';
import { readFeedbackNotices } from '../notices';
import { deviceLabel } from '../push';
import { state } from '../state';
import { enqueue } from '../outbox';
import { fmtDateTime, onSaved, toastSaving } from '../tasks';
import { busy, h, mount, toast } from '../ui';

type FeedbackView = Feedback & { staffName: string };
type Role = 'admin' | 'lead' | 'staff';

interface Topic {
  title: string;
  /** この役割の人にだけ出す。なければ全員 */
  roles?: Role[];
  /** 1行ずつの説明。「見出し｜説明」と書くと、見出しを太字にする */
  lines: string[];
}

const TOPICS: Topic[] = [
  {
    title: '画面の見かた',
    lines: [
      '本日｜今日やる出荷・作業。仮登録と、予定日を過ぎたものは上に出ます。「明日の予定」を押すと、明日の分に切り替わります。',
      '一覧｜終わっていないものを日付順に並べます。種別・状態・部門で絞り込めます。',
      '登録｜注文や作業を新しく入れます。',
      '履歴｜終わったものを、期間や言葉で探せます。',
      '自分の部門だけ｜チェックを入れると、自分の部門と「共通」のタスクだけになります。',
      '最新にする｜30秒ごとに自動で変わります。すぐ見たいときは、画面の一番上で下に引っ張って離します。',
    ],
  },
  {
    title: 'タスクを登録する',
    lines: [
      '「登録」を押し、種別を選びます。',
      '受注｜卸先など、納品書が必要な注文。',
      '社内注文｜店舗客注・オンライン・サンプルなど、出荷するが納品書を出さないもの。',
      '業務タスク｜出荷を伴わない作業など。時間は「何時まで」か「何時から」を選べます。「何時から」では、終わりの時刻も入れられます。',
      '＊の付いた欄が必須です。品目は品名だけでも登録できます。',
      '納品先には宛名だけを入れます。住所や電話番号は入れないでください。',
    ],
  },
  {
    title: '日付などが決まっていない注文（仮登録）',
    lines: [
      '出荷予定日を「未定」にして「仮登録」を押します。受注と社内注文で使えます。',
      '仮登録は、本登録するまで毎日「本日」の一番上に出ます。',
      '決まったらカードを押し、「内容を変更して本登録する」から日付などを入れて「本登録する」を押します。',
    ],
  },
  {
    title: '音声で入力する',
    lines: [
      '登録画面の「🎤 音声で入力」を押し、項目名を付けて話します。',
      '例｜注文主は佐藤園芸、納品日は12月25日、品名はベニシダ、数量は50本',
      '読み取った内容を確かめ、違うところを直してから「入力欄に入れる」を押します。',
    ],
  },
  {
    title: '状態を進める・戻す',
    lines: [
      'カードの下に並んだボタンを押すと、その状態に変わります。',
      '未着手｜まだ始めていない。',
      '作業中｜作業を始めた。',
      '作業完了｜梱包や準備ができた。業務タスクはこれで終わりです。',
      '処理済｜出荷と、納品書などの事務処理も終わった。',
      '押し間違えたら｜5秒間出る「元に戻す」を押します。あとからでも、正しい状態のボタンを押せば直ります。',
      '終わったカードは、しばらく元の場所に残ります。「本日」の一番下の「終了タスクを移動」で、まとめて下に移せます。',
    ],
  },
  {
    title: '内容を直す・キャンセルする',
    lines: [
      'カードを押すと詳細が開きます。「内容を変更」で直し、「変更を保存」を押します。',
      '注文がなくなったら、詳細の「キャンセルにする」を押します。間違えたときは「キャンセルを取り消す」で戻せます。',
      'だれがいつ何を変えたかは、詳細の「変更履歴」で分かります。',
    ],
  },
  {
    title: '順番を並べ替える',
    lines: ['カードを長押しして、そのまま上下に動かします。並べた順は全員の画面で同じになります。'],
  },
  {
    title: '通知とお知らせ',
    lines: [
      '右上の🔔を押し、「通知を受け取る」→「許可」と進むと、アプリを閉じていても通知が届きます。',
      '担当になったとき、担当のタスクの予定や内容が変わったとき、状態が変わったときに届きます。',
      '赤い数字は、まだ見ていないお知らせの数です。',
      'iPhoneでは、ホーム画面に追加したアイコンから開いて設定してください。',
    ],
  },
  {
    title: '資料を見る',
    lines: [
      '下の「資料」を押すと、商品のチラシや企画の一覧表を見られます。名前で探すこともできます。',
      '押すと画面いっぱいに開きます。2本の指か「＋」「−」で大きさを変えられます。',
      '一度開いた資料は、電波がない場所でも見られます。',
    ],
  },
  {
    title: '見える範囲（業務タスク）',
    lines: [
      '全員｜全員の画面と、現場モニター・カレンダーに出ます。',
      '関係者だけ｜登録した人・担当者・管理者だけに見えます。部門のカレンダーには出ず、見える人それぞれの「自分のGoogleカレンダー」にだけ出せます。',
      '自分だけ｜登録した本人だけに見えます。',
    ],
  },
  {
    title: '自分のGoogleカレンダーに出す',
    lines: [
      '「自分だけ」のタスクと、自分に見える「関係者だけ」のタスクを、自分のGoogleカレンダーに出せます。設定した人のカレンダーにだけ出ます。',
      '右上の🔔を押し、「自分のGoogleカレンダー」にメールアドレスを入れて「カレンダーを作る」を押します。',
      '続けて「Googleカレンダーに表示する」を押し、開いた画面で「追加」を押します。最初の1回だけです。',
      '時間を入れたタスクは、カレンダーのその時間の位置に出ます。',
    ],
  },
  {
    title: '電波がないとき',
    lines: [
      '電波がなくても、登録・変更・状態のボタン・キャンセルは、いつもどおり使えます。端末に保存し、つながったら自動で送ります。',
      '画面の上に「電波がありません」と出ている間は、ほかの人の画面にはまだ反映されていません。',
      '「未送信○件」を押すと、まだ送っていないものを確かめたり、直したり、やめたりできます。',
      'アプリを閉じている間は送りません。電波のある所で一度開いてください。',
      '「送れなかったもの」が出たら｜ほかの人が先に変えたときなどです。押して内容を確かめ、直すか消してください。',
      'ログイン、初めて開くタスクの履歴や資料は、電波が必要です。',
    ],
  },
  {
    title: '困ったとき',
    lines: [
      'PINを忘れた｜管理者に伝えてください。新しいPINを発行します。',
      '押しても変わらない・エラーが出る｜電波を確かめ、画面の一番上で下に引っ張って更新してください。',
      '画面が古いまま｜アプリを完全に閉じて、開き直してください。',
      '通知が届かない｜スマホの設定で「タスク管理」の通知を許可し、🔔の画面の「試しに送る」で確かめてください。',
      '「開発用」の印が出ている｜試験用の画面です。いつものアイコンから開き直してください。',
      'スマホを替えた・なくした｜管理者に伝えてください。',
      '直らないときは、上の「不具合・要望」から知らせてください。',
    ],
  },
  {
    title: '主担当・管理者の操作',
    roles: ['lead', 'admin'],
    lines: [
      '出荷方法の初期値｜「設定」で、部門ごとに登録画面で最初に選んでおく出荷方法を決められます。',
      '完全に削除する｜詳細の一番下のボタンです。主担当は自分の部門だけ削除できます。元に戻せず、カレンダーの予定も消えます。',
    ],
  },
  {
    title: '管理者だけの操作',
    roles: ['admin'],
    lines: [
      '担当者｜「設定」で、追加・所属部門の変更・無効化・PINの再発行ができます。',
      '現場モニター｜「設定」で端末を追加し、出てきたURLをモニターにする端末で開きます。',
      '資料の追加・差し替え｜会社のGoogleドライブの「タスク管理 資料」フォルダに、PDF・画像・スプレッドシートを入れます。中のフォルダ名が見出しになります。反映まで1分ほどかかります。',
      '資料をモニターに出さない｜「スマホだけ」フォルダに入れます。',
      '不具合・要望｜送られた内容の確認、対応の状態の変更、返事ができます。',
    ],
  },
];

function line(s: string): HTMLElement {
  const i = s.indexOf('｜');
  return i < 0 ? h('li', {}, s) : h('li', {}, h('strong', {}, s.slice(0, i)), h('br'), s.slice(i + 1));
}

/** 書きかけの報告。使い方を見に行って戻っても消えないように、開いている間だけ覚える */
const draft: { kind: FeedbackKind | ''; body: string } = { kind: '', body: '' };

export function renderHelp(main: HTMLElement, report: boolean): void {
  const tab = (href: string, label: string, on: boolean) =>
    h('a', { href, class: `day-tab${on ? ' active' : ''}`, 'aria-current': on ? 'page' : null }, label);
  const body = h('div', {});
  mount(
    main,
    h(
      'div',
      { class: 'page narrow' },
      h('h1', { class: 'page-title' }, 'ヘルプ'),
      h('div', { class: 'day-tabs' }, tab('#/help', '使い方', !report), tab('#/help/report', '不具合・要望', report)),
      body,
    ),
  );
  if (report) renderReport(body);
  else renderManual(body);
}

function renderManual(body: HTMLElement): void {
  const role = state.me!.role;
  mount(
    body,
    h('p', { class: 'muted' }, '知りたい項目を押すと、説明が開きます。'),
    ...TOPICS.filter((t) => !t.roles || t.roles.includes(role)).map((t) =>
      h('details', { class: 'help-topic' }, h('summary', {}, t.title), h('ul', {}, t.lines.map(line))),
    ),
  );
}

/** 画面の版（公開のたびに変わるファイル名の一部） */
function appVersion(): string {
  const src = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? '';
  return /index-([\w-]+)\.js/.exec(src)?.[1] ?? '';
}

const errText = (e: unknown) => (e instanceof Error ? e.message : 'うまくいきませんでした');

/** 1つだけ選ぶボタンの並び */
function choices<T extends string>(labels: Record<T, string>, get: () => T | '', set: (v: T) => void): HTMLElement {
  const box = h('div', { class: 'chips' });
  const draw = () =>
    mount(
      box,
      ...(Object.entries(labels) as [T, string][]).map(([v, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip${v === get() ? ' on' : ''}`,
            'aria-pressed': String(v === get()),
            onclick: () => {
              set(v);
              draw();
            },
          },
          label,
        ),
      ),
    );
  draw();
  return box;
}

function renderReport(body: HTMLElement): void {
  const admin = state.me!.role === 'admin';
  const cacheKey = 'feedback';
  const form = h('div', {});
  const list = h('div', {}, h('p', { class: 'muted' }, '読み込み中…'));
  mount(body, form, h('h2', { class: 'section-title' }, admin ? '届いている報告' : '自分が送った報告'), list);

  function drawForm() {
    const area = h(
      'textarea',
      { rows: 6, maxlength: 2000, placeholder: '例：登録画面で「登録する」を押しても、画面が変わらなかった' },
      draft.body,
    ) as HTMLTextAreaElement;
    area.addEventListener('input', () => (draft.body = area.value));
    const send = h('button', { type: 'submit', class: 'btn primary block' }, '送信する') as HTMLButtonElement;
    const el = h(
      'form',
      { class: 'card form', novalidate: true },
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '種類 ＊'), choices(FEEDBACK_KINDS, () => draft.kind, (v) => (draft.kind = v))),
      h('label', { class: 'field' }, h('span', {}, '内容 ＊'), area),
      h('p', { class: 'muted small' }, '不具合は、どの画面で何をしたときに起きたかを書いてください。お客様の住所や電話番号は書かないでください。管理者に届きます。'),
      send,
    );
    el.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!draft.kind) return toast('種類を選んでください', 'error');
      if (!draft.body.trim()) return toast('内容を入力してください', 'error');
      // 欄はすぐ空にし、送信は裏で行う。電波がなければ端末に残り、あとで送られる
      const device = [deviceLabel(), appVersion() && `版 ${appVersion()}`].filter(Boolean).join('・');
      const body = draft.body.trim();
      toastSaving('送信しています…');
      enqueue({
        action: 'feedback.create',
        payload: { kind: draft.kind, body, device },
        taskId: '',
        base: 0,
        label: body.length > 20 ? `${body.slice(0, 20)}…` : body,
        what: '不具合・要望の送信',
        done: '送信しました。ありがとうございます',
      });
      draft.kind = '';
      draft.body = '';
      drawForm();
    });
    mount(form, el);
  }

  function card(f: FeedbackView): HTMLElement {
    return h(
      'section',
      { class: 'card feedback' },
      h('div', { class: 'row-between' }, h('strong', {}, FEEDBACK_KINDS[f.kind] ?? 'その他'), h('span', { class: `pill fb-${f.status}` }, FEEDBACK_STATUSES[f.status] ?? f.status)),
      h('p', { class: 'feedback-text' }, f.body),
      h('p', { class: 'muted small' }, [fmtDateTime(f.createdAt), admin ? f.staffName : '', admin ? f.device : '', f.id].filter(Boolean).join('　')),
      f.reply ? h('div', { class: 'feedback-reply' }, h('strong', {}, '返事'), h('p', { class: 'feedback-text' }, f.reply)) : null,
      admin ? answer(f) : null,
    );
  }

  /** 管理者：対応の状態と返事 */
  function answer(f: FeedbackView): HTMLElement {
    let status: FeedbackStatus = f.status;
    const reply = h('textarea', { rows: 3, maxlength: 1000 }, f.reply) as HTMLTextAreaElement;
    const save = h('button', { type: 'button', class: 'btn primary block' }, '保存する') as HTMLButtonElement;
    save.addEventListener('click', () =>
      void busy(save, async () => {
        try {
          await call('feedback.update', { id: f.id, status, reply: reply.value }, { write: true });
          toast('保存しました');
          await load();
        } catch (e) {
          toast(errText(e), 'error');
        }
      }),
    );
    return h(
      'details',
      { class: 'feedback-answer form' },
      h('summary', {}, '対応の状態・返事を入れる'),
      choices(FEEDBACK_STATUSES, () => status, (v) => (status = v)),
      h('label', { class: 'field' }, h('span', {}, '返事（なくてもよい）'), reply),
      f.staffId === state.me!.id ? null : h('p', { class: 'muted small' }, '保存すると、送った人にお知らせが届きます。'),
      save,
    );
  }

  function drawList(items: FeedbackView[]) {
    mount(list, items.length ? null : h('p', { class: 'muted' }, admin ? '届いている報告はありません。' : 'まだありません。送った内容と、管理者からの返事がここに出ます。'), ...items.map(card));
  }

  async function load() {
    try {
      const r = await call<{ items: FeedbackView[] }>('feedback.list');
      setCached(cacheKey, r.items);
      if (!body.isConnected) return;
      drawList(r.items);
      void readFeedbackNotices();
    } catch (e) {
      if (!body.isConnected) return;
      if (cached) toast(errText(e), 'error');
      else mount(list, h('p', { class: 'error-box' }, errText(e)));
    }
  }

  drawForm();
  // 送り終えたら、一覧に出す
  const stop = onSaved(
    () => (body.isConnected ? void load() : stop()),
    () => {},
  );
  const cached = getCached<FeedbackView[]>(cacheKey);
  if (cached) drawList(cached);
  void load();
}

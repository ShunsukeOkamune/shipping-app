// 新規登録と変更。最初に種別を選び、種別に合った項目だけを出す。
// 音声入力が使えるよう、特別な入力部品は使わず通常の入力欄にする。
// 2026-12-21 岡宗さんの指示：
// - 受注・社内注文は同じ項目。出荷方法 → 出荷予定日 → 納品日 → 時間指定 の順に入れる（ヤマトなら出荷日・着日・時間を続けて考えるため）
// - 必須は「注文主または件名」と品目名だけ。足りないうちは「仮登録」「登録する」を押せない（通信せずに分かるように）
// - 出荷予定日は「未定」にでき、未定なら「仮登録」で登録する
// - 出荷方法は、部門ごとの初期値（設定画面で決める）を最初から選んでおく
// - 「登録する」を押したら通信を待たずに次の画面へ進み、保存は裏で行う。失敗したら入力内容を残して入力画面に戻す
import { NS } from '../ns';
import { autoDeliveryDate, isDirect, TIME_SLOTS, timeKind } from '../../../gas/src/core/shipping';
import { COMMON_DEPARTMENT, type Visibility } from '../../../gas/src/core/types';
import { INITIAL_STATUS, jstDate } from '../../../gas/src/core/workflow';
import { ApiError, call } from '../api';
import { enqueue, findEntry, holdEntry, removeEntry, type Entry } from '../outbox';
import { getCached } from '../cache';
import { holdOnKeyboardClose, isTextBox, pageTop } from '../keyboardHold';
import { goHome } from '../nav';
import type { Detail } from './detail';
import { loadMasters, state } from '../state';
import {
  CHANNEL_LABELS,
  isFresh,
  isSaving,
  latestVersion,
  setFormFailed,
  toastSaving,
  TYPE_LABELS,
  VISIBILITY_LABELS,
  withPending,
  type TaskItem,
  type TaskType,
  type TaskView,
  fmtDate,
} from '../tasks';
import { confirmDialog, h, mount, toast } from '../ui';
import { workTimeText } from '../../../gas/src/core/due';
import { resolveTime, resolveWorkTime, type VoiceItem, type VoiceResult } from '../../../gas/src/core/voice';
import { learnNames, voiceInput, type VoiceTimeValue } from './voiceInput';

const TYPE_HELP: Record<TaskType, string> = {
  order: '卸先など、納品書が必要な注文（店舗の客注発送は含めない）',
  own: '店舗客注、オンライン、サンプルなど、出荷を伴うが納品書を発行しないもの',
  work: '出荷を伴わない、管理すべき作業など。',
};

type ItemRow = Pick<TaskItem, 'itemName' | 'packSize' | 'unit' | 'quantity' | 'packageCount' | 'spare'>;

/** 未送信・受け付けられなかったものを、入力画面で直すための印（このタブの中だけ）。内容は未送信の箱に残っている */
const RETRY_KEY = `${NS}formRetry`;
interface Retry {
  entry: Entry;
  values: Partial<TaskView>;
  message: string;
}

function takeRetry(route: string): Retry | null {
  const e = findEntry(sessionStorage.getItem(RETRY_KEY) ?? '');
  if (!e?.form || e.form.route !== route) return null;
  sessionStorage.removeItem(RETRY_KEY);
  return {
    entry: e,
    values: e.form.values as Partial<TaskView>,
    message:
      e.errorCode === 'CONFLICT'
        ? 'ほかの人が先にこのタスクを変更していました。最新の内容に、あなたの入力を重ねて表示しています。確認してもう一度押してください'
        : (e.error ?? 'まだ送っていない内容を直しています。登録すると、前の内容と入れ替わります'),
  };
}

/** 入力した内容を出して、直せるようにする。直して保存するまで、元の内容は箱に残る */
export function openFix(e: Entry): void {
  if (!e.form) return;
  if (!e.error) holdEntry(e.id);
  sessionStorage.setItem(RETRY_KEY, e.id);
  if (location.hash === e.form.route) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = e.form.route;
}

// 押してすぐに受け付けられなかったら、入力画面に戻す。別の入力を始めていたら、じゃまをしない
setFormFailed((e) => {
  if (!isFresh(e) || /^#\/(new\/|help|task\/[^/]+\/edit)/.test(location.hash)) return false;
  toast('保存できませんでした。入力画面に戻します', 'error');
  openFix(e);
  return true;
});

/** 新規登録：種別を選ぶ画面 */
export function renderNewTask(main: HTMLElement, type?: string): void {
  if (type === 'order' || type === 'own' || type === 'work') {
    renderForm(main, type, null, takeRetry(`#/new/${type}`));
    return;
  }
  mount(
    main,
    h(
      'div',
      { class: 'page narrow' },
      h('h1', { class: 'page-title' }, '新規登録'),
      h('p', { class: 'muted' }, '種別を選んでください'),
      h(
        'div',
        { class: 'type-pick' },
        (Object.keys(TYPE_LABELS) as TaskType[]).map((t) =>
          h(
            'a',
            { class: `type-btn type-${t}`, href: `#/new/${t}` },
            h('strong', {}, TYPE_LABELS[t]),
            h('span', {}, TYPE_HELP[t]),
          ),
        ),
      ),
    ),
  );
}

/**
 * 変更：前回開いた内容ですぐフォームを出し、裏で最新を読む（2026-12-28 岡宗さんの指示：通信を待たせない）。
 * 最新が違っていたら、まだ何も触っていないうちだけ出し直す。触ったあとは入力を優先し、保存のときにサーバーが版の違いを知らせる
 */
export async function renderEditTask(main: HTMLElement, id: string): Promise<void> {
  const retry = takeRetry(`#/task/${id}/edit`);
  const saved = retry ? null : getCached<Detail>(`detail.${id}`)?.task;
  // 保存待ちの変更があれば重ねる。版はサーバーの値のまま
  const cached = saved && withPending(saved);
  const waiting = isSaving(id);
  let touched = false;
  if (cached) {
    renderForm(main, cached.type, cached, null);
    for (const ev of ['input', 'change', 'click']) main.addEventListener(ev, () => (touched = true), { capture: true });
  } else {
    mount(main, h('p', { class: 'center muted' }, '読み込み中…'));
  }
  try {
    // 保存待ちの変更に続けて直すときは、最新を読んでも比べられないので、そのまま使う
    if (cached && waiting) return;
    const r = await call<{ task: TaskView }>('tasks.get', { id });
    if (!main.isConnected || touched || isSaving(id) || (cached && latestVersion(cached) === r.task.version && cached.status === r.task.status)) return;
    renderForm(main, r.task.type, r.task, retry, !!cached);
  } catch (e) {
    // 前回の内容で出せていれば、読めなくてもそのまま入力できる（なくなったタスクは別）
    if (!main.isConnected || (cached && !(e instanceof ApiError && e.code === 'NOT_FOUND'))) return;
    mount(main, h('div', { class: 'page' }, h('p', { class: 'error-box' }, e instanceof Error ? e.message : '読み込めませんでした')));
  }
}

/** 入力欄と見出し。required なら見出しに「＊」を付ける */
function field(label: string, input: HTMLElement, help?: string, required = false): HTMLElement {
  return h(
    'label',
    { class: 'field' },
    h('span', {}, label, required ? h('span', { class: 'req', title: '必須' }, ' ＊') : null),
    input,
    help ? h('small', { class: 'muted' }, help) : null,
  );
}

function text(name: string, value = '', attrs: Record<string, string | number> = {}): HTMLInputElement {
  return h('input', { type: 'text', name, value, autocomplete: 'off', ...attrs }) as HTMLInputElement;
}

function dateInput(name: string, value = ''): HTMLInputElement {
  return h('input', { type: 'date', name, value }) as HTMLInputElement;
}

type SaveMode = 'save' | 'draft' | 'register';

/** refreshed：前回の内容で出していた画面を、最新で出し直すとき（見ている位置を動かさない） */
function renderForm(main: HTMLElement, type: TaskType, task: TaskView | null, retry: Retry | null, refreshed = false): void {
  let masters = state.masters;
  const me = state.me!;
  const shipping = type !== 'work';
  const today = jstDate(new Date());
  const isDraft = task?.status === 'draft';
  // 入力の初期値：変更なら今の内容、保存に失敗して戻ってきたなら入力していた内容
  const v: Partial<TaskView> = { ...(task ?? {}), ...(retry?.values ?? {}) };
  const isNew = !task;
  // 出荷予定日を「未定」にできるのは、新規登録と仮登録の変更だけ（本登録したものは日付が要る）
  const canUndecide = shipping && (isNew || isDraft);

  const department = h(
    'select',
    { name: 'department' },
    (masters?.departments ?? []).map((d) =>
      h('option', { value: d.id, selected: (v.department ?? me.departments[0]) === d.id }, d.name),
    ),
  ) as HTMLSelectElement;

  // 受注は「注文主」、社内注文・業務タスクは「件名」に入れる（見出しは同じ「注文主または件名」）
  const headInput = text(type === 'order' ? 'customerName' : 'title', (type === 'order' ? v.customerName : v.title) ?? '', {
    maxlength: 100,
  });
  const shipToName = text('shipToName', v.shipToName ?? '', { maxlength: 100 });
  const orderDate = dateInput('orderDate', v.orderDate ?? today);
  const shipDate = dateInput('shipDate', v.shipDate ?? today);
  const deliveryDate = dateInput('deliveryDate', v.deliveryDate ?? today);

  // ---- 出荷予定日の「未定」 ----
  let undecided = canUndecide && v.shipDate === '';
  let keptDelivery = deliveryDate.value;
  const undecidedBtn = h('button', { type: 'button', class: 'btn small' }) as HTMLButtonElement;
  const shipUndecidedText = h('span', { class: 'undecided' }, '未定');
  const deliveryUndecidedText = h('span', { class: 'undecided' }, '未定（出荷予定日が決まったら入れる）');
  const directNote = h('small', { class: 'muted' }, '産直は空白のままでかまいません（カードに納品日は出ません）');
  function applyUndecided() {
    shipDate.hidden = undecided;
    shipUndecidedText.hidden = !undecided;
    deliveryDate.hidden = undecided;
    deliveryUndecidedText.hidden = !undecided;
    undecidedBtn.textContent = undecided ? '日付を入れる' : '未定にする';
    if (undecided) {
      keptDelivery = deliveryDate.value || keptDelivery;
    } else {
      if (!shipDate.value) shipDate.value = today;
    }
  }
  undecidedBtn.addEventListener('click', () => {
    undecided = !undecided;
    applyUndecided();
    if (!undecided && !deliveryDate.value && !isDirect(method.value)) deliveryDate.value = keptDelivery || today;
    fillDelivery();
    updateButtons();
  });
  applyUndecided();

  // ---- 出荷方法（部門ごとの初期値）と時間指定 ----
  const method = h('select', { name: 'shippingMethod' }) as HTMLSelectElement;
  /** 自分で出荷方法を選んだら、部門を変えても初期値に戻さない */
  let methodTouched = !isNew || v.shippingMethod !== undefined;
  const deptDefault = () => masters?.departments.find((d) => d.id === department.value)?.defaultShippingMethod ?? '';
  function drawMethods() {
    const selected = methodTouched ? (method.value || v.shippingMethod || '') : deptDefault();
    mount(
      method,
      h('option', { value: '' }, '未定'),
      // 使わなくなった出荷方法は、すでにその方法になっているタスクのときだけ出す
      ...(masters?.shippingMethods ?? [])
        .filter((m) => m.active || m.id === v.shippingMethod)
        .map((m) => h('option', { value: m.id, selected: selected === m.id }, m.name)),
    );
  }
  drawMethods();

  function drawDirectNote() {
    directNote.hidden = !isDirect(method.value) || undecided;
  }

  /**
   * 納品日を自動で入れる（ヤマト・佐川は出荷予定日の翌日、引取・配達は同日）。
   * 出荷予定日か出荷方法が変わるたびに入れ直す。そのあと納品日を手で変えるのは自由。
   * 産直は、選んだとき（methodChanged）に空白にし、手で入れた日付は出荷予定日を変えても残す
   */
  function fillDelivery(methodChanged = false) {
    if (!shipping) return;
    drawDirectNote();
    if (isDirect(method.value) && methodChanged) deliveryDate.value = keptDelivery = '';
    if (undecided) return;
    const auto = autoDeliveryDate(method.value, shipDate.value);
    if (auto) deliveryDate.value = auto;
  }
  shipDate.addEventListener('change', () => fillDelivery());
  if (isNew && v.deliveryDate === undefined) fillDelivery(true);
  drawDirectNote();

  method.addEventListener('change', () => {
    methodTouched = true;
    drawTime();
    fillDelivery(true);
  });

  let time = v.deliveryTime ?? '';
  /** 業務タスクの「何時から」。fromMode は「何時から」のボタンを選んでいるか */
  let startTime = shipping ? '' : (v.startTime ?? '');
  let fromMode = !!startTime;
  const timeBox = h('div', {});
  function drawTime() {
    const m = method.value;
    if (!shipping) {
      drawWorkTime();
      return;
    }
    const kind = timeKind(m);
    if (kind === 'none') {
      mount(timeBox);
      return;
    }
    if (kind === 'slots') {
      if (!TIME_SLOTS[m].some((s) => s.value === time)) time = '';
      const sel = h(
        'select',
        { name: 'deliveryTime' },
        h('option', { value: '' }, 'なし'),
        TIME_SLOTS[m].map((s) => h('option', { value: s.value, selected: s.value === time }, s.label)),
      ) as HTMLSelectElement;
      sel.addEventListener('change', () => (time = sel.value));
      mount(timeBox, field('時間指定', sel));
      return;
    }
    // 引取・配達：時と分をボタンで選ぶ（2026-12-21 岡宗さんの指示）
    // スマホの時計の画面は文字を大きくすると枠からはみ出し、一覧から選ぶ形は上下にスワイプが要るため、
    // よく使う時刻をボタンで全部見せる。それ以外は「ほか」から選ぶ
    mount(
      timeBox,
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, '時間指定'), clockPicker(/^\d{2}:\d{2}$/.test(time) ? time : '', (x) => (time = x))),
    );
  }

  /** 時と分をボタンで選ぶ。選ぶたびに set に渡す（時が「なし」なら空） */
  function clockPicker(value: string, set: (v: string) => void): HTMLElement {
    let [hh, mm] = value ? value.split(':') : ['', '00'];
    const pad = (n: number) => String(n).padStart(2, '0');
    const hourBox = h('div', { class: 'chips' });
    const minuteBox = h('div', { class: 'chips' });
    const drawPicker = () => {
      set(hh ? `${hh}:${mm}` : '');
      mount(
        hourBox,
        ...chipGroup(
          [{ value: '', label: 'なし' }, ...[8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map((n) => ({ value: pad(n), label: `${n}時` }))],
          Array.from({ length: 24 }, (_, n) => ({ value: pad(n), label: `${n}時` })),
          hh,
          '時',
          (x) => {
            hh = x;
            drawPicker();
          },
        ),
      );
      mount(
        minuteBox,
        ...(hh
          ? chipGroup(
              ['00', '15', '30', '45'].map((x) => ({ value: x, label: `${x}分` })),
              Array.from({ length: 12 }, (_, n) => ({ value: pad(n * 5), label: `${pad(n * 5)}分` })),
              mm,
              '分',
              (x) => {
                mm = x;
                drawPicker();
              },
            )
          : []),
      );
    };
    drawPicker();
    return h('div', {}, hourBox, minuteBox);
  }

  /**
   * 業務タスクの時間（2026-12-26 岡宗さんの指示）。最初は「何時まで」。
   * 「何時から」を選ぶと、その下に「何時まで」も出る（終わりは「なし」でもよい）
   */
  function drawWorkTime() {
    const mode = (from: boolean, label: string) =>
      h(
        'button',
        {
          type: 'button',
          class: `chip${from === fromMode ? ' on' : ''}`,
          'aria-pressed': from === fromMode ? 'true' : 'false',
          onclick: () => {
            if (from === fromMode) return;
            fromMode = from;
            // 選んであった時刻は、切り替えた先の欄に移す
            if (from) [startTime, time] = [time, ''];
            else [startTime, time] = ['', time || startTime];
            drawWorkTime();
          },
        },
        label,
      );
    const end = clockPicker(time, (x) => (time = x));
    mount(
      timeBox,
      h(
        'div',
        { class: 'field' },
        h('span', { class: 'field-label' }, '時間'),
        h('div', { class: 'chips' }, mode(false, '何時まで'), mode(true, '何時から')),
        ...(fromMode
          ? [
              h('span', { class: 'field-label sub' }, '何時から'),
              clockPicker(startTime, (x) => (startTime = x)),
              h('span', { class: 'field-label sub' }, '何時まで（なしでもよい）'),
              end,
              h('small', { class: 'muted' }, '始める時刻の早い順に、上に並びます'),
            ]
          : [end, h('small', { class: 'muted' }, 'この時刻までに終わらせるもの。入れると、早い順に上に並びます')]),
      ),
    );
  }
  drawTime();

  const channel = h(
    'select',
    { name: 'channel' },
    h('option', { value: '' }, '（未選択）'),
    Object.entries(CHANNEL_LABELS).map(([val, l]) => h('option', { value: val, selected: v.channel === val }, l)),
  ) as HTMLSelectElement;
  const sourceLink = h('input', { type: 'url', name: 'sourceLink', value: v.sourceLink ?? '', placeholder: 'https://', autocomplete: 'off' }) as HTMLInputElement;
  const fieldNote = h('textarea', { name: 'fieldNote', rows: 3, maxlength: 1000 }, v.fieldNote ?? '') as HTMLTextAreaElement;

  // 共有範囲（業務タスクだけ）。1回のタップで選べるようにボタンで並べる。
  // 「自分だけ」なら担当者は自分に決まるので、担当者の欄を出さない（2026-12-23 岡宗さんの指示：タップを減らす）
  let visibility: Visibility = v.visibility ?? '';
  const visibilityChips = h('div', { class: 'chips' });
  const visibilityHelp = h('small', { class: 'muted' });
  const VISIBILITY_HELP: Record<Visibility, string> = {
    '': '全員の画面と、現場モニター・カレンダーに出ます',
    private: '登録した人・担当者・管理者だけに見えます。現場モニターと部門のカレンダーには出ません。🔔の画面で設定した人は、自分のGoogleカレンダーで見られます',
    self: '登録した本人だけに見えます（管理者にも見えません）。担当者は自分になります。現場モニターと部門のカレンダーには出ません。自分のGoogleカレンダーには、🔔の画面で設定すると出せます',
  };
  function drawVisibility() {
    mount(
      visibilityChips,
      ...(Object.keys(VISIBILITY_LABELS) as Visibility[]).map((x) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip${x === visibility ? ' on' : ''}`,
            'aria-pressed': x === visibility ? 'true' : 'false',
            onclick: () => {
              visibility = x;
              drawVisibility();
            },
          },
          VISIBILITY_LABELS[x],
        ),
      ),
    );
    visibilityHelp.textContent = VISIBILITY_HELP[visibility];
    assigneeField.hidden = !shipping && visibility === 'self';
  }

  // 担当者：選んだ部門の人を先に並べる。無効になった人は、すでに担当なら残す
  const assigned = new Set(v.assignees ?? []);
  const assigneeBox = h('div', { class: 'checks' });
  const assigneeField = h('fieldset', { class: 'field' }, h('legend', {}, '担当者'), assigneeBox);
  drawVisibility();
  function drawAssignees() {
    const dept = department.value;
    // 「共通」はどの部門の人も同じ扱い（並べ替えや薄い表示をしない）
    const inDept = (s: { departments: string[] }) => dept === COMMON_DEPARTMENT || s.departments.includes(dept);
    const list = (masters?.staff ?? [])
      .filter((s) => s.active || assigned.has(s.id))
      .sort((a, b) => Number(inDept(b)) - Number(inDept(a)));
    mount(
      assigneeBox,
      ...list.map((s) => {
        const cb = h('input', { type: 'checkbox', value: s.id, checked: assigned.has(s.id) }) as HTMLInputElement;
        cb.addEventListener('change', () => (cb.checked ? assigned.add(s.id) : assigned.delete(s.id)));
        const label = h('label', { class: `check${inDept(s) ? '' : ' other-dept'}` }, cb, s.name);
        // 押してもチェック欄に入力の位置を移さない（移した先へブラウザが画面を動かさないように。keepPlace を参照）
        label.addEventListener('click', (e) => {
          if (e.target === cb) return;
          e.preventDefault();
          cb.click();
        });
        return label;
      }),
    );
  }
  department.addEventListener('change', () => {
    drawAssignees();
    if (!methodTouched) {
      const old = method.value;
      drawMethods();
      drawTime();
      if (method.value !== old) fillDelivery(true);
    }
  });
  drawAssignees();

  // 候補は端末に覚えたものですぐ出しているので、裏で最新を読み、変わっていれば出荷方法と担当者を差し替える
  // （別の端末の設定画面で出荷方法や担当者を変えたときのため。入力中の選択は残す）
  const before = JSON.stringify(masters);
  loadMasters()
    .then((m) => {
      if (!main.isConnected || JSON.stringify(m) === before) return;
      masters = m;
      const old = method.value;
      drawMethods();
      drawTime();
      // 選び済み・登録済みの出荷方法が候補に出そろっただけのときは、納品日に触らない
      if (method.value !== old && !methodTouched) fillDelivery(true);
      drawDirectNote();
      drawAssignees();
    })
    .catch(() => {
      // 読めなければ覚えている候補のまま
    });

  // 品目（複数行）。1行＝品名／入り量・単位・数量／梱包数（・予備）。必須は品名だけ
  // 例：ミカン 5 kg × 10 、梱包 5 →「ミカン 5kg×10（5梱包）」
  const itemsBox = h('div', { class: 'items-edit' });
  const rows: { el: HTMLElement; no: HTMLElement; get: () => Record<string, string>; fill: (it: VoiceItem) => void }[] = [];
  const numInput = (value: number | string | undefined, label: string, decimal = true) =>
    h('input', { type: 'text', inputmode: decimal ? 'decimal' : 'numeric', value: value || '', placeholder: label, 'aria-label': label }) as HTMLInputElement;
  const labeled = (label: string, input: HTMLElement, cls = '') => h('label', { class: `item-cell ${cls}` }, h('span', {}, label), input);

  /** 行の頭の「品目①」「品目②」… を付け直す */
  function renumber() {
    rows.forEach((r, i) => (r.no.textContent = `品目${String.fromCharCode(0x2460 + Math.min(i, 19))}`));
  }

  function addItemRow(it?: Partial<ItemRow>) {
    const name = text('itemName', it?.itemName ?? '', { placeholder: '品名（例：ミカン）', maxlength: 100, 'aria-label': '品名' });
    const pack = numInput(it?.packSize, '入り量');
    const unit = text('unit', it?.unit ?? '', { placeholder: '単位', maxlength: 20, 'aria-label': '単位', list: 'unit-list' });
    const qty = numInput(it?.quantity, '数量');
    const pkg = numInput(it?.packageCount, '梱包数', false);
    const spare = numInput(it?.spare, '予備');
    const no = h('strong', { class: 'item-row-no' });
    const row = {
      no,
      el: h(
        'div',
        { class: 'item-row' },
        no,
        name,
        h(
          'div',
          { class: 'item-nums' },
          labeled('入り量', pack, 'pack'),
          labeled('単位', unit),
          h('span', { class: 'item-x', 'aria-hidden': 'true' }, '×'),
          labeled('数量', qty),
        ),
        h('div', { class: 'item-nums sub' }, labeled('梱包数', pkg), labeled('予備', spare, 'spare')),
        h(
          'button',
          {
            type: 'button',
            class: 'btn small danger-outline',
            'aria-label': 'この行を削除',
            onclick: () => {
              row.el.remove();
              rows.splice(rows.indexOf(row), 1);
              if (!rows.length) addItemRow();
              renumber();
              updateButtons();
            },
          },
          '削除',
        ),
      ),
      get: () => ({
        itemName: name.value,
        packSize: halfWidth(pack.value),
        quantity: halfWidth(qty.value),
        unit: unit.value,
        packageCount: halfWidth(pkg.value),
        spare: halfWidth(spare.value),
      }),
      /** 音声で話した分だけ入れる（話していない欄は今のまま） */
      fill: (it: VoiceItem) => {
        const cells: [HTMLInputElement, string][] = [
          [name, it.itemName],
          [pack, it.packSize],
          [unit, it.unit],
          [qty, it.quantity],
          [pkg, it.packageCount],
          [spare, it.spare],
        ];
        for (const [el, val] of cells) if (val) el.value = val;
      },
    };
    rows.push(row);
    itemsBox.append(row.el);
    renumber();
  }
  (v.items?.length ? v.items : [undefined]).forEach((it) => addItemRow(it));

  const message = h('p', { class: 'error-text', role: 'alert' }, retry?.message ?? '');
  const need = h('p', { class: 'muted small need' });

  function payloadOf(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      type,
      department: department.value,
      shipDate: undecided ? '' : shipDate.value,
      assignees: Array.from(assigned),
      fieldNote: fieldNote.value,
    };
    if (type === 'order') payload.customerName = headInput.value;
    else payload.title = headInput.value;
    if (shipping) {
      Object.assign(payload, {
        shipToName: shipToName.value,
        orderDate: orderDate.value,
        deliveryDate: undecided ? '' : deliveryDate.value,
        shippingMethod: method.value,
        deliveryTime: timeKind(method.value) === 'none' ? '' : time,
        channel: channel.value,
        sourceLink: sourceLink.value,
        items: rows.map((r) => r.get()),
      });
    } else {
      payload.deliveryTime = time;
      payload.startTime = fromMode ? startTime : '';
      payload.visibility = visibility;
      if (visibility === 'self') payload.assignees = [task?.createdBy ?? me.id];
    }
    if (task) Object.assign(payload, { id: task.id, version: task.version });
    return payload;
  }

  /** 足りない必須項目（通信せずに分かるもの） */
  function missing(mode: SaveMode): string[] {
    const list: string[] = [];
    if (!headInput.value.trim()) list.push(shipping ? '注文主または件名' : '件名');
    if (mode === 'draft') return list;
    if (shipping) {
      if (undecided) list.push('出荷予定日');
      if (!rows.some((r) => r.get().itemName.trim())) list.push('品目名');
    } else if (!shipDate.value) {
      list.push('予定日');
    }
    return list;
  }

  /** 形の誤り（数・リンク）。押したときに通信せずに確かめる */
  function formatError(p: Record<string, unknown>): string {
    const items = (p.items as Record<string, string>[] | undefined) ?? [];
    for (let i = 0; i < items.length; i++) {
      for (const [k, label] of [
        ['packSize', '入り量'],
        ['quantity', '数量'],
        ['packageCount', '梱包数'],
        ['spare', '予備'],
      ] as const) {
        const s = items[i][k];
        if (s && !(Number(s) >= 0)) return `品目${i + 1}行目の${label}は0以上の数で入れてください`;
      }
    }
    if (p.startTime && p.deliveryTime && String(p.deliveryTime) <= String(p.startTime)) return '「何時まで」は「何時から」より後の時刻にしてください';
    const link = String(p.sourceLink ?? '').trim();
    if (link && !/^https:\/\//.test(link)) return '元資料のリンクは https:// で始まるURLにしてください';
    return '';
  }

  // ボタン：新規（出荷系）＝「仮登録」の下に「登録する」／仮登録の変更＝「仮登録のまま保存」と「本登録する」／それ以外＝「変更を保存」
  const byMode = new Map<SaveMode, HTMLButtonElement>();
  const button = (label: string, cls: string, mode: SaveMode) => {
    const b = h('button', { type: 'button', class: `btn block big ${cls}` }, label) as HTMLButtonElement;
    b.addEventListener('click', () => save(mode));
    byMode.set(mode, b);
  };
  let primaryMode: SaveMode = 'save';
  if (isNew) {
    if (shipping) button('仮登録', 'draft-btn', 'draft');
    button('登録する', 'primary', 'save');
  } else if (isDraft) {
    button('仮登録のまま保存', 'draft-btn', 'draft');
    button('本登録する', 'primary', 'register');
    primaryMode = 'draft';
  } else {
    button('変更を保存', 'primary', 'save');
  }

  /** 必須が足りないボタンは押せなくし、何が足りないかを下に出す */
  function updateButtons() {
    const lines: string[] = [];
    for (const [mode, b] of byMode) {
      const m = missing(mode);
      b.disabled = m.length > 0;
      if (m.length && !(mode === 'draft' && byMode.size > 1 && lines.length)) {
        const what = b.textContent ?? '';
        lines.push(
          m.includes('出荷予定日') && m.length === 1
            ? '出荷予定日が未定のときは「仮登録」で登録します'
            : `「${what}」には ${m.join('・')} が必要です`,
        );
      }
    }
    need.textContent = lines.join('　');
  }

  function save(mode: SaveMode) {
    message.textContent = '';
    if (missing(mode).length) return updateButtons();
    const payload = payloadOf();
    const fmt = formatError(payload);
    if (fmt) {
      message.textContent = fmt;
      message.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (mode === 'draft' && isNew) payload.draft = true;
    if (mode === 'register') payload.register = true;

    const route = location.hash;
    const values = valuesOf(payload);
    const doneLabel = mode === 'register' ? 'を本登録しました' : task ? 'の変更を保存しました' : mode === 'draft' ? 'を仮登録しました' : 'を登録しました';
    const name = headInput.value.trim();
    const learn = Array.from(heard.values(), (x) => ({ kind: x.kind, heard: x.heard, registered: x.now() }));
    // 直した内容と入れ替える
    if (retry) removeEntry(retry.entry.id);
    const common = { payload, label: name, done: `「${name}」${doneLabel}`, form: { route, values: (task ? changedOnly(values, task) : values) as Record<string, unknown>, learn } };

    if (task) {
      // 変更：保存を待たずに、直前に見ていた本日・一覧・履歴へ戻る（2026-12-22 岡宗さんの指示）。
      // 一覧も詳細も、入力した内容で先に出し、保存が終わったら読み直す
      goHome();
      toastSaving('保存しています…');
      enqueue({
        ...common,
        action: 'tasks.update',
        taskId: task.id,
        base: latestVersion(task),
        versioned: true,
        patch: { ...values, ...(mode === 'register' ? { status: 'todo' } : {}) },
        what: '変更',
      });
    } else {
      // 新規：保存を待たずに本日（先の日付なら一覧）へ。一覧には「登録中…」のカードをすぐ出す
      const soon = mode === 'draft' || !payload.shipDate || String(payload.shipDate) <= today;
      location.hash = soon ? '#/' : '#/list';
      toastSaving('登録しています…');
      const card: Omit<TaskView, 'id'> = {
        type,
        title: '',
        department: '',
        status: mode === 'draft' ? 'draft' : INITIAL_STATUS[type],
        shipDate: '',
        startDate: '',
        deliveryDate: '',
        orderDate: '',
        customerName: '',
        shipToName: '',
        shippingMethod: '',
        deliveryTime: '',
        sortKey: 0,
        assignees: [],
        channel: '',
        sourceLink: '',
        fieldNote: '',
        createdBy: me.id,
        createdAt: new Date().toISOString(),
        completedBy: '',
        completedAt: '',
        updatedAt: '',
        version: 0,
        items: [],
        ...(values as Partial<TaskView>),
      };
      enqueue({ ...common, action: 'tasks.create', taskId: '', base: 0, patch: { ...card }, what: mode === 'draft' ? '仮登録' : '登録' });
    }
  }

  // ---- 音声で入力（新規登録だけ） ----
  const voiceNote = h('p', { class: 'note-box', role: 'status' }) as HTMLParagraphElement;
  voiceNote.hidden = true;
  const voice = isNew
    ? voiceInput({
        headLabel: shipping ? '注文主または件名' : '件名',
        shipDateLabel: shipping ? '出荷予定日' : '予定日（期限）',
        context: () => ({
          today,
          shipping,
          departments: masters?.departments ?? [],
          methods: (masters?.shippingMethods ?? []).filter((m) => m.active),
          staff: (masters?.staff ?? []).filter((s) => s.active),
          channels: Object.entries(CHANNEL_LABELS).map(([id, name]) => ({ id, name })),
        }),
        check: checkVoice,
        apply: applyVoice,
      })
    : null;

  /** 今の画面で入れられないものを除く。時間指定は、入れたあとの出荷方法で選べるものだけ */
  function checkVoice(r: VoiceResult) {
    const result = { ...r };
    const problems: string[] = [];
    const willUndecide = r.shipDate === 'undecided' || (undecided && !r.shipDate);
    if (willUndecide && r.deliveryDate) {
      delete result.deliveryDate;
      problems.push('納品日（出荷予定日が未定のため）');
    }
    let voiceTime: VoiceTimeValue | null = null;
    if (r.time) {
      const next = masters?.departments.find((d) => d.id === r.department)?.defaultShippingMethod;
      const m = r.method ?? (r.department && !methodTouched ? next ?? '' : method.value);
      if (shipping) {
        const x = resolveTime(r.time, m);
        if (x) voiceTime = { name: '時間指定', label: x === 'AM' ? '午前中' : x, startTime: '', deliveryTime: x };
      } else {
        const x = resolveWorkTime(r.time);
        if (x) voiceTime = { name: '時間', label: workTimeText(x), ...x };
      }
      if (!voiceTime) problems.push(`時間指定「${r.time.text}」（${shipping ? 'この出荷方法では選べない時間' : '「15時まで」「13時から」「13時から15時まで」のように話してください'}）`);
    }
    return { result, time: voiceTime, problems };
  }

  /** 音声で入れた名前。登録のときに、話した言葉と比べて違っていれば覚える */
  const heard = new Map<object, { kind: 'name' | 'item'; heard: string; now: () => string }>();

  function applyVoice(r: VoiceResult, voiceTime: VoiceTimeValue | null, problems: string[], spoken: VoiceResult) {
    const change = (el: HTMLElement) => el.dispatchEvent(new Event('change', { bubbles: true }));
    const filled: string[] = [];
    // 部門 → 出荷方法 → 出荷予定日 → 納品日 の順に入れる（前のものが、あとの初期値を変えるため）
    if (r.department) {
      department.value = r.department;
      change(department);
      filled.push('部門');
    }
    if (r.head) {
      headInput.value = r.head;
      if (shipping) heard.set(headInput, { kind: 'name', heard: spoken.head!, now: () => headInput.value });
      filled.push(shipping ? '注文主または件名' : '件名');
    }
    if (r.shipTo) {
      shipToName.value = r.shipTo;
      heard.set(shipToName, { kind: 'name', heard: spoken.shipTo!, now: () => shipToName.value });
      filled.push('納品先');
    }
    if (r.orderDate) {
      orderDate.value = r.orderDate;
      filled.push('受注日');
    }
    if (r.method !== undefined) {
      method.value = r.method;
      change(method);
      filled.push('出荷方法');
    }
    if (r.shipDate) {
      const want = r.shipDate === 'undecided';
      if (shipping && want !== undecided) undecidedBtn.click();
      if (!want) {
        shipDate.value = r.shipDate;
        change(shipDate);
      }
      filled.push(shipping ? '出荷予定日' : '予定日');
    }
    if (r.deliveryDate) {
      deliveryDate.value = r.deliveryDate;
      filled.push('納品日');
    }
    if (voiceTime) {
      time = voiceTime.deliveryTime;
      startTime = voiceTime.startTime;
      fromMode = !!startTime;
      drawTime();
      filled.push(shipping ? '時間指定' : '時間');
    }
    if (r.items.length) {
      r.items.forEach((it, i) => {
        // 空の行があればそこへ、品名を話していなければ最後の行へ、それ以外は行を足す（入力済みの品目は消さない）
        const last = rows[rows.length - 1];
        if (it.itemName && Object.values(last.get()).some((x) => x.trim())) addItemRow();
        const row = rows[rows.length - 1];
        row.fill(it);
        if (it.itemName) {
          heard.set(row, { kind: 'item', heard: spoken.items[i].itemName, now: () => (rows.includes(row) ? row.get().itemName : '') });
        }
      });
      filled.push('品目');
    }
    if (r.assignees) {
      r.assignees.forEach((id) => assigned.add(id));
      drawAssignees();
      filled.push('担当者');
    }
    if (r.channel) {
      channel.value = r.channel;
      filled.push('受付経路');
    }
    if (r.note) {
      fieldNote.value = [fieldNote.value.trim(), r.note].filter(Boolean).join('\n').slice(0, 1000);
      filled.push('備考');
    }
    const left = [...r.unread, ...problems];
    voiceNote.textContent = [
      `音声で入れました：${filled.join('・')}。登録する前に確かめてください。`,
      r.deliveryDate && !r.shipDate ? `出荷予定日は話していないので ${fmtDate(shipDate.value)} のままです。` : '',
      left.length ? `入れられなかった言葉：${left.join('　')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    voiceNote.hidden = false;
    updateButtons();
    voiceNote.scrollIntoView({ block: 'center' });
  }

  /** 種別を選び直すと入力した内容が消えるので、何か入れてあれば確かめる（2026-12-22 岡宗さんの指示） */
  let blank = '';
  async function reselect(e: Event) {
    const typed = retry !== null || JSON.stringify(payloadOf()) !== blank || !!voice?.panel.querySelector('textarea')?.value.trim();
    if (!typed) return;
    e.preventDefault();
    if (await confirmDialog('入力した内容は消えます。\n種別の選択に戻りますか？', '戻る', true, 'キャンセル')) location.hash = '#/new';
  }

  const form = h(
    'form',
    {
      class: 'page narrow form',
      onsubmit: (ev: Event) => {
        // 入力欄で Enter を押したとき
        ev.preventDefault();
        if (!byMode.get(primaryMode)!.disabled) save(primaryMode);
      },
    },
    h('div', { class: 'title-row' }, h('h1', { class: 'page-title' }, task ? `${TYPE_LABELS[type]}を変更${isDraft ? '（仮登録）' : ''}` : `新規登録：${TYPE_LABELS[type]}`), voice?.button),
    voice?.panel,
    voice ? voiceNote : null,
    task ? null : h('p', {}, h('a', { href: '#/new', onclick: reselect }, '種別を選び直す')),
    isDraft ? h('p', { class: 'note-box' }, '仮登録です。出荷予定日・品目などが決まったら「本登録する」を押してください。') : null,
    field('部門', department),
    shipping ? field('注文主または件名', headInput, undefined, true) : field('件名', headInput, '例：剪定、草刈り', true),
    shipping ? field('納品先', shipToName, '宛名だけを入れます（住所・電話は入れない）。現場モニターにも表示します') : null,
    shipping ? field('受注日', orderDate) : null,
    shipping ? field('出荷方法', method) : null,
    shipping
      ? h(
          'div',
          { class: 'field' },
          h('span', { class: 'field-label' }, '出荷予定日'),
          h('div', { class: 'inline' }, shipDate, shipUndecidedText, canUndecide ? undecidedBtn : null),
        )
      : field('予定日（期限）', shipDate, undefined, true),
    shipping ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, '納品日'), h('div', { class: 'inline' }, deliveryDate, deliveryUndecidedText), directNote) : null,
    timeBox,
    shipping
      ? h(
          'fieldset',
          { class: 'field' },
          h('legend', {}, '品目', h('span', { class: 'req', title: '品名だけ必須（仮登録では未定でよい）' }, ' ＊')),
          h('small', { class: 'muted' }, '必須は品名だけです。入り量・単位・数量・梱包数は分かれば入れてください（例：ミカン 5kg×10、梱包5）'),
          itemsBox,
          h(
            'button',
            {
              type: 'button',
              class: 'btn small',
              onclick: () => {
                addItemRow();
                updateButtons();
              },
            },
            '＋ 品目を追加',
          ),
          h('datalist', { id: 'unit-list' }, ['kg', 'g', '本', '個', '箱', 'L', 'ケース', '袋', '株', 'セット'].map((u) => h('option', { value: u }))),
        )
      : null,
    shipping ? null : h('div', { class: 'field' }, h('span', { class: 'field-label' }, '共有範囲'), visibilityChips, visibilityHelp),
    assigneeField,
    field('備考', fieldNote, '現場向けの補足（箱のサイズ、注意点など）'),
    shipping ? field('受付経路', channel) : null,
    shipping ? field('元資料リンク', sourceLink, 'FAX（PDF）やメールの保存先があれば') : null,
    h('p', { class: 'muted small' }, '＊は必須です。ほかは空のままでも登録できます。'),
    message,
    h('div', { class: 'form-buttons' }, Array.from(byMode.values())),
    need,
    task ? h('a', { class: 'btn link block center-text', href: `#/task/${task.id}` }, '変更せずに戻る') : null,
  );
  keepPlace(form);
  form.addEventListener('input', updateButtons);
  form.addEventListener('change', updateButtons);
  updateButtons();
  const typing = main.contains(document.activeElement);
  mount(main, form);
  blank = JSON.stringify(payloadOf());
  if (retry) message.scrollIntoView({ block: 'center' });
  else if (!refreshed) headInput.focus();
  else if (typing) headInput.focus({ preventScroll: true });
}

/**
 * 選択肢を押したときに、画面の位置を動かさない（2026-12-28 岡宗さんの指示）。
 * - 文字を入れたあとに選択肢を押したら、入力を終えてキーボードを閉じる。画面の位置は holdOnKeyboardClose が保つ。
 *   （入力の印を欄に残すと、Androidは押すたびにその欄の位置へ画面を戻してしまう）
 * - 選んだことで下の欄が消え、ページが短くなると、画面が下に引っ張られる。足りない分だけ下に余白を足す
 */
function keepPlace(form: HTMLElement): void {
  form.addEventListener('mousedown', (e) => {
    const t = e.target as Element;
    const typing = document.activeElement;
    if (t.closest('.field') && t.closest('button, .check') && isTextBox(typing)) typing.blur();
  });
  /** ページの top の位置を画面の一番上に置けるよう、足りなければ下に余白を足す。足りていれば余白をなくす */
  const makeRoom = (top: number) => {
    const last = form.lastElementChild;
    if (!last) return;
    const formTop = form.getBoundingClientRect().top + window.scrollY;
    const below = document.documentElement.scrollHeight - (formTop + form.offsetHeight);
    const natural = last.getBoundingClientRect().bottom + window.scrollY + parseFloat(getComputedStyle(form).paddingBottom) - formTop;
    const need = Math.ceil(top + window.innerHeight - below - formTop);
    form.style.minHeight = need > natural ? `${need}px` : '';
  };
  holdOnKeyboardClose(form, makeRoom);
  let y = -1;
  for (const type of ['click', 'change']) {
    // 押した処理の前：高さを止めておく
    form.addEventListener(
      type,
      (e) => {
        // 音声入力の「入力欄に入れる」や「登録する」は、自分で画面を動かすので対象外
        y = (e.target as Element).closest('.field') ? window.scrollY : -1;
        if (y < 0) return;
        form.style.minHeight = `${form.offsetHeight}px`;
      },
      { capture: true },
    );
    // 押した処理のあと：今の位置を保つのに要る高さだけ残す
    form.addEventListener(type, () => {
      if (y < 0 || !form.isConnected) return;
      makeRoom(pageTop());
      if (window.scrollY !== y) window.scrollTo(0, y);
    });
  }
}

/** 開いたときから変えた項目だけ。ほかの人の変更とぶつかったとき、触っていない項目まで古い内容に戻さないため */
function changedOnly(values: Partial<TaskView>, before: TaskView): Partial<TaskView> {
  const norm = (k: string, v: unknown) =>
    JSON.stringify(k === 'items' ? (v as TaskItem[]).map((i) => [i.itemName, i.packSize || 0, i.unit, i.quantity, i.packageCount, i.spare]) : (v ?? ''));
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => norm(k, v) !== norm(k, before[k as keyof TaskView])));
}

/** 送る内容を、画面の表示用（詳細の先出し・入力画面に戻すとき）の形にする */
function valuesOf(p: Record<string, unknown>): Partial<TaskView> {
  const { type: _t, id: _i, version: _v, draft: _d, register: _r, items, ...rest } = p;
  const out = { ...rest } as Partial<TaskView>;
  if (Array.isArray(items)) {
    out.items = (items as Record<string, string>[])
      .filter((r) => r.itemName.trim() || r.unit || r.quantity || r.packSize || r.packageCount || r.spare)
      .map((r, i) => ({
        id: `tmp-${i + 1}`,
        taskId: String(p.id ?? ''),
        itemName: r.itemName.trim(),
        packSize: Number(r.packSize) || 0,
        unit: r.unit.trim(),
        quantity: Number(r.quantity) || 0,
        packageCount: Number(r.packageCount) || 0,
        spare: Number(r.spare) || 0,
        freeeOrderLineId: '',
      }));
  }
  return out;
}

/**
 * よく使う値をボタンで並べ、それ以外は「ほか」の選択肢から選ぶ。
 * 今の値がボタンにないときは「ほか」の方に選ばれた状態で出す
 */
function chipGroup(
  common: { value: string; label: string }[],
  all: { value: string; label: string }[],
  current: string,
  unit: string,
  pick: (v: string) => void,
): HTMLElement[] {
  const buttons = common.map((c) =>
    h(
      'button',
      {
        type: 'button',
        class: `chip${c.value === current ? ' on' : ''}`,
        'aria-pressed': c.value === current ? 'true' : 'false',
        onclick: () => pick(c.value),
      },
      c.label,
    ),
  );
  const inCommon = common.some((c) => c.value === current);
  const more = h(
    'select',
    { class: `chip-more${inCommon ? '' : ' on'}`, 'aria-label': `ほかの${unit}` },
    h('option', { value: '', selected: inCommon }, 'ほか'),
    all.filter((a) => !common.some((c) => c.value === a.value)).map((a) => h('option', { value: a.value, selected: !inCommon && a.value === current }, a.label)),
  ) as HTMLSelectElement;
  more.addEventListener('change', () => {
    if (more.value) pick(more.value);
  });
  return [...buttons, more];
}

/** 全角の数字を半角にする（音声入力やかな入力で全角になることがある） */
function halfWidth(v: string): string {
  return v.trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

// 新規登録と変更。最初に種別を選び、種別に合った項目だけを出す。
// 音声入力が使えるよう、特別な入力部品は使わず通常の入力欄にする。
// 2026-12-21 岡宗さんの指示：受注・社内注文は同じ項目。出荷予定日は「未定」にでき、未定なら「仮登録」で登録する。
// 出荷方法によって時間指定の選び方が変わる（core/shipping.ts）。
import { TIME_SLOTS, timeKind } from '../../../gas/src/core/shipping';
import { jstDate } from '../../../gas/src/core/workflow';
import { ApiError, call } from '../api';
import { getCached } from '../cache';
import { cacheDetail, type Detail } from './detail';
import { loadMasters, state } from '../state';
import { CHANNEL_LABELS, TYPE_LABELS, type TaskItem, type TaskType, type TaskView } from '../tasks';
import { busy, h, mount, toast } from '../ui';

const TYPE_HELP: Record<TaskType, string> = {
  order: '卸先など、納品書が必要な注文（店舗の客注発送は含めない）',
  own: '店舗客注、オンライン、サンプルなど、出荷を伴うが納品書を発行しないもの',
  work: '出荷を伴わない、管理すべき作業など。',
};

/** 入り量が必須の部門（GAS 側と同じ） */
const PACK_SIZE_REQUIRED = ['kaju'];

type ItemRow = Pick<TaskItem, 'itemName' | 'packSize' | 'unit' | 'quantity' | 'packageCount' | 'spare'>;

/** 新規登録：種別を選ぶ画面 */
export function renderNewTask(main: HTMLElement, type?: string): void {
  if (type === 'order' || type === 'own' || type === 'work') {
    renderForm(main, type, null);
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

/** 変更：詳細を読み込んでからフォームを出す */
export async function renderEditTask(main: HTMLElement, id: string): Promise<void> {
  mount(main, h('p', { class: 'center muted' }, '読み込み中…'));
  try {
    const r = await call<{ task: TaskView }>('tasks.get', { id });
    renderForm(main, r.task.type, r.task);
  } catch (e) {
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

function renderForm(main: HTMLElement, type: TaskType, task: TaskView | null): void {
  let masters = state.masters;
  const me = state.me!;
  const shipping = type !== 'work';
  const today = jstDate(new Date());
  const isDraft = task?.status === 'draft';
  // 出荷予定日を「未定」にできるのは、新規登録と仮登録の変更だけ（本登録したものは日付が要る）
  const canUndecide = shipping && (!task || isDraft);

  const department = h(
    'select',
    { name: 'department' },
    (masters?.departments ?? []).map((d) =>
      h('option', { value: d.id, selected: (task?.department ?? me.departments[0]) === d.id }, d.name),
    ),
  ) as HTMLSelectElement;

  // 受注は「注文主」、社内注文・業務タスクは「件名」に入れる（見出しは同じ「注文主または件名」）
  const headInput = text(type === 'order' ? 'customerName' : 'title', (type === 'order' ? task?.customerName : task?.title) ?? '', {
    maxlength: 100,
  });
  const shipToName = text('shipToName', task?.shipToName ?? '', { maxlength: 100 });
  const orderDate = dateInput('orderDate', task ? task.orderDate : today);
  const shipDate = dateInput('shipDate', task ? task.shipDate : today);
  const deliveryDate = dateInput('deliveryDate', task ? task.deliveryDate : today);

  // ---- 出荷予定日の「未定」 ----
  let undecided = canUndecide && !!task && !task.shipDate;
  let keptDelivery = deliveryDate.value;
  const undecidedBtn = h('button', { type: 'button', class: 'btn small' }) as HTMLButtonElement;
  const shipUndecidedText = h('span', { class: 'undecided' }, '未定');
  const deliveryUndecidedText = h('span', { class: 'undecided' }, '未定（出荷予定日が決まったら入れる）');
  const undecidedHelp = h('small', { class: 'muted' }, '出荷予定日が未定のときは、下の「仮登録」で登録します');
  function applyUndecided() {
    shipDate.hidden = undecided;
    shipUndecidedText.hidden = !undecided;
    deliveryDate.hidden = undecided;
    deliveryUndecidedText.hidden = !undecided;
    undecidedHelp.hidden = !undecided || isDraft;
    undecidedBtn.textContent = undecided ? '日付を入れる' : '未定にする';
    if (undecided) {
      keptDelivery = deliveryDate.value || keptDelivery;
    } else {
      if (!shipDate.value) shipDate.value = today;
      if (!deliveryDate.value) deliveryDate.value = keptDelivery || today;
    }
  }
  undecidedBtn.addEventListener('click', () => {
    undecided = !undecided;
    applyUndecided();
  });
  applyUndecided();

  // ---- 出荷方法と時間指定 ----
  const method = h('select', { name: 'shippingMethod' }) as HTMLSelectElement;
  function drawMethods() {
    const selected = method.value || task?.shippingMethod || '';
    mount(
      method,
      h('option', { value: '' }, '未定'),
      // 使わなくなった出荷方法は、すでにその方法になっているタスクのときだけ出す
      ...(masters?.shippingMethods ?? [])
        .filter((m) => m.active || m.id === task?.shippingMethod)
        .map((m) => h('option', { value: m.id, selected: selected === m.id }, m.name)),
    );
  }
  drawMethods();
  let time = task?.deliveryTime ?? '';
  const timeBox = h('div', {});
  function drawTime() {
    const m = method.value;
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
    // 引取・配達：時刻を24時間の形で入れる（空ならなし）
    if (!/^\d{2}:\d{2}$/.test(time)) time = '';
    const input = h('input', { type: 'time', name: 'deliveryTime', value: time, step: 60 }) as HTMLInputElement;
    input.addEventListener('input', () => (time = input.value));
    const clear = h('button', { type: 'button', class: 'btn small', onclick: () => ((input.value = ''), (time = '')) }, 'なしにする');
    mount(timeBox, field('時間指定', h('div', { class: 'inline' }, input, clear), 'タップして時刻を入れます（24時間。空ならなし）'));
  }
  method.addEventListener('change', drawTime);
  drawTime();

  const channel = h(
    'select',
    { name: 'channel' },
    h('option', { value: '' }, '（未選択）'),
    Object.entries(CHANNEL_LABELS).map(([v, l]) => h('option', { value: v, selected: task?.channel === v }, l)),
  ) as HTMLSelectElement;
  const sourceLink = h('input', { type: 'url', name: 'sourceLink', value: task?.sourceLink ?? '', placeholder: 'https://', autocomplete: 'off' }) as HTMLInputElement;
  const fieldNote = h('textarea', { name: 'fieldNote', rows: 3, maxlength: 1000 }, task?.fieldNote ?? '') as HTMLTextAreaElement;

  // 担当者：選んだ部門の人を先に並べる。無効になった人は、すでに担当なら残す
  const assigned = new Set(task?.assignees ?? []);
  const assigneeBox = h('div', { class: 'checks' });
  function drawAssignees() {
    const dept = department.value;
    const list = (masters?.staff ?? [])
      .filter((s) => s.active || assigned.has(s.id))
      .sort((a, b) => Number(b.departments.includes(dept)) - Number(a.departments.includes(dept)));
    mount(
      assigneeBox,
      ...list.map((s) => {
        const cb = h('input', { type: 'checkbox', value: s.id, checked: assigned.has(s.id) }) as HTMLInputElement;
        cb.addEventListener('change', () => (cb.checked ? assigned.add(s.id) : assigned.delete(s.id)));
        return h('label', { class: `check${s.departments.includes(dept) ? '' : ' other-dept'}` }, cb, s.name);
      }),
    );
  }
  department.addEventListener('change', drawAssignees);
  drawAssignees();

  // 候補は端末に覚えたものですぐ出しているので、裏で最新を読み、変わっていれば出荷方法と担当者を差し替える
  // （別の端末の管理画面で出荷方法や担当者を変えたときのため。入力中の選択は残す）
  const before = JSON.stringify(masters);
  loadMasters()
    .then((m) => {
      if (!main.isConnected || JSON.stringify(m) === before) return;
      masters = m;
      drawMethods();
      drawTime();
      drawAssignees();
    })
    .catch(() => {
      // 読めなければ覚えている候補のまま
    });

  // 品目（複数行）。1行＝品名／入り量・単位・数量／梱包数（・予備）
  // 例：ミカン 5 kg × 10 、梱包 5 →「ミカン 5kg×10（5梱包）」
  const itemsBox = h('div', { class: 'items-edit' });
  const itemsHelp = h('small', { class: 'muted' });
  const rows: { el: HTMLElement; no: HTMLElement; get: () => Record<string, string> }[] = [];
  const numInput = (value: number | undefined, label: string, decimal = true) =>
    h('input', { type: 'text', inputmode: decimal ? 'decimal' : 'numeric', value: value || '', placeholder: label, 'aria-label': label }) as HTMLInputElement;
  const labeled = (label: string, input: HTMLElement, cls = '') => h('label', { class: `item-cell ${cls}` }, h('span', {}, label), input);

  /** 部門によって「入り量（必須）」の表示と、予備の欄の有無を切り替える */
  function updateItemsHelp() {
    const kaju = PACK_SIZE_REQUIRED.includes(department.value);
    itemsBox.classList.toggle('pack-required', kaju);
    itemsHelp.textContent = kaju
      ? '品名・入り量・単位・数量は必須、梱包数は任意です（例：ミカン 5kg×10、梱包5）'
      : '品名・単位・数量は必須、入り量・梱包数・予備は任意です（例：苗木 10本）';
  }
  department.addEventListener('change', updateItemsHelp);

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
            },
          },
          '削除',
        ),
      ),
      // 数は文字のまま送り、サーバー側で確かめる（「abc」などは日本語のエラーで返る）
      get: () => ({
        itemName: name.value,
        packSize: halfWidth(pack.value),
        quantity: halfWidth(qty.value),
        unit: unit.value,
        packageCount: halfWidth(pkg.value),
        spare: halfWidth(spare.value),
      }),
    };
    rows.push(row);
    itemsBox.append(row.el);
    renumber();
  }
  (task?.items.length ? task.items : [undefined]).forEach((it) => addItemRow(it));
  updateItemsHelp();

  const message = h('p', { class: 'error-text', role: 'alert' });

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
    }
    if (task) Object.assign(payload, { id: task.id, version: task.version });
    return payload;
  }

  function save(btn: HTMLButtonElement, mode: SaveMode) {
    message.textContent = '';
    if (undecided && mode !== 'draft') {
      message.textContent = isDraft
        ? '本登録するには出荷予定日を入れてください（「日付を入れる」を押す）'
        : '出荷予定日が未定のときは「仮登録」を押してください';
      return;
    }
    const payload = payloadOf();
    if (mode === 'draft' && !task) payload.draft = true;
    if (mode === 'register') payload.register = true;
    void busy(btn, async () => {
      try {
        const saved = await call<TaskView>(task ? 'tasks.update' : 'tasks.create', payload, { write: true });
        toast(mode === 'register' ? '本登録しました' : mode === 'draft' ? '仮登録しました' : task ? '変更を保存しました' : '登録しました');
        // 詳細画面を待たずに出せるよう、保存した内容を覚えておく（履歴は詳細画面で読み直す）
        const old = getCached<Detail>(`detail.${saved.id}`);
        cacheDetail({ task: saved, history: old?.history ?? [], canBack: false });
        location.hash = `#/task/${saved.id}`;
      } catch (e) {
        message.textContent = e instanceof ApiError ? e.message : '保存できませんでした';
        message.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    });
  }

  // ボタン：新規（出荷系）＝「仮登録」の下に「登録する」／仮登録の変更＝「仮登録のまま保存」と「本登録する」／それ以外＝「変更を保存」
  const buttons: HTMLButtonElement[] = [];
  const byMode = new Map<SaveMode, HTMLButtonElement>();
  const button = (label: string, cls: string, mode: SaveMode) => {
    const b = h('button', { type: 'button', class: `btn block big ${cls}` }, label) as HTMLButtonElement;
    b.addEventListener('click', () => save(b, mode));
    buttons.push(b);
    byMode.set(mode, b);
  };
  let primaryMode: SaveMode = 'save';
  if (!task) {
    if (shipping) button('仮登録', 'draft-btn', 'draft');
    button('登録する', 'primary', 'save');
  } else if (isDraft) {
    button('仮登録のまま保存', 'draft-btn', 'draft');
    button('本登録する', 'primary', 'register');
    primaryMode = 'draft';
  } else {
    button('変更を保存', 'primary', 'save');
  }

  const form = h(
    'form',
    {
      class: 'page narrow form',
      onsubmit: (ev: Event) => {
        // 入力欄で Enter を押したとき
        ev.preventDefault();
        save(byMode.get(primaryMode)!, primaryMode);
      },
    },
    h('h1', { class: 'page-title' }, task ? `${TYPE_LABELS[type]}を変更${isDraft ? '（仮登録）' : ''}` : `新規登録：${TYPE_LABELS[type]}`),
    task ? null : h('p', {}, h('a', { href: '#/new' }, '種別を選び直す')),
    isDraft ? h('p', { class: 'note-box' }, '仮登録です。出荷予定日・品目などが決まったら「本登録する」を押してください。') : null,
    field('部門', department),
    shipping
      ? field('注文主または件名', headInput, undefined, true)
      : field('件名', headInput, '例：剪定、草刈り', true),
    shipping ? field('納品先', shipToName, '宛名だけを入れます（住所・電話は入れない）。現場モニターにも表示します') : null,
    shipping ? field('受注日', orderDate) : null,
    shipping
      ? h(
          'div',
          { class: 'field' },
          h('span', { class: 'field-label' }, '出荷予定日'),
          h('div', { class: 'inline' }, shipDate, shipUndecidedText, canUndecide ? undecidedBtn : null),
          undecidedHelp,
        )
      : field('予定日（期限）', shipDate, undefined, true),
    shipping ? field('出荷方法', method) : null,
    shipping ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, '納品日'), h('div', { class: 'inline' }, deliveryDate, deliveryUndecidedText)) : null,
    shipping ? timeBox : null,
    shipping
      ? h(
          'fieldset',
          { class: 'field' },
          h('legend', {}, '品目', h('span', { class: 'req', title: '必須（仮登録では未定でよい）' }, ' ＊')),
          itemsHelp,
          itemsBox,
          h('button', { type: 'button', class: 'btn small', onclick: () => addItemRow() }, '＋ 品目を追加'),
          h('datalist', { id: 'unit-list' }, ['kg', 'g', '本', '個', '箱', 'L', 'ケース', '袋', '株', 'セット'].map((u) => h('option', { value: u }))),
        )
      : null,
    h('fieldset', { class: 'field' }, h('legend', {}, '担当者'), assigneeBox),
    field('備考', fieldNote, '現場向けの補足（箱のサイズ、注意点など）'),
    shipping ? field('受付経路', channel) : null,
    shipping ? field('元資料リンク', sourceLink, 'FAX（PDF）やメールの保存先があれば') : null,
    h('p', { class: 'muted small' }, '＊は必須です。ほかは空のままでも登録できます。'),
    message,
    h('div', { class: 'form-buttons' }, buttons),
    task ? h('a', { class: 'btn link block center-text', href: `#/task/${task.id}` }, '変更せずに戻る') : null,
  );
  mount(main, form);
  headInput.focus();
}

/** 全角の数字を半角にする（音声入力やかな入力で全角になることがある） */
function halfWidth(v: string): string {
  return v.trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

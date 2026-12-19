// 新規登録と変更。最初に種別を選び、種別に合った項目だけを出す。
// 音声入力が使えるよう、特別な入力部品は使わず通常の入力欄にする。
import { jstDate } from '../../../gas/src/core/workflow';
import { ApiError, call } from '../api';
import { getCached } from '../cache';
import { cacheDetail, type Detail } from './detail';
import { loadMasters, state } from '../state';
import { CHANNEL_LABELS, TYPE_LABELS, type TaskItem, type TaskType, type TaskView } from '../tasks';
import { busy, h, mount, toast } from '../ui';

const TYPE_HELP: Record<TaskType, string> = {
  order: '卸先など、納品書が必要な注文（店舗の客注発送は含めない）',
  own: 'サンプル・贈答・お詫びの品など、自社負担で送るもの',
  work: '出荷を伴わない作業（期限や担当を決めて管理するもの）',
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

function field(label: string, input: HTMLElement, help?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', {}, label), input, help ? h('small', { class: 'muted' }, help) : null);
}

function text(name: string, value = '', attrs: Record<string, string | number> = {}): HTMLInputElement {
  return h('input', { type: 'text', name, value, autocomplete: 'off', ...attrs }) as HTMLInputElement;
}

function dateInput(name: string, value = ''): HTMLInputElement {
  return h('input', { type: 'date', name, value }) as HTMLInputElement;
}

function renderForm(main: HTMLElement, type: TaskType, task: TaskView | null): void {
  let masters = state.masters;
  const me = state.me!;
  const shipping = type !== 'work';
  const today = jstDate(new Date());

  const department = h(
    'select',
    { name: 'department' },
    (masters?.departments ?? []).map((d) =>
      h('option', { value: d.id, selected: (task?.department ?? me.departments[0]) === d.id }, d.name),
    ),
  ) as HTMLSelectElement;

  const title = text('title', task?.title ?? '', { maxlength: 100 });
  const customerName = text('customerName', task?.customerName ?? '', { maxlength: 100 });
  const shipToName = text('shipToName', task?.shipToName ?? '', { maxlength: 100 });
  const shipDate = dateInput('shipDate', task?.shipDate ?? today);
  const orderDate = dateInput('orderDate', task?.orderDate ?? (task ? '' : today));
  const deliveryDate = dateInput('deliveryDate', task?.deliveryDate ?? '');
  const method = h('select', { name: 'shippingMethod' }) as HTMLSelectElement;
  function drawMethods() {
    const selected = method.value || task?.shippingMethod || '';
    mount(
      method,
      h('option', { value: '' }, '（未定）'),
      // 使わなくなった出荷方法は、すでにその方法になっているタスクのときだけ出す
      ...(masters?.shippingMethods ?? [])
        .filter((m) => m.active || m.id === task?.shippingMethod)
        .map((m) => h('option', { value: m.id, selected: selected === m.id }, m.name)),
    );
  }
  drawMethods();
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
      drawAssignees();
    })
    .catch(() => {
      // 読めなければ覚えている候補のまま
    });

  // 品目（複数行）。1行＝品名／入り量・単位・数量／梱包数（・予備）
  // 例：ミカン 5 kg × 10 、梱包 5 →「ミカン 5kg×10（5梱包）」
  const itemsBox = h('div', { class: 'items-edit' });
  const itemsHelp = h('small', { class: 'muted' });
  const rows: { el: HTMLElement; get: () => Record<string, string> }[] = [];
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

  function addItemRow(it?: Partial<ItemRow>) {
    const name = text('itemName', it?.itemName ?? '', { placeholder: '品名（例：ミカン）', maxlength: 100, 'aria-label': '品名' });
    const pack = numInput(it?.packSize, '入り量');
    const unit = text('unit', it?.unit ?? '', { placeholder: '単位', maxlength: 20, 'aria-label': '単位', list: 'unit-list' });
    const qty = numInput(it?.quantity, '数量');
    const pkg = numInput(it?.packageCount, '梱包数', false);
    const spare = numInput(it?.spare, '予備');
    const row = {
      el: h(
        'div',
        { class: 'item-row' },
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
  }
  (task?.items.length ? task.items : [undefined]).forEach((it) => addItemRow(it));
  updateItemsHelp();

  const message = h('p', { class: 'error-text', role: 'alert' });
  const submit = h('button', { type: 'submit', class: 'btn primary block big' }, task ? '変更を保存' : '登録する');

  const form = h(
    'form',
    {
      class: 'page narrow form',
      onsubmit: (ev: Event) => {
        ev.preventDefault();
        message.textContent = '';
        const payload: Record<string, unknown> = {
          type,
          department: department.value,
          title: title.value,
          shipDate: shipDate.value,
          assignees: Array.from(assigned),
          fieldNote: fieldNote.value,
        };
        if (shipping) {
          Object.assign(payload, {
            customerName: type === 'order' ? customerName.value : '',
            shipToName: shipToName.value,
            shippingMethod: method.value,
            items: rows.map((r) => r.get()),
          });
        }
        if (type === 'order') {
          Object.assign(payload, {
            orderDate: orderDate.value,
            deliveryDate: deliveryDate.value,
            channel: channel.value,
            sourceLink: sourceLink.value,
          });
        }
        if (task) Object.assign(payload, { id: task.id, version: task.version });
        void busy(submit, async () => {
          try {
            const saved = await call<TaskView>(task ? 'tasks.update' : 'tasks.create', payload, { write: true });
            toast(task ? '変更を保存しました' : '登録しました');
            // 詳細画面を待たずに出せるよう、保存した内容を覚えておく（履歴は詳細画面で読み直す）
            const old = getCached<Detail>(`detail.${saved.id}`);
            cacheDetail({ task: saved, history: old?.history ?? [], canBack: false });
            location.hash = `#/task/${saved.id}`;
          } catch (e) {
            message.textContent = e instanceof ApiError ? e.message : '保存できませんでした';
            message.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
        });
      },
    },
    h('h1', { class: 'page-title' }, task ? `${TYPE_LABELS[type]}を変更` : `新規登録：${TYPE_LABELS[type]}`),
    task ? null : h('p', {}, h('a', { href: '#/new' }, '種別を選び直す')),
    field('部門', department),
    type === 'order'
      ? field('取引先', customerName, '必須')
      : field('件名', title, type === 'own' ? '必須（例：サンプル送付、お詫びの品）' : '必須（例：剪定、草刈り）'),
    shipping ? field('送り先名', shipToName, '宛名だけを入れます（住所・電話は入れない）。現場モニターにも表示します') : null,
    field(type === 'work' ? '予定日（期限）' : '出荷予定日', shipDate),
    type === 'order' ? h('div', { class: 'two' }, field('受注日', orderDate), field('納品日', deliveryDate)) : null,
    shipping ? field('出荷方法', method) : null,
    shipping
      ? h(
          'fieldset',
          { class: 'field' },
          h('legend', {}, '品目'),
          itemsHelp,
          itemsBox,
          h('button', { type: 'button', class: 'btn small', onclick: () => addItemRow() }, '＋ 品目を追加'),
          h('datalist', { id: 'unit-list' }, ['kg', 'g', '本', '個', '箱', 'L', 'ケース', '袋', '株', 'セット'].map((u) => h('option', { value: u }))),
        )
      : null,
    h('fieldset', { class: 'field' }, h('legend', {}, '担当者'), assigneeBox),
    field('現場メモ', fieldNote, '現場向けの補足（箱のサイズ、注意点など）'),
    type === 'order' ? field('受付経路', channel) : null,
    type === 'order' ? field('元資料のリンク', sourceLink, 'FAX（PDF）やメールの保存先があれば') : null,
    message,
    submit,
    task ? h('a', { class: 'btn link block center-text', href: `#/task/${task.id}` }, '変更せずに戻る') : null,
  );
  mount(main, form);
  (type === 'order' ? customerName : title).focus();
}

/** 全角の数字を半角にする（音声入力やかな入力で全角になることがある） */
function halfWidth(v: string): string {
  return v.trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}

// 「音声で入力」：話した文を各欄に振り分ける（新規登録の画面で使う）。
// 声を文字にするのはスマホのキーボードのマイク（無料の標準機能）に任せ、アプリは文字を分けるだけ。
// 外部には何も送らない。入れる前に読み取った内容を見せ、似ている取引先・品名があれば選べるようにする。
import { matchName, parseVoice, type VoiceContext, type VoiceItem, type VoiceResult } from '../../../gas/src/core/voice';
import { cachedValues } from '../cache';
import { fmtDate, type TaskView } from '../tasks';
import { h, mount } from '../ui';

export interface VoiceHost {
  context: () => VoiceContext;
  headLabel: string;
  shipDateLabel: string;
  /** 今の画面の状態では入れられないもの（時間指定が出荷方法に合わないなど）を取り除き、その説明を返す */
  check: (r: VoiceResult) => { result: VoiceResult; time: string; problems: string[] };
  apply: (r: VoiceResult, time: string, problems: string[]) => void;
}

/** この端末で最近見たタスクの取引先・納品先・品名。聞き違いを直す候補に使う */
function knownNames(): { people: string[]; items: string[] } {
  const people = new Set<string>();
  const items = new Set<string>();
  for (const v of cachedValues()) {
    const o = v as { tasks?: TaskView[]; task?: TaskView } | null;
    for (const t of [...(Array.isArray(o?.tasks) ? o.tasks : []), ...(o?.task ? [o.task] : [])]) {
      if (t.customerName) people.add(t.customerName);
      if (t.shipToName) people.add(t.shipToName);
      if (t.type === 'own' && t.title) people.add(t.title);
      for (const i of t.items ?? []) if (i.itemName) items.add(i.itemName);
    }
  }
  return { people: Array.from(people), items: Array.from(items) };
}

function amountText(i: VoiceItem): string {
  const main = i.packSize ? `${i.packSize}${i.unit}×${i.quantity || '？'}` : `${i.quantity}${i.unit}`;
  return [main, i.packageCount ? `梱包${i.packageCount}` : '', i.spare ? `予備${i.spare}` : ''].filter(Boolean).join('、');
}

export function voiceInput(host: VoiceHost): { button: HTMLButtonElement; panel: HTMLElement } {
  const known = knownNames();
  /** 話した名前 → 選んだ名前 */
  const chosen = new Map<string, string>();

  const area = h('textarea', {
    rows: 4,
    maxlength: 1000,
    'aria-label': '話した内容',
    placeholder: '例：注文主は佐藤園芸、納品日は12月25日、品名はベニシダ、数量は50本',
  }) as HTMLTextAreaElement;
  const preview = h('div', { class: 'voice-preview', 'aria-live': 'polite' });
  const applyBtn = h('button', { type: 'button', class: 'btn primary block' }, '入力欄に入れる') as HTMLButtonElement;
  const clearBtn = h('button', { type: 'button', class: 'btn small' }, '消してやり直す') as HTMLButtonElement;

  const pickName = (spoken: string, list: string[]) => {
    const m = matchName(spoken, list);
    return { value: chosen.get(spoken) ?? (m.exact || spoken), near: m.near };
  };

  function read() {
    const { result, time, problems } = host.check(parseVoice(area.value, host.context()));
    return { result, time, problems };
  }

  /** 名前を選んだものに置き換える */
  function named(r: VoiceResult): VoiceResult {
    return {
      ...r,
      ...(r.head ? { head: pickName(r.head, known.people).value } : {}),
      ...(r.shipTo ? { shipTo: pickName(r.shipTo, known.people).value } : {}),
      items: r.items.map((i) => (i.itemName ? { ...i, itemName: pickName(i.itemName, known.items).value } : i)),
    };
  }

  function line(label: string, value: string, spoken = '', list: string[] = []): HTMLElement {
    const near = spoken ? pickName(spoken, list).near : [];
    return h(
      'div',
      { class: 'voice-line' },
      h('span', { class: 'muted small' }, label),
      h('strong', {}, value),
      near.length
        ? h(
            'div',
            { class: 'chips' },
            h('small', { class: 'muted' }, 'もしかして'),
            [spoken, ...near].map((n) =>
              h(
                'button',
                {
                  type: 'button',
                  class: `chip${(chosen.get(spoken) ?? spoken) === n ? ' on' : ''}`,
                  'aria-pressed': (chosen.get(spoken) ?? spoken) === n ? 'true' : 'false',
                  onclick: () => {
                    chosen.set(spoken, n);
                    draw();
                  },
                },
                n,
              ),
            ),
          )
        : null,
    );
  }

  function draw() {
    const { result: r, time, problems } = read();
    const n = named(r);
    const ctx = host.context();
    const name = (list: { id: string; name: string }[], id: string) => list.find((x) => x.id === id)?.name ?? '未定';
    const lines: HTMLElement[] = [];
    if (r.department) lines.push(line('部門', name(ctx.departments, r.department)));
    if (r.head) lines.push(line(host.headLabel, n.head!, r.head, known.people));
    if (r.shipTo) lines.push(line('納品先', n.shipTo!, r.shipTo, known.people));
    if (r.orderDate) lines.push(line('受注日', fmtDate(r.orderDate)));
    if (r.method !== undefined) lines.push(line('出荷方法', name(ctx.methods, r.method)));
    if (r.shipDate) lines.push(line(host.shipDateLabel, r.shipDate === 'undecided' ? '未定' : fmtDate(r.shipDate)));
    if (r.deliveryDate) lines.push(line('納品日', fmtDate(r.deliveryDate)));
    if (time) lines.push(line('時間指定', time === 'AM' ? '午前中' : time));
    r.items.forEach((i, k) =>
      lines.push(line('品目', [n.items[k].itemName || '（品名なし）', amountText(i)].filter(Boolean).join('　'), i.itemName, known.items)),
    );
    if (r.assignees) lines.push(line('担当者', r.assignees.map((id) => name(ctx.staff, id)).join('、')));
    if (r.channel) lines.push(line('受付経路', name(ctx.channels, r.channel)));
    if (r.note) lines.push(line('備考', r.note));
    const left = [...r.unread, ...problems];
    mount(
      preview,
      lines.length ? h('p', { class: 'field-label' }, '読み取った内容') : null,
      ...lines,
      left.length ? h('p', { class: 'voice-unread' }, `欄に入れられなかった言葉：${left.join('　')}`) : null,
    );
    applyBtn.disabled = !lines.length;
    clearBtn.hidden = !area.value;
  }

  const button = h('button', { type: 'button', class: 'btn small voice-btn', 'aria-expanded': 'false' }, '🎤 音声で入力') as HTMLButtonElement;
  const panel = h(
    'section',
    { class: 'voice-panel', 'aria-label': '音声で入力' },
    h('p', {}, 'キーボードのマイクを押して、項目名を付けて話してください。'),
    area,
    h('small', { class: 'muted' }, '使える項目名：注文主・納品先・納品日・出荷予定日・出荷方法・時間指定・品名・規格・入り量・数量・備考など。品目が2つあるときは「品名は」からもう一度話します。'),
    preview,
    applyBtn,
    clearBtn,
  );
  panel.hidden = true;

  const open = (on: boolean) => {
    panel.hidden = !on;
    button.setAttribute('aria-expanded', String(on));
    button.textContent = on ? '閉じる' : '🎤 音声で入力';
  };
  const reset = () => {
    area.value = '';
    chosen.clear();
    draw();
  };
  button.addEventListener('click', () => {
    open(panel.hidden);
    // 押した流れの中で入力欄を選ぶと、そのままキーボードが出てマイクを押せる
    if (!panel.hidden) area.focus();
  });
  area.addEventListener('input', draw);
  clearBtn.addEventListener('click', () => {
    reset();
    area.focus();
  });
  applyBtn.addEventListener('click', () => {
    const { result, time, problems } = read();
    host.apply(named(result), time, problems);
    reset();
    open(false);
  });
  draw();
  return { button, panel };
}

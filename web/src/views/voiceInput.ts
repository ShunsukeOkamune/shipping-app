// 「音声で入力」：話した文を各欄に振り分ける（新規登録の画面で使う）。
// 声を文字にするのはブラウザの音声認識（speech.ts）かキーボードのマイクに任せ、アプリは文字を分けるだけ。
// 直した名前は登録のときにサーバーが覚え、次から全員の端末で使う。入れる前に読み取った内容を見せ、似ている取引先・品名があれば選べるようにする。
import { fixName, learnPair, parseVoice, type VoiceContext, type VoiceResult } from '../../../gas/src/core/voice';
import { call } from '../api';
import { cachedValues, getCached, setCached } from '../cache';
import { listen, speechAvailable, speechFailedBefore, type Listening } from '../speech';
import type { TaskView } from '../tasks';
import { h, mount } from '../ui';

/** 話した時間を、入力欄に入れる形にしたもの */
export interface VoiceTimeValue {
  name: string;
  label: string;
  startTime: string;
  deliveryTime: string;
}

export interface VoiceHost {
  context: () => VoiceContext;
  headLabel: string;
  shipDateLabel: string;
  /** 今の画面の状態では入れられないもの（時間指定が出荷方法に合わないなど）を取り除き、その説明を返す */
  check: (r: VoiceResult) => { result: VoiceResult; time: VoiceTimeValue | null; problems: string[] };
  /** spoken は話したままの名前（r は直したあと） */
  apply: (r: VoiceResult, time: VoiceTimeValue | null, problems: string[], spoken: VoiceResult) => void;
}

type Kind = 'name' | 'item';
interface Names {
  people: string[];
  items: string[];
  words: { kind: Kind; heard: string; correct: string }[];
}
const NAMES_KEY = 'voiceNames';

async function loadNames(): Promise<Names> {
  const n = await call<Names>('voice.names');
  setCached(NAMES_KEY, n);
  return n;
}

/** 話した名前と登録した名前が違えば、サーバーに覚えさせる。失敗しても登録には関係ない */
export function learnNames(list: { kind: Kind; heard: string; registered: string }[]): void {
  const words = list.flatMap(({ kind, heard, registered }) => {
    const p = learnPair(heard, registered);
    return p ? [{ kind, ...p }] : [];
  });
  if (words.length) call('voice.learn', { words }, { write: true }).then(loadNames).catch(() => {});
}

/** サーバーが覚えている名前。まだ読めていなければ、この端末で最近見たタスクの名前を使う */
function knownNames(): Names {
  const saved = getCached<Names>(NAMES_KEY);
  if (saved) return saved;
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
  return { people: Array.from(people), items: Array.from(items), words: [] };
}

export function voiceInput(host: VoiceHost): { button: HTMLButtonElement; panel: HTMLElement } {
  let known = knownNames();
  let listening: Listening | null = null;
  /** 読み取った内容を手で直したもの（欄の名前＋話した値 → 直した値）。話し直して値が変われば使わない */
  const edits = new Map<string, string>();
  const edited = (key: string, spoken: string) => edits.get(`${key}:${spoken}`) ?? spoken;

  const area = h('textarea', {
    rows: 4,
    maxlength: 1000,
    'aria-label': '話した内容',
    placeholder: '例：注文主は佐藤園芸、納品日は12月25日、品名はベニシダ、数量は50本',
  }) as HTMLTextAreaElement;
  const preview = h('div', { class: 'voice-preview', 'aria-live': 'polite' });
  const applyBtn = h('button', { type: 'button', class: 'btn primary block' }, '入力欄に入れる') as HTMLButtonElement;
  const clearBtn = h('button', { type: 'button', class: 'btn small' }, '消してやり直す') as HTMLButtonElement;

  /** 話した名前を直したものと、似た名前の候補。業務タスクの件名は取引先ではないので候補を出さない */
  function pickName(key: string, spoken: string, kind: Kind): { value: string; near: string[] } {
    const m =
      spoken && (key !== 'head' || host.context().shipping)
        ? fixName(spoken, kind === 'item' ? known.items : known.people, known.words.filter((w) => w.kind === kind))
        : { value: spoken, near: [] };
    return { value: edits.get(`${key}:${spoken}`) ?? m.value, near: m.near };
  }

  /** 話した文 → 手で直した内容を重ねる → 今の画面で入れられるか確かめる。名前は話したまま残す（覚えるため） */
  function read() {
    const spoken = parseVoice(area.value, host.context());
    const r: VoiceResult = {
      ...spoken,
      items: spoken.items.map((i, k) => ({
        ...i,
        packSize: edited(`packSize${k}`, i.packSize),
        unit: edited(`unit${k}`, i.unit),
        quantity: edited(`quantity${k}`, i.quantity),
        packageCount: edited(`packageCount${k}`, i.packageCount),
        spare: edited(`spare${k}`, i.spare),
      })),
    };
    for (const k of ['department', 'method', 'orderDate', 'shipDate', 'deliveryDate', 'channel', 'note'] as const) {
      const v = spoken[k];
      if (v !== undefined) r[k] = edited(k, v);
    }
    return { spoken, ...host.check(r) };
  }

  /** 名前を直したものに置き換える */
  function named(r: VoiceResult): VoiceResult {
    return {
      ...r,
      ...(r.head ? { head: pickName('head', r.head, 'name').value } : {}),
      ...(r.shipTo ? { shipTo: pickName('shipTo', r.shipTo, 'name').value } : {}),
      items: r.items.map((i, k) => ({ ...i, itemName: pickName(`item${k}`, i.itemName, 'item').value })),
    };
  }

  /** 直せる欄。直した値は edits に覚え、画面は作り直さない（文字を打っている途中で欄が消えないように） */
  function box(key: string, spoken: string, value: string, label: string, attrs: Record<string, string | number> = {}): HTMLInputElement {
    const el = h('input', { type: 'text', autocomplete: 'off', maxlength: 100, value, 'aria-label': `読み取った${label}`, ...attrs }) as HTMLInputElement;
    el.addEventListener('input', () => edits.set(`${key}:${spoken}`, el.value.trim()));
    return el;
  }

  const row = (label: string, ...body: (HTMLElement | null)[]) => h('div', { class: 'voice-line' }, h('span', { class: 'muted small' }, label), ...body);

  /** 名前の欄と「もしかして」。候補を押すと欄に入り、欄は手でも直せる */
  function nameBox(key: string, label: string, spoken: string, kind: Kind): HTMLElement[] {
    const { value, near } = pickName(key, spoken, kind);
    const el = box(key, spoken, value, label);
    if (!near.length) return [el];
    const chips = Array.from(new Set([spoken, ...near])).map((n) => h('button', { type: 'button', class: 'chip' }, n) as HTMLButtonElement);
    const mark = () =>
      chips.forEach((c) => {
        const on = c.textContent === el.value;
        c.classList.toggle('on', on);
        c.setAttribute('aria-pressed', String(on));
      });
    chips.forEach((c) =>
      c.addEventListener('click', () => {
        el.value = c.textContent ?? '';
        edits.set(`${key}:${spoken}`, el.value);
        mark();
      }),
    );
    el.addEventListener('input', mark);
    mark();
    return [el, h('div', { class: 'chips' }, h('small', { class: 'muted' }, 'もしかして'), ...chips)];
  }

  function choice(key: string, spoken: string, value: string, label: string, list: { id: string; name: string }[], empty: boolean): HTMLElement {
    const el = h(
      'select',
      { 'aria-label': `読み取った${label}` },
      empty ? h('option', { value: '', selected: !value }, '未定') : null,
      list.map((x) => h('option', { value: x.id, selected: x.id === value }, x.name)),
    ) as HTMLSelectElement;
    el.addEventListener('change', () => {
      edits.set(`${key}:${spoken}`, el.value);
      // 部門・出荷方法で、入れられる時間指定が変わる
      draw();
    });
    return row(label, el);
  }

  function draw() {
    const { spoken, result: r, time, problems } = read();
    const ctx = host.context();
    const lines: HTMLElement[] = [];
    const date = (key: 'orderDate' | 'shipDate' | 'deliveryDate', label: string) => {
      if (spoken[key] === undefined || r[key] === undefined) return;
      lines.push(row(label, r[key] === 'undecided' ? h('strong', {}, '未定') : box(key, spoken[key]!, r[key]!, label, { type: 'date' })));
    };
    if (spoken.department) lines.push(choice('department', spoken.department, r.department!, '部門', ctx.departments, false));
    if (spoken.head) lines.push(row(host.headLabel, ...nameBox('head', host.headLabel, spoken.head, 'name')));
    if (spoken.shipTo) lines.push(row('納品先', ...nameBox('shipTo', '納品先', spoken.shipTo, 'name')));
    date('orderDate', '受注日');
    if (spoken.method !== undefined) lines.push(choice('method', spoken.method, r.method!, '出荷方法', ctx.methods, true));
    date('shipDate', host.shipDateLabel);
    date('deliveryDate', '納品日');
    if (time) lines.push(row(time.name, h('strong', {}, time.label)));
    spoken.items.forEach((i, k) => {
      const now = r.items[k];
      const cell = (key: 'packSize' | 'unit' | 'quantity' | 'packageCount' | 'spare', label: string) =>
        h('label', {}, h('small', { class: 'muted' }, label), box(`${key}${k}`, i[key], now[key], label, key === 'unit' ? { list: 'unit-list', maxlength: 20 } : { inputmode: 'decimal', maxlength: 12 }));
      lines.push(
        row(
          spoken.items.length > 1 ? `品目${k + 1}` : '品目',
          ...nameBox(`item${k}`, '品名', i.itemName, 'item'),
          h(
            'div',
            { class: 'voice-amounts' },
            cell('packSize', '入り量'),
            cell('unit', '単位'),
            cell('quantity', '数量'),
            i.packageCount ? cell('packageCount', '梱包数') : null,
            i.spare ? cell('spare', '予備') : null,
          ),
        ),
      );
    });
    if (r.assignees) lines.push(row('担当者', h('strong', {}, r.assignees.map((id) => ctx.staff.find((s) => s.id === id)?.name ?? '').join('、'))));
    if (spoken.channel) lines.push(choice('channel', spoken.channel, r.channel!, '受付経路', ctx.channels, false));
    if (spoken.note) lines.push(row('備考', box('note', spoken.note, r.note!, '備考', { maxlength: 1000 })));
    const left = [...r.unread, ...problems];
    mount(
      preview,
      lines.length ? h('p', { class: 'field-label' }, '読み取った内容（押すと直せます）') : null,
      ...lines,
      left.length ? h('p', { class: 'voice-unread' }, `欄に入れられなかった言葉：${left.join('　')}`) : null,
    );
    applyBtn.disabled = !lines.length;
    clearBtn.hidden = !area.value;
    drawMic();
  }

  const status = h('p', { role: 'status' });
  const micBtn = h('button', { type: 'button', class: 'btn block voice-mic' }) as HTMLButtonElement;
  const GUIDE = '枠を押し、キーボードのマイクで、項目名を付けて話してください。';

  function drawMic() {
    micBtn.hidden = !speechAvailable();
    micBtn.classList.toggle('on', !!listening);
    micBtn.textContent = listening ? '■ 話し終わったら押す' : area.value ? '🎤 続けて話す' : '🎤 話しはじめる';
  }

  function startListening() {
    const before = area.value.trim();
    status.textContent = '聞き取りの準備をしています…（マイクの許可を聞かれたら、許可してください）';
    let over = false;
    const l = listen({
      known: () => [...known.people, ...known.items],
      onStart: () => (status.textContent = '聞き取っています。項目名を付けて話してください。'),
      onSlow: () => (status.textContent = `聞き取りが始まりません。${GUIDE}`),
      onText: (t) => {
        area.value = [before, t].filter(Boolean).join('、').slice(0, 1000);
        area.scrollTop = area.scrollHeight;
        draw();
      },
      onEnd: (message) => {
        over = true;
        listening = null;
        status.textContent = message || (area.value ? '読み取った内容を確かめてください。違うところは、下の欄でそのまま直せます。' : '「話しはじめる」を押して、項目名を付けて話してください。');
        drawMic();
      },
    });
    listening = over ? null : l;
    drawMic();
  }
  const stopListening = () => listening?.cancel();

  const button = h('button', { type: 'button', class: 'btn small voice-btn', 'aria-expanded': 'false' }, '🎤 音声で入力') as HTMLButtonElement;
  const panel = h(
    'section',
    { class: 'voice-panel', 'aria-label': '音声で入力' },
    status,
    micBtn,
    area,
    h('small', { class: 'muted' }, '使える項目名：注文主・納品先・納品日・出荷予定日・出荷方法・時間指定・品名・規格・入り量・数量・備考など。品目が2つあるときは「品名は」からもう一度話します。声は、お使いの端末の音声認識（GoogleやApple）で文字にします。直した名前は、登録すると覚えます。'),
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
    edits.clear();
    draw();
  };
  button.addEventListener('click', () => {
    open(panel.hidden);
    // 押した流れの中で入力欄を選ぶと、そのままキーボードが出てマイクを押せる
    if (panel.hidden) return stopListening();
    // すぐ聞き取りを始める。前にこの端末で始まらなかったときは、キーボードを出す
    if (speechAvailable() && !speechFailedBefore()) startListening();
    else {
      status.textContent = GUIDE;
      area.focus();
    }
  });
  micBtn.addEventListener('click', () => (listening ? listening.stop() : startListening()));
  // 枠を押したら、文字を直す（またはキーボードのマイクを使う）ので聞き取りを終える
  area.addEventListener('focus', stopListening);
  area.addEventListener('input', draw);
  preview.addEventListener('focusin', stopListening);
  // 直しているときに Enter を押しても、登録の動きにしない
  preview.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && e.target instanceof HTMLInputElement) e.preventDefault();
  });
  clearBtn.addEventListener('click', () => {
    stopListening();
    reset();
  });
  applyBtn.addEventListener('click', () => {
    const { result, time, problems } = read();
    stopListening();
    // 品名を消した品目は入れない
    const fixed = named(result);
    const keep = fixed.items.map((x, k) => !!x.itemName || !result.items[k].itemName);
    const only = (r: VoiceResult): VoiceResult => ({ ...r, items: r.items.filter((_, k) => keep[k]) });
    host.apply(only(fixed), time, problems, only(result));
    reset();
    open(false);
  });
  draw();
  // 名前の候補を最新にする（サーバーが古い版でも、端末にある分で動く）
  loadNames()
    .then((n) => {
      known = n;
      if (!panel.hidden && !preview.contains(document.activeElement)) draw();
    })
    .catch(() => {});
  return { button, panel };
}

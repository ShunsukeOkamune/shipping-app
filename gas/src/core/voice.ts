// 話した文（スマホの音声入力で文字になったもの）を、登録画面の欄に振り分ける。GASに依存しない。
// 「注文主は佐藤園芸、納品日は12月25日、品名はベニシダ、数量は50本」のように、項目名を付けて話す決まり。
// 外部のサービスは使わず、端末の中の決まった規則だけで分ける（2026-12-22 岡宗さんの指示：API料金をかけない）。
// 分からなかった言葉は捨てずに unread に入れ、画面に出して人が確かめる。

import { FREE_TIME_METHODS, isValidTime, timeKind } from './shipping';

export interface VoiceItem {
  itemName: string;
  packSize: string;
  unit: string;
  quantity: string;
  packageCount: string;
  spare: string;
}

export interface VoiceResult {
  head?: string;
  shipTo?: string;
  department?: string;
  method?: string;
  orderDate?: string;
  /** 'undecided' は「未定」と話したとき */
  shipDate?: string;
  deliveryDate?: string;
  time?: VoiceTime;
  channel?: string;
  assignees?: string[];
  note?: string;
  items: VoiceItem[];
  /** 欄に入れられなかった言葉 */
  unread: string[];
}

/** 話した時刻。出荷方法が決まってから resolveTime で欄の値にする */
export interface VoiceTime {
  text: string;
  am: boolean;
  from: string;
  to: string;
}

export interface VoiceContext {
  /** 2026-12-22 の形 */
  today: string;
  /** 出荷を伴う種別か（業務タスクなら false） */
  shipping: boolean;
  departments: { id: string; name: string }[];
  methods: { id: string; name: string }[];
  staff: { id: string; name: string }[];
  channels: { id: string; name: string }[];
}

type Key =
  | 'head' | 'shipTo' | 'department' | 'method' | 'orderDate' | 'shipDate' | 'deliveryDate' | 'time'
  | 'item' | 'spec' | 'pack' | 'unit' | 'quantity' | 'package' | 'spare' | 'channel' | 'assignee' | 'note';

const LABELS: Record<Key, string[]> = {
  head: ['注文主', '注文先', '注文元', 'お客様', 'お客さん', '取引先', '得意先', '件名'],
  shipTo: ['納品先', 'お届け先', '届け先', '送り先', '発送先', '配送先'],
  department: ['部門'],
  method: ['出荷方法', '発送方法', '配送方法', '送り方'],
  orderDate: ['受注日', '注文日'],
  shipDate: ['出荷予定日', '出荷日', '発送日', '予定日', '期限'],
  deliveryDate: ['納品日', '納期', 'お届け日', '届け日', '到着日', '着日'],
  time: ['時間指定', '時間帯', '時間', '時刻'],
  item: ['品名', '品目名', '品目', '商品名', '商品'],
  spec: ['規格', 'サイズ'],
  pack: ['入り量', '入量', '入り数', '入数'],
  unit: ['単位'],
  quantity: ['数量', '本数', '個数', '枚数', '数'],
  package: ['梱包数', '梱包', '箱数', '個口数'],
  spare: ['予備'],
  channel: ['受付経路', '受付'],
  assignee: ['担当者', '担当'],
  note: ['備考', 'メモ', '補足'],
};
const KEY_OF = new Map<string, Key>();
for (const [k, words] of Object.entries(LABELS)) for (const w of words) KEY_OF.set(w, k as Key);
const WORDS = Array.from(KEY_OF.keys()).sort((a, b) => b.length - a.length).join('|');

/** ほかの文にも出てくる短い言葉。「は」などが続くときだけ項目名とみなす */
const NEEDS_PARTICLE = new Set(['商品', '数', '時間', '担当', '受付', '期限', '梱包', 'サイズ', 'メモ', '補足', '予備', '単位', '部門', 'お客様', 'お客さん', '品目']);
const NUMERIC: Key[] = ['pack', 'quantity', 'package', 'spare'];

const NUM = '[0-9][0-9,]*(?:\\.[0-9]+)?(?:万(?:[0-9][0-9,]*)?)?|[〇一二三四五六七八九十百千万]+';
/** 単位の言い方 → 欄に入れる単位。「L」だけは2L（果実の大きさ）と紛れるので数えない */
const UNITS: Record<string, string> = {
  キログラム: 'kg', キロ: 'kg', kg: 'kg', Kg: 'kg', KG: 'kg', グラム: 'g', g: 'g', リットル: 'L',
  本: '本', 個口: '個口', 個: '個', 箱: '箱', ケース: 'ケース', 袋: '袋', 株: '株', セット: 'セット',
  枚: '枚', 束: '束', 鉢: '鉢', 梱: '梱', 玉: '玉', パック: 'パック', 平米: '平米',
};
const UNIT = Object.keys(UNITS).sort((a, b) => b.length - a.length).join('|');

/** 「50」「1,200」「1万6640」「三百」→ 数字の文字。数でなければ空 */
export function voiceNumber(s: string): string {
  const t = s.replace(/,/g, '');
  if (/^\d+(\.\d+)?$/.test(t)) return String(Number(t));
  const man = /^(\d+(?:\.\d+)?)万(\d*)$/.exec(t);
  if (man) return String(Math.round(Number(man[1]) * 10000) + Number(man[2] || 0));
  if (!/^[〇一二三四五六七八九十百千万]+$/.test(t)) return '';
  const digits = '〇一二三四五六七八九';
  if (!/[十百千万]/.test(t)) return String(Number(Array.from(t).map((c) => digits.indexOf(c)).join('')));
  let total = 0;
  let part = 0;
  let cur = 0;
  for (const c of t) {
    const d = digits.indexOf(c);
    if (d >= 0) cur = d;
    else if (c === '万') {
      total += (part + cur || 1) * 10000;
      part = cur = 0;
    } else {
      part += (cur || 1) * (c === '十' ? 10 : c === '百' ? 100 : 1000);
      cur = 0;
    }
  }
  return String(total + part + cur);
}

const DAY = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** 実在する日付だけ返す（2月30日などは空） */
function ymd(y: number, m: number, d: number): string {
  const s = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const ms = toMs(s);
  return Number.isFinite(ms) && toDate(ms) === s ? s : '';
}

/**
 * 話した日付を読む。年を言わないときは、今日に近い方の年にする（12月に「1月8日」なら翌年）。
 * past は受注日のように過ぎた日を言う欄。rest は日付のあとに残った言葉（「の午前中」など）
 */
export function voiceDate(text: string, today: string, past = false): { date: string; rest: string } | null {
  const base = toMs(today);
  const [ty, tm, td] = today.split('-').map(Number);
  const done = (date: string, used: string) => (date ? { date, rest: text.slice(used.length) } : null);
  let m = /^(明々後日|しあさって|明後日|あさって|明日|あした|あす|今日|本日|昨日|きのう)/.exec(text);
  if (m) {
    const n = /明々後日|しあさって/.test(m[1]) ? 3 : /明後日|あさって/.test(m[1]) ? 2 : /明日|あした|あす/.test(m[1]) ? 1 : /昨日|きのう/.test(m[1]) ? -1 : 0;
    return done(toDate(base + n * DAY), m[0]);
  }
  m = new RegExp(`^(${NUM})日後`).exec(text);
  if (m) return done(toDate(base + Number(voiceNumber(m[1])) * DAY), m[0]);
  m = /^(今週|来週|再来週)?の?([月火水木金土日])曜日?/.exec(text);
  if (m) {
    const want = '月火水木金土日'.indexOf(m[2]);
    const now = (new Date(base).getUTCDay() + 6) % 7; // 月曜を0とする
    let diff = want - now;
    if (m[1]) diff += m[1] === '来週' ? 7 : m[1] === '再来週' ? 14 : 0;
    else if (diff < 0) diff += 7;
    return done(toDate(base + diff * DAY), m[0]);
  }
  m = /^(今月|来月)?の?末日?/.exec(text);
  if (m && m[1]) return done(toDate(Date.UTC(ty, tm - 1 + (m[1] === '来月' ? 2 : 1), 0)), m[0]);
  m = new RegExp(`^(?:(\\d{4})年|令和(${NUM})年|(来年)の?)?(${NUM})(?:月の?|/)(${NUM})日?`).exec(text);
  if (m) {
    const mo = Number(voiceNumber(m[4]));
    const d = Number(voiceNumber(m[5]));
    if (m[1]) return done(ymd(Number(m[1]), mo, d), m[0]);
    if (m[2]) return done(ymd(2018 + Number(voiceNumber(m[2])), mo, d), m[0]);
    if (m[3]) return done(ymd(ty + 1, mo, d), m[0]);
    let s = ymd(ty, mo, d);
    if (s && !past && toMs(s) < base - 60 * DAY) s = ymd(ty + 1, mo, d);
    if (s && past && toMs(s) > base + 60 * DAY) s = ymd(ty - 1, mo, d);
    return done(s, m[0]);
  }
  m = new RegExp(`^(今月|来月)?の?(${NUM})日`).exec(text);
  if (m) {
    const d = Number(voiceNumber(m[2]));
    let add = m[1] === '来月' ? 1 : 0;
    if (!m[1]) add = !past && d < td ? 1 : past && d > td ? -1 : 0;
    const first = new Date(Date.UTC(ty, tm - 1 + add, 1));
    return done(ymd(first.getUTCFullYear(), first.getUTCMonth() + 1, d), m[0]);
  }
  return null;
}

/** 「午前中」「14時から16時」「午後3時半」「10:30」を読む */
export function voiceTime(text: string): VoiceTime | null {
  if (/^(午前中|午前(?!\d)|AM(?!\d))/i.test(text)) return { text, am: true, from: '', to: '' };
  const one = (pm: string | undefined, hour: string, minute: string | undefined, half: string | undefined) => {
    let hh = Number(voiceNumber(hour));
    if (/午後|夕方|夜/.test(pm ?? '') && hh < 12) hh += 12;
    const mm = half ? 30 : Number(minute ? voiceNumber(minute) : 0);
    return hh <= 23 && mm <= 59 ? `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` : '';
  };
  const T = `(午前|午後|朝|夕方|夜)?の?(${NUM})(?:時|:)(?:(半)|(${NUM})分?)?`;
  const range = new RegExp(`^${T}(?:から|~|〜|-|ー)${T}`).exec(text);
  if (range) {
    const from = one(range[1], range[2], range[4], range[3]);
    const to = one(range[5] ?? range[1], range[6], range[8], range[7]);
    return from && to ? { text, am: false, from, to } : null;
  }
  // 「14から16時」「14-16」
  const short = new RegExp(`^(午後)?(${NUM})(?:から|~|〜|-)(${NUM})時?`).exec(text);
  if (short) {
    const from = one(short[1], short[2], undefined, undefined);
    const to = one(short[1], short[3], undefined, undefined);
    return from && to ? { text, am: false, from, to } : null;
  }
  const single = new RegExp(`^${T}`).exec(text);
  if (!single) return null;
  const from = one(single[1], single[2], single[4], single[3]);
  return from ? { text, am: false, from, to: '' } : null;
}

/** 出荷方法に合わせて時間指定の欄の値にする。その方法で選べない時間なら空 */
export function resolveTime(t: VoiceTime, method: string): string {
  if (timeKind(method) === 'none') return '';
  if (FREE_TIME_METHODS.includes(method)) return !t.am && !t.to && isValidTime(method, t.from) ? t.from : '';
  if (t.am) return 'AM';
  if (!t.to || !t.from.endsWith(':00') || !t.to.endsWith(':00')) return '';
  const h = (s: string) => Number(s.slice(0, 2));
  const v = `${h(t.from)}-${h(t.to)}`;
  if (isValidTime(method, v)) return v;
  // 「2時から4時」は 14-16 のこと（宅配の時間帯に朝の2時はない）
  const pm = `${h(t.from) + 12}-${h(t.to) + 12}`;
  return isValidTime(method, pm) ? pm : '';
}

/** 業務タスクの時間にする。「15時（まで）」は終わり、「13時から」は始まり、「13時から15時」は両方。読めなければ null */
export function resolveWorkTime(t: VoiceTime): { startTime: string; deliveryTime: string } | null {
  if (t.am) return null;
  if (t.to) return t.from < t.to ? { startTime: t.from, deliveryTime: t.to } : null;
  return /から|以降/.test(t.text) ? { startTime: t.from, deliveryTime: '' } : { startTime: '', deliveryTime: t.from };
}

/** 会社の種類・敬称・空白を除いた、見比べるための形 */
export function nameKey(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/株式会社|有限会社|合同会社|\((株|有|同)\)|[\s・.、。]/g, '')
    .replace(/(様|さん|さま|御中)$/, '')
    // ひらがなとカタカナの違いは同じとみなす（みかん・ミカン）
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .toLowerCase();
}

/** 文字の違いの数（1文字の入れ替え・抜け・余分を1と数える） */
function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/**
 * 今までに登録した名前と見比べる。
 * exact は会社の種類などを除けば同じ名前（そのまま置き換えてよい）。near は似ている名前（人が選ぶ。3つまで）
 */
export function matchName(spoken: string, known: string[]): { exact: string; near: string[] } {
  const key = nameKey(spoken);
  if (!key) return { exact: '', near: [] };
  const list = Array.from(new Set(known.filter(Boolean)));
  if (list.includes(spoken)) return { exact: spoken, near: [] };
  const same = list.filter((n) => nameKey(n) === key);
  if (same.length === 1) return { exact: same[0], near: [] };
  if (same.length > 1) return { exact: '', near: same.slice(0, 3) };
  const near = list
    .map((n) => {
      const k = nameKey(n);
      const inside = Math.min(k.length, key.length) >= 2 && (k.includes(key) || key.includes(k));
      return { n, score: inside ? 0.7 : 1 - distance(key, k) / Math.max(key.length, k.length, 1) };
    })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score);
  return { exact: '', near: near.slice(0, 3).map((x) => x.n) };
}

/** 覚えた直し方のうち、この言葉に当たるもの。品名はうしろの規格（空白のあと）を残して前だけ直す */
function learnedName(spoken: string, words: { heard: string; correct: string }[]): string {
  const of = (s: string) => {
    const key = nameKey(s);
    return key ? words.find((w) => nameKey(w.heard) === key)?.correct ?? '' : '';
  };
  const whole = of(spoken);
  if (whole) return whole;
  const at = spoken.indexOf(' ');
  const front = at > 0 ? of(spoken.slice(0, at)) : '';
  return front ? `${front}${spoken.slice(at)}` : '';
}

/** 話した名前を直す。登録済みの名前 → 前に直した記録 → 似た名前の候補 の順に見る */
export function fixName(spoken: string, known: string[], words: { heard: string; correct: string }[]): { value: string; near: string[] } {
  const m = matchName(spoken, known);
  if (m.exact) return { value: m.exact, near: [] };
  const learned = learnedName(spoken, words);
  if (learned) return { value: learned, near: Array.from(new Set([learned, ...m.near])).slice(0, 3) };
  return { value: spoken, near: m.near };
}

/** 話した名前と、登録した名前から、覚える組を作る。うしろの規格が同じなら除く。直していなければ null */
export function learnPair(spoken: string, registered: string): { heard: string; correct: string } | null {
  const a = spoken.trim().split(/\s+/);
  const b = registered.trim().split(/\s+/);
  while (a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1]) {
    a.pop();
    b.pop();
  }
  const heard = a.join(' ');
  const correct = b.join(' ');
  return !nameKey(heard) || !nameKey(correct) || nameKey(heard) === nameKey(correct) ? null : { heard, correct };
}

/**
 * ブラウザの聞き取り結果をつなぐ。Android では「注文主は」「注文主は佐藤園芸」のように、
 * 前の分を含んだ結果が続けて届くことがあるので、含んでいれば置き換える
 */
export function joinSpeech(parts: string[]): string {
  const out: string[] = [];
  for (const p of parts.map((s) => s.trim()).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last !== undefined && p.startsWith(last)) out[out.length - 1] = p;
    else out.push(p);
  }
  return out.join('、');
}

/** 聞き取りの候補がいくつかあるとき、知っている名前が一番多く入っているものを選ぶ（同じなら先のもの） */
export function pickSpeech(alternatives: string[], known: string[]): string {
  const keys = known.map(nameKey).filter((k) => k.length >= 2);
  let best = alternatives[0] ?? '';
  let top = -1;
  for (const a of alternatives) {
    const v = nameKey(a);
    const n = keys.filter((k) => v.includes(k)).length;
    if (n > top) {
      top = n;
      best = a;
    }
  }
  return best;
}

/** 値の前後の句読点と、「です」「でお願いします」などの言い回しを落とす */
function clean(s: string): string {
  let t = s.trim();
  for (let before = ''; before !== t; ) {
    before = t;
    t = t
      .replace(/^[、。,.\s]+|[、。,\s]+$/g, '')
      .replace(/(でお願い(いた|致)?します|をお願い(いた|致)?します|になります|でございます|です)$/, '');
  }
  return t;
}

interface Segment {
  key: Key | null;
  label: string;
  value: string;
}

/** 項目名のところで文を切る */
function split(text: string): Segment[] {
  const re = new RegExp(`(^|[、。,\\s])?(${WORDS})(は|:|を|が|の方は)?`, 'g');
  const marks: { at: number; end: number; key: Key; label: string }[] = [];
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [, edge, word, particle] = m;
    const key = KEY_OF.get(word)!;
    const next = text.slice(m.index + m[0].length);
    const strong = particle === 'は' || particle === ':';
    // 「は」がないときは、文の切れ目にあるものだけ。数の欄は数が、短い言葉は区切りが続くときだけ
    const weak =
      (edge !== undefined || m.index === 0) &&
      (NUMERIC.includes(key) ? new RegExp(`^\\s*(?:${NUM})`).test(next) : !NEEDS_PARTICLE.has(word) || /^[\s、]/.test(next));
    if (strong || weak) marks.push({ at: m.index, end: m.index + m[0].length, key, label: word });
  }
  const out: Segment[] = [{ key: null, label: '', value: text.slice(0, marks[0]?.at ?? text.length) }];
  marks.forEach((k, i) => out.push({ key: k.key, label: k.label, value: text.slice(k.end, marks[i + 1]?.at ?? text.length) }));
  return out;
}

const emptyItem = (): VoiceItem => ({ itemName: '', packSize: '', unit: '', quantity: '', packageCount: '', spare: '' });

/** 「5キロを10箱」「50本」「10」を、入り量・単位・数量に分ける。読めなければ null */
function amounts(s: string): Partial<VoiceItem> | null {
  const m = new RegExp(`^約?(${NUM})\\s*(${UNIT})?(?:\\s*(?:入り)?(?:を|が|の|で|×|x|X|かける|掛ける)?\\s*(${NUM})\\s*(${UNIT})?)?$`).exec(s);
  if (!m) return null;
  const n1 = voiceNumber(m[1]);
  if (!m[3]) return { quantity: n1, ...(m[2] ? { unit: UNITS[m[2]] } : {}) };
  return { packSize: n1, quantity: voiceNumber(m[3]), unit: m[2] ? UNITS[m[2]] : m[4] ? UNITS[m[4]] : '' };
}

/** 「ベニシダ50本」のように、品名に続けて数を言ったとき */
function itemOf(s: string): VoiceItem {
  // 数の前後の読点は、数字の桁の区切りとは別なので空白にそろえる
  const t = s.replace(/[、。]/g, ' ').replace(/\s+/g, ' ').trim();
  const start = new RegExp(`(?:${NUM})\\s*(?:${UNIT})`, 'g');
  for (let m = start.exec(t); m; m = start.exec(t)) {
    const name = t.slice(0, m.index).replace(/[\sをがは]+$/, '');
    const a = name && !/[0-9.]$/.test(t.slice(0, m.index)) ? amounts(t.slice(m.index)) : null;
    if (a) return { ...emptyItem(), itemName: name, ...a };
  }
  return { ...emptyItem(), itemName: t };
}

/** 候補の名前のうち、話した言葉に入っているもの（長い名前を先に見る） */
function findIn(value: string, list: { id: string; name: string }[]): { id: string; name: string } | undefined {
  const v = nameKey(value);
  return [...list].sort((a, b) => b.name.length - a.name.length).find((x) => nameKey(x.name) && v.includes(nameKey(x.name)));
}

export function parseVoice(input: string, ctx: VoiceContext): VoiceResult {
  const text = input.normalize('NFKC').replace(/\r?\n/g, '、').replace(/，/g, '、');
  const r: VoiceResult = { items: [], unread: [] };
  const item = () => r.items[r.items.length - 1] ?? (r.items.push(emptyItem()), r.items[0]);

  for (const seg of split(text)) {
    const value = clean(seg.value);
    if (!value) continue;
    const fail = () => r.unread.push(seg.label ? `${seg.label}「${value}」` : `「${value}」`);
    /** 数のうしろに残った言葉も捨てずに知らせる */
    const leftover = (rest: string) => {
      const x = clean(rest).replace(/^[のにでまを]+|(着|必着|頃|ごろ|まで|に)$/g, '');
      if (x) r.unread.push(`${seg.label}の「${x}」`);
    };
    if (!ctx.shipping && !['head', 'department', 'shipDate', 'time', 'assignee', 'note'].includes(seg.key ?? 'head')) {
      fail();
      continue;
    }
    switch (seg.key) {
      case null:
        fail();
        break;
      case 'head':
        r.head = value;
        break;
      case 'shipTo':
        r.shipTo = value;
        break;
      case 'department': {
        const d = findIn(value, ctx.departments);
        if (d) r.department = d.id;
        else fail();
        break;
      }
      case 'method': {
        const v = value.replace(/大和|やまと|クロネコ/g, 'ヤマト').replace(/さがわ/g, '佐川').replace(/引き取り|引取り|取りに来(る|ます)?/g, '引取');
        const x = findIn(v, ctx.methods);
        if (x) r.method = x.id;
        else if (value === '未定') r.method = '';
        else fail();
        break;
      }
      case 'orderDate':
      case 'shipDate':
      case 'deliveryDate': {
        if (/^(未定|まだ決ま)/.test(value)) {
          if (seg.key === 'shipDate' && ctx.shipping) r.shipDate = 'undecided';
          else fail();
          break;
        }
        const d = voiceDate(value, ctx.today, seg.key === 'orderDate');
        if (!d) {
          fail();
          break;
        }
        r[seg.key] = d.date;
        const rest = clean(d.rest).replace(/^\(?[月火水木金土日](曜日?)?\)|^[月火水木金土日]曜日?/, '').replace(/^[の、\s]+/, '');
        const t = seg.key === 'deliveryDate' && rest ? voiceTime(rest) : null;
        if (t) r.time = t;
        else leftover(rest);
        break;
      }
      case 'time': {
        const t = voiceTime(value);
        if (t) r.time = t;
        else if (!/^(なし|無し|指定なし)$/.test(value)) fail();
        break;
      }
      case 'item': {
        // 「品名はA、品名はB」で2つ目の品目になる。数を先に言っていたら、その行に品名を入れる
        const it = itemOf(value.replace(/^(次は|次に|もう一つは?|あとは?)[、\s]*/, ''));
        const last = r.items[r.items.length - 1];
        if (last && !last.itemName) for (const k of Object.keys(it) as (keyof VoiceItem)[]) last[k] = it[k] || last[k];
        else r.items.push(it);
        break;
      }
      case 'spec': {
        // 規格の欄はないので、品名のうしろに付ける
        const it = item();
        it.itemName = `${it.itemName} ${value}`.trim();
        break;
      }
      case 'unit':
        item().unit = UNITS[value] ?? value;
        break;
      case 'quantity': {
        const a = amounts(value);
        const it = item();
        if (!a) fail();
        else {
          // 入り量の単位（kg など）を先に言っていたら、「10箱」の「箱」で消さない
          if (it.packSize && !a.packSize) delete a.unit;
          Object.assign(it, a);
        }
        break;
      }
      case 'pack': {
        const m = new RegExp(`^約?(${NUM})\\s*(${UNIT})?(?:入り)?$`).exec(value);
        if (!m) fail();
        else Object.assign(item(), { packSize: voiceNumber(m[1]) }, m[2] ? { unit: UNITS[m[2]] } : {});
        break;
      }
      case 'package':
      case 'spare': {
        const m = new RegExp(`^約?(${NUM})\\s*(?:${UNIT}|梱包)?$`).exec(value);
        if (!m) fail();
        else item()[seg.key === 'package' ? 'packageCount' : 'spare'] = voiceNumber(m[1]);
        break;
      }
      case 'channel': {
        const c = findIn(value.replace(/ファックス|ファクス/g, 'FAX').replace(/ライン/g, 'LINE'), ctx.channels);
        if (c) r.channel = c.id;
        else fail();
        break;
      }
      case 'assignee': {
        // 「岡宗」のように名字だけでも、1人に決まれば選ぶ
        const found: string[] = [];
        for (const part of value.split(/と|、|・|\s/).map(nameKey).filter(Boolean)) {
          const hit = ctx.staff.filter((s) => nameKey(s.name) === part);
          const list = hit.length ? hit : ctx.staff.filter((s) => nameKey(s.name).startsWith(part));
          if (list.length === 1) found.push(list[0].id);
          else r.unread.push(`${seg.label}「${part}」${list.length > 1 ? '（同じ名字の人が複数います）' : ''}`);
        }
        if (found.length) r.assignees = found;
        break;
      }
      case 'note':
        r.note = value;
        break;
    }
  }
  return r;
}

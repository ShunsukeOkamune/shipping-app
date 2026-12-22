// ブラウザの音声認識（Web Speech API）。使えない端末では null を返し、キーボードのマイクで話してもらう。
// 声を文字にするのは端末のブラウザの機能（Android は Google、iPhone は Apple）で、料金はかからない。
import { joinSpeech, pickSpeech } from '../../gas/src/core/voice';
import { NS } from './ns';

interface Alternative {
  transcript: string;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onaudiostart: (() => void) | null;
  onresult: ((e: { results: ArrayLike<ArrayLike<Alternative>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

/** この端末では自動の聞き取りが始まらなかった、という覚え */
const OFF_KEY = `${NS}speechOff`;

type Ctor = new () => Recognition;
function ctor(): Ctor | undefined {
  const w = window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const speechAvailable = (): boolean => !!ctor();
export const speechFailedBefore = (): boolean => localStorage.getItem(OFF_KEY) === '1';

export interface Listening {
  /** 話し終わった。最後の言葉の結果が届くのを待って終わる */
  stop(): void;
  /** すぐやめる。このあと届いた結果は使わない */
  cancel(): void;
}

export interface SpeechHost {
  known: () => string[];
  onText: (text: string) => void;
  onStart: () => void;
  /** message は、うまくいかなかったときの説明（ふつうに終わったら空） */
  onEnd: (message: string) => void;
  /** 数秒たっても始まらない */
  onSlow: () => void;
}

const KEYBOARD = '下の枠を押して、キーボードのマイクで話してください。';

export function listen(host: SpeechHost): Listening | null {
  const C = ctor();
  if (!C) return null;
  const rec = new C();
  rec.lang = 'ja-JP';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 5;
  let started = false;
  let ended = false;
  let slowSeen = false;
  const slow = window.setTimeout(() => {
    if (started || ended) return;
    slowSeen = true;
    host.onSlow();
  }, 4000);
  const leave = () => {
    // 始まらないままキーボードに切り替えた：次からは最初からキーボードを出す
    if (!started && !ended && slowSeen) localStorage.setItem(OFF_KEY, '1');
    finish('');
    rec.abort();
  };
  const finish = (message: string) => {
    if (ended) return;
    ended = true;
    clearTimeout(slow);
    window.removeEventListener('hashchange', leave);
    host.onEnd(message);
  };
  const begin = () => {
    if (started || ended) return;
    started = true;
    localStorage.removeItem(OFF_KEY);
    host.onStart();
  };
  rec.onaudiostart = begin;
  rec.onresult = (e) => {
    if (ended) return;
    begin();
    const known = host.known();
    host.onText(joinSpeech(Array.from(e.results, (r) => pickSpeech(Array.from(r, (a) => a.transcript), known))));
  };
  rec.onerror = (e) => {
    if (e.error === 'aborted') return finish('');
    if (e.error === 'no-speech') return finish('声が聞き取れませんでした。もう一度押して話してください。');
    if (e.error === 'not-allowed') return finish(`マイクの使用が許可されていません。${KEYBOARD}`);
    if (e.error === 'network') return finish(`通信できず、聞き取れませんでした。${KEYBOARD}`);
    localStorage.setItem(OFF_KEY, '1');
    finish(`この端末では自動の聞き取りが使えません。${KEYBOARD}`);
  };
  rec.onend = () => finish('');
  window.addEventListener('hashchange', leave);
  try {
    rec.start();
  } catch {
    finish(`聞き取りを始められませんでした。${KEYBOARD}`);
  }
  return {
    stop() {
      if (!started) leave();
      else {
        rec.stop();
        // 止めても終わりの知らせが来ない端末がある
        window.setTimeout(() => finish(''), 1500);
      }
    },
    cancel: leave,
  };
}

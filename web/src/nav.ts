// 詳細・変更の画面から、直前に見ていた一覧（本日・一覧・履歴）に戻るための記録（2026-12-22 岡宗さんの指示）。
// ブラウザの「戻る」を1回押すのと同じ動きだと、変更を保存したあとに変更画面へ逆戻りしてしまう。
// そこで、開いた画面に番号を付けておき、一覧の画面までまとめて戻る。
// 新しく開き直さずに戻るので、そのあとスマホの「戻る」を押しても、保存済みの変更画面は出てこない。
import { NS } from './ns';

const HOMES = ['#/', '#/list', '#/history', '#/notices', '#/docs'];
const KEY = `${NS}nav`;

interface Nav {
  /** 今の画面の番号 */
  cur: number;
  /** 直前に見ていた一覧の画面と、その番号（番号が分からなくなったら -1） */
  home: string;
  homeAt: number;
}

let nav: Nav = { cur: -1, home: '#/', homeAt: -1 };
try {
  nav = { ...nav, ...(JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<Nav>) };
} catch {
  // 読めなければ最初から
}

/** 画面を開くたびに呼ぶ */
export function trackPlace(hash: string): void {
  const known = (history.state as { at?: number } | null)?.at;
  const at = known ?? nav.cur + 1;
  if (known === undefined) history.replaceState({ at }, '');
  nav.cur = at;
  if (HOMES.includes(hash)) {
    nav.home = hash;
    nav.homeAt = at;
  } else if (nav.homeAt >= at) {
    // 一覧より前の画面まで戻った。そこから進むと番号の指す画面が変わるので、番号は使わない
    nav.homeAt = -1;
  }
  try {
    sessionStorage.setItem(KEY, JSON.stringify(nav));
  } catch {
    // 保存できなくても、開いている間は効く
  }
}

/** 直前に見ていた本日・一覧・履歴に戻る */
export function goHome(): void {
  if (nav.homeAt >= 0 && nav.homeAt < nav.cur) history.go(nav.homeAt - nav.cur);
  else location.hash = nav.home;
}

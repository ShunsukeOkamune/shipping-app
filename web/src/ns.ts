// 端末に保存する値の名前の頭（本番用と開発用を分ける）。
// GitHub Pages では本番用を /shipping-app/、開発用を /shipping-app/dev/ に置く。
// 2つは同じサイト扱いで保存場所（localStorage）を共有するため、名前の頭を変えて混ざらないようにする。
// 2026-12-21 本番用を作るときに追加。

/** 'dev' なら開発用の画面（ビルド時の VITE_APP_ENV） */
export const IS_DEV_SCREEN = import.meta.env.VITE_APP_ENV === 'dev';

/** 保存する値の名前の頭。本番用は今までどおり 'shipping.' */
export const NS = IS_DEV_SCREEN ? 'shipping-dev.' : 'shipping.';

/**
 * つなぎ先（GASのURL）が前回と変わっていたら、この画面の保存分（ログイン・覚えた一覧など）を消す。
 * 開発用から本番用に切り替えた日に、開発用のデータが一瞬見えたり、開発用のログインが残ったりしないように。
 */
export function resetIfApiChanged(apiUrl: string): void {
  try {
    const key = `${NS}apiUrl`;
    const before = localStorage.getItem(key);
    if (before === apiUrl) return;
    // 初めて記録するとき（この仕組みを入れた直後）は消さない。記録があって変わったときだけ消す
    if (before !== null) {
      for (const k of Object.keys(localStorage)) if (k.startsWith(NS)) localStorage.removeItem(k);
      for (const k of Object.keys(sessionStorage)) if (k.startsWith(NS)) sessionStorage.removeItem(k);
    }
    localStorage.setItem(key, apiUrl);
  } catch {
    // 保存できない端末ではそのまま
  }
}

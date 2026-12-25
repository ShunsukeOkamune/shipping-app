// 資料（会社のGoogleドライブの専用フォルダに入れたチラシ・一覧表など）。画面とサーバーで同じものを使う。

export type DocKind = 'pdf' | 'image' | 'other';

export interface DocFile {
  id: string;
  name: string;
  /** 分類（資料フォルダの中のフォルダ名。何段かあれば「商品チラシ/みかん」）。直接入れたものは空 */
  folder: string;
  /** other はアプリで表示できない形式（Excel など） */
  kind: DocKind;
  /** ファイルの大きさ（バイト）。Googleスプレッドシートなどは 0 */
  size: number;
  updatedAt: string;
}

/** ドライブの読み取り口（GASでは gas/docs.ts、テストではメモリ上の実装） */
export interface DocStore {
  list(): DocFile[];
  /** 中身を base64 で返す。スプレッドシートなどはPDFにして返す */
  read(file: DocFile): { mime: string; base64: string };
}

/** この名前のフォルダに入れたものは、現場モニターに出さない */
export const PHONE_ONLY_FOLDER = 'スマホだけ';
/** 1つのファイルの大きさの上限。これより大きいと、読み込みに時間がかかりすぎる */
export const MAX_DOC_BYTES = 20 * 1024 * 1024;

/** ドライブのファイルの種類から、アプリでの扱いを決める */
export function docKind(mime: string): DocKind {
  if (mime === 'application/pdf') return 'pdf';
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) return 'image';
  // Googleのスプレッドシート・ドキュメント・スライドは、PDFにして見せる
  if (/^application\/vnd\.google-apps\.(spreadsheet|document|presentation)$/.test(mime)) return 'pdf';
  return 'other';
}

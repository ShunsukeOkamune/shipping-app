// 資料フォルダ（Googleドライブ）の読み取り（GAS専用）。フォルダの番号はスクリプトプロパティ DOCS_FOLDER_ID。
import { docKind, PHONE_ONLY_FOLDER, type DocFile, type DocStore } from '../core/docs';
import { AppError } from '../core/types';
import { PROP, props } from './platform';

/** 一覧を覚えておく秒数。ドライブを毎回たどると遅いため */
const LIST_SECONDS = 60;
/** フォルダの中のフォルダをたどる深さ */
const MAX_DEPTH = 3;
const MAX_FILES = 500;
const SHEET = 'application/vnd.google-apps.spreadsheet';
const SHORTCUT = 'application/vnd.google-apps.shortcut';

function walk(folder: GoogleAppsScript.Drive.Folder, path: string, depth: number, out: DocFile[]): void {
  const files = folder.getFiles();
  while (files.hasNext() && out.length < MAX_FILES) {
    const f = files.next();
    const mime = f.getMimeType();
    // ショートカットは読まない（資料フォルダの外のファイルを、気づかずに見せてしまわないように）
    if (f.isTrashed() || mime === SHORTCUT) continue;
    out.push({ id: f.getId(), name: f.getName(), folder: path, kind: docKind(mime), size: f.getSize(), updatedAt: f.getLastUpdated().toISOString() });
  }
  if (depth >= MAX_DEPTH) return;
  const folders = folder.getFolders();
  while (folders.hasNext()) {
    const d = folders.next();
    if (!d.isTrashed()) walk(d, path ? `${path}/${d.getName()}` : d.getName(), depth + 1, out);
  }
}

/** 資料フォルダがまだなければ null */
export function createDocStore(): DocStore | null {
  const folderId = props().getProperty(PROP.DOCS_FOLDER_ID);
  if (!folderId) return null;
  const cache = CacheService.getScriptCache();
  const key = `docs:${folderId}`;
  return {
    list() {
      const hit = cache.get(key);
      if (hit) return JSON.parse(hit) as DocFile[];
      const out: DocFile[] = [];
      walk(DriveApp.getFolderById(folderId), '', 1, out);
      try {
        cache.put(key, JSON.stringify(out), LIST_SECONDS);
      } catch {
        // 多すぎて覚えられないときは、毎回読む
      }
      return out;
    },
    read(file) {
      let blob: GoogleAppsScript.Base.Blob;
      try {
        const f = DriveApp.getFileById(file.id);
        const mime = f.getMimeType();
        if (mime === SHEET) blob = sheetPdf(file.id);
        else blob = mime.startsWith('application/vnd.google-apps.') ? f.getAs('application/pdf') : f.getBlob();
      } catch (e) {
        console.error(`資料を読めませんでした（${file.id}）: ${e instanceof Error ? e.message : String(e)}`);
        throw new AppError('NOT_FOUND', '資料を読めませんでした。少し待ってから、一覧を開き直してください');
      }
      return { mime: blob.getContentType() ?? 'application/pdf', base64: Utilities.base64Encode(blob.getBytes()) };
    },
  };
}

/** スプレッドシートをPDFにする。A4横・幅に合わせる・枠線なし・見出し行は各ページに出す */
function sheetPdf(id: string): GoogleAppsScript.Base.Blob {
  const q = 'format=pdf&size=A4&portrait=false&fitw=true&gridlines=false&sheetnames=false&printtitle=false&fzr=true';
  const res = UrlFetchApp.fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/export?${q}`, {
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error(`PDFにできませんでした（${res.getResponseCode()}）`);
  return res.getBlob();
}

/**
 * 資料フォルダを作る（GASのエディタから手で1回実行する）。何度実行しても、フォルダは1つしかできない。
 * 会社のドライブの「マイドライブ」にできる。別の場所に移しても、名前を変えても、そのまま使える。
 */
export function setupDocs(): void {
  const p = props();
  const prod = p.getProperty(PROP.ENV) === 'prod';
  const id = p.getProperty(PROP.DOCS_FOLDER_ID);
  let folder: GoogleAppsScript.Drive.Folder | null = null;
  try {
    folder = id ? DriveApp.getFolderById(id) : null;
    if (folder?.isTrashed()) folder = null;
  } catch {
    // 完全に削除されていたら作り直す
  }
  if (!folder) {
    folder = DriveApp.createFolder(`タスク管理 資料${prod ? '' : '（開発用）'}`);
    for (const name of ['商品チラシ', '企画一覧表', PHONE_ONLY_FOLDER]) folder.createFolder(name);
    p.setProperty(PROP.DOCS_FOLDER_ID, folder.getId());
    console.log(`フォルダ「${folder.getName()}」を作りました`);
  }
  const files = createDocStore()!.list();
  console.log(`接続先：${prod ? '本番用' : '開発用'}`);
  console.log(`資料フォルダ：${folder.getUrl()}`);
  console.log(`入っている資料：${files.filter((f) => f.kind !== 'other').length}件、表示できない形式：${files.filter((f) => f.kind === 'other').length}件`);
}

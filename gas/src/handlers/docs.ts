// 資料の一覧と中身。ログインした人と現場モニターが見られる（ドライブの権限は渡さない）。
import type { Deps } from '../core/deps';
import { MAX_DOC_BYTES, PHONE_ONLY_FOLDER, type DocFile } from '../core/docs';
import { AppError } from '../core/types';
import type { AnyContext } from './auth';

const text = (a: string, b: string) => a.localeCompare(b, 'ja', { numeric: true });

/** その人・端末に見せてよい資料 */
function visible(deps: Deps, ctx: AnyContext): DocFile[] {
  if (!deps.docs) return [];
  const all = deps.docs.list();
  return ctx.device ? all.filter((f) => !f.folder.split('/').includes(PHONE_ONLY_FOLDER)) : all;
}

/** 分類ごとの一覧。ready が false なら、資料フォルダの準備がまだ */
export function listDocs(deps: Deps, ctx: AnyContext) {
  const all = visible(deps, ctx);
  const groups = new Map<string, DocFile[]>();
  for (const f of all) if (f.kind !== 'other') groups.set(f.folder, [...(groups.get(f.folder) ?? []), f]);
  // 「スマホだけ」と、分類のないものは最後に置く
  const rank = (folder: string) => (folder === '' ? 2 : folder.split('/')[0] === PHONE_ONLY_FOLDER ? 1 : 0);
  return {
    ready: !!deps.docs,
    groups: Array.from(groups.entries())
      .sort(([a], [b]) => rank(a) - rank(b) || text(a, b))
      .map(([folder, files]) => ({ folder, files: files.sort((a, b) => text(a.name, b.name)) })),
    // 表示できない形式のものは、入れた人が気づけるように管理者にだけ名前を知らせる
    skipped: ctx.staff?.role === 'admin' ? all.filter((f) => f.kind === 'other').map((f) => f.name) : [],
  };
}

export function getDoc(deps: Deps, ctx: AnyContext, payload: unknown) {
  const id = (payload as { id?: unknown } | null)?.id;
  // 必ず資料フォルダの一覧から探す（番号を変えて、ほかのファイルを読まれないように）
  const f = visible(deps, ctx).find((x) => x.id === id && x.kind !== 'other');
  if (!f) throw new AppError('NOT_FOUND', '資料が見つかりません。一覧を開き直してください');
  if (f.size > MAX_DOC_BYTES) {
    throw new AppError('VALIDATION', `ファイルが大きすぎて開けません（${Math.ceil(f.size / 1048576)}MB）。${MAX_DOC_BYTES / 1048576}MB以下にしてください`);
  }
  return { ...f, ...deps.docs!.read(f) };
}

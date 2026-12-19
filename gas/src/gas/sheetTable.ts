// スプレッドシートの1シートを Table として扱う（GAS専用）。
// 1回のリクエストの中ではシートを1度だけ読み、以降はメモリ上の値を使う。
import type { Table } from '../core/deps';
import type { ColType, SheetDef } from '../schema';

function toCell(v: unknown, t: ColType): string | number | boolean {
  if (v === undefined || v === null) return '';
  switch (t) {
    case 'a':
      return Array.isArray(v) ? v.join(',') : String(v);
    case 'b':
      return v === true;
    case 'n':
      return typeof v === 'number' ? v : Number(v) || 0;
    default:
      return String(v);
  }
}

function fromCell(v: unknown, t: ColType): unknown {
  switch (t) {
    case 'a':
      return v === '' || v === null || v === undefined
        ? []
        : String(v)
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean);
    case 'b':
      return v === true || v === 'TRUE' || v === 'true';
    case 'n':
      return v === '' ? 0 : Number(v);
    default:
      // 日付が自動で Date に変換された場合も文字列に戻す
      return v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v);
  }
}

export class SheetTable<T extends object> implements Table<T> {
  private rows: T[] | null = null;
  private readonly cols: string[];

  constructor(
    private readonly ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
    private readonly def: SheetDef,
  ) {
    this.cols = Object.keys(def.columns);
  }

  private sheet(): GoogleAppsScript.Spreadsheet.Sheet {
    const sh = this.ss.getSheetByName(this.def.name);
    if (!sh) throw new Error(`シート ${this.def.name} がありません。setup() を実行してください`);
    return sh;
  }

  private load(): T[] {
    if (this.rows) return this.rows;
    const sh = this.sheet();
    const last = sh.getLastRow();
    if (last < 2) return (this.rows = []);
    const header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    const values = sh.getRange(2, 1, last - 1, header.length).getValues();
    this.rows = values.map((r) => {
      const o: Record<string, unknown> = {};
      header.forEach((h, i) => {
        const t = this.def.columns[h];
        if (t) o[h] = fromCell(r[i], t);
      });
      return o as T;
    });
    return this.rows;
  }

  private header(): string[] {
    const sh = this.sheet();
    return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  }

  private toRow(row: T, header: string[]): (string | number | boolean)[] {
    const o = row as Record<string, unknown>;
    return header.map((h) => {
      const t = this.def.columns[h];
      return t ? toCell(o[h], t) : '';
    });
  }

  all(): T[] {
    return this.load().slice();
  }

  find(pred: (row: T) => boolean): T | undefined {
    return this.load().find(pred);
  }

  insert(row: T): void {
    const rows = this.load();
    this.sheet().appendRow(this.toRow(row, this.header()));
    rows.push(row);
  }

  update(keyValue: string, patch: Partial<T>): boolean {
    const rows = this.load();
    const key = this.def.key as keyof T;
    const i = rows.findIndex((r) => String(r[key]) === keyValue);
    if (i < 0) return false;
    const next = { ...rows[i], ...patch };
    const header = this.header();
    this.sheet()
      .getRange(i + 2, 1, 1, header.length)
      .setValues([this.toRow(next, header)]);
    rows[i] = next;
    return true;
  }

  remove(pred: (row: T) => boolean): number {
    const rows = this.load();
    const sh = this.sheet();
    let n = 0;
    // 下の行から消すと行番号がずれない
    for (let i = rows.length - 1; i >= 0; i--) {
      if (pred(rows[i])) {
        sh.deleteRow(i + 2);
        rows.splice(i, 1);
        n++;
      }
    }
    return n;
  }
}

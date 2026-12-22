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

function fromCell(v: unknown, t: ColType, name: string): unknown {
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
      // 日付が自動で Date に変換された場合も文字列に戻す。
      // 日付だけの列（shipDate など、名前が Date で終わる列）は YYYY-MM-DD（日本時間）に戻す
      if (v instanceof Date) {
        return /Date$/.test(name) ? Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd') : v.toISOString();
      }
      return v === null || v === undefined ? '' : String(v);
  }
}

export class SheetTable<T extends object> implements Table<T> {
  private rows: T[] | null = null;
  private head: string[] | null = null;
  private sh: GoogleAppsScript.Spreadsheet.Sheet | null = null;

  constructor(
    private readonly ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
    private readonly def: SheetDef,
  ) {}

  private sheet(): GoogleAppsScript.Spreadsheet.Sheet {
    if (this.sh) return this.sh;
    let sh = this.ss.getSheetByName(this.def.name);
    if (!sh && this.def.autoCreate) {
      sh = this.ss.insertSheet(this.def.name, this.ss.getSheets().length);
      sh.setFrozenRows(1);
    }
    if (!sh) throw new Error(`シート ${this.def.name} がありません。setup() を実行してください`);
    return (this.sh = sh);
  }

  /** 見出しと全行を1回の読み取りで取る（スプレッドシートへの問い合わせ回数を減らすと速くなる） */
  private load(): T[] {
    if (this.rows) return this.rows;
    if (this.def.autoCreate && !this.ss.getSheetByName(this.def.name)) {
      this.head = [];
      return (this.rows = []);
    }
    const values = this.sheet().getDataRange().getValues();
    this.head = (values[0] ?? []).map(String);
    const header = this.head;
    this.rows = values.slice(1).map((r) => {
      const o: Record<string, unknown> = {};
      header.forEach((h, i) => {
        const t = this.def.columns[h];
        if (t) o[h] = fromCell(r[i], t, h);
      });
      return o as T;
    });
    return this.rows;
  }

  /**
   * 書き込み用の見出し。列定義に増えた列がシートになければ右端に足す
   * （列を増やしたあと setup() を実行し直さなくても、書き込んだ値が消えないように）。
   */
  private header(): string[] {
    this.load();
    const header = this.head!;
    const missing = Object.keys(this.def.columns).filter((c) => !header.includes(c));
    if (missing.length) {
      const sh = this.sheet();
      const range = sh.getRange(1, header.length + 1, 1, missing.length);
      range.setValues([missing]).setFontWeight('bold');
      missing.forEach((c, i) => {
        if (this.def.columns[c] === 's' || this.def.columns[c] === 'a') {
          sh.getRange(1, header.length + 1 + i, sh.getMaxRows(), 1).setNumberFormat('@');
        }
      });
      header.push(...missing);
    }
    return header;
  }

  private toRow(row: T, header: string[]): (string | number | boolean)[] {
    const o = row as Record<string, unknown>;
    return header.map((h) => {
      const t = this.def.columns[h];
      return t ? toCell(o[h], t) : '';
    });
  }

  /** 書き込む範囲の文字列の列を「書式なしテキスト」にする（日付などに自動変換されないように） */
  private textFormats(header: string[], count: number): string[][] {
    const row = header.map((h) => {
      const t = this.def.columns[h];
      return t === 's' || t === 'a' ? '@' : 'General';
    });
    return Array.from({ length: count }, () => row);
  }

  all(): T[] {
    return this.load().slice();
  }

  find(pred: (row: T) => boolean): T | undefined {
    return this.load().find(pred);
  }

  insert(row: T): void {
    this.insertMany([row]);
  }

  insertMany(list: T[]): void {
    if (!list.length) return;
    const rows = this.load();
    const header = this.header();
    const sh = this.sheet();
    // 見出しの行 + 今ある行の次から書く（appendRow を何度も呼ぶより速い）
    sh.getRange(rows.length + 2, 1, list.length, header.length)
      .setNumberFormats(this.textFormats(header, list.length))
      .setValues(list.map((r) => this.toRow(r, header)));
    rows.push(...list);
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
      .setNumberFormats(this.textFormats(header, 1))
      .setValues([this.toRow(next, header)]);
    rows[i] = next;
    return true;
  }

  remove(pred: (row: T) => boolean): number {
    const rows = this.load();
    const sh = this.sheet();
    let n = 0;
    // 下の行から消すと行番号がずれない。続いている行はまとめて消す
    let i = rows.length - 1;
    while (i >= 0) {
      if (!pred(rows[i])) {
        i--;
        continue;
      }
      let start = i;
      while (start - 1 >= 0 && pred(rows[start - 1])) start--;
      const count = i - start + 1;
      sh.deleteRows(start + 2, count);
      rows.splice(start, count);
      n += count;
      i = start - 1;
    }
    return n;
  }
}

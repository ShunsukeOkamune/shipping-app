// あとから増やした表（autoCreate）は、シートがなくても読めて、最初に書くときに作られる
import { describe, expect, it } from 'vitest';
import { SheetTable } from '../src/gas/sheetTable';
import { SHEETS } from '../src/schema';

function fakeSpreadsheet() {
  const sheets = new Map<string, unknown[][]>();
  const sheet = (name: string) => {
    const data = sheets.get(name)!;
    return {
      setFrozenRows() {},
      getMaxRows: () => 1000,
      getDataRange: () => ({ getValues: () => (data.length ? data.map((r) => [...r]) : [['']]) }),
      getRange: (row: number, col: number) => {
        const range = {
          setNumberFormat: () => range,
          setNumberFormats: () => range,
          setFontWeight: () => range,
          setValues: (v: unknown[][]) => {
            v.forEach((r, i) => r.forEach((c, j) => ((data[row - 1 + i] ??= [])[col - 1 + j] = c)));
            return range;
          },
        };
        return range;
      },
    };
  };
  const ss = {
    getSheetByName: (n: string) => (sheets.has(n) ? sheet(n) : null),
    getSheets: () => Array.from(sheets.keys()),
    insertSheet: (n: string) => (sheets.set(n, []), sheet(n)),
  };
  return { sheets, ss: ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet };
}

describe('SheetTable', () => {
  it('autoCreate の表は、読むだけなら作らず、書くときに見出し付きで作る', () => {
    const { sheets, ss } = fakeSpreadsheet();
    const row = { id: 'item:ケラジ', kind: 'item', heard: 'けらじ', correct: '花良治', count: 1, updatedAt: 'x' };
    const t = new SheetTable<typeof row>(ss, SHEETS.voiceWords);
    expect(t.all()).toEqual([]);
    expect(sheets.size).toBe(0);
    t.insert(row);
    t.update(row.id, { count: 2 });
    expect(sheets.get('VoiceWords')).toEqual([
      ['id', 'kind', 'heard', 'correct', 'count', 'updatedAt'],
      ['item:ケラジ', 'item', 'けらじ', '花良治', 2, 'x'],
    ]);
    // 次のリクエストで読み直しても同じ
    expect(new SheetTable<typeof row>(ss, SHEETS.voiceWords).all()).toEqual([{ ...row, count: 2 }]);
  });
  it('ほかの表は、シートがなければエラーのまま', () => {
    expect(() => new SheetTable(fakeSpreadsheet().ss, SHEETS.tasks).all()).toThrow('setup()');
  });
});

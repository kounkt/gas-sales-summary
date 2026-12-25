const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');
const { plain } = load;

// スプレッドシートの代わり。使う機能だけを持つ
class Sheet {
  constructor(name, rows = []) { this.name = name; this.rows = rows; this.writes = 0; this.maxRows = 1000; this.maxColumns = 26; }
  getMaxRows() { return this.maxRows; }
  getMaxColumns() { return this.maxColumns; }
  insertRowsAfter(_, n) { this.maxRows += n; }
  insertColumnsAfter(_, n) { this.maxColumns += n; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getDataRange() { return { getValues: () => this.rows.map((r) => [...r]) }; }
  clear() { this.rows = []; this.writes += 1; }
  setFrozenRows() {}
  getRange(top, left, height = 1, width = 1) {
    // 本物と同じように、シートの外を指したら止まる
    assert.ok(top + height - 1 <= this.maxRows && left + width - 1 <= this.maxColumns, '範囲の外');
    const put = (y, x, v) => {
      while (this.rows.length < y) this.rows.push([]);
      this.rows[y - 1][x - 1] = v;
      this.writes += 1;
    };
    return {
      getValue: () => (this.rows[top - 1] || [])[left - 1] ?? '',
      setValue: (v) => put(top, left, v),
      setNumberFormat() {},
      setValues: (values) => {
        assert.equal(values.length, height);
        values.forEach((row, y) => { assert.equal(row.length, width); row.forEach((v, x) => put(top + y, left + x, v)); });
      }
    };
  }
}
function setup(sheets, locked = false) {
  const state = { released: 0 };
  const book = {
    getSheets: () => sheets, getSpreadsheetTimeZone: () => 'Asia/Tokyo', toast() {},
    getSheetByName: (n) => sheets.find((s) => s.name === n) || null,
    insertSheet: (n) => { const s = new Sheet(n); sheets.push(s); return s; }
  };
  const g = load({
    SpreadsheetApp: { getActiveSpreadsheet: () => book },
    LockService: { getDocumentLock: () => ({ tryLock: () => !locked, releaseLock: () => { state.released += 1; } }) },
    Utilities: { formatDate: (d, zone) => new Intl.DateTimeFormat('ja-JP', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d) }
  });
  return { g, book, state, get: (n) => book.getSheetByName(n) };
}

test('見本を作って集計すると、3枚のシートができ、元の表は変わらない', () => {
  const { g, get } = setup([]);
  g.createSample();
  const before = plain(get('見本_駅前店').rows);
  assert.equal(g.runSummary(), '見本の表です。17行を読み、12行を集計、5行を「要確認」に出しました。');
  assert.deepEqual(plain(get('集計').rows.at(-1)), ["'合計", 13400, 17800, 25700, 56900, 5]);
  assert.equal(get('要確認').rows.length, 3 + 5);
  assert.deepEqual(plain(get('見本_駅前店').rows), before);
});

test('2回続けて動かしても、同じ結果になる', () => {
  const { g, get } = setup([]);
  g.createSample();
  g.runSummary();
  const first = plain(get('集計').rows);
  g.runSummary();
  assert.deepEqual(plain(get('集計').rows), first);
});

test('人が作った「要確認」シートがあれば、1枚も書かずに止まる', () => {
  const mine = new Sheet('要確認', [['大事なメモ']]);
  const { g, get, state } = setup([mine]);
  g.createSample();
  assert.throws(() => g.runSummary(), /別の内容があります/);
  assert.deepEqual(mine.rows, [['大事なメモ']]);
  assert.equal(get('集計'), null);
  assert.equal(state.released, 1);
});

test('「=」で始まる商品名を、数式として書かない', () => {
  const { g, get } = setup([new Sheet('売上_店', [['日付', '商品名', '金額'], ['2026/12/1', '=1+1', '500']])]);
  g.runSummary();
  assert.equal(get('商品別').rows[3][0], "'=1+1");
});

test('日付のセルは、表の時間帯で読む（月末の夜でも月がずれない）', () => {
  const cell = new Date('2026-11-30T15:00:00Z'); // 日本では 12月1日 0時
  const { g, get } = setup([new Sheet('売上_店', [['日付', '金額'], [cell, 500]])]);
  g.runSummary();
  assert.deepEqual(plain(get('集計').rows[2]), ["'店", "'2026-12", "'合計", "'要確認"]);
});

test('対象のシートがない時と、ほかの集計が動いている時は、理由を出して止まる', () => {
  assert.throws(() => setup([]).g.runSummary(), /始まるシートがありません/);
  assert.throws(() => setup([], true).g.runSummary(), /ほかの集計が動いています/);
});

const sales = (...rows) => [['日付', '商品名', '金額'], ...rows];

test('自分の表がある時は、見本の数字を混ぜない', () => {
  const { g, get } = setup([new Sheet('売上_本店', sales(['2026/12/1', '豆', '1000']))]);
  g.createSample();
  assert.equal(g.runSummary(), '1行を読み、1行を集計、0行を「要確認」に出しました。');
  assert.deepEqual(plain(get('集計').rows.at(-1)), ["'合計", 1000, 1000, 0]);
});

test('複製したシートは、二重に数えずに止まる', () => {
  const blank = sales(['', '', '']);
  assert.match(setup([new Sheet('売上_A', blank), new Sheet('売上_B', blank)]).g.runSummary(), /^0行/);
  const rows = sales(['2026/12/1', '豆', '1000']);
  const changed = sales(['2026/12/1', '豆', '1000'], ['2026/12/2', '豆', '10']);
  for (const [name, values] of [['売上_A のコピー', changed], ['売上_B', rows]]) {
    const { g, get } = setup([new Sheet('売上_A', rows), new Sheet(name, values)]);
    assert.throws(() => g.runSummary(), /複製のようです|中身が同じです/);
    assert.equal(get('集計'), null);
  }
});

test('要確認が1000行、月が26を超えても、最後まで書ける', () => {
  const many = Array.from({ length: 1500 }, () => ['きのう', '豆', '100']);
  const months = Array.from({ length: 36 }, (_, i) => [`${2024 + Math.floor(i / 12)}/${(i % 12) + 1}/1`, '豆', '100']);
  const { g, get } = setup([new Sheet('売上_店', sales(...many, ...months))]);
  g.runSummary();
  assert.equal(get('要確認').rows.length, 3 + 1500);
  assert.equal(get('集計').rows[2].length, 1 + 36 + 2);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load');
const { plain } = load;
const g = load();

const table = (...rows) => [['日付', '伝票番号', '商品名', '金額'], ...rows];
const one = (rows, name = '店') => plain(g.summarize([{ name, values: rows }]));

test('日付：西暦・和暦・全角を同じ日として読む', () => {
  for (const text of ['2026/12/1', '2026-12-01', '2026年12月1日', '令和8年12月1日', 'R8.12.1', '２０２６／１２／０１']) {
    assert.deepEqual(plain(g.parseDate(text)), { year: 2026, month: 12, day: 1 }, text);
  }
  assert.equal(g.parseDate('令和元年5月1日').year, 2019);
});

test('日付：年がない・暦に無い・読めない物は、当て推量で埋めない', () => {
  assert.equal(g.parseDate('12/20').error, '日付に年がない');
  assert.equal(g.parseDate('2026/11/31').error, '暦に無い日付');
  assert.equal(g.parseDate('2026/2/29').error, '暦に無い日付');
  assert.equal(g.parseDate('2028/2/29').error, undefined);
  assert.equal(g.parseDate('先週').error, '日付が読めない');
  assert.equal(g.parseDate('').error, '日付が空');
});

test('金額：円記号・カンマ・全角・返品の書き方を読む', () => {
  const cases = { '¥12,800': 12800, '12800円': 12800, '４，８００円': 4800, '▲2,500': -2500, '△300': -300,
    '-1,200': -1200, '−1,200': -1200, '¥-1,200': -1200, '(1,200)': -1200, '0': 0 };
  for (const [text, yen] of Object.entries(cases)) assert.equal(g.parseAmount(text).yen, yen, text);
  assert.equal(g.parseAmount(1200).yen, 1200);
});

test('金額：読めない物は 0 円にせず、理由を返す', () => {
  for (const text of ['未定', '12.5', '1,20', '3千円', '--100', '-(100)', '1200円くらい']) {
    assert.equal(g.parseAmount(text).error, '金額が読めない', text);
  }
  assert.equal(g.parseAmount('').error, '金額が空');
});

test('列の順番と見出しの名前が違っても集計できる', () => {
  const r = one([['売上金額', '商品', '売上日'], ['500', '豆', '2026/12/1']]);
  assert.equal(r.total, 500);
});

test('見出しに金額の列がない表は、全部の行を要確認に出す', () => {
  const r = one([['日付', '商品名'], ['2026/12/1', '豆'], ['2026/12/2', '豆']]);
  assert.equal(r.counts.issues, 2);
  assert.match(r.issues[0].reason, /金額の列がない/);
});

test('同じ伝票でも、商品が違えば両方数える。全部同じ行だけを止める', () => {
  const r = one(table(
    ['2026/12/1', 'A1', '豆', '500'], ['2026/12/1', 'A1', '箱', '500'], ['2026/12/1', 'A1', '豆', '500']));
  assert.equal(r.total, 1000);
  assert.deepEqual(r.issues.map((i) => [i.row, i.reason]), [[4, '2行目と同じ内容']]);
});

test('伝票番号がない同じ内容の行は、別の売上として数える', () => {
  assert.equal(one(table(['2026/12/1', '', '豆', '500'], ['2026/12/1', '', '豆', '500'])).total, 1000);
});

test('伝票番号が同じでも、別の店なら止めない', () => {
  const rows = table(['2026/12/1', '1', '豆', '500']);
  const r = plain(g.summarize([{ name: 'A', values: rows }, { name: 'B', values: rows }]));
  assert.equal(r.total, 1000);
});

test('合計の行は足さない。空の行は数えない', () => {
  const r = one(table(['2026/12/1', 'A1', '豆', '500'], ['', '', '', ''], ['', '', '合計', '500']));
  assert.equal(r.total, 500);
  assert.deepEqual(r.counts, { rows: 2, counted: 1, issues: 1, blank: 1 });
});

test('商品名が特別な言葉でも壊れない', () => {
  const r = one(table(['2026/12/1', 'A1', 'constructor', '500'], ['2026/12/1', 'A2', '__proto__', '300']));
  assert.deepEqual(r.items, [{ name: 'constructor', yen: 500 }, { name: '__proto__', yen: 300 }]);
});

test('空の表と見出しだけの表で止まらない', () => {
  assert.equal(one([]).total, 0);
  assert.equal(one(table()).counts.rows, 0);
});

test('まとめの行は、空白や飾りがあっても足さない。似た名前の商品は数える', () => {
  for (const label of ['合　計', '合 計', '小 計', '合計:', '【合計】', '合計（税込）', '合計金額', '日計', '月計', '10月計', '総合計', '累計', 'TOTAL', '計',
    '10月分計', '10月度計', '店舗計', '駅前店計', '週計', '10/31計', '部門計', '税込計', '計（税込）', 'Total（税込）', '総額', '月合算', '数量計', '個数計']) {
    const r = one(table(['2026/10/1', '', '豆', '1000'], ['2026/10/31', '', label, '1000']));
    assert.deepEqual([r.total, r.counts.issues], [1000, 1], label);
  }
  for (const item of ['腕時計', '体重計', '温度計', '血圧計', '5年計画ノート', '計量カップ']) {
    assert.equal(one(table(['2026/10/1', '', item, '1000'])).total, 1000, item);
  }
});

test('丸数字や、空白で分かれた数字を、つないで別の金額にしない', () => {
  for (const text of ['1200①', '1200²', '1200 300', '3 4', '1, 200']) {
    assert.equal(g.parseAmount(text).error, '金額が読めない', text);
  }
  assert.equal(g.parseAmount('¥ 1,200 円').yen, 1200);
  assert.equal(g.parseDate('2026/1²/1').error, '日付が読めない');
  assert.equal(g.parseDate('令和0年5月1日').error, '暦に無い日付');
  assert.equal(g.parseDate('令和元年4月30日').error, '暦に無い日付');
});

test('日付や金額の列が2つある時は、選ばずに要確認へ出す', () => {
  const r = one([['日付', '金額', '税込金額'], ['2026/12/1', '1000', '1100']]);
  assert.deepEqual([r.total, r.issues[0].reason], [0, '金額の列が2つある（金額・税込金額）']);
  assert.equal(one([['日付', '売上日', '金額'], ['2026/11/5', '2026/10/31', '500']]).counts.issues, 1);
});

test('伝票・日付・商品・金額が同じでほかの欄が違う行は、違いを伝えて要確認へ出す', () => {
  const r = one([['No', '日付', '伝票番号', '商品名', '金額'],
    ['1', '2026/12/1', 'A1', 'シャツ', '500'], ['2', '2026/12/1', 'A1', 'シャツ', '500']]);
  assert.equal(r.total, 500);
  assert.equal(r.issues[0].reason, '2行目と伝票・日付・商品・金額が同じ（ほかの欄か書き方は違う）');
});

test('まとめの行と分かる言葉がなくても、上の行の合計と同じ金額なら足さない', () => {
  const r = one(table(['2026/10/1', '', '豆', '1000'], ['2026/10/2', '', '箱', '500'], ['2026/10/31', '', '10月ぶん', '1500'],
    ['2026/11/1', '', '豆', '300'], ['2026/11/2', '', '箱', '400'], ['2026/11/30', '', '11月ぶん', '700'], ['2026/11/30', '', '全部', '2200']));
  assert.deepEqual([r.total, r.issues.map((i) => i.row)], [2200, [4, 7, 8]]);
});

test('金額に似た列がほかにもある時と、税込と税抜の表が混ざる時は、足さない', () => {
  for (const other of ['金額（税込）', '税抜金額', '返金額']) {
    assert.equal(one([['日付', '金額', other], ['2026/12/1', '1000', '1100']]).counts.issues, 1, other);
  }
  const shop = (name, header) => ({ name, values: [['日付', header], ['2026/12/1', '1000']] });
  const mixed = plain(g.summarize([shop('A', '税込金額'), shop('B', '金額（税抜）')]));
  assert.deepEqual([mixed.total, mixed.counts.issues], [0, 2]);
  assert.equal(g.summarize([shop('A', '税込金額'), shop('B', '金額（税込）')]).total, 2000);
});

test('「番号」だけの列は、伝票番号とみなさない', () => {
  const row = ['2026/12/1', '会員7', '500'];
  assert.equal(one([['日付', '番号', '金額'], row, row]).total, 1000);
});

test('見本の3店：手で計算した答えと一致する', () => {
  const r = plain(g.summarize(g.SAMPLE_SHEETS));
  assert.deepEqual(plain(g.toSummaryTable(g.summarize(g.SAMPLE_SHEETS))), [
    ['店', '2026-10', '2026-11', '2026-12', '合計', '要確認'],
    ['駅前店', 5000, 8900, 5400, 19300, 2],
    ['公園店', 3600, 7100, 12800, 23500, 1],
    ['通販', 4800, 1800, 7500, 14100, 2],
    ['合計', 13400, 17800, 25700, 56900, 5]
  ]);
  assert.deepEqual(r.items, [
    { name: '焼き菓子の箱', yen: 36800 }, { name: 'コーヒー豆', yen: 12600 }, { name: 'マグカップ', yen: 7500 }]);
  assert.deepEqual(r.issues.map((i) => [i.shop, i.row, i.reason]), [
    ['駅前店', 5, '4行目と同じ内容'], ['駅前店', 8, '合計の行（足すと二重になる）'],
    ['公園店', 5, '暦に無い日付'], ['通販', 4, '金額が読めない'], ['通販', 6, '日付に年がない']]);
});

test('どんな行を混ぜても、読んだ行＝集計した行＋要確認の行。表の合計も一致する', () => {
  const dates = ['2026/10/1', '令和8年11月2日', '12/3', '', '2026/13/1', 'きのう'];
  const amounts = ['100', '¥2,000', '▲300', '', '未定', '１，０００円'];
  const items = ['豆', '箱', '', '合計', 'toString'];
  let seed = 7;
  const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
  for (let round = 0; round < 200; round += 1) {
    const sheets = ['A', 'B'].map((name) => ({ name,
      values: table(...Array.from({ length: 12 }, () => [pick(dates), pick(['', '1', '2']), pick(items), pick(amounts)])) }));
    const r = g.summarize(sheets);
    assert.equal(r.counts.rows, r.counts.counted + r.counts.issues);
    assert.equal(r.counts.rows + r.counts.blank, 24);
    assert.equal(r.issues.length, r.counts.issues);
    const t = g.toSummaryTable(r);
    const foot = t[t.length - 1];
    assert.equal(foot.slice(1, -2).reduce((a, b) => a + b, 0), r.total);
    assert.equal(r.items.reduce((a, i) => a + i.yen, 0), r.total);
  }
});

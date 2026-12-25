/** シートの読み書き。元の「売上_」シートには書き込まない。 */

var SOURCE_PREFIX = '売上_';
var SAMPLE_PREFIX = '見本_';
var OUTPUT = { summary: '集計', items: '商品別', issues: '要確認' };
var MARK = '自動集計（このシートは毎回書き直されます）';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('売上の集計')
    .addItem('集計する', 'runSummary')
    .addItem('見本の表を作る', 'createSample')
    .addToUi();
}

function runSummary() {
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) throw new Error('ほかの集計が動いています。少し待ってからやり直してください。');
  try {
    var book = SpreadsheetApp.getActiveSpreadsheet();
    var sheets = readSources(book, SOURCE_PREFIX);
    // 見本の表は、自分の表が1枚もない時だけ使う（架空の数字を混ぜない）
    var isSample = !sheets.length;
    if (isSample) sheets = readSources(book, SAMPLE_PREFIX);
    if (!sheets.length) throw new Error('名前が「' + SOURCE_PREFIX + '」で始まるシートがありません。');

    checkCopies(sheets);

    var result = summarize(sheets);
    var outputs = {};
    // 3枚とも書いてよいかを先に確かめ、途中まで書いて止まる事を防ぐ
    Object.keys(OUTPUT).forEach(function (key) { outputs[key] = checkOutput(book, OUTPUT[key]); });

    var message = (isSample ? '見本の表です。' : '') + result.counts.rows + '行を読み、' +
      result.counts.counted + '行を集計、' + result.counts.issues + '行を「' + OUTPUT.issues + '」に出しました。';
    writeOutput(book, OUTPUT.summary, outputs.summary, message, toSummaryTable(result));
    writeOutput(book, OUTPUT.items, outputs.items, message,
      [['商品', '合計']].concat(result.items.map(function (i) { return [i.name, i.yen]; })));
    writeOutput(book, OUTPUT.issues, outputs.issues, message,
      [['店', '行', '理由', '元の内容']].concat(result.issues.map(function (i) { return [i.shop, i.row, i.reason, i.raw]; })));
    book.toast(message);
    return message;
  } finally {
    lock.releaseLock();
  }
}

function readSources(book, prefix) {
  var zone = book.getSpreadsheetTimeZone();
  return book.getSheets().filter(function (sheet) {
    return sheet.getName().indexOf(prefix) === 0;
  }).map(function (sheet) {
    var values = sheet.getDataRange().getValues().map(function (row) {
      return row.map(function (cell) {
        // 日付のセルは、表の時間帯で文字にする（時差で前の日にずれるのを防ぐ）
        return Object.prototype.toString.call(cell) === '[object Date]'
          ? Utilities.formatDate(cell, zone, 'yyyy/MM/dd') : cell;
      });
    });
    return { name: sheet.getName().slice(prefix.length), values: values };
  });
}

/** 複製したシートを、別の店として二重に数えない */
function checkCopies(sheets) {
  var seen = Object.create(null);
  sheets.forEach(function (sheet) {
    if (/のコピー|copy/i.test(sheet.name)) {
      throw new Error('「' + sheet.name + '」は複製のようです。二重に数えないよう、名前を変えるか消してから実行してください。');
    }
    var hasRows = sheet.values.slice(1).some(function (row) {
      return row.some(function (cell) { return normalizeText(cell) !== ''; });
    });
    if (!hasRows) return;
    var key = JSON.stringify(sheet.values);
    if (seen[key]) throw new Error('「' + seen[key] + '」と「' + sheet.name + '」の中身が同じです。どちらかの名前を変えてください。');
    seen[key] = sheet.name;
  });
}

/** 同じ名前のシートを人が使っていたら、上書きせずに止まる */
function checkOutput(book, name) {
  var sheet = book.getSheetByName(name);
  if (sheet && sheet.getLastRow() > 0 && sheet.getRange(1, 1).getValue() !== MARK) {
    throw new Error('「' + name + '」シートに別の内容があります。名前を変えてから、もう一度実行してください。');
  }
  return sheet;
}

/** 1行目に目印、2行目に件数、3行目から表 */
function writeOutput(book, name, existing, message, table) {
  var sheet = existing || book.insertSheet(name);
  var rows = table.length + 2;
  var columns = table[0].length;
  // 新しいシートは1000行・26列まで。足りない分を先に足す
  if (sheet.getMaxRows() < rows) sheet.insertRowsAfter(sheet.getMaxRows(), rows - sheet.getMaxRows());
  if (sheet.getMaxColumns() < columns) sheet.insertColumnsAfter(sheet.getMaxColumns(), columns - sheet.getMaxColumns());
  sheet.clear();
  sheet.getRange(1, 1).setValue(MARK);
  sheet.getRange(2, 1).setValue(message);
  sheet.getRange(3, 1, table.length, columns).setValues(table.map(function (row) {
    return row.map(asPlainCell);
  }));
  sheet.setFrozenRows(3);
}

/** 「=」などで始まる文字が、数式として動かないようにする */
function asPlainCell(value) {
  return typeof value === 'string' && value !== '' ? "'" + value : value;
}

function createSample() {
  var book = SpreadsheetApp.getActiveSpreadsheet();
  SAMPLE_SHEETS.forEach(function (sample) {
    var name = SAMPLE_PREFIX + sample.name;
    if (book.getSheetByName(name)) throw new Error('「' + name + '」はすでにあります。');
  });
  SAMPLE_SHEETS.forEach(function (sample) {
    var sheet = book.insertSheet(SAMPLE_PREFIX + sample.name);
    var range = sheet.getRange(1, 1, sample.values.length, sample.values[0].length);
    range.setNumberFormat('@');
    range.setValues(sample.values);
  });
}

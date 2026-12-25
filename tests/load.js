// .gs を Apps Script と同じように、1つの場所にまとめて読み込む
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

module.exports = function load(globals = {}) {
  const context = vm.createContext({ ...globals });
  for (const file of ['Core.gs', 'Sample.gs', 'Main.gs']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../src', file), 'utf8'), context, { filename: file });
  }
  return context;
};
// 別の場所で作られた値を、比べられる形にそろえる
module.exports.plain = (v) => JSON.parse(JSON.stringify(v));

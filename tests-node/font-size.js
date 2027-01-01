// npm run test:unit
// The shortcuts for the font size in windows without an editor (src/font_size.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { commandOf } = require('../src/font_size');

const press = (keyCode, ...modifiers) => ({
  keyCode, ...Object.fromEntries(modifiers.map((x) => [`${x}Key`, true])),
});
const DEFAULTS = { ZMI: ['Ctrl+=', 'Ctrl+Shift+='], ZMO: ['Ctrl+-'], ZMR: ['Ctrl+0'] };

test('the default shortcuts stand for their commands', () => {
  assert.equal(commandOf(press(187, 'ctrl'), DEFAULTS), 'ZMI');
  assert.equal(commandOf(press(187, 'ctrl', 'shift'), DEFAULTS), 'ZMI');
  assert.equal(commandOf(press(189, 'ctrl'), DEFAULTS), 'ZMO');
  assert.equal(commandOf(press(48, 'ctrl'), DEFAULTS), 'ZMR');
});

test('other keys and other modifiers stand for nothing', () => {
  [press(187), press(187, 'ctrl', 'alt'), press(187, 'meta'), press(189, 'ctrl', 'shift'), press(17, 'ctrl'), press(67, 'ctrl')]
    .forEach((x) => assert.equal(commandOf(x, DEFAULTS), undefined));
});

test('the shortcuts of the Protocol Log and Status Output stand for their commands too', () => {
  assert.equal(commandOf(press(123, 'ctrl'), { LOG: ['Ctrl+F12'] }), 'LOG');
  assert.equal(commandOf(press(75, 'ctrl'), { SSW: ['Ctrl+K'] }), 'SSW');
});

test('a command without a shortcut has no key', () => {
  assert.equal(commandOf(press(187, 'ctrl'), { ZMI: [], ZMO: ['Ctrl+-'] }), undefined);
});

test('a shortcut can have any name of a modifier, in any order', () => {
  assert.equal(commandOf(press(187, 'meta'), { ZMI: ['Cmd+='] }), 'ZMI');
  assert.equal(commandOf(press(187, 'meta'), { ZMI: ['Win+='] }), 'ZMI');
  assert.equal(commandOf(press(38, 'alt', 'shift'), { ZMI: ['Shift+Option+Up'] }), 'ZMI');
  assert.equal(commandOf(press(38, 'alt', 'shift'), { ZMI: ['Alt+Shift+Up'] }), 'ZMI');
});

test('keys with a sign, a number and a name are known', () => {
  const known = {
    'Ctrl+NumPad_Add': 107, 'Ctrl+NumPad5': 101, 'Ctrl+F11': 122, 'Ctrl+,': 188, 'Ctrl+\\': 220, 'Ctrl+Q': 81, 'Ctrl+PageUp': 33,
  };
  Object.entries(known).forEach(([stroke, code]) => {
    assert.equal(commandOf(press(code, 'ctrl'), { ZMO: [stroke] }), 'ZMO', stroke);
  });
});

test('the names of keys are those of Preferences > Shortcuts', () => {
  const labels = fs.readFileSync(path.join(__dirname, '../src/km.js'), 'utf8');
  const all = [...labels.slice(labels.indexOf("Unknown: 'unknown'")).matchAll(/^ {4}\w+: '((?:\\.|[^'])+)',$/gm)]
    .map(([, x]) => x.replace(/\\(.)/g, '$1'));
  const codes = Array.from({ length: 223 }, (_, i) => i);
  const known = all.filter((name) => codes.some((x) => commandOf(press(x, 'ctrl'), { ZMI: [`Ctrl+${name}`] })));
  const unknown = all.filter((x) => !known.includes(x));
  assert.ok(known.length > 80, `${known.length} names are known`);
  assert.deepEqual(unknown.filter((x) => /^.$|^F\d|^NumPad\d|Arrow|^(Up|Down|Left|Right|Home|End)$/.test(x)), []);
});

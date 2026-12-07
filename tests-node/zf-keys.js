const assert = require('node:assert/strict');
const test = require('node:test');
// The UI suite's devDependency, whose key code points the map must match.
// eslint-disable-next-line import/no-extraneous-dependencies
const { Key } = require('webdriverio');
const { zfKeySequence } = require('../test/_zf');

test('a modifier is held until the end and a character under it is pressed', () => {
  assert.deepEqual(zfKeySequence([Key.Command, 'q']), [{ down: 'Meta' }, { press: 'q' }, { up: 'Meta' }]);
});

test('characters are typed and a special key is pressed', () => {
  assert.deepEqual(zfKeySequence(['ab', Key.Enter]), [{ type: 'a' }, { type: 'b' }, { press: 'Enter' }]);
});

test('modifiers are released in reverse order', () => {
  assert.deepEqual(zfKeySequence([Key.Control, Key.Alt, Key.Enter]), [
    { down: 'Control' }, { down: 'Alt' }, { press: 'Enter' }, { up: 'Alt' }, { up: 'Control' },
  ]);
});

test('every listed WebDriver key has a Playwright name', () => {
  // WebdriverIO and Playwright share these names.
  const names = [
    'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown',
    'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'F1', 'F2', 'F12',
  ];
  names.forEach((name) => {
    assert.deepEqual(zfKeySequence([Key[name]]), [{ press: name }]);
  });
  assert.deepEqual(zfKeySequence([Key.Shift, 'p']), [{ down: 'Shift' }, { press: 'p' }, { up: 'Shift' }]);
});

test('an unlisted private-use character throws', () => {
  assert.throws(() => zfKeySequence(['\uE0FF']), /Unsupported WebDriver key U\+E0FF/);
  assert.throws(() => zfKeySequence(['\uE006']), /Unsupported WebDriver key U\+E006/);
});

test('APL characters and digits are typed', () => {
  assert.deepEqual(zfKeySequence(['⍳6']), [{ type: '⍳' }, { type: '6' }]);
});

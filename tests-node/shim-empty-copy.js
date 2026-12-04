// npm run test:unit
// The shim's copy and cut guard (tauri/shim.js): a copy of an empty selection
// is cancelled so that it leaves the clipboard alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function guard({ activeElement = null, selection = { isCollapsed: true } } = {}) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'tauri', 'shim.js'), 'utf8');
  const listeners = {};
  const window = { addEventListener: (type, f) => { listeners[type] = f; } };
  const document = { activeElement, getSelection: () => selection };
  const start = text.indexOf('  const nothingSelected =');
  const end = text.indexOf("  ['error', 'warn'].forEach");
  assert.ok(start > 0 && end > start, 'the guard is where the test expects it');
  vm.runInContext(text.slice(start, end), vm.createContext({ window, document }));
  return (type, defaultPrevented = false) => {
    const event = {
      defaultPrevented, prevented: false, preventDefault() { this.prevented = true; },
    };
    listeners[type](event);
    return event.prevented;
  };
}

const field = (start, end) => ({ selectionStart: start, selectionEnd: end });

test('copy and cut of a collapsed selection in a text field are cancelled', () => {
  const fire = guard({ activeElement: field(4, 4) });
  assert.equal(fire('copy'), true);
  assert.equal(fire('cut'), true);
});

test('copy of selected text in a text field goes ahead', () => {
  const fire = guard({ activeElement: field(0, 11) });
  assert.equal(fire('copy'), false);
  assert.equal(fire('cut'), false);
});

test('a copy that a handler has already taken over is left to it', () => {
  const fire = guard({ activeElement: field(4, 4) });
  assert.equal(fire('copy', true), false);
});

test('outside text fields the document selection decides', () => {
  assert.equal(guard({ activeElement: {}, selection: { isCollapsed: true } })('copy'), true);
  assert.equal(guard({ activeElement: {}, selection: { isCollapsed: false } })('copy'), false);
  assert.equal(guard({ activeElement: field(null, null), selection: { isCollapsed: false } })('copy'), false);
  assert.equal(guard({ activeElement: null, selection: null })('copy'), true);
});

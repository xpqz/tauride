const test = require('ava');
const { TauriApplication, resolveDyalog, readClipboard } = require('./_tauri');

exports.resolveDyalog = resolveDyalog;
exports.readClipboard = readClipboard;
async function nativeInput(client, command, args) {
  try {
    return await client.execute(
      (name, options) => window.__TAURI_INTERNALS__.invoke(name, options),
      command,
      args,
    );
  } catch (error) { throw new Error(error.message); }
}
exports.keys = async (client, ...keys) => nativeInput(client, 'ui_test_keys', { keys });
exports.typeText = async (client, text) => exports.keys(client, text);
// Commit one edit rather than saving WebDriver's intermediate empty value.
exports.setFieldValue = async (client, element, value) => client.execute((field, text) => {
  if (!field || !field.isConnected || field.disabled || field.readOnly) throw new Error('Field is not editable');
  const prototype = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  if (field.value !== text) throw new Error('Field did not retain the requested value');
}, element, value);

const center = (client, element) => client.execute((target) => {
  const rect = target.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}, element);
// A point is `{ x, y }` in CSS pixels (or in outer-frame points with frame 'outer');
// anything else is an element, targeted at its centre.
const pointOf = async (client, target) => ((target && typeof target.x === 'number' && typeof target.y === 'number')
  ? { x: target.x, y: target.y } : center(client, target));

exports.moveTo = async (client, target) => {
  await nativeInput(client, 'ui_test_move_to', await pointOf(client, target));
};

// Moves the pointer off the language bar, where the last test may have left it. Its tooltip
// covers the pane headers and stays open while the pointer is on it; a long one reaches to 30px
// above the window's bottom, so the pointer goes below that.
exports.parkPointer = async (client) => {
  const height = await client.execute(() => window.innerHeight);
  await exports.moveTo(client, { x: 10, y: height - 10 });
  await client.waitUntil(() => client.execute(() => I.lb_tip.hidden), {
    timeout: 5000, timeoutMsg: 'the language bar tooltip did not close',
  });
};

exports.clickAt = (client, x, y, frame = 'webview') => nativeInput(client, 'ui_test_click', { x, y, frame });
exports.click = async (client, target) => {
  const { x, y } = await pointOf(client, target);
  await exports.clickAt(client, x, y);
};

exports.drag = async (client, from, to, { steps = 20, frame = 'webview', failAfterPress = false } = {}) => {
  const start = await pointOf(client, from);
  const end = await pointOf(client, to);
  await nativeInput(client, 'ui_test_drag', {
    from: [start.x, start.y], to: [end.x, end.y], steps, frame, failAfterPress,
  });
};

// Window geometry in logical points: `{ outer: {x, y, width, height}, inset: {left, top}, scale }`.
exports.frame = (client) => nativeInput(client, 'ui_test_frame', {});

exports.inWin = function inWin(id, s) {
  const w = D.ide.wins[id];
  s.replace(/<(.+?)>|(.)/g, (_, x, y) => {
    y ? w.insert(y) : D.commands[x] && D.commands[x](w.me);
  });
};

exports.sessionLastLines = function sessionLastLines(n) {
  return D.ide.wins[0].me.getModel().getLinesContent().slice(-n);
};

class TFW {
  // options, or a function of the test that returns them.
  // eslint-disable-next-line class-methods-use-this -- the instance is a namespace for the hooks
  init(options = {}) {
    test.beforeEach(async (t) => {
      t.context.app = new TauriApplication(typeof options === 'function' ? options(t) : options);
      await t.context.app.start();
      t.context.userData = t.context.app.userData;
    });
    test.afterEach.always(async (t) => {
      if (t.context.app) await t.context.app.stop();
    });
  }
}
exports.tfw = new TFW();

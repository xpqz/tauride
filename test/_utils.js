const test = require('ava');
const { TauriApplication, resolveDyalog, readClipboard } = require('./_tauri');
const { zfKeys } = require('./_zf');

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
// Under the zero-footprint target, input goes through Playwright's page keyboard
// and mouse in page CSS pixels. Native frame coordinates have no page meaning.
const zfOnly = (what) => { throw new Error(`zero-footprint Ride has no native window: ${what}`); };
exports.keys = async (client, ...keys) => (client.zf ? zfKeys(client.page, keys)
  : nativeInput(client, 'ui_test_keys', { keys }));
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
  if (client.zf) {
    const { x, y } = await pointOf(client, target);
    await client.page.mouse.move(x, y);
    return;
  }
  await nativeInput(client, 'ui_test_move_to', await pointOf(client, target));
};

// Moves the pointer to an element, and again if the page does not have the element under the
// pointer. A move to the same place is no move, so each try starts elsewhere.
exports.pointAt = async (client, selector) => {
  await client.waitUntil(async () => {
    await exports.moveTo(client, await client.$(selector));
    const isThere = () => client.execute(
      (s) => !!document.querySelector(s)?.matches(':hover'),
      selector,
    );
    if (await client.waitUntil(isThere, { timeout: 1000 }).catch(() => false)) return true;
    await exports.moveTo(client, { x: 10, y: await client.execute(() => window.innerHeight) - 10 });
    return false;
  }, { timeout: 10000, timeoutMsg: `the pointer did not get to ${selector}` });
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

exports.clickAt = (client, x, y, frame = 'webview') => {
  if (client.zf) {
    if (frame !== 'webview') zfOnly(`a click in the ${frame} frame`);
    return client.page.mouse.click(x, y);
  }
  return nativeInput(client, 'ui_test_click', { x, y, frame });
};
exports.click = async (client, target) => {
  const { x, y } = await pointOf(client, target);
  await exports.clickAt(client, x, y);
};

exports.doubleClick = async (client, target) => {
  const { x, y } = await pointOf(client, target);
  if (client.zf) await client.page.mouse.dblclick(x, y);
  else await nativeInput(client, 'ui_test_click', { x, y, count: 2 });
};

exports.drag = async (client, from, to, { steps = 20, frame = 'webview', failAfterPress = false } = {}) => {
  const start = await pointOf(client, from);
  const end = await pointOf(client, to);
  if (client.zf) {
    if (frame !== 'webview') zfOnly(`a drag in the ${frame} frame`);
    if (failAfterPress) zfOnly('a drag that fails after the press');
    const { mouse } = client.page;
    await mouse.move(start.x, start.y);
    await mouse.down();
    try { await mouse.move(end.x, end.y, { steps }); } finally { await mouse.up(); }
    return;
  }
  await nativeInput(client, 'ui_test_drag', {
    from: [start.x, start.y], to: [end.x, end.y], steps, frame, failAfterPress,
  });
};

// Window geometry in logical points: `{ outer: {x, y, width, height}, inset: {left, top}, scale }`.
exports.frame = (client) => (client.zf ? zfOnly('window geometry')
  : nativeInput(client, 'ui_test_frame', {}));

// Sets the size of the page in the current window, and waits until its panes fill the room for
// them. The size does not include the frame of the window, which differs between platforms.
exports.setPageSize = async (client, width, height) => {
  if (client.zf) await client.page.setViewportSize({ width, height });
  else {
    await client.execute(async (w, h) => {
      const T = window.__TAURI__;
      const win = T.window.getCurrentWindow();
      const inner = (await win.innerSize()).toLogical(await win.scaleFactor());
      // On macOS the size that Tauri sets includes the title bar.
      const bar = D.mac ? Math.round(inner.height - window.innerHeight) : 0;
      await win.setSize(new T.dpi.LogicalSize(w, h + bar));
    }, width, height);
  }
  const sizes = () => client.execute(() => ({
    page: [window.innerWidth, window.innerHeight],
    panes: [D.ide.gl.width, D.ide.gl.height],
    room: [I.ide.clientWidth, I.ide.clientHeight],
  }));
  const near = (a, b, most) => a.every((x, i) => Math.abs(x - b[i]) <= most);
  let now;
  await client.waitUntil(async () => {
    now = await sizes();
    // At a fractional scale a window can miss the size asked for by up to 2 px.
    return near(now.page, [width, height], 2) && near(now.panes, now.room, 1);
  }, { timeout: 10000, interval: 50, timeoutMsg: 'timeout' }).catch(() => {
    throw new Error(`the page did not become ${width} x ${height}: ${JSON.stringify(now)}`);
  });
};

exports.inWin = function inWin(id, s) {
  const w = D.ide.wins[id];
  s.replace(/<(.+?)>|(.)/g, (_, x, y) => {
    y ? w.insert(y) : D.commands[x] && D.commands[x](w.me);
  });
};
// Opens Preferences on a tab, or on the one shown last, and waits for its page.
exports.openPreferences = async (client, tab) => {
  await client.execute((x) => { D.prf_ui(x); }, tab);
  await client.waitUntil(() => client.execute((x) => {
    const page = document.getElementById(x) || document.querySelector('#prf .lm_item_container:not([style*="display: none"]) > .lm_content > div');
    return !!page && page.offsetHeight > 0 && document.getElementById('prf').contains(page);
  }, tab), { timeout: 10000, timeoutMsg: `Preferences did not open${tab ? ` on ${tab}` : ''}` });
};

exports.sessionLastLines = function sessionLastLines(n) {
  return D.ide.wins[0].me.getModel().getLinesContent().slice(-n);
};

// Ride runs an empty line at the start, as the interpreter does not report its status before. Until
// that line is answered, a line that a test sends waits, and the Session says that it is ready.
const statusKnown = (client) => client.waitUntil(() => client.execute(() => {
  const { ide } = D;
  if (!ide || !ide.promptReceived || !D.remoteIdentification) return false;
  const asks = ide.hasSubscribe && D.silexCore.supports(D.remoteIdentification)
    && (D.prf.sbar() || /\{TID\}/i.test(D.prf.title()));
  return (ide.statusKnown || !asks) && !ide.silex.running() && ide.quiescent();
}), { timeout: 10000, interval: 20, timeoutMsg: 'the first line of Ride was not answered' });

class TFW {
  // options, or a function of the test that returns them.
  // eslint-disable-next-line class-methods-use-this -- the instance is a namespace for the hooks
  init(options = {}) {
    test.beforeEach(async (t) => {
      const given = typeof options === 'function' ? options(t) : options;
      t.context.app = new TauriApplication(given);
      t.context.app.testTitle = t.title.replace(/^beforeEach hook for /, '');
      await t.context.app.start();
      if (given.src === 'se' && given.interpreter) await statusKnown(t.context.app.client);
      t.context.userData = t.context.app.userData;
    });
    test.afterEach.always(async (t) => {
      if (t.context.app) await t.context.app.stop();
    });
  }
}
exports.tfw = new TFW();

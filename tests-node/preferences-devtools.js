const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function preferences(desktop) {
  const calls = [];
  const handlers = {};
  const I = {
    prf: { addEventListener: (type, f) => { handlers[type] = f; }, clientWidth: 0 },
    prf_page: { hidden: true, style: {} },
    prf_page_body: { append() {} },
    prf_page_close: {},
  };
  const context = vm.createContext({
    I,
    document: { querySelector: () => null, activeElement: null },
    setTimeout() {},
    window: {
      addEventListener() {},
      ...(desktop ? {
        __RIDE__: { platform: 'macos' },
        __TAURI__: {
          webviewWindow: { WebviewWindow: class {} },
          dpi: { LogicalSize: Object, LogicalPosition: Object },
          event: { listen() {} },
        },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: 'w42' } },
          invoke(command, args) { calls.push([command, args]); return Promise.resolve(); },
        },
      } : {}),
    },
    D: {
      ...(desktop ? { el: {} } : {}),
      util: { fmtKey: (event) => event.key },
    },
  });
  context.window.D = context.D; // a page's D is a property of window
  ['wm_core', 'wm', 'prf_ui'].forEach((name) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, `../src/${name}.js`), 'utf8'), context);
  });
  context.D.prf_ui();
  const press = (key) => {
    let prevented = false;
    handlers.keydown({ key, preventDefault() { prevented = true; } });
    return prevented;
  };
  return {
    context, I, press, calls,
  };
}

test('F12 in Preferences toggles DevTools of its window through the Tauri window adapter', async () => {
  const { I, press, calls } = preferences(true);
  assert.equal(press('F12'), true);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['win_op', { label: 'w42', op: 'toggleDevTools' }]]);
  assert.equal(I.prf_page.hidden, false);
});

test('browser Preferences leaves F12 to the browser', () => {
  const {
    context, I, press, calls,
  } = preferences(false);
  assert.equal(context.D.wm, undefined);
  assert.equal(press('F12'), false);
  assert.deepEqual(calls, []);
  assert.equal(I.prf_page.hidden, false);
});

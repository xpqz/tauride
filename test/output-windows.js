const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys } = require('./_utils');
const { tauriOnly } = require('./_target');

// A browser shows the Protocol Log and Status Output in panes only.
const tauriTest = tauriOnly(test, 'helper windows');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;
const LOG = 'Protocol Log';
const STATUS = 'Status Output';
const until = (c, f, timeoutMsg) => c.waitUntil(f, { timeout: TIMEOUT, timeoutMsg });
// The labels of the windows with this name, which are also their handles. It is the session window
// that finds them: a script in a window that is closing may never be answered.
const windowsOf = (c, name) => c.execute(async (wanted) => {
  const windows = await window.__TAURI__.webviewWindow.getAllWebviewWindows();
  const titles = await Promise.all(windows.map((w) => w.title().catch(() => '')));
  return windows.map((w) => w.label).filter((_, k) => titles[k].startsWith(wanted));
}, name);
const isShown = {
  [LOG]: async (c) => (await windowsOf(c, LOG)).length > 0,
  // Its window is hidden, not closed.
  [STATUS]: (c) => c.execute(() => D.stw_bw.win.ww.isVisible()),
};
const shows = (c, name, on = true) => until(
  c,
  async () => await isShown[name](c) === on,
  `${name} is ${on ? 'not shown' : 'still shown'}`,
);
const open = {
  [LOG]: async (c) => {
    await c.execute(() => D.commands.LOG());
    await shows(c, LOG);
  },
  [STATUS]: async (c) => {
    await c.execute(() => D.commands.SSW());
    await until(c, () => c.execute(() => !!(D.stw_bw && D.stw_bw.socket)), 'Status Output did not open');
    await shows(c, STATUS);
  },
};
// Presses a shortcut in the window of this name. The page gets the shortcuts from the session
// window, together with its font size.
const pressIn = async (c, name, ...stroke) => {
  const main = await c.getWindowHandle();
  const [target] = await windowsOf(c, name);
  await c.switchToWindow(target);
  await until(
    c,
    () => c.execute(() => /\bzoom/.test(document.documentElement.className)),
    `${name} is not connected`,
  );
  await c.execute(() => {
    window.focus();
    document.querySelector('textarea[readonly], #status').focus();
  });
  // The session window sends the keys, as they can close the window that they go to.
  await c.switchToWindow(main);
  await c.execute((targetLabel, chord) => window.__TAURI_INTERNALS__.invoke('ui_test_keys', { keys: chord, targetLabel }), target, stroke);
};

test.beforeEach(async (t) => {
  const c = t.context.app.client;
  await until(c, () => c.execute(() => D.ide.promptType === 1), 'the Session is not ready');
  if (c.zf) return;
  await c.execute(() => {
    D.prf.protocolLogPane(0);
    D.prf.statusOutputPane(0);
    D.prf.keys({ SSW: ['Ctrl+K'] });
  });
});

tauriTest('<LOG> closes the window of the Protocol Log, and opens it again', async (t) => {
  const c = t.context.app.client;
  await open[LOG](c);
  await c.execute(() => D.commands.LOG());
  await shows(c, LOG, false);
  await open[LOG](c);
  t.is((await windowsOf(c, LOG)).length, 1);
});

tauriTest('<LOG> three times in a row leaves one window', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { for (let i = 0; i < 3; i++) D.commands.LOG(); });
  await until(c, async () => (await windowsOf(c, LOG)).length === 1, 'there is not one window');
  // A window that is still to be closed or created would come or go in this time.
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  t.is((await windowsOf(c, LOG)).length, 1);
});

tauriTest('choosing a pane and a window again at once leaves one window', async (t) => {
  const c = t.context.app.client;
  await open[LOG](c);
  await c.execute(() => { D.prf.protocolLogPane(1); D.prf.protocolLogPane(0); });
  await new Promise((resolve) => { setTimeout(resolve, 1000); });
  t.is((await windowsOf(c, LOG)).length, 1);
  t.is(await c.execute(() => D.ide.gl.root.getComponentsByName('log').length), 0);
});

tauriTest('<LOG> in the window of the Protocol Log closes it', async (t) => {
  const c = t.context.app.client;
  await open[LOG](c);
  await pressIn(c, LOG, Key.Control, Key.F12);
  await shows(c, LOG, false);
  t.pass();
});

tauriTest('a changed shortcut for <LOG> closes the window too', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.prf.keys({ LOG: ['Ctrl+J'] }));
  await open[LOG](c);
  await pressIn(c, LOG, Key.Control, 'j');
  await shows(c, LOG, false);
  t.pass();
});

tauriTest('<SSW> in the window of Status Output closes it', async (t) => {
  const c = t.context.app.client;
  await open[STATUS](c);
  await pressIn(c, STATUS, Key.Control, 'k');
  await shows(c, STATUS, false);
  t.is(await c.execute(() => D.prf.statusWindow()), 0);
});

tauriTest('<LOG> in the window of Status Output opens the Protocol Log', async (t) => {
  const c = t.context.app.client;
  await open[STATUS](c);
  await pressIn(c, STATUS, Key.Control, Key.F12);
  await shows(c, LOG);
  t.true(await isShown[STATUS](c));
});

tauriTest('<SSW> in the window of the Protocol Log opens Status Output', async (t) => {
  const c = t.context.app.client;
  await open[LOG](c);
  await pressIn(c, LOG, Key.Control, 'k');
  await until(c, () => c.execute(() => !!(D.stw_bw && D.stw_bw.socket)), 'Status Output did not open');
  await shows(c, STATUS);
  t.true(await isShown[LOG](c));
});

tauriTest('<LOG> in a floating editor opens and closes the window of the Protocol Log', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await c.execute(() => {
    D.prf.floating(1);
    D.send('Edit', { win: 0, pos: 0, text: 'foo' });
  });
  let editor;
  await until(c, async () => {
    for (const x of await c.getWindowHandles()) {
      await c.switchToWindow(x);
      if (await c.execute(() => !!(window.D && D.ide && D.ide.floating)
        && Object.values(D.ide.wins).some((w) => w.me))) editor = x;
    }
    return !!editor;
  }, 'the editor did not open');
  const press = async () => {
    await c.switchToWindow(editor);
    await c.execute(() => {
      D.wm.current().focus();
      Object.values(D.ide.wins).find((w) => w.me).me.focus();
    });
    // The key goes to the page that has the focus. A window gets it later than it is asked for.
    await until(
      c,
      () => c.execute(() => document.hasFocus()
        && Object.values(D.ide.wins).some((w) => w.me && !w.firstOpen && w.me.hasTextFocus())),
      'the editor does not have the focus',
    );
    await keys(c, Key.Control, Key.F12);
    await c.switchToWindow(main);
  };
  await press();
  await shows(c, LOG);
  await press();
  await shows(c, LOG, false);
  t.pass();
});

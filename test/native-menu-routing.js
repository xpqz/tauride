const test = require('ava');
const { tfw } = require('./_utils');
const { tauriOnly } = require('./_target');

const nativeTest = process.platform === 'darwin' ? tauriOnly(test, 'native menu') : test.skip;
tfw.init({ src: 'se', interpreter: true });

// AGF is Integration > Full Control, a radio item checked while the level is
// control; TTB is a checkbox.
const preferences = {
  AGF: 'integration level',
  TTB: 'showEditorToolbar',
};

async function readySession(c) {
  await c.waitUntil(
    async () => c.execute(() => !!(D.ide && D.ide.wins[0]
    && D.ide.wins[0].promptType === 1 && D.ide.wins[0].me.getModel())),
    { timeout: 30000, timeoutMsg: 'Session did not become ready' },
  );
}

async function focusNativeWindow(c) {
  const label = await c.execute(() => window.__TAURI_INTERNALS__.metadata.currentWindow.label);
  await c.waitUntil(async () => c.execute(async (name) => {
    const target = new window.__TAURI__.webviewWindow.WebviewWindow(name, { skip: true });
    await target.setFocus();
    const state = await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label: name });
    return state.focused;
  }, label), { timeout: 10000, timeoutMsg: `${label} did not receive native focus` });
}

async function setPreferences(c, values) {
  await c.execute((state) => {
    for (const [command, value] of Object.entries(state)) {
      if (command === 'AGF') D.setIntegrationLevel(value ? 'control' : null);
      else D.prf.showEditorToolbar(+value);
    }
  }, values);
}

async function preferenceState(c) {
  return c.execute(() => ({
    AGF: D.integrationLevel() === 'control',
    TTB: !!D.prf.showEditorToolbar(),
  }));
}

async function installedItem(c, command, owner, checked) {
  let id;
  await c.waitUntil(async () => {
    try {
      id = await c.execute(
        (name, expected) => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: name, dispatch: false, expectedChecked: expected }),
        command,
        checked,
      );
      return id.startsWith(`app:${owner}:`);
    } catch (_) { return false; }
  }, { timeout: 10000, timeoutMsg: `${owner} did not install ${command} with checked=${checked}` });
  return id;
}

async function clickInstalledItem(c, command, owner, checked) {
  const id = await c.execute((name, expected) => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: name, expectedChecked: expected }), command, checked);
  if (!id.startsWith(`app:${owner}:`)) throw new Error(`${command} came from ${id}, expected ${owner}`);
}

async function openSecondSession(c) {
  const id = await c.execute(() => D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe }));
  if (!id) throw new Error('Second session did not open');
  const label = `w${id}`;
  await c.switchToWindow(label);
  await readySession(c);
  return label;
}

async function listenForMenuBarrier(c) {
  await c.execute(async () => {
    window.nativeMenuBarrier = null;
    await window.__TAURI__.event.listen('ui-test-menu-barrier', ({ payload }) => {
      window.nativeMenuBarrier = payload;
    });
  });
}

async function dispatchFromHelper(c, helper, installer, marker) {
  await c.switchToWindow(installer);
  await focusNativeWindow(c);
  await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
  await installedItem(c, 'AGF', installer, true);
  await c.switchToWindow(helper);
  await focusNativeWindow(c);
  await installedItem(c, 'AGF', 'main', false);
  for (const command of Object.keys(preferences)) {
    await clickInstalledItem(c, command, 'main', false);
  }
  await c.execute(async (value) => window.__TAURI__.event.emit('ui-test-menu-barrier', value), marker);
}

async function reachedMenuBarrier(c, marker) {
  await c.waitUntil(
    async () => c.execute((value) => window.nativeMenuBarrier === value, marker),
    { timeout: 10000, timeoutMsg: `Menu event barrier ${marker} did not arrive` },
  );
}

nativeTest('native checkbox and radio commands follow the first session after focus refreshes its menu', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await setPreferences(c, { AGF: false, TTB: false });
  const second = await openSecondSession(c);
  await setPreferences(c, { AGF: true, TTB: true });

  for (const command of Object.keys(preferences)) {
    await focusNativeWindow(c);
    await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
    await installedItem(c, command, second, true);
    await c.switchToWindow(first);
    await focusNativeWindow(c);
    await installedItem(c, command, 'main', false);
    await clickInstalledItem(c, command, 'main', false);
    await c.waitUntil(
      async () => (await preferenceState(c))[command],
      { timeout: 10000, timeoutMsg: `${command} did not turn on in the focused first session` },
    );
    await installedItem(c, command, 'main', true);
    await c.switchToWindow(second);
    t.true((await preferenceState(c))[command], `${command} stays on in the last installer`);
  }
});

nativeTest('native radio command follows the second session after focus refreshes its menu', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await setPreferences(c, { AGF: true });
  const second = await openSecondSession(c);
  await setPreferences(c, { AGF: false });
  await c.switchToWindow(first);
  await focusNativeWindow(c);
  await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
  await installedItem(c, 'AGF', 'main', true);
  await c.switchToWindow(second);
  await focusNativeWindow(c);
  await installedItem(c, 'AGF', second, false);
  await clickInstalledItem(c, 'AGF', second, false);
  await c.waitUntil(
    async () => (await preferenceState(c)).AGF,
    { timeout: 10000, timeoutMsg: 'Full Control did not turn on in the focused second session' },
  );
  await installedItem(c, 'AGF', second, true);
  await c.switchToWindow(first);
  t.true((await preferenceState(c)).AGF, 'first session remains enabled');
});

nativeTest('native checkbox and radio commands from a floating tracer changes its owning session', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await setPreferences(c, { AGF: false, TTB: false });
  await c.execute(() => {
    D.prf.floating(1);
    D.prf.floatSingle(0);
    D.prf.indentOnOpen(0);
    D.ide.handlers.OpenWindow({
      token: 87001,
      debugger: true,
      name: 'nativeMenuTracer',
      text: ['r←nativeMenuTracer', 'r←87'],
      entityType: 1,
      currentRow: 0,
      stop: [],
      trace: [],
      monitor: [],
    });
  });
  let tracer;
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== first)) {
      await c.switchToWindow(handle);
      if (await c.execute(() => !!(D.ide && D.ide.wins[87001] && D.ide.wins[87001].me
        && D.ide.wins[87001].me.getModel()
        && D.ide.wins[87001].me.getModel().getLineCount() === 2
        && D.ide.wins[87001].container && !D.ide.wins[87001].firstOpen))) {
        tracer = handle;
        return true;
      }
    }
    return false;
  }, { timeout: 10000, timeoutMsg: 'Floating tracer did not open' });
  t.false(
    await c.execute(() => !D.ide.wins[87001].$e.hasClass('no-toolbar')),
    'tracer starts with its toolbar hidden',
  );
  await c.switchToWindow(first);
  const second = await openSecondSession(c);
  await setPreferences(c, { AGF: true, TTB: true });
  for (const command of Object.keys(preferences)) {
    await focusNativeWindow(c);
    await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
    await installedItem(c, command, second, true);
    await c.switchToWindow(tracer);
    await focusNativeWindow(c);
    await c.execute(() => D.ide.wins[87001].focus());
    await c.waitUntil(async () => c.execute(async () => {
      const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
      const state = await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label });
      return state.focused && D.ide.wins[87001].me.hasTextFocus();
    }), { timeout: 10000, timeoutMsg: 'Floating tracer did not receive native text focus' });
    await installedItem(c, command, 'main', false);
    await clickInstalledItem(c, command, 'main', false);
    t.true(await c.execute(async () => {
      const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
      const state = await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label });
      return state.focused && D.ide.wins[87001].me.hasTextFocus();
    }), `${command} keeps native tracer text focus`);
    await c.switchToWindow(first);
    await c.waitUntil(
      async () => (await preferenceState(c))[command],
      { timeout: 10000, timeoutMsg: `${command} did not change in the tracer’s owning session` },
    );
    await installedItem(c, command, 'main', true);
    await c.switchToWindow(second);
    t.true((await preferenceState(c))[command], `${command} stays on in the other session`);
  }
  await c.switchToWindow(tracer);
  await c.waitUntil(
    async () => c.execute(() => !!D.ide.wins[87001]
    && !D.ide.wins[87001].$e.hasClass('no-toolbar')),
    { timeout: 10000, timeoutMsg: 'Show Trace/Edit Toolbar did not show the floating tracer toolbar' },
  );
  t.true(await c.execute(async () => {
    const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
    const state = await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label });
    return state.focused && D.ide.wins[87001].me.hasTextFocus();
  }), 'tracer retains native focus');
});

nativeTest('native checkbox and radio commands do nothing while a helper window has focus', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await setPreferences(c, { AGF: false, TTB: false });
  await listenForMenuBarrier(c);
  const second = await openSecondSession(c);
  await setPreferences(c, { AGF: true, TTB: true });
  await listenForMenuBarrier(c);
  await c.switchToWindow(first);
  await c.execute(() => D.commands.PRF());
  await c.waitUntil(
    async () => c.execute(() => !!(D.prf_bw && D.prf_bw.socket)),
    { timeout: 10000, timeoutMsg: 'Preferences did not connect' },
  );
  const helper = await c.execute(() => D.prf_bw.win.label);
  await c.switchToWindow(helper);
  await c.waitUntil(
    async () => c.execute(() => !I.prf_dlg.hidden),
    { timeout: 10000, timeoutMsg: 'Preferences did not open' },
  );
  await dispatchFromHelper(c, helper, second, 'preferences');
  await c.switchToWindow(first);
  await reachedMenuBarrier(c, 'preferences');
  t.deepEqual(await preferenceState(c), { AGF: false, TTB: false });
  await c.switchToWindow(second);
  await reachedMenuBarrier(c, 'preferences');
  t.deepEqual(await preferenceState(c), { AGF: true, TTB: true });
  for (const command of Object.keys(preferences)) await installedItem(c, command, 'main', false);

  await c.switchToWindow(first);
  const handles = await c.getWindowHandles();
  await c.execute(() => D.commands.ABT());
  await c.waitUntil(
    async () => (await c.getWindowHandles()).length > handles.length,
    { timeout: 10000, timeoutMsg: 'About did not open' },
  );
  const about = (await c.getWindowHandles()).find((handle) => !handles.includes(handle));
  await c.switchToWindow(about);
  await (await c.$('textarea[readonly]')).waitForExist();
  await dispatchFromHelper(c, about, second, 'about');
  await c.switchToWindow(first);
  await reachedMenuBarrier(c, 'about');
  t.deepEqual(await preferenceState(c), { AGF: false, TTB: false });
  await c.switchToWindow(second);
  await reachedMenuBarrier(c, 'about');
  t.deepEqual(await preferenceState(c), { AGF: true, TTB: true });
  for (const command of Object.keys(preferences)) await installedItem(c, command, 'main', false);
});

async function openFloatingTracer(c, first, token) {
  await c.execute((tk) => {
    D.prf.floating(1);
    D.prf.floatSingle(0);
    D.prf.indentOnOpen(0);
    D.ide.handlers.OpenWindow({
      token: tk,
      debugger: true,
      name: 'integrationTracer',
      text: ['r←integrationTracer', 'r←1'],
      entityType: 1,
      currentRow: 0,
      stop: [],
      trace: [],
      monitor: [],
    });
  }, token);
  let tracer;
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== first)) {
      await c.switchToWindow(handle);
      if (await c.execute((tk) => !!(D.ide && D.ide.wins[tk] && D.ide.wins[tk].me
        && D.ide.wins[tk].me.getModel() && D.ide.wins[tk].container
        && !D.ide.wins[tk].firstOpen), token)) {
        tracer = handle;
        return true;
      }
    }
    return false;
  }, { timeout: 10000, timeoutMsg: 'Floating tracer did not open' });
  return tracer;
}

nativeTest('Integration commands from a floating tracer act on the session port', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await readySession(c);
  // The port at Full Control with nothing saved, as RIDE_AGENT=control starts it.
  await c.execute(() => {
    D.setIntegrationLevel(null); D.agent.setLevel(true, true); D.ide.updMenu();
  });
  const tracer = await openFloatingTracer(c, first, 87002);
  const live = async () => {
    await c.switchToWindow(first);
    return c.execute(() => ({ level: D.agent.level(), confirm: D.prf.agentConfirm() }));
  };
  const fromTracer = async (command) => {
    await c.switchToWindow(tracer);
    await focusNativeWindow(c);
    await c.execute(() => D.ide.wins[87002].focus());
    await installedItem(c, command, 'main');
    await c.execute((name) => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: name }), command);
  };
  await fromTracer('AGK');
  await c.waitUntil(async () => (await live()).confirm === 1, { timeout: 10000, timeoutMsg: 'Confirm Each Action did not reach the session' });
  await fromTracer('AGN');
  await c.waitUntil(async () => (await live()).level === null, { timeout: 10000, timeoutMsg: 'Off did not close the session port' });
  t.deepEqual(await c.execute(() => [D.prf.agent(), D.prf.agentControl()]), [0, 0]);
  await fromTracer('AGR');
  await c.waitUntil(async () => (await live()).level === 'observe', { timeout: 10000, timeoutMsg: 'Read Only did not reach the session' });
});

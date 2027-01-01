const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys, openPreferences } = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'DevTools');

tfw.init({ src: 'se', interpreter: true });

async function devToolsOpen(c) {
  return c.execute(async () => {
    const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
    const state = await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label });
    return state.devtoolsOpen;
  });
}

tauriTest('physical F12 in Preferences toggles DevTools, after which Escape still closes the pane', async (t) => {
  const c = t.context.app.client;
  const focus = () => c.execute(async () => {
    await window.__TAURI__.window.getCurrentWindow().setFocus();
    document.getElementById('title_inp').focus();
  });
  await openPreferences(c, 'title');
  t.false(await devToolsOpen(c));
  await focus();
  await keys(c, Key.F12);
  await c.waitUntil(() => devToolsOpen(c), { timeout: 10000, timeoutMsg: 'Preferences F12 did not open native DevTools' });
  await c.execute(() => D.wm.current().toggleDevTools());
  await c.waitUntil(async () => !(await devToolsOpen(c)), { timeout: 10000 });
  await focus();
  await c.waitUntil(
    () => c.execute(() => document.hasFocus()),
    { timeout: 10000, timeoutMsg: 'Closing DevTools did not restore webview keyboard focus' },
  );
  await keys(c, Key.Escape);
  await c.waitUntil(
    () => c.execute(() => !document.getElementById('prf').offsetHeight),
    { timeout: 10000, timeoutMsg: 'Escape could not close Preferences after F12' },
  );
});

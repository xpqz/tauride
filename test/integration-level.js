// The Integration level radio items: on the native menu on macOS, and on Ride's
// HTML menu bar on Linux.
const fs = require('node:fs');
const path = require('node:path');
const test = require('ava');
const { tfw } = require('./_utils');
const { tauriOnly } = require('./_target');

const mac = process.platform === 'darwin';
const levelTest = mac || process.platform === 'linux' ? tauriOnly(test, 'Integration socket') : test.skip;
tfw.init({ src: 'se', interpreter: true });

async function ready(c) {
  await c.waitUntil(
    async () => c.execute(() => !!(D.ide && D.agent && D.ide.wins[0]
      && D.ide.wins[0].promptType === 1)),
    { timeout: 30000, timeoutMsg: 'Session did not become ready' },
  );
}

const state = (c) => c.execute(() => ({
  prefs: [D.prf.agent(), D.prf.agentControl()],
  level: D.agent.level(),
  shown: D.integrationLevel(),
}));

async function focusNativeWindow(c) {
  await c.waitUntil(async () => c.execute(async () => {
    const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
    await new window.__TAURI__.webviewWindow.WebviewWindow(label, { skip: true }).setFocus();
    return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label })).focused;
  }), { timeout: 10000, timeoutMsg: 'Session did not receive native focus' });
}

// Clicks the item for `command`: the installed native item once the session's
// menu holds it, or the HTML menu bar's item labelled `label`.
async function click(c, command, label) {
  if (!mac) {
    await c.execute((text) => {
      const item = [...document.querySelectorAll('.menu a.m-group-integration')]
        .find((a) => a.firstElementChild.textContent.trim() === text);
      if (!item) throw new Error(`No Integration menu item ${text}`);
      item.click();
    }, label);
    return;
  }
  await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
  await c.waitUntil(async () => c.execute(
    (name) => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: name, dispatch: false })
      .then((id) => id.startsWith('app:main:'), () => false),
    command,
  ), { timeout: 10000, timeoutMsg: `${command} was not installed` });
  await c.execute((name) => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: name }), command);
}

levelTest('Off closes the port after Full Control whose socket could not listen', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  if (mac) await focusNativeWindow(c);
  // A directory where the socket belongs makes the listen fail.
  fs.mkdirSync(path.join(t.context.userData, 'Ride-4.8', 'agent', 'main.sock', 'x'), { recursive: true });
  t.regex(await c.execute(() => window.__TAURI_INTERNALS__.invoke('agent_listen', { label: 'main' })
    .then(() => 'listening', (e) => String(e))), /main\.sock/);
  await click(c, 'AGF', 'Full Control');
  await c.waitUntil(
    async () => (await state(c)).level === 'control',
    { timeout: 10000, timeoutMsg: 'Full Control was not set' },
  );
  await click(c, 'AGN', 'Off');
  await c.waitUntil(
    async () => (await state(c)).level === null,
    { timeout: 10000, timeoutMsg: 'Off did not take effect' },
  );
  t.deepEqual(await state(c), { prefs: [0, 0], level: null, shown: null });
});

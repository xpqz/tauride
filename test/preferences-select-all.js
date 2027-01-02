const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys, openPreferences } = require('./_utils');
const { tauriOnly } = require('./_target');

const nativeTest = process.platform === 'darwin' ? tauriOnly(test, 'native menu') : test.skip;

tfw.init({ src: 'se', interpreter: true });

async function mainEditorState(c) {
  return c.execute(() => {
    const editor = D.ide.wins[0].me;
    const range = editor.getSelection();
    return {
      text: editor.getModel().getValue(),
      selection: [range.startLineNumber, range.startColumn, range.endLineNumber, range.endColumn],
    };
  });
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

async function selectedField(c, selector) {
  return c.execute((target) => {
    const field = document.querySelector(target);
    return {
      value: field.value,
      start: field.selectionStart,
      end: field.selectionEnd,
      focused: document.activeElement === field,
    };
  }, selector);
}

async function invokeSelectAll(c) {
  await c.execute(() => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: 'SA' }));
}

async function assertFieldSelected(t, c, selector) {
  await c.waitUntil(async () => {
    const field = await selectedField(c, selector);
    return field.value.length > 0 && field.start === 0 && field.end === field.value.length;
  }, { timeout: 10000, timeoutMsg: `${selector} did not receive Select All` });
  t.true((await selectedField(c, selector)).focused, `${selector} keeps focus`);
}

nativeTest('Edit Select All targets focused Preferences fields without changing the session', async (t) => {
  const c = t.context.app.client;
  const originalMain = await mainEditorState(c);
  for (const { tab, selector, seed } of [
    { tab: 'title', selector: '#title_inp' },
    { tab: 'pmenu', selector: '#pmenu_ta' },
    { tab: 'shc', selector: '#shc_sc', seed: 'select' },
  ]) {
    await openPreferences(c, tab);
    await focusNativeWindow(c);
    await c.execute((target, value) => {
      const field = document.querySelector(target);
      if (value) field.value = value;
      field.focus();
      field.setSelectionRange(2, 2);
    }, selector, seed);
    await invokeSelectAll(c);
    await assertFieldSelected(t, c, selector);
    t.deepEqual(await mainEditorState(c), originalMain, `${selector} leaves the session alone`);
  }

  await c.execute(() => D.ide.wins[0].me.focus());
  await invokeSelectAll(c);
  await c.waitUntil(async () => c.execute(() => {
    const editor = D.ide.wins[0].me;
    const selected = editor.getSelection();
    const full = editor.getModel().getFullModelRange();
    return selected.equalsRange(full);
  }), { timeout: 10000, timeoutMsg: 'Main editor Select All stopped working' });
});

nativeTest('a click in the menu bar works while the menu is being replaced', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'title');
  await focusNativeWindow(c);
  const [clicked, later] = await c.execute(async () => {
    const field = document.querySelector('#title_inp');
    field.focus();
    field.setSelectionRange(2, 2);
    const { invoke } = window.__TAURI_INTERNALS__;
    const id = await invoke('ui_test_menu_command', { command: 'SA', dispatch: false });
    D.ide.updMenu();
    return [id, await invoke('ui_test_menu_command', { command: 'SA' })];
  });
  t.is(later, clicked, 'the click is in the menu that is about to go');
  await assertFieldSelected(t, c, '#title_inp');
});

nativeTest('physical Cmd+A replaces the focused Preferences Title text', async (t) => {
  const c = t.context.app.client;
  const originalMain = await mainEditorState(c);
  await openPreferences(c, 'title');
  await focusNativeWindow(c);
  t.is((await selectedField(c, '#title_inp')).value, '{CAPTION}');
  await c.execute(() => {
    const field = document.querySelector('#title_inp');
    field.focus();
    field.setSelectionRange(2, 2);
  });
  await keys(c, Key.Command, 'a');
  await assertFieldSelected(t, c, '#title_inp');
  await keys(c, 'thread ');
  await c.waitUntil(
    async () => (await selectedField(c, '#title_inp')).value === 'thread ',
    { timeout: 10000, timeoutMsg: 'Typing did not replace the selected Title text' },
  );
  t.deepEqual(await mainEditorState(c), originalMain, 'Cmd+A leaves the session alone');
});

nativeTest('Select All in one session leaves another session’s Preferences selection alone', async (t) => {
  const c = t.context.app.client;
  const typeTitle = async (text) => {
    await openPreferences(c, 'title');
    await c.execute((value) => {
      const field = document.querySelector('#title_inp');
      field.value = value;
      field.focus();
      field.setSelectionRange(3, 3);
    }, text);
  };
  const background = await c.getWindowHandle();
  await typeTitle('background title');
  const backgroundField = await selectedField(c, '#title_inp');
  const backgroundEditor = await mainEditorState(c);

  const secondId = await c.execute(() => D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe }));
  t.truthy(secondId, 'second session opened');
  await c.switchToWindow(`w${secondId}`);
  await c.waitUntil(
    async () => c.execute(() => !!(D.ide && D.ide.wins[0] && D.ide.wins[0].me)),
    { timeout: 30000, timeoutMsg: 'Second session did not connect' },
  );
  await typeTitle('foreground title');
  await focusNativeWindow(c);
  // The menu bar follows the focus: until then, it is the menu of the other session.
  await c.waitUntil(async () => (await c.execute(() => window.__TAURI_INTERNALS__.invoke('ui_test_menu_command', { command: 'SA', dispatch: false }))).startsWith(`app:w${secondId}:`), { timeout: 10000, timeoutMsg: 'The menu bar did not follow the focus' });
  await invokeSelectAll(c);
  await assertFieldSelected(t, c, '#title_inp');

  await c.switchToWindow(background);
  const after = await selectedField(c, '#title_inp');
  t.deepEqual(
    [after.value, after.start, after.end],
    [backgroundField.value, backgroundField.start, backgroundField.end],
    'background Preferences keeps its text and partial selection',
  );
  t.deepEqual(await mainEditorState(c), backgroundEditor, 'background session editor is unchanged');
});

// The command that closes the pane that has the focus, from a shortcut and from the menu.
const test = require('ava');
const { Key } = require('webdriverio');
const {
  tfw, keys, click,
} = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const SHORTCUT = 'Ctrl+Shift+Y';
const pressShortcut = (c) => keys(c, Key.Control, Key.Shift, 'y');
const timeout = 10000;
const NOTEBOOK = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { kernelspec: { name: 'dyalog-kernel' } },
  cells: [{ cell_type: 'code', source: '1+1', outputs: [] }],
});
const OPEN = {
  wse: () => D.prf.wse(1),
  threads: () => D.prf.threads(1),
  sistack: () => D.prf.sistack(1),
  gst: () => D.commands.GST(),
  aplcart: () => { D.prf.aplcartDocked(1); D.commands.APC(); },
  htm: () => { D.prf.htmlOutput('pane'); D.ide.exec(["{}'Page'(3500⌶)'<p>text</p>'"], 0); },
  nb: (text) => { $.confirm = (message, title, answer) => answer(false); D.nb.open(text, 'test.ipynb', null); },
};

const isOpen = (c, name) => c.execute((x) => D.ide.gl.root.getItemsByFilter(
  (y) => y.componentName === x,
).length > 0, name);
const isGone = (c, name) => c.waitUntil(async () => !(await isOpen(c, name)), {
  timeout, timeoutMsg: `${name} is still open`,
});
const inSession = (c) => c.waitUntil(
  () => c.execute(() => document.hasFocus() && D.ide.wins[0].dom.contains(document.activeElement)),
  { timeout, timeoutMsg: 'The Session does not have the keyboard' },
);
async function open(c, name) {
  await c.execute((shortcut) => D.prf.keys({ CLS: [shortcut] }), SHORTCUT);
  await c.waitUntil(() => c.execute(() => D.ide.promptType === 1), { timeout });
  await c.execute(OPEN[name], NOTEBOOK);
  await c.waitUntil(() => isOpen(c, name), { timeout, timeoutMsg: `${name} did not open` });
  await c.execute(() => D.ide.wins[0].me.getDomNode().querySelector('textarea, .native-edit-context').focus());
  await inSession(c);
}
// The middle of the content of a pane, or of its tab.
const place = (c, name, tab) => c.execute((x, inTab) => {
  const [pane] = D.ide.gl.root.getItemsByFilter((y) => y.componentName === x);
  const r = (inTab ? pane.container.tab : pane).element[0].getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, name, tab);
for (const name of Object.keys(OPEN)) {
  for (const tab of [false, true]) {
    test(`the shortcut closes the ${name} pane after a click ${tab ? 'on its tab' : 'in it'}`, async (t) => {
      const c = t.context.app.client;
      await open(c, name);
      await click(c, await place(c, name, tab));
      await pressShortcut(c);
      await isGone(c, name);
      await inSession(c);
      t.pass();
    });
  }
}

test('the preference of a pane follows when the shortcut closes it', async (t) => {
  const c = t.context.app.client;
  await open(c, 'threads');
  await click(c, await place(c, 'threads'));
  await pressShortcut(c);
  await isGone(c, 'threads');
  t.is(await c.execute(() => D.prf.threads()), 0);
});

test('a menu item with the command closes the pane that was used last', async (t) => {
  const c = t.context.app.client;
  await open(c, 'sistack');
  await click(c, await place(c, 'sistack'));
  await c.execute(() => {
    D.parseMenuDSL('&Custom\n  Close =CLS\n  Preferences =PRF')[0].items[0].action();
  });
  await isGone(c, 'sistack');
  t.pass();
});

test('the shortcut leaves the other panes alone when the Session or an editor has the focus', async (t) => {
  const c = t.context.app.client;
  await open(c, 'threads');
  await click(c, await place(c, 'threads', true));
  await keys(c, '1');
  // On macOS the command closes the window of the desktop app when the Session has the focus.
  const closesWindow = await c.execute(() => {
    window.closes = 0;
    window.close = () => { window.closes += 1; };
    return !!(window.__RIDE__ && D.mac);
  });
  await pressShortcut(c);
  if (closesWindow) {
    await c.waitUntil(() => c.execute(() => window.closes === 1), { timeout, timeoutMsg: 'the window was not closed' });
  }
  await c.execute(() => D.send('Edit', { win: 0, pos: 0, text: 'fn' }));
  const editor = () => c.execute(() => Object.values(D.ide.wins).some((w) => w.name === 'fn' && w.me.hasTextFocus()));
  await c.waitUntil(editor, { timeout, timeoutMsg: 'no editor has the keyboard' });
  t.true(await isOpen(c, 'threads'), 'with the focus in the Session');
  await pressShortcut(c);
  await c.waitUntil(async () => !(await editor()), { timeout, timeoutMsg: 'the editor is still open' });
  t.true(await isOpen(c, 'threads'), 'with the focus in an editor');
  t.is(await c.execute(() => window.closes), closesWindow ? 1 : 0, 'the window closes only from the Session on macOS');
});

const test = require('ava');
const { tfw, keys, pointAt } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const token = 10378;
const background = (c, selector) => c.execute((s) => {
  const e = document.querySelector(s);
  return e && getComputedStyle(e).backgroundColor;
}, selector);
const scheme = (c, name) => c.execute((x) => {
  D.prf.colourSchemeFollowSystem(0);
  D.prf.colourScheme(x);
}, name);
const open = async (c, id) => {
  await c.execute((win) => {
    D.prf.indentOnOpen(0);
    D.ide.handlers.OpenWindow({
      token: win, name: `tab${win}`, text: [`r←tab${win}`], entityType: 1, currentRow: 0, stop: [], trace: [], monitor: [],
    });
  }, id);
  await c.waitUntil(
    () => c.execute((win) => !!D.ide.wins[win]?.me && !!D.ide.wins[win].container, id),
    { timeout: 10000, timeoutMsg: 'the editor did not open' },
  );
  await c.execute((win) => {
    D.ide.wins[win].container.tab.closeElement[0].setAttribute('data-test', `close${win}`);
  }, id);
  return `[data-test=close${id}]`;
};
// Types at the start of the first line that is in view.
const type = async (c, id) => {
  await c.execute((win) => {
    const { me } = D.ide.wins[win];
    D.ide.wins[win].focus();
    me.setPosition({ lineNumber: me.getVisibleRanges()[0].startLineNumber, column: 1 });
  }, id);
  await c.waitUntil(
    () => c.execute((win) => D.ide.wins[win].me.hasTextFocus() && D.ide.quiescent(), id),
    { timeout: 10000, timeoutMsg: 'the window did not get the keyboard' },
  );
  await keys(c, 'x');
};
const change = async (c, id, button) => {
  await type(c, id);
  await c.waitUntil(
    () => c.execute((s) => document.querySelector(s).matches('.modified'), button),
    { timeout: 10000, timeoutMsg: 'the tab does not show the change' },
  );
};
// What the button on a tab shows: a cross, a disc, or a disc with a cross in the colour of the tab
// over it.
const mark = (c, button) => c.execute((s) => {
  const e = document.querySelector(s);
  const [before, after] = ['::before', '::after'].map((x) => getComputedStyle(e, x));
  const codicon = ({ content, fontFamily }) => (/^"?codicon"?$/.test(fontFamily)
    && { '"\uea76"': 'cross', '"\uecee"': 'small cross', '"\uebb4"': 'disc' }[content]) || `${content} in ${fontFamily}`;
  if (after.content === 'none') return codicon(before);
  const cut = after.color === getComputedStyle(e.closest('.lm_tab')).backgroundColor;
  return `${codicon(before)} with ${codicon(after)}${cut ? '' : ` in ${after.color}`}`;
}, button);
const shows = async (t, button, expected, message) => {
  const c = t.context.app.client;
  await c.waitUntil(async () => (await mark(c, button)) === expected, { timeout: 5000 })
    .catch(() => {}); // the assertion shows what is there
  t.is(await mark(c, button), expected, message);
};

test('the button on the tab of an editor with unsaved changes has no background', async (t) => {
  const c = t.context.app.client;
  await scheme(c, 'Dyalog Light');
  const button = await open(c, token);
  const before = await background(c, button);
  t.is(before, 'rgba(0, 0, 0, 0)');
  await change(c, token, button);
  t.is(await background(c, button), before);
});

test('unsaved changes turn the cross on the tab into a disc', async (t) => {
  const c = t.context.app.client;
  const button = await open(c, token);
  await shows(t, button, 'cross');
  await change(c, token, button);
  await shows(t, button, 'disc');
});

for (const name of ['Dyalog Light', 'Dyalog Dark']) {
  test(`pointing at the disc shows a cross in the colour of the tab in ${name}`, async (t) => {
    const c = t.context.app.client;
    await scheme(c, name);
    const back = await open(c, token);
    await change(c, token, back);
    const front = await open(c, token + 1);
    await change(c, token + 1, front);
    await pointAt(c, back);
    await shows(t, back, 'disc with small cross', 'the tab at the back');
    await shows(t, front, 'disc');
    await pointAt(c, front);
    await shows(t, front, 'disc with small cross', 'the tab at the front');
    await shows(t, back, 'disc');
  });
}

test('a changed line of the Session history still has its background', async (t) => {
  const c = t.context.app.client;
  await scheme(c, 'Dyalog Light');
  await type(c, 0);
  const line = '.ride_win .view-lines .modified';
  await c.waitUntil(async () => !!(await background(c, line)), { timeout: 10000, timeoutMsg: 'no line is marked' });
  t.not(await background(c, line), 'rgba(0, 0, 0, 0)');
});

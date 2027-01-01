// Keys that wait while the page is busy are handled one after the other as soon as it goes on,
// before any timer. A prefix sequence among them has to be replaced before the key after it.
const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys } = require('./_utils');

// The character of a prefix sequence depends on the keyboard layout.
tfw.init({ src: 'se', interpreter: true, prefs: { sqp: '0', kbdLocale: 'en_US' } });

const timeout = 10000;

const ready = (c) => c.waitUntil(
  () => c.execute(() => D.ide.promptType === 1 && D.ide.quiescent()),
  { timeout, timeoutMsg: 'no prompt' },
);

// Presses a key for each character of text. The page does nothing for half a second from the first
// of them, so that the others wait. Ends when the page has handled them all.
const typeWhileBusy = async (c, text) => {
  await c.execute(() => {
    // On macOS, a character that is sent as text has no keyup.
    window.pressed = 0;
    document.addEventListener('keydown', () => { window.pressed += 1; }, true);
    document.addEventListener('keydown', () => {
      const end = performance.now() + 500;
      while (performance.now() < end);
    }, { capture: true, once: true });
  });
  // In a browser, each press is over only when the page has handled it.
  await (c.zf ? Promise.all([...text].map((k) => keys(c, k))) : keys(c, text));
  await c.waitUntil(() => c.execute((n) => window.pressed >= n, text.length), { timeout, timeoutMsg: 'not all keys arrived' });
  await new Promise((resolve) => { setTimeout(resolve, 100); });
};

// The last line of the window that has the keyboard, without its indent, once it is as expected
// or after two seconds.
const lastLine = async (c, expected) => {
  let line;
  await c.waitUntil(async () => {
    line = await c.execute(() => {
      const w = Object.values(D.ide.wins).find((x) => x.me.hasTextFocus());
      return w ? w.me.getModel().getLinesContent().at(-1).trim() : '';
    });
    return line === expected;
  }, { timeout: 2000 }).catch(() => {});
  return line;
};

for (const [what, busy, after, expected] of [
  ['a number', '`i1', '05', '⍳105'],
  ['another prefix sequence', '`a`s', '`d', '⍺⌈⌊'],
  ['a name after the prefix key three times', '```a', 'b', '⋄ab'],
]) {
  test(`${what} typed straight after a prefix sequence keeps its order`, async (t) => {
    const c = t.context.app.client;
    await ready(c);
    await typeWhileBusy(c, busy);
    await keys(c, after);
    t.is(await lastLine(c, expected), expected);
  });
}

test('Enter straight after a prefix sequence runs the line with its APL character', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await typeWhileBusy(c, `\`i3${Key.Enter}`);
  const lines = () => c.execute(() => D.ide.wins[0].me.getModel().getLinesContent().slice(-3));
  await c.waitUntil(async () => (await lines())[0].trim().endsWith('i3') || (await lines())[1] === '1 2 3', {
    timeout, timeoutMsg: 'the line did not run',
  });
  t.deepEqual(await lines(), ['      ⍳3', '1 2 3', '      ']);
});

test('text typed straight after a prefix sequence keeps its order in an editor', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await keys(c, ')ed foo', Key.Enter);
  await c.waitUntil(() => c.execute(() => Object.values(D.ide.wins)
    .some((w) => w.id && w.me.hasTextFocus() && !w.firstOpen)), {
    timeout, timeoutMsg: 'no editor',
  });
  await keys(c, Key.Enter);
  await c.waitUntil(() => c.execute(() => Object.values(D.ide.wins)
    .some((w) => w.id && w.me.getModel().getLineCount() === 2)), { timeout, timeoutMsg: 'no second line' });
  await typeWhileBusy(c, '`i1');
  await keys(c, '05');
  t.is(await lastLine(c, '⍳105'), '⍳105');
});

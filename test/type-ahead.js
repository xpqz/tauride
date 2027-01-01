// What is typed before the interpreter is ready for it: right after Enter, or while a line runs.
const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;

const settle = () => new Promise((resolve) => { setTimeout(resolve, 500); });
const lastLines = (c, n) => c.execute((count) => {
  const model = D.ide.wins[0].me.getModel();
  const last = model.getLineCount();
  return Array.from({ length: count }, (_, i) => model.getLineContent(last - count + 1 + i));
}, n);
const ends = async (t, expected) => {
  const c = t.context.app.client;
  await c.waitUntil(
    async () => JSON.stringify(await lastLines(c, expected.length)) === JSON.stringify(expected),
    { timeout: TIMEOUT },
  ).catch(() => {}); // the assertion shows what is there
  t.deepEqual(await lastLines(c, expected.length), expected);
};
const prompt = (c, type) => c.waitUntil(
  () => c.execute(
    (x) => D.ide.promptType === x && D.ide.quiescent() && !(x && D.ide.inputOperation),
    type,
  ),
  { timeout: TIMEOUT, timeoutMsg: `no prompt type ${type}` },
);
// Puts a line in the Session. The keys that a test presses after it are the ones that come early.
const line = async (c, apl) => {
  await prompt(c, 1);
  await c.execute((x) => {
    D.prf.autocompletion('off');
    D.prf.autoCloseBrackets(0);
    D.prf.floating(0);
    D.ide.wins[0].focus();
    D.ide.wins[0].insert(x);
  }, apl);
};
const message = async (c) => {
  const shown = () => c.execute(() => {
    const e = document.querySelector('.monaco-editor-overlaymessage .message');
    return e && e.textContent;
  });
  // Without a message, the assertion fails.
  await c.waitUntil(shown, { timeout: TIMEOUT }).catch(() => {});
  return shown();
};
const setPFKey = (c, steps) => c.execute((x) => {
  const all = D.prf.pfkeys().slice();
  all[2] = x;
  D.prf.pfkeys(all);
}, steps);
const opened = (c) => c.waitUntil(
  () => c.execute(() => D.ide.quiescent() && D.ide.promptType === 1
    && Object.values(D.ide.wins).some((w) => w.id && w.me && w.me.getValue() && !w.firstOpen)),
  { timeout: TIMEOUT, timeoutMsg: 'no window' },
);
const openedText = (c) => c.execute(
  () => Object.values(D.ide.wins).find((w) => w.id).me.getValue(),
);
// Gives the focus to the Session for a moment, between when it loses it to a new window and when
// that window gets it.
const focusSessionMeanwhile = (c) => c.execute(() => {
  D.ide.wins[0].dom.addEventListener('focusout', () => {
    setTimeout(() => D.ide.wins[0].focus(), 0);
  }, { once: true });
});
const tracedLine = (c) => c.execute(
  () => Object.values(D.ide.wins).find((w) => w.id).HIGHLIGHT.lineStart,
);

test('text typed right after Enter is on the next line', async (t) => {
  const c = t.context.app.client;
  await line(c, "'one'");
  await keys(c, Key.Enter, '123456789');
  await ends(t, ["      'one'", 'one', '      123456789']);
});

test('lines typed right after Enter all run, in order', async (t) => {
  const c = t.context.app.client;
  await line(c, "'one'");
  await keys(c, Key.Enter, "'two'", Key.Enter, "'three'", Key.Enter);
  await ends(t, ["      'one'", 'one', "      'two'", 'two', "      'three'", 'three', '      ']);
});

test('lines typed while another one runs all run, in order', async (t) => {
  const c = t.context.app.client;
  await line(c, '⎕DL .5');
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, "'one'", Key.Enter, "'two'", Key.Enter);
  await ends(t, ["      'one'", 'one', "      'two'", 'two', '      ']);
});

test('typing while a line runs shows that the interpreter is busy', async (t) => {
  const c = t.context.app.client;
  await line(c, '⎕DL 1');
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, '1');
  t.is(await message(c), 'Busy');
  await ends(t, ['      ⎕DL 1', '      1']);
});

test('typing after the interpreter is gone shows that it is disconnected', async (t) => {
  const c = t.context.app.client;
  await line(c, '');
  await c.execute(() => { D.ide.die(); });
  await keys(c, '1');
  t.is(await message(c), 'Disconnected');
});

test('corrections typed right after Enter are made', async (t) => {
  const c = t.context.app.client;
  await line(c, "'one'");
  await keys(c, Key.Enter, '1239', Key.Backspace, '45');
  await ends(t, ["      'one'", 'one', '      12345']);
});

test('the lines of multi-line input can be typed without waiting', async (t) => {
  const c = t.context.app.client;
  await line(c, 'f←{');
  await keys(c, Key.Enter, "'one'", Key.Enter, '}', Key.Enter, 'f 0', Key.Enter);
  await ends(t, ['      f←{', "      'one'", '      }', '      f 0', 'one', '      ']);
});

test('an answer to ⍞ can be typed before it asks', async (t) => {
  const c = t.context.app.client;
  await line(c, '⌽⍞');
  await keys(c, Key.Enter, 'abc', Key.Enter);
  await ends(t, ['      ⌽⍞', 'abc', 'cba', '      ']);
});

test('text typed right after a line that opens an editor goes to the editor', async (t) => {
  const c = t.context.app.client;
  await line(c, ')ED foo');
  await keys(c, Key.Enter, 'xyz');
  await opened(c);
  await c.waitUntil(
    async () => (await openedText(c)).length === 7,
    { timeout: TIMEOUT },
  ).catch(() => {}); // the assertion shows what is there
  t.is(await openedText(c), ' fooxyz');
  await ends(t, ['      )ED foo', '      ']);
});

test('lines typed right after a line that opens an editor are lines in the editor', async (t) => {
  const c = t.context.app.client;
  await line(c, ')ED foo');
  await keys(c, Key.Enter, 'xyz', Key.Enter, 'a', Key.Enter, 'b');
  await opened(c);
  await c.waitUntil(
    async () => (await openedText(c)).endsWith('b'),
    { timeout: TIMEOUT },
  ).catch(() => {}); // the assertion shows what is there
  t.deepEqual((await openedText(c)).split(/\r?\n/).map((x) => x.trim()), ['fooxyz', 'a', 'b']);
  await ends(t, ['      )ED foo', '      ']);
});

test('text typed right after a line that opens a read-only editor shows that it is not taken', async (t) => {
  const c = t.context.app.client;
  await line(c, 'v←2 3⍴⍳6');
  await keys(c, Key.Enter);
  await line(c, "⎕ED'v'⊣⎕DL .5");
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, 'x');
  await opened(c);
  const shown = () => c.execute(() => {
    const e = Object.values(D.ide.wins).find((w) => w.id).dom
      .querySelector('.monaco-editor-overlaymessage .message');
    return !!e && e.textContent !== '';
  });
  await c.waitUntil(shown, { timeout: TIMEOUT }).catch(() => {});
  t.true(await shown(), 'no message');
  t.deepEqual((await openedText(c)).split(/\r?\n/), ['1 2 3', '4 5 6']);
});

test('lines typed while a function runs to a stop run in the Session', async (t) => {
  const c = t.context.app.client;
  await line(c, "⎕FX 'foo' '⎕DL .5' 'a←1' 'b←2'");
  await keys(c, Key.Enter);
  await line(c, "2 ⎕STOP 'foo'");
  await keys(c, Key.Enter);
  await line(c, 'foo');
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, "'one'", Key.Enter, '123');
  await ends(t, ['foo[2]', "      'one'", 'one', '      123']);
});

test('a line typed before a traced line opens the tracer stays in the Session and does not run', async (t) => {
  const c = t.context.app.client;
  await line(c, "⎕FX 'foo' 'a←1' 'b←2'");
  await keys(c, Key.Enter);
  await line(c, 'foo⊣⎕DL .5');
  await keys(c, Key.Control, Key.Enter);
  await prompt(c, 0);
  await keys(c, "'one'", Key.Enter);
  await opened(c);
  await settle();
  await ends(t, ['      foo⊣⎕DL .5', "      'one'"]);
  t.is(await tracedLine(c), 2);
});

test('Enter pressed while a traced line starts runs the first line in the tracer', async (t) => {
  const c = t.context.app.client;
  await line(c, "⎕FX 'foo' 'a←1' 'b←2'");
  await keys(c, Key.Enter);
  await line(c, 'foo');
  await keys(c, Key.Control, Key.Enter);
  await keys(c, Key.Enter);
  await opened(c);
  await c.waitUntil(async () => await tracedLine(c) === 3, { timeout: TIMEOUT }).catch(() => {});
  t.is(await tracedLine(c), 3);
});

test('a key goes to a new tracer also if the Session gets the focus while it opens', async (t) => {
  const c = t.context.app.client;
  await line(c, "⎕FX 'foo' 'a←1' 'b←2'");
  await keys(c, Key.Enter);
  await line(c, 'foo⊣⎕DL .5');
  await keys(c, Key.Control, Key.Enter);
  await prompt(c, 0);
  await focusSessionMeanwhile(c);
  await keys(c, Key.Enter);
  await opened(c);
  await c.waitUntil(async () => await tracedLine(c) === 3, { timeout: TIMEOUT }).catch(() => {});
  t.is(await tracedLine(c), 3);
});

test('text goes to a new editor also if the Session gets the focus while it opens', async (t) => {
  const c = t.context.app.client;
  await line(c, "⎕ED'foo'⊣⎕DL .5");
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await focusSessionMeanwhile(c);
  await keys(c, 'xyz');
  await opened(c);
  await c.waitUntil(
    async () => (await openedText(c)).length === 7,
    { timeout: TIMEOUT },
  ).catch(() => {}); // the assertion shows what is there
  t.is(await openedText(c), ' fooxyz');
});

test('text typed before a line fails in a function is on the next line of the Session', async (t) => {
  const c = t.context.app.client;
  await line(c, "⎕FX 'foo' '⎕DL .5' '÷0'");
  await keys(c, Key.Enter);
  await line(c, 'foo');
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, 'abc');
  await opened(c);
  const start = Date.now();
  await ends(t, ['      abc']);
  t.true(Date.now() - start < 1500, 'the text does not wait for the tracer to get the focus');
});

test('a PF key pressed while a line runs acts once', async (t) => {
  const c = t.context.app.client;
  await setPFKey(c, 'abc');
  await line(c, '⎕DL .5');
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, Key.F2);
  await prompt(c, 1);
  await settle();
  t.deepEqual(await lastLines(c, 2), ['      ⎕DL .5', '      abc']);
});

test('all lines of a PF key are run or typed in full', async (t) => {
  const c = t.context.app.client;
  await setPFKey(c, "'one'<ER>'two'<ER>'three'");
  await line(c, '');
  await keys(c, Key.F2);
  await ends(t, ["      'one'", 'one', "      'two'", 'two', "      'three'"]);
});

test('Backward or Undo right after Enter brings back the line that was run', async (t) => {
  const c = t.context.app.client;
  await line(c, "'one'");
  await keys(c, Key.Enter);
  await ends(t, ['one', '      ']);
  await line(c, "'two'");
  await keys(c, Key.Enter);
  await keys(c, Key.Control, Key.Shift, Key.Backspace);
  await ends(t, ["      'two'", 'two', "      'two'"]);
});

test('Weak interrupt stops a line while there are keys to replay', async (t) => {
  const c = t.context.app.client;
  await line(c, '⎕DL 20');
  await keys(c, Key.Enter);
  await prompt(c, 0);
  await keys(c, '123');
  await c.execute(() => D.commands.WI());
  await prompt(c, 1);
  await ends(t, ['      123']);
});

test('Trace line leaves an answer to ⍞ in place', async (t) => {
  const c = t.context.app.client;
  await line(c, '⌽⍞');
  await keys(c, Key.Enter);
  await prompt(c, 4);
  await keys(c, 'abc');
  await keys(c, Key.Control, Key.Enter);
  await settle();
  await keys(c, 'd', Key.Enter);
  await ends(t, ['      ⌽⍞', 'abcd', 'dcba', '      ']);
});

// Reformat (<RD>) in the Session.
const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const timeout = 10000;
const lastLines = (c, n) => c.execute((count) => (
  D.ide.wins[0].me.getModel().getLinesContent().slice(-count)), n);
// From Enter until the next prompt, the Session is held, and refuses the text of `put`.
const ready = (c, type = 1) => c.waitUntil(
  () => c.execute((x) => (
    D.ide.promptType === x && !D.ide.wins[0].held
    && D.ide.quiescent() && !D.ide.silex.running()), type),
  { timeout, timeoutMsg: `no prompt of type ${type}` },
);
// Puts lines in the Session, in place of its last one, as pasting them does. The cursor goes to
// their end.
const put = (c, ...lines) => c.execute((text) => {
  const { me } = D.ide.wins[0];
  const l = me.getModel().getLineCount();
  me.focus();
  me.executeEdits('test', [{ range: new monaco.Range(l, 1, l, me.getModel().getLineMaxColumn(l)), text }]);
  me.setPosition({ lineNumber: me.getModel().getLineCount(), column: 1e4 });
}, lines.join('\n'));
// Puts the cursor n lines above the last one, or selects from there to the line `to` above it.
const goTo = (c, n, to = n) => c.execute((a, b) => {
  const { me } = D.ide.wins[0];
  const l = me.getModel().getLineCount();
  if (a === b) me.setPosition({ lineNumber: l - a, column: 8 });
  else me.setSelection(new monaco.Selection(l - a, 7, l - b, 1e4));
}, n, to);
const enter = async (c, type = 1) => {
  const count = () => c.execute(() => D.ide.wins[0].me.getModel().getLineCount());
  const before = await count();
  await keys(c, Key.Enter);
  await c.waitUntil(async () => await count() > before, { timeout, timeoutMsg: 'Enter did nothing' });
  await ready(c, type);
};
const reformat = (c) => c.execute(() => D.commands.RD(D.ide.wins[0].me));
// The last lines, once they are as expected or after two seconds.
const ends = async (t, expected, message) => {
  const c = t.context.app.client;
  await c.waitUntil(
    async () => JSON.stringify(await lastLines(c, expected.length)) === JSON.stringify(expected),
    { timeout: 2000 },
  ).catch(() => {});
  t.deepEqual(await lastLines(c, expected.length), expected, message);
};
// Waits for as long as a reformat takes several times, before a check that nothing changes.
const settle = () => new Promise((resolve) => { setTimeout(resolve, 500); });

const section = [
  '      :Section', '      x ← 1', '      loop: → end /⍨ x > 3', '      ⎕ ← x', '      x +← 1', '      → loop',
  '      end:', '      :EndSection',
];
const formattedSection = [
  '      :Section', '          x←1', '     loop:→end/⍨x>3', '          ⎕←x', '          x+←1', '          →loop',
  '     end:', '      :EndSection',
];

test('formats the input line and does not run it', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, '      a  ←  1 +2 ⋄ ⎕ ← a  ⍝  sum');
  await reformat(c);
  await ends(t, ['      a←1+2 ⋄ ⎕←a  ⍝  sum']);
  await settle();
  await ends(t, ['      a←1+2 ⋄ ⎕←a  ⍝  sum']);
  await enter(c);
  await ends(t, ['      a←1+2 ⋄ ⎕←a  ⍝  sum', '3', '      ']);
});

test('formats lines that were pasted as one block, with labels one place to the left', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, ...section);
  await reformat(c);
  await ends(t, formattedSection);
  await enter(c);
  await ends(t, [...formattedSection, '1', '2', '3', '      ']);
});

test('formats the whole block that the cursor is in after it has run', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, ...section);
  await enter(c);
  await ends(t, [...section, '1', '2', '3', '      ']);
  await goTo(c, 8);
  await reformat(c);
  await ends(t, [...formattedSection, '1', '2', '3', '      ']);
});

test('formats a namespace and the functions in it as an editor does', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, '      :Namespace', '      ⎕←1', '      ∇ r ← f  x', '      :If x', '      r ← 1', '      :EndIf', '      ∇', '      :EndNamespace');
  await reformat(c);
  await ends(t, [
    '      :Namespace', '          ⎕←1', '          ∇ r←f x', '            :If x', '                r←1', '            :EndIf',
    '          ∇', '      :EndNamespace',
  ]);
});

test('formats the line being typed in unfinished input as part of its block', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, '      f ← {');
  await enter(c, 3);
  await put(c, '      ⍵  +  1');
  await reformat(c);
  await ends(t, ['      f ← {', '          ⍵+1']);
  await enter(c, 3);
  await put(c, '      }');
  await enter(c);
  await put(c, '      f 2');
  await enter(c);
  await ends(t, ['      f 2', '3', '      ']);
});

test('formats only the selected lines', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, '      {', '      a ← 1', '      b ← 2', '      c ← 3', '      }');
  await goTo(c, 3, 2);
  await reformat(c);
  await ends(t, ['      {', '          a←1', '          b←2', '      c ← 3', '      }']);
});

test('formats the input lines in a selection, but not the output', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  for (const line of ["      ⎕  ←  'a  b'", "      'c'  ,  'd  e'"]) {
    await put(c, line);
    await enter(c);
  }
  await goTo(c, 4, 1);
  await reformat(c);
  await ends(t, ["      ⎕←'a  b'", 'a  b', "      'c','d  e'", 'cd  e', '      ']);
});

test('one Undo brings the lines back', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, ...section);
  await reformat(c);
  await ends(t, formattedSection);
  await c.execute(() => D.commands.UND(D.ide.wins[0].me));
  await ends(t, section);
});

test('the cursor stays at its character', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, '      abc  ←  1  +  2');
  await keys(c, Key.ArrowLeft, Key.ArrowLeft, Key.ArrowLeft);
  await reformat(c);
  await ends(t, ['      abc←1+2']);
  await keys(c, '9');
  await ends(t, ['      abc←1+92']);
});

test('leaves a user command, and the answer to a ⍞ request, as they are', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await put(c, '      ]disp   -x=1.50');
  await reformat(c);
  await settle();
  await ends(t, ['      ]disp   -x=1.50']);
  await put(c, '      x←⍞');
  await keys(c, Key.Enter);
  await ready(c, 4);
  await keys(c, 'a  +  b');
  await reformat(c);
  await settle();
  t.is((await lastLines(c, 1))[0].trim(), 'a  +  b');
});

for (const [what, lines] of [
  ['a function', ['      {', '         a  ←  1', '      }']],
  ['a namespace', ['      :Namespace', '         a  ←  1', '      :EndNamespace']],
]) {
  test(`only indents the code of ${what} if the interpreter is not to format code`, async (t) => {
    const c = t.context.app.client;
    await ready(c);
    await c.execute(() => { D.prf.ilf(0); D.prf.indent(3); });
    await put(c, ...lines.map((x) => `      ${x.trim()}`));
    await reformat(c);
    await ends(t, lines);
  });
}

test('shows no editor and leaves nothing in the workspace', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await c.execute(() => {
    window.windows = 0;
    new MutationObserver((records) => {
      window.windows += records.flatMap((x) => [...x.addedNodes])
        .filter((x) => x.querySelector && x.querySelector('.ride_win_me')).length;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await put(c, '      a  ←  1');
  await reformat(c);
  await ends(t, ['      a←1']);
  await put(c, '      :Namespace', '      a  ←  1', '      :EndNamespace');
  await reformat(c);
  await ends(t, ['      :Namespace', '          a  ←  1', '      :EndNamespace']);
  await ready(c);
  t.is(await c.execute(() => window.windows), 0, 'no window was added');
  t.is(await c.execute(() => Object.keys(D.ide.wins).length), 1);
  t.is(await c.execute(() => D.silex('≢⎕NL⍳16')), 0);
});

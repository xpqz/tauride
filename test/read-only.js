// What an editor or the tracer says when it does not take text, and how an array switches to array
// notation, in which it can be edited.
const test = require('ava');
const { Key } = require('webdriverio');
const { tauriOnly } = require('./_target');
const {
  tfw, keys, clickAt, doubleClick,
} = require('./_utils');

const floatingTest = tauriOnly(test, 'floating windows');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;

const prompt = (c, type) => c.waitUntil(
  () => c.execute(
    (x) => D.ide.promptType === x && D.ide.quiescent() && !(x && D.ide.inputOperation),
    type,
  ),
  { timeout: TIMEOUT, timeoutMsg: `no prompt type ${type}` },
);
const run = async (c, ...lines) => {
  for (const line of lines) {
    await prompt(c, 1);
    await c.execute((x) => D.ide.exec([`      ${x}`], 0), line);
  }
};
// Waits for an editor that shows the lines, and gives it the focus.
const shows = async (c, lines) => {
  const current = () => c.execute(() => {
    const w = Object.values(D.ide.wins).find((x) => (D.ide.floating || x.id) && x.me);
    return w && w.me.getModel() && !w.firstOpen ? w.me.getValue().split(/\r?\n/) : null;
  });
  await c.waitUntil(async () => {
    const now = await current();
    return !!now && (!lines || JSON.stringify(now) === JSON.stringify(lines));
  }, { timeout: TIMEOUT }).catch(async () => {
    throw new Error(`the editor shows ${JSON.stringify(await current())}, not ${JSON.stringify(lines)}`);
  });
  await c.execute(() => {
    Object.values(D.ide.wins).find((x) => (D.ide.floating || x.id) && x.me).focus();
  });
};
const open = async (c, expression, lines) => {
  await c.execute(() => { D.prf.floating(0); });
  await run(c, expression);
  await shows(c, lines);
  await prompt(c, 1);
};
const message = async (c, typed = 'x') => {
  if (typed) await keys(c, typed);
  const shown = () => c.execute(() => {
    const e = document.querySelector('.monaco-editor-overlaymessage .message');
    return e && e.textContent;
  });
  // Without a message, the assertion fails.
  await c.waitUntil(shown, { timeout: TIMEOUT }).catch(() => {});
  return shown();
};
const cursor = (c, lineNumber, column) => c.execute((position) => {
  Object.values(D.ide.wins).find((x) => x.id).me.setPosition(position);
}, { lineNumber, column });
const names = (c) => c.execute(
  () => Object.values(D.ide.wins).filter((x) => x.id).map((x) => x.name).sort(),
);
const opensToo = async (c, name) => {
  const isOpen = async () => (await names(c)).includes(name);
  await c.waitUntil(isOpen, { timeout: TIMEOUT }).catch(() => {});
  return names(c);
};

const trace = async (c) => {
  await run(c, "⎕FX 'foo' '⎕←1' '⎕←2'", "1 ⎕STOP 'foo'");
  await open(c, 'foo');
};

test('the tracer says how to edit', async (t) => {
  const c = t.context.app.client;
  await trace(c);
  t.is(await message(c), 'Tracer (to edit: Shift+Enter at the start of a line)');
});

test("the tracer names the user's own shortcut for Edit", async (t) => {
  const c = t.context.app.client;
  await trace(c);
  await c.execute(() => D.prf.keys({ ED: ['Ctrl+*'] }));
  t.is(await message(c), 'Tracer (to edit: Ctrl+* at the start of a line)');
});

test('the tracer suggests a double-click on a line number when Edit has no shortcut', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.prf.keys({ ED: [] }));
  await trace(c);
  t.is(await message(c), 'Tracer (to edit: double-click a line number)');
});

for (const [what, value, lines] of [
  ['a numeric matrix', '2 3⍴⍳6', ['1 2 3', '4 5 6']],
  ['a mixed array', "'a' 1", ['a 1']],
  ['a nested array', '1 2(3 4)', ['1 2  3 4']],
  ['a character scalar', "'a'", ['a']],
  ['a namespace without a script', '⎕NS⍬', ['#.[Namespace]']],
]) {
  test(`an editor for ${what} suggests array notation`, async (t) => {
    const c = t.context.app.client;
    await run(c, `v←${value}`);
    await open(c, ')ED v', lines);
    t.is(await message(c), 'Display form (try array notation)');
  });
}

test('an editor for text with line breaks in it suggests array notation', async (t) => {
  const c = t.context.app.client;
  await run(c, "v←('ab',(⎕UCS 10),'cd')'ef'");
  await open(c, ')ED v', ['ab␤cd', 'ef']);
  t.is(await message(c), 'Has line breaks (try array notation)');
});

for (const [what, value, lines] of [
  ['an object representation', "⎕OR 'f'", [' f←{⍵}']],
  ['a reference to the root', '#', ['#']],
  ['a reference to the session namespace', '⎕SE', ['⎕SE']],
]) {
  test(`an editor for ${what} says that it is uneditable`, async (t) => {
    const c = t.context.app.client;
    await run(c, 'f←{⍵}', `v←${value}`);
    await open(c, ')ED v', lines);
    t.is(await message(c), 'Uneditable');
  });
}

for (const [what, value, lines] of [
  ['a character matrix', '2 3⍴⎕A', ['ABC', 'DEF']],
  ['a function', '{⍵}', [' v←{⍵}']],
  ['a namespace script', "⎕FIX ':Namespace v' ':EndNamespace'", [':Namespace v', ':EndNamespace']],
]) {
  test(`${what} that is opened as read-only says so`, async (t) => {
    const c = t.context.app.client;
    await run(c, `v←${value}`);
    await open(c, "(⎕ED⍠'ReadOnly'1)'v'", lines);
    t.is(await message(c), 'Read-only');
  });
}

const APLAN = 262144; // the type of a window that shows array notation
const NUMBERS = 4;
const switches = async (c, type) => {
  await c.waitUntil(
    () => c.execute((x) => Object.values(D.ide.wins).find((w) => w.id).entityType === x, type),
    { timeout: TIMEOUT, timeoutMsg: `the editor did not switch to type ${type}` },
  );
  await prompt(c, 1);
  await shows(c);
};
const button = (c) => c.execute(() => Object.values(D.ide.wins).find((w) => w.id).EDA());

test('an array that is opened as read-only says so from when it was in array notation', async (t) => {
  const c = t.context.app.client;
  await run(c, 'v←1 2 3');
  await open(c, "(⎕ED⍠'ReadOnly'1)'v'", ['1 2 3']);
  await button(c);
  await switches(c, APLAN);
  t.is(await message(c), 'Read-only');
  await button(c);
  await switches(c, NUMBERS);
  await c.waitUntil(() => c.execute(() => !document.querySelector('.monaco-editor-overlaymessage')));
  t.is(await message(c), 'Read-only');
});

for (const [what, value] of [['a function', '{⍵}'], ['an array', '1 2 3']]) {
  test(`an editor for ${what} says that the interpreter is busy`, async (t) => {
    const c = t.context.app.client;
    await run(c, `v←${value}`);
    await open(c, ')ED v');
    await run(c, '⎕DL 5');
    await prompt(c, 0);
    await shows(c);
    t.is(await message(c), 'Busy');
  });
}

test('the reason is that of the value again when the interpreter is ready', async (t) => {
  const c = t.context.app.client;
  await run(c, 'v←1 2 3');
  await open(c, ')ED v');
  await run(c, '⎕DL .3');
  await prompt(c, 0);
  await prompt(c, 1);
  await shows(c);
  t.is(await message(c), 'Display form (try array notation)');
});

test('an editor says that the interpreter has disconnected', async (t) => {
  const c = t.context.app.client;
  await run(c, 'v←1 2 3');
  await open(c, ')ED v');
  await c.execute(() => D.ide.die());
  await shows(c);
  t.is(await message(c), 'Disconnected');
});

const edit = async (c, lineNumber, column) => {
  await cursor(c, lineNumber, column);
  await keys(c, Key.Shift, Key.Enter);
};
const clickNumber = async (c, clicks) => {
  const { x, y } = await c.execute(() => {
    const { dom } = Object.values(D.ide.wins).find((w) => w.id);
    const number = dom.querySelector('.margin-view-overlays .line-numbers').getBoundingClientRect();
    return { x: number.x + number.width / 2, y: number.y + number.height / 2 };
  });
  // Monaco counts clicks up to 400 ms apart as one, so the first two are sent together.
  await doubleClick(c, { x, y });
  if (clicks === 3) await clickAt(c, x, y);
};

for (const [how, act] of [
  ['Edit at the start of a line', (c) => edit(c, 1, 1)],
  ['a double-click on a line number', (c) => clickNumber(c, 2)],
]) {
  test(`${how} switches an array to array notation and back`, async (t) => {
    const c = t.context.app.client;
    await run(c, 'a←5', "v←'a' 1");
    await open(c, ')ED v', ['a 1']);
    await act(c);
    await shows(c, ["'a' 1"]);
    await act(c);
    await shows(c, ['a 1']);
    t.deepEqual(await names(c), ['v']);
  });

  test(`${how} switches text that can be edited to array notation and back`, async (t) => {
    const c = t.context.app.client;
    await run(c, 'foo←{⍵}', "v←'foo' 'goo'");
    await open(c, ')ED v', ['foo', 'goo']);
    await act(c);
    await shows(c, ['(', " 'foo'", " 'goo'", ')']);
    await act(c);
    await shows(c, ['foo', 'goo']);
    t.deepEqual(await names(c), ['v']);
  });

  test(`${how} keeps unsaved changes and says that they are in the way`, async (t) => {
    const c = t.context.app.client;
    await run(c, "v←'foo' 'goo'");
    await open(c, ')ED v', ['foo', 'goo']);
    await cursor(c, 1, 4);
    await keys(c, 'x');
    await shows(c, ['foox', 'goo']);
    await act(c);
    t.is(await message(c, ''), 'Unsaved changes (save first)');
    await new Promise((resolve) => { setTimeout(resolve, 500); }); // one that closes fades out
    t.is(await message(c, ''), 'Unsaved changes (save first)', 'the message stays');
    await shows(c, ['foox', 'goo']);
  });
}

test('a third click on a line number does not switch the array back', async (t) => {
  const c = t.context.app.client;
  await run(c, 'v←1 2⍴3 4');
  await open(c, ')ED v', ['3 4']);
  await clickNumber(c, 3);
  await switches(c, APLAN);
  await new Promise((resolve) => { setTimeout(resolve, 500); }); // it could switch back
  await prompt(c, 1);
  t.is(await c.execute(() => Object.values(D.ide.wins).find((w) => w.id).entityType), APLAN);
});

test('an array switches to array notation with the changes that are saved', async (t) => {
  const c = t.context.app.client;
  await run(c, "v←'foo' 'goo'");
  await open(c, ')ED v', ['foo', 'goo']);
  await cursor(c, 1, 4);
  await keys(c, 'x');
  await shows(c, ['foox', 'goo']);
  await c.execute(() => { const w = Object.values(D.ide.wins).find((x) => x.id); w.FX(w.me); });
  await c.waitUntil(
    () => c.execute(() => Object.values(D.ide.wins).find((x) => x.id).oText.startsWith('foox')),
    { timeout: TIMEOUT, timeoutMsg: 'not saved' },
  );
  await edit(c, 1, 1);
  await shows(c, ['(', " 'foox'", " 'goo'", ')']);
  t.pass();
});

test('Edit on a name further on in an array opens the name', async (t) => {
  const c = t.context.app.client;
  await run(c, 'a←5', "v←1 'a'");
  await open(c, ')ED v', ['1 a']);
  await edit(c, 1, 3);
  t.deepEqual(await opensToo(c, 'a'), ['a', 'v']);
});

floatingTest('a floating editor suggests array notation', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  await run(c, 'v←1 2 3');
  await prompt(c, 1);
  await c.execute(() => { D.prf.floating(1); });
  await run(c, ')ED v');
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
      await c.switchToWindow(handle);
      if (await c.execute(() => typeof D !== 'undefined' && !!D.ide && D.ide.floating
        && Object.values(D.ide.wins).some((w) => w.name === 'v' && w.me && !w.firstOpen
          && w.me.getValue() === '1 2 3' && w.me.hasTextFocus()))) return true;
    }
    return false;
  }, { timeout: TIMEOUT, timeoutMsg: 'no floating editor' });
  t.is(await message(c), 'Display form (try array notation)');
});

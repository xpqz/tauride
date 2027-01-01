// What happens to the lines below one that gives an error, when several lines run with one Enter.
const test = require('ava');
const { Key } = require('webdriverio');
const { target, tauriOnly } = require('./_target');
const { tfw, keys } = require('./_utils');

const tauriTest = tauriOnly(test, 'pasted definitions that are fixed with ⎕FX');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;

const prompt = (c, type = 1) => c.waitUntil(
  () => c.execute((x) => D.ide.promptType === x && D.ide.quiescent() && !D.ide.pending.length
    && !D.ide.inputOperation, type),
  { timeout: TIMEOUT, timeoutMsg: `no prompt type ${type}` },
);
const busy = (c) => c.waitUntil(
  () => c.execute(() => D.ide.promptType === 0),
  { timeout: TIMEOUT, timeoutMsg: 'the interpreter did not get busy' },
);
const choose = (c, x) => c.execute((value) => { D.prf.afterError(value); }, x);
// Runs lines that are not part of the test.
const run = async (c, ...lines) => {
  for (const line of lines) {
    await prompt(c);
    await c.execute((x) => D.ide.exec([`      ${x}`], 0), line);
  }
  await prompt(c);
};
// Puts lines at the prompt, with the cursor at the end.
const type = (c, ...lines) => c.execute((text) => {
  const se = D.ide.wins[0];
  const model = se.me.getModel();
  const line = model.getLineCount();
  se.focus();
  se.me.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
  se.insert(text);
}, lines.map((x, i) => (i ? `      ${x}` : x)).join('\n'));
const enter = async (c, ...lines) => {
  await type(c, ...lines);
  await keys(c, Key.Enter);
};
// The line of the cursor, and the column.
const cursor = (c) => c.execute(() => {
  const { me } = D.ide.wins[0];
  const { lineNumber, column } = me.getPosition();
  return [me.getModel().getLineContent(lineNumber), column];
});
const session = (c) => c.execute(() => D.ide.wins[0].me.getModel().getLinesContent());
const shows = (c, line) => c.waitUntil(
  async () => (await session(c)).includes(line),
  { timeout: TIMEOUT, timeoutMsg: `the Session does not show ${line}` },
);
// The lines below the output, once there is a prompt.
const below = async (c, output, p = 1) => {
  await shows(c, output);
  await prompt(c, p);
  const lines = await session(c);
  return lines.slice(lines.lastIndexOf(output) + 1);
};
// Typed text gets into the Session one key at a time.
const ends = async (t, expected) => {
  const c = t.context.app.client;
  const last = async () => (await session(c)).slice(-expected.length);
  await c.waitUntil(async () => (await last()).join('\n') === expected.join('\n'), { timeout: TIMEOUT })
    .catch(() => {}); // the assertion shows what is there
  await prompt(c);
  t.deepEqual(await last(), expected);
};
const DIVIDE = ['DOMAIN ERROR: Divide by zero', '      ÷0', '      ∧'];

test('by default, the lines below an error are not run and not kept', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await enter(c, '10+1', '÷0', '20+2');
  t.deepEqual(await below(c, DIVIDE[0]), [...DIVIDE.slice(1), '      ']);
});

test('Keep puts the lines below an error on the input line, not run', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, '10+1', '÷0', '20+2', '30+3');
  t.deepEqual(await below(c, DIVIDE[0]), [...DIVIDE.slice(1), '      20+2', '      30+3']);
  t.true(await c.execute(() => D.ide.wins[0].me.hasTextFocus()));
});

test('with Keep, the cursor is where it was when Enter was pressed', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await type(c, '10+1', '÷0', '20+2', '30+3');
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.setPosition({ lineNumber: me.getModel().getLineCount() - 1, column: 9 });
  });
  await keys(c, Key.Enter);
  await below(c, DIVIDE[0]);
  t.deepEqual(await cursor(c), ['      20+2', 9]);
});

test('with Keep, the cursor is at the end of the lines if it was on a line that has run', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await type(c, '10+1', '÷0', '20+2', '30+3');
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.setPosition({ lineNumber: me.getModel().getLineCount() - 2, column: 8 });
  });
  await keys(c, Key.Enter);
  await below(c, DIVIDE[0]);
  t.deepEqual(await cursor(c), ['      30+3', 11]);
});

test('Keep has the cursor in view when the lines do not fit in the Session', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await type(c, '÷0', '20+2', ...Array(100).fill('1'));
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.setPosition({ lineNumber: me.getModel().getLineCount() - 100, column: 9 });
  });
  await keys(c, Key.Enter);
  t.is((await below(c, DIVIDE[0])).length, 103);
  t.deepEqual(await cursor(c), ['      20+2', 9]);
  t.true(await c.execute(() => {
    const { me } = D.ide.wins[0];
    const { lineNumber } = me.getPosition();
    const [first] = me.getVisibleRanges();
    return lineNumber >= first.startLineNumber && lineNumber <= first.endLineNumber;
  }));
});

test('with Keep, Enter runs the corrected line and then the lines that were kept', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, 'a←1', 'a+←÷0', 'a+←10', 'a');
  await below(c, DIVIDE[0]);
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    const line = me.getModel().getLinesContent().indexOf('      a+←÷0') + 1;
    me.setPosition({ lineNumber: line, column: 12 });
  });
  await keys(c, Key.Backspace, Key.Backspace, '5');
  await keys(c, Key.Enter);
  await shows(c, '16');
  const lines = (await session(c)).slice(-8);
  await prompt(c);
  t.deepEqual(lines.filter((x) => /\S/.test(x)).slice(-4), ['      a+←5', '      a+←10', '      a', '16']);
});

test('with Keep, the lines are in the Session when an error opens the tracer', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'keep');
  await run(c, "⎕FX 'foo' '÷0'");
  await enter(c, 'foo', '20+2');
  await c.waitUntil(() => c.execute(() => !!D.ide.tracer()), { timeout: TIMEOUT, timeoutMsg: 'no tracer' });
  t.deepEqual(await below(c, 'foo[1] ÷0'), ['       ∧', '      20+2']);
});

test('with Keep, the lines that a ⎕ prompt was to get are kept there', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, 'b←1+⎕', '÷0', '20+2');
  t.deepEqual(await below(c, DIVIDE[0], 2), [...DIVIDE.slice(1), '⎕:', '      20+2']);
  await keys(c, Key.Enter);
  await prompt(c);
  await run(c, '⎕←b');
  await shows(c, '23');
  t.pass();
});

test('with Keep, what is typed before the error goes below the kept lines, not run', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, '⎕DL 1 ⋄ ÷0', '20+2');
  await busy(c);
  await keys(c, '40+4');
  await keys(c, Key.Enter);
  await keys(c, '50+5');
  await ends(t, ['      20+2', '      40+4', '      50+5']);
});

test('with Keep, a line typed before an error does not run if no other lines were left', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, '⎕DL 1 ⋄ ÷0');
  await busy(c);
  await keys(c, '40+4');
  await keys(c, Key.Enter);
  await ends(t, ['      ⎕DL 1 ⋄ ÷0', '              ∧', '      40+4', '      ']);
});

test('with Keep, a line typed ahead runs if there is no error', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, '⎕DL 1');
  await busy(c);
  await keys(c, '40+4');
  await keys(c, Key.Enter);
  await shows(c, '44');
  t.pass();
});

// A weak interrupt ends ⎕DL without an error.
for (const [choice, does, kept] of [
  ['discard', 'discards', ['      ']],
  ['keep', 'keeps', ['      20+2', '      30+3']],
  ['run', 'keeps', ['      20+2', '      30+3']],
]) {
  test(`an interrupt of ⎕DL ${does} the lines below it, with ${choice}`, async (t) => {
    const c = t.context.app.client;
    await prompt(c);
    await choose(c, choice);
    await enter(c, '⎕DL 30', '20+2', '30+3');
    await busy(c);
    await c.execute(() => { D.commands.WI(); });
    t.deepEqual(await below(c, '      ⎕DL 30'), kept);
  });
}

test('after an interrupt, the next lines run as usual', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, '⎕DL 30');
  await busy(c);
  await c.execute(() => { D.commands.WI(); });
  await prompt(c);
  await enter(c, '10+1', '20+2');
  t.deepEqual(await below(c, '      10+1'), ['11', '      20+2', '22', '      ']);
});

// What Backward puts on the last line.
const back = async (c) => {
  await c.execute(() => { D.commands.BK(D.ide.wins[0].me); });
  return (await session(c)).at(-1);
};

test('Backward goes through lines that ran together from the last to the first', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await enter(c, '10+1', '÷0', '20+2');
  await below(c, DIVIDE[0]);
  t.deepEqual([await back(c), await back(c), await back(c)], ['      20+2', '      ÷0', '      10+1']);
});

test('lines that are kept are not in the history until they run', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'keep');
  await enter(c, '10+1', '÷0', '20+2', '30+3');
  await below(c, DIVIDE[0]);
  t.deepEqual([await back(c), await back(c)], ['      ÷0', '      10+1']);
  await c.execute(() => { D.commands.FD(D.ide.wins[0].me); D.commands.FD(D.ide.wins[0].me); });
  await keys(c, Key.Enter);
  await shows(c, '33');
  await prompt(c);
  t.deepEqual([await back(c), await back(c), await back(c)], ['      30+3', '      20+2', '      ÷0']);
});

test('Run goes on with the lines below an error', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  await choose(c, 'run');
  await enter(c, '÷0', '⎕EN', '÷0', '20+2');
  t.deepEqual(await below(c, '11'), [
    '      ÷0', ...DIVIDE, '      20+2', '22', '      ',
  ]);
});

test('with Run, the lines below run while the function with the error is suspended', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'run');
  await run(c, "⎕FX 'foo;local' 'local←41' '÷0'");
  await enter(c, 'foo', 'local+1');
  await shows(c, '42');
  await prompt(c);
  t.pass();
});

for (const [what, before, line, stop] of [
  ['an interrupt', "⎕FX 'foo' '→1'", 'foo[1]', () => { D.commands.WI(); }],
  ['a stop', "⎕FX 'foo' '⎕←1'", 'foo[1]'],
]) {
  test(`with Run, the lines below are kept, not run, after ${what}`, async (t) => {
    const c = t.context.app.client;
    await choose(c, 'run');
    await run(c, before, ...(stop ? [] : ["1 ⎕STOP 'foo'"]));
    await enter(c, 'foo', '20+2');
    if (stop) {
      await busy(c);
      await c.execute(stop);
    }
    t.deepEqual(await below(c, line), ['      20+2']);
  });
}

for (const choice of ['keep', 'run']) {
  tauriTest(`with ${choice}, a listing that was not fixed in full is kept as it was typed`, async (t) => {
    const c = t.context.app.client;
    await prompt(c);
    await choose(c, choice);
    const listing = ['∇ foo', '[1]  ⎕←1', '∇', '20+2'];
    // The error is in one of the lines with which Ride fixes the listing.
    await c.execute(() => {
      const { send } = D;
      D.send = (name, x) => {
        const fails = name === 'Execute' && x.text.includes('←,(⊂');
        send(name, fails ? { ...x, text: '÷0\n' } : x);
      };
    });
    await enter(c, ...listing);
    t.deepEqual((await below(c, DIVIDE[0])).slice(-4), listing.map((x) => `      ${x}`));
  });
}

test('the choice is in Preferences', async (t) => {
  const c = t.context.app.client;
  await prompt(c);
  // On the desktop, Preferences is a window of its own.
  await c.execute(() => { D.prf_ui('code'); });
  if (target !== 'zf') {
    await c.waitUntil(() => c.execute(() => !!(D.prf_bw && D.prf_bw.socket)), { timeout: TIMEOUT });
    await c.switchToWindow(await c.execute(() => D.prf_bw.win.label));
  }
  await c.waitUntil(
    () => c.execute(() => !I.prf_dlg.hidden && I.code_err_discard.offsetWidth > 0),
    { timeout: TIMEOUT, timeoutMsg: 'the choice did not appear' },
  );
  const checked = () => c.execute(() => ['discard', 'keep', 'run']
    .filter((x) => I[`code_err_${x}`].checked));
  t.deepEqual(await checked(), ['discard']);
  await c.execute(() => { I.code_err_keep.click(); });
  t.deepEqual(await checked(), ['keep']);
  await c.execute(() => { I.prf_dlg_ok.click(); });
  await c.waitUntil(
    () => c.execute(() => D.prf.afterError() === 'keep'),
    { timeout: TIMEOUT, timeoutMsg: 'the choice was not saved' },
  );
});

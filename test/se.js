const test = require('ava');
const { Key } = require('webdriverio');
const {
  sessionLastLines, inWin, tfw, keys,
} = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

async function waitForLines(c, expected) {
  let lines;
  try {
    await c.waitUntil(async () => {
      lines = await c.execute(sessionLastLines, expected.length + 3);
      return JSON.stringify(lines.slice(-expected.length)) === JSON.stringify(expected);
    }, { timeout: 10000, timeoutMsg: `Session did not produce ${JSON.stringify(expected)}` });
  } catch (error) {
    error.message += `; last lines ${JSON.stringify(lines)}`;
    throw error;
  }
}

// Counts the interpreter's ready prompts from the protocol log. D.ide.promptType
// still reads 1 between a key that starts work and the interpreter's reply, so
// it cannot tell that the work has finished.
async function countPrompts(c) {
  await c.execute(() => {
    if (window.readyPrompts !== undefined) return;
    window.readyPrompts = 0;
    nodeRequire(`${__dirname}/src/cn`).addLogListener((x) => {
      if (x.includes('recv ["SetPromptType",{"type":1}]')) window.readyPrompts += 1;
    });
  });
  return c.execute(() => window.readyPrompts);
}

// Presses `keys` and waits until the interpreter has answered with a ready
// prompt and Ride has handled every message before it. A key sent earlier can
// be dropped, since Ride may still treat the interpreter as busy (#233).
async function keysThenReady(c, ...pressed) {
  const before = await countPrompts(c);
  await keys(c, ...pressed);
  await c.waitUntil(
    async () => c.execute((n) => window.readyPrompts > n
      && D.ide.quiescent() && D.ide.promptType === 1, before),
    { timeout: 10000, timeoutMsg: `Ride did not become ready after ${JSON.stringify(pressed)}` },
  );
}

test(
  'se-simple-expression',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    await keys(c, '1 2 3+4 5 6');
    await waitForLines(c, ['      1 2 3+4 5 6']);
    let r = await c.execute(sessionLastLines, 1);
    t.is(r[0], '      1 2 3+4 5 6');
    await keys(c, Key.Enter);
    await waitForLines(c, ['      1 2 3+4 5 6', '5 7 9', '      ']);
    r = await c.execute(sessionLastLines, 3);
    t.deepEqual(r, [
      '      1 2 3+4 5 6',
      '5 7 9',
      '      ',
    ]);
  },
);

test(
  'se-prefix-completion',
  async (t) => {
    const { app } = t.context;
    const c = app.client;
    let r;

    await c.execute(() => { D.prf.prefixKey('<'); });
    await keys(c, '<a');
    await keys(c, '<s');
    await keys(c, '<d');
    await keys(c, '<w');
    await waitForLines(c, ['      ⍺⌈⌊⍵']);
    r = await c.execute(sessionLastLines, 1);
    t.is(r[0], '      ⍺⌈⌊⍵');
    await c.execute(inWin, 0, '<QT>');
    await keys(c, '<');
    await keys(c, Key.Shift, 'p');
    await keys(c, '<');
    await keys(c, Key.Shift, 'o');
    await waitForLines(c, ['      ⍣⍥']);
    r = await c.execute(sessionLastLines, 1);
    t.is(r[0], '      ⍣⍥');
  },
);

test(
  'se-type-ahead',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    await c.execute(() => { D.prf.prefixKey('<'); });
    await keys(c, '<l');
    await keys(c, 'DL 1', Key.Enter);
    await c.waitUntil(async () => c.execute(() => D.ide.wins[0].promptType === 0), { timeout: 10000, timeoutMsg: 'Interpreter did not enter the delay' });
    await keys(c, '<i');
    await keys(c, '6', Key.Enter);
    await waitForLines(c, ['      ⍳6', '1 2 3 4 5 6', '      ']);
    const r = await c.execute(sessionLastLines, 3);
    t.deepEqual(r, [
      '      ⍳6',
      '1 2 3 4 5 6',
      '      ',
    ]);
  },
);

test(
  'se-quad-output-while-tracing',
  async (t) => {
    const { app } = t.context;
    const c = app.client;
    let r;

    await c.execute(() => { D.prf.prefixKey('<'); });
    await keys(c, '<l');
    await keys(c, "FX 'f' '<l");
    await keys(c, '<[');
    await keysThenReady(c, "''hello'''", Key.Enter);
    await keysThenReady(c, 'f', Key.Enter);
    await waitForLines(c, ['      f', 'hello', '      ']);
    r = await c.execute(sessionLastLines, 3);
    t.deepEqual(r, [
      '      f',
      'hello',
      '      ',
    ]);

    await keys(c, 'f');
    await keysThenReady(c, Key.Control, Key.Enter);
    const editTrace = await c.$('#ide .ride_win.edit_trace');
    await editTrace.waitForExist();
    await keysThenReady(c, Key.Control, Key.Enter);
    await keys(c, Key.Enter);
    await editTrace.waitForExist({ reverse: true });
    await waitForLines(c, ['      f', 'hello', '      ']);
    r = await c.execute(sessionLastLines, 3);
    t.deepEqual(r, [
      '      f',
      'hello',
      '      ',
    ]);
  },
);

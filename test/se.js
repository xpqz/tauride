const test = require('ava');
const { Key } = require('webdriverio');
const {
  sessionLastLines, inWin, tfw, keys,
} = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'src/cn via nodeRequire');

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
// prompt and Ride has handled every message before it. A key that starts work
// while the interpreter is still busy is dropped.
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

// keysThenReady counts prompts through nodeRequire of src/cn.
tauriTest(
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

tauriTest(
  'a command sent while Ride catches up with the interpreter reaches it',
  async (t) => {
    const c = t.context.app.client;
    await c.waitUntil(
      async () => c.execute(() => D.ide.promptType === 1 && D.ide.quiescent()),
      { timeout: 10000, timeoutMsg: 'Session was not ready' },
    );
    // A window opening blocks Ride's message queue, so the interpreter's
    // SetPromptType {type:1} that follows a busy prompt waits there while the
    // user can already press a key.
    await c.execute(() => {
      window.sentStack = false;
      nodeRequire(`${__dirname}/src/cn`).addLogListener((x) => {
        if (x.includes('send ["GetSIStack"')) window.sentStack = true;
      });
      D.ide.handlers.SetPromptType.call(D.ide, { type: 0 });
      D.ide.block();
      D.recv('SetPromptType', { type: 1 });
      D.send('GetSIStack', {});
      D.ide.unblock();
    });
    await c.waitUntil(async () => c.execute(() => window.sentStack), {
      timeout: 5000, timeoutMsg: 'GetSIStack was dropped',
    }).catch(() => {});
    t.true(await c.execute(() => window.sentStack), 'GetSIStack reached the interpreter');
    t.true(await c.execute(() => D.ide.promptType === 1), 'the queued prompt was handled');
  },
);

tauriTest(
  'a command held while Ride catches up is not sent after a disconnect',
  async (t) => {
    const c = t.context.app.client;
    await c.waitUntil(
      async () => c.execute(() => D.ide.promptType === 1 && D.ide.quiescent()),
      { timeout: 10000, timeoutMsg: 'Session was not ready' },
    );
    await c.execute(() => {
      window.sentStack = false;
      nodeRequire(`${__dirname}/src/cn`).addLogListener((x) => {
        if (x.includes('send ["GetSIStack"')) window.sentStack = true;
      });
      D.ide.handlers.SetPromptType.call(D.ide, { type: 0 });
      D.ide.block();
      D.recv('SetPromptType', { type: 1 });
      D.send('GetSIStack', {});
      D.ide.die();
      D.ide.unblock();
    });
    await new Promise((resolve) => { setTimeout(resolve, 1000); });
    t.false(await c.execute(() => window.sentStack), 'GetSIStack was not sent');
  },
);

test('the log that the interpreter sends to a new connection shows no silent lines', async (t) => {
  const c = t.context.app.client;
  const text = () => c.execute(() => D.ide.wins[0].me.getValue());
  const count = (x) => x.split('the end').length - 1;
  t.is((await c.execute(() => D.silex('⍳60'))).length, 60); // longer than a line of the Session
  await keys(c, "'the',' end'", Key.Enter);
  await c.waitUntil(async () => count(await text()) === 1 && c.execute(() => D.ide.canRunOutputCommand()), { timeout: 10000, timeoutMsg: 'the line did not run' });
  await c.execute(() => D.send('GetLog', { format: 'json' }));
  await c.waitUntil(async () => count(await text()) === 2, { timeout: 10000, timeoutMsg: 'no log came' });
  t.notRegex(await text(), /RIDE:|58 59 60|58,59,60|⍳60/);
});

test('Trace line on a blank input line leaves the Session ready for commands (#271)', async (t) => {
  const c = t.context.app.client;
  await c.waitUntil(() => c.execute(() => D.ide.canRunOutputCommand()), { timeout: 10000, timeoutMsg: 'not ready at start' });
  await c.execute(() => D.commands.TC(D.ide.wins[0].me));
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  t.true(await c.execute(() => D.ide.canRunOutputCommand()), 'commands that need a ready prompt still run');
  for (const cmd of ['TC', 'IT']) {
    await c.execute((x) => D.commands[x](D.ide.wins[0].me), cmd);
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    const result = await c.execute(() => Promise.race([
      D.silex('2+2').then((r) => JSON.stringify(r), (e) => `error ${e.message}`),
      new Promise((resolve) => { setTimeout(() => resolve('timed out'), 5000); }),
    ]));
    t.is(result, '4', `a silent evaluation finishes after ${cmd} on a blank line`);
  }
});

test('Undo after several lines are pasted leaves no empty lines', async (t) => {
  const c = t.context.app.client;
  await c.waitUntil(() => c.execute(() => D.ide.canRunOutputCommand()), { timeout: 10000, timeoutMsg: 'not ready at start' });
  // The text of the Session has the line ends of the platform.
  const text = () => c.execute(() => D.ide.wins[0].me.getModel().getLinesContent().join('\n'));
  const before = await text();
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.trigger('test', 'paste', { text: '1+2\n3+4\n5+6' });
  });
  t.is(await text(), `${before}1+2\n3+4\n5+6`);
  await c.execute(() => D.commands.UND(D.ide.wins[0].me));
  t.is(await text(), before);
});

test('text of earlier lines that is deleted leaves empty lines', async (t) => {
  const c = t.context.app.client;
  await c.waitUntil(() => c.execute(() => D.ide.canRunOutputCommand()), { timeout: 10000, timeoutMsg: 'not ready at start' });
  const lines = () => c.execute(() => D.ide.wins[0].me.getModel().getLinesContent());
  const before = await lines();
  await c.execute(() => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.setSelection({
      startLineNumber: 1, startColumn: 1, endLineNumber: 3, endColumn: 1,
    });
    me.trigger('test', 'deleteLeft');
  });
  t.is((await lines()).length, before.length);
  await c.execute(() => D.commands.UND(D.ide.wins[0].me));
  t.deepEqual((await lines()).filter((x) => x.trim()), before.filter((x) => x.trim()));
});

const test = require('ava');
const { Key } = require('webdriverio');
const {
  sessionLastLines, tfw, keys, readClipboard,
} = require('./_utils');
const { tauriOnly } = require('./_target');

const clipboardTest = tauriOnly(test, 'OS clipboard');
const floatingTest = tauriOnly(test, 'floating windows');

tfw.init({ src: 'ed', interpreter: true });

async function waitForEditor(c) {
  await c.waitUntil(async () => c.execute(
    () => Object.values(D.ide.wins).some(
      (w) => w !== D.ide.wins[0]
        && !w.firstOpen
        && w.me
        && w.me.getModel()
        && w.me.getLayoutInfo().width > 0
        && w.me.hasTextFocus()
        && w.dom.contains(document.activeElement)
        && D.ide.focusedWin === w,
    ),
  ), {
    timeout: 10000, timeoutMsg: 'Editor did not become ready',
  });
}

async function waitForPrompt(c) {
  await c.waitUntil(
    async () => c.execute(
      () => D.ide.wins[0].promptType === 1
        && D.ide.wins[0].me.hasTextFocus()
        && D.ide.wins[0].dom.contains(document.activeElement),
    ),
    { timeout: 10000 },
  );
}

async function executeExpression(c, expression) {
  await keys(c, expression);
  await c.waitUntil(async () => (await c.execute(sessionLastLines, 1))[0] === `      ${expression}`, { timeout: 10000 });
  const lines = await c.execute(() => D.ide.wins[0].me.getModel().getLineCount());
  await keys(c, Key.Enter);
  await c.waitUntil(async () => c.execute((before) => {
    const session = D.ide.wins[0];
    return session.promptType === 1 && session.me.getModel().getLineCount() > before;
  }, lines), { timeout: 10000, timeoutMsg: 'Interpreter did not finish the expression' });
}

async function copiedText(c, expected, suffix = false) {
  let text;
  try {
    await c.waitUntil(async () => {
      text = await readClipboard();
      return suffix ? text.endsWith(expected) : text === expected;
    }, { timeout: 10000, timeoutMsg: 'Native clipboard did not receive the copied text' });
  } catch (error) {
    error.message += `; expected${suffix ? ' suffix' : ''} ${JSON.stringify(expected)}, actual ${JSON.stringify(text)}`;
    throw error;
  }
  return text;
}

// Reads the OS clipboard.
clipboardTest(
  'ed-uses-os-eol',
  async (t) => {
    const { app } = t.context;
    const c = app.client;
    let text;

    await c.execute(() => {
      D.prf.prefixKey('<');
      D.prf.ilf(0);
      D.prf.ime(0);
      D.prf.indent(-1);
      D.prf.indentOnOpen(0);
    });
    const [mac, win] = (await c.execute(() => [D.mac, D.win]));
    const eol = win ? '\r\n' : '\n';
    const cc = mac ? Key.Command : Key.Control;

    await keys(c, ')ED <]');
    await keys(c, ' ls', Key.Enter);

    const editTrace = await c.$('#ide .ride_win.edit_trace');
    await editTrace.waitForExist();
    await waitForEditor(c);

    await keys(c, 'A', Key.Enter, 'A');
    await keys(c, cc, 'a');
    await keys(c, cc, 'c');
    await keys(c, Key.Escape);
    text = await copiedText(c, `A${eol}A`);
    t.is(text, `A${eol}A`);

    await editTrace.waitForExist({ reverse: true });
    await waitForPrompt(c);

    const rideWin = await c.$('#ide .ride_win');
    await rideWin.waitForExist();

    await keys(c, ')ED f', Key.Enter);
    await editTrace.waitForExist();
    await waitForEditor(c);

    await keys(c, Key.Enter, '2');
    await keys(c, cc, 'a');
    await keys(c, cc, 'c');
    await keys(c, Key.Escape);
    text = await copiedText(c, `f${eol}2`);
    t.is(text, `f${eol}2`);

    await editTrace.waitForExist({ reverse: true });
    await waitForPrompt(c);

    await keys(c, ')ED f', Key.Enter);

    await editTrace.waitForExist();
    await waitForEditor(c);
    const reopenedLines = await c.execute(() => Object.values(D.ide.wins)
      .find((w) => w.name === 'f' && w.me).me.getModel().getLinesContent());
    t.deepEqual(reopenedLines.map((line) => line.trimStart()), ['f', '2']);
    const reopenedText = reopenedLines.join(eol);
    const clipboardSentinel = 'before reopened f copy';
    await c.execute((value) => navigator.clipboard.writeText(value), clipboardSentinel);
    await copiedText(c, clipboardSentinel);

    await keys(c, cc, 'a');
    await keys(c, cc, 'c');
    await keys(c, Key.Escape);
    text = await copiedText(c, reopenedText);
    t.is(text, reopenedText);
  },
);

floatingTest(
  'ed-commands-via-pfkeys',
  async (t) => {
    const { app } = t.context;
    const c = app.client;
    const mac = (await c.execute(() => {
      const pf = D.prf.pfkeys();
      pf[2] = '<AO>';
      D.prf.pfkeys(pf);
      return D.mac;
    }));
    const cc = mac ? Key.Command : Key.Control;
    let text;

    await keys(c, ')ED f', Key.Enter);

    const editTrace = await c.$('#ide .ride_win.edit_trace');
    await editTrace.waitForExist();
    await waitForEditor(c);
    await keys(c, Key.Enter, 'ab');
    await keys(c, Key.F2);
    await keys(c, cc, 'a');
    await keys(c, cc, 'c');
    await keys(c, Key.Escape);
    text = await copiedText(c, '⍝  ab', true);
    t.is(text.slice(-5), '⍝  ab');

    await editTrace.waitForExist({ reverse: true });
    await waitForPrompt(c);
    await c.execute(() => { D.prf.floating(1); });
    const main = await c.getWindowHandle();
    await keys(c, ')ED g', Key.Enter);
    // Find g in the reused pool webview; the newest handle is its empty replacement.
    await c.waitUntil(async () => {
      for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
        await c.switchToWindow(handle);
        const ready = await c.execute(() => typeof D !== 'undefined' && D.ide
          && Object.values(D.ide.wins).some((w) => w !== D.ide.wins[0]
            && w.name === 'g' && w.me && w.me.getModel()
            && w.me.getModel().getLineContent(1).trim() === 'g'));
        if (ready) return true;
      }
      return false;
    }, { timeout: 10000, timeoutMsg: 'Floating g editor did not initialize' });
    await waitForEditor(c);
    await keys(c, Key.Enter, 'cd', Key.F2);
    await keys(c, cc, 'a');
    await keys(c, cc, 'c');
    await keys(c, Key.Escape);
    text = await copiedText(c, '⍝  cd', true);
    t.is(text.slice(-5), '⍝  cd');
  },
);

test(
  'ed-set-stops-in-traced-script',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    await c.execute(() => {
      D.prf.ilf(0);
      D.prf.indentOnOpen(0);
      const pf = D.prf.pfkeys();
      pf[2] = '<BP>';
      D.prf.pfkeys(pf);
      return D.mac;
    });

    await executeExpression(c, "⎕FIX ':Namespace Sol' '∇ foo' '⍝' '⍝' '⍝' '⍝' '∇' ':EndNamespace'");
    await waitForPrompt(c);
    await keys(c, 'Sol.foo');
    await keys(c, Key.Control, Key.Enter);

    const editTrace = await c.$('#ide .ride_win.edit_trace');
    await editTrace.waitForExist();
    await waitForEditor(c);

    await keys(c, Key.F2);
    await c.waitUntil(async () => c.execute(() => Object.values(D.ide.wins).some((w) => w.me && w.me.getModel().getAllDecorations().some((d) => d.options.glyphMarginClassName === 'breakpoint'))), { timeout: 10000, timeoutMsg: 'Breakpoint decoration did not appear' });
    await keys(c, Key.Escape);

    const rideWin = await c.$('#ide .ride_win');
    await rideWin.waitForExist();

    await editTrace.waitForExist({ reverse: true });
    await waitForPrompt(c);
    await keys(c, "⎕STOP 'Sol.foo'", Key.Enter);
    await c.waitUntil(async () => (await c.execute(sessionLastLines, 2))[0] === '1', { timeout: 10000 });
    const r = await c.execute(sessionLastLines, 2);
    t.is(r[0], '1');
  },
);

test(
  'ed-set-stops-in-traced-script-with-ilf',
  async (t) => {
    const { app } = t.context;
    const c = app.client;

    await c.execute(() => {
      D.prf.ilf(1);
      D.prf.indentOnOpen(1);
      const pf = D.prf.pfkeys();
      pf[2] = '<BP>';
      D.prf.pfkeys(pf);
      return D.mac;
    });

    await executeExpression(c, "⎕FIX ':Namespace Sol' '∇ foo' '⍝' '⍝' '⍝' '⍝' '∇' ':EndNamespace'");
    await waitForPrompt(c);
    await keys(c, 'Sol.foo');
    await keys(c, Key.Control, Key.Enter);

    const editTrace = await c.$('#ide .ride_win.edit_trace');
    await editTrace.waitForExist();
    await waitForEditor(c);

    await keys(c, Key.F2);
    await c.waitUntil(async () => c.execute(() => Object.values(D.ide.wins).some((w) => w.me && w.me.getModel().getAllDecorations().some((d) => d.options.glyphMarginClassName === 'breakpoint'))), { timeout: 10000, timeoutMsg: 'Breakpoint decoration did not appear' });
    await keys(c, Key.Escape);

    const rideWin = await c.$('#ide .ride_win');
    await rideWin.waitForExist();

    await editTrace.waitForExist({ reverse: true });
    await waitForPrompt(c);
    await keys(c, "⎕STOP 'Sol.foo'", Key.Enter);
    await c.waitUntil(async () => (await c.execute(sessionLastLines, 2))[0] === '1', { timeout: 10000 });
    const r = await c.execute(sessionLastLines, 2);
    t.is(r[0], '1');
  },
);

test(
  'the first prompt after the session log leaves an open editor its focus',
  async (t) => {
    const c = t.context.app.client;
    await keys(c, ')ED f', Key.Enter);
    await waitForEditor(c);
    // The log reply can arrive after the first prompt, and the next prompt
    // can then come while an editor has the focus.
    await c.execute(() => {
      D.ide.handlers.ReplyGetLog.call(D.ide, { result: [] });
      D.ide.handlers.SetPromptType.call(D.ide, { type: 1 });
    });
    t.true(await c.execute(() => Object.values(D.ide.wins).some(
      (w) => w !== D.ide.wins[0] && w.me.hasTextFocus() && D.ide.focusedWin === w,
    )), 'the session took the focus from the editor');
  },
);

test(
  'a stop leaves the focus in the session when its tracer arrives late',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => {
      D.prf.indentOnOpen(0);
      const h = D.ide.handlers;
      const open = h.OpenWindow;
      // Holds the queue while OpenWindow waits, as when the message itself arrives late.
      h.OpenWindow = function late(x) {
        h.OpenWindow = open;
        D.ide.block();
        setTimeout(() => { open.call(this, x); D.ide.unblock(); }, 300);
      };
    });
    await executeExpression(c, "⎕FX 'r←LateStop' 'r←1' 'r←2'");
    await executeExpression(c, "1 ⎕STOP 'LateStop'");
    await keys(c, 'LateStop', Key.Enter);
    await c.waitUntil(() => c.execute(() => D.ide.hadErr < 0
      && Object.values(D.ide.wins).some((w) => w.tc && w.name === 'LateStop' && w.container)), {
      timeout: 10000, timeoutMsg: 'the tracer did not finish opening',
    });
    t.is(await c.execute(() => {
      const w = Object.values(D.ide.wins).find((x) => x.dom.contains(document.activeElement));
      if (!w) return null;
      if (w.tc) return 'tracer';
      return w.id ? 'editor' : 'session';
    }), 'session');
  },
);

// Presses PF3, set to <AO>, and selects all in the same turn, as a quick
// Ctrl-A would. Returns the editor's text once the comment is in.
async function pfKeyThenSelectAll(c) {
  await c.execute(() => {
    const ed = Object.values(D.ide.wins).find((w) => w !== D.ide.wins[0] && w.me && w.hasFocus());
    D.commands.PF3();
    ed.me.setSelection(ed.me.getModel().getFullModelRange());
  });
  let text;
  await c.waitUntil(async () => {
    text = await c.execute(() => Object.values(D.ide.wins)
      .find((w) => w !== D.ide.wins[0] && w.me && w.hasFocus()).me.getValue());
    return text.includes('⍝');
  }, { timeout: 10000, timeoutMsg: 'PF3 did not add a comment' });
  return text.split(/\r?\n/).map((line) => line.trimStart().replace(/^⍝ +/, '⍝ '));
}

floatingTest(
  'a pf key acts before a key pressed after it, docked and floating',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => {
      const pf = D.prf.pfkeys();
      pf[3] = '<AO>';
      D.prf.pfkeys(pf);
      D.prf.indentOnOpen(0);
    });

    await keys(c, ')ED h', Key.Enter);
    await waitForEditor(c);
    await keys(c, Key.Enter, 'xy');
    await c.waitUntil(async () => c.execute(() => Object.values(D.ide.wins)
      .some((w) => w !== D.ide.wins[0] && w.me && w.me.getValue().includes('xy'))));
    t.deepEqual(await pfKeyThenSelectAll(c), ['h', '⍝ xy'], 'docked: only the line the key was pressed on');
    await keys(c, Key.Escape);
    await waitForPrompt(c);

    await c.execute(() => { D.prf.floating(1); });
    const main = await c.getWindowHandle();
    await keys(c, ')ED k', Key.Enter);
    await c.waitUntil(async () => {
      for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
        await c.switchToWindow(handle);
        const ready = await c.execute(() => typeof D !== 'undefined' && D.ide
          && Object.values(D.ide.wins).some((w) => w !== D.ide.wins[0] && w.name === 'k'
            && w.me && w.me.getModel() && w.me.getModel().getLineContent(1).trim() === 'k'));
        if (ready) return true;
      }
      return false;
    }, { timeout: 10000, timeoutMsg: 'Floating k editor did not initialize' });
    await waitForEditor(c);
    await keys(c, Key.Enter, 'zw');
    await c.waitUntil(async () => c.execute(() => Object.values(D.ide.wins)
      .some((w) => w !== D.ide.wins[0] && w.me && w.me.getValue().includes('zw'))));
    t.deepEqual(await pfKeyThenSelectAll(c), ['k', '⍝ zw'], 'floating: only the line the key was pressed on');
    await keys(c, Key.Escape);
    await c.switchToWindow(main);
  },
);

const focusedEditorLines = (c) => c.execute(() => Object.values(D.ide.wins)
  .find((w) => w !== D.ide.wins[0] && w.me && w.hasFocus()).me.getValue()
  .split(/\r?\n/).map((line) => line.trimStart().replace(/^⍝ +/, '⍝ ')));

floatingTest(
  'a pf key pressed while the interpreter is busy waits for it, docked and floating',
  async (t) => {
    const c = t.context.app.client;
    const main = await c.getWindowHandle();
    const promptType = (type) => c.execute(
      (x) => D.ide.handlers.SetPromptType.call(D.ide, { type: x }),
      type,
    );
    await c.execute(() => {
      const pf = D.prf.pfkeys();
      pf[3] = '<AO>';
      D.prf.pfkeys(pf);
      D.prf.indentOnOpen(0);
    });
    const busyThenReady = async (editorWindow, name, text) => {
      await c.switchToWindow(main);
      await promptType(0);
      await c.switchToWindow(editorWindow);
      // A floating editor hears the prompt type over IPC.
      await c.waitUntil(async () => c.execute(() => Object.values(D.ide.wins)
        .some((w) => w !== D.ide.wins[0] && w.promptType === 0)), {
        timeout: 10000, timeoutMsg: `${name}: the editor did not hear the busy prompt`,
      });
      await c.execute(() => D.commands.PF3());
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      t.deepEqual(await focusedEditorLines(c), [name, text], `${name}: nothing happens while busy`);
      await c.switchToWindow(main);
      await promptType(1);
      await c.switchToWindow(editorWindow);
      await c.waitUntil(async () => (await focusedEditorLines(c))[1] === `⍝ ${text}`, {
        timeout: 10000, timeoutMsg: `${name}: PF3 did not act once the interpreter was ready`,
      });
      t.deepEqual(await focusedEditorLines(c), [name, `⍝ ${text}`]);
    };

    await keys(c, ')ED m', Key.Enter);
    await waitForEditor(c);
    await keys(c, Key.Enter, 'pq');
    await c.waitUntil(async () => (await focusedEditorLines(c))[1] === 'pq');
    await busyThenReady(main, 'm', 'pq');
    await keys(c, Key.Escape);
    await waitForPrompt(c);

    await c.execute(() => { D.prf.floating(1); });
    await keys(c, ')ED n', Key.Enter);
    let floating;
    await c.waitUntil(async () => {
      for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
        await c.switchToWindow(handle);
        const ready = await c.execute(() => typeof D !== 'undefined' && D.ide
          && Object.values(D.ide.wins).some((w) => w !== D.ide.wins[0] && w.name === 'n'
            && w.me && w.me.getModel() && w.me.getModel().getLineContent(1).trim() === 'n'));
        if (ready) { floating = handle; return true; }
      }
      return false;
    }, { timeout: 10000, timeoutMsg: 'Floating n editor did not initialize' });
    await waitForEditor(c);
    await keys(c, Key.Enter, 'rs');
    await c.waitUntil(async () => (await focusedEditorLines(c))[1] === 'rs');
    await busyThenReady(floating, 'n', 'rs');
    await keys(c, Key.Escape);
    await c.switchToWindow(main);
  },
);

test(
  'an editor opened by New item and saved while open leaves the Session free (#264)',
  async (t) => {
    const c = t.context.app.client;
    // Answer New item's two questions in the page: the name, then Function/Operator.
    await c.execute(() => {
      D.util.stringDialog = (x, f) => f('nwiFoo');
      // A person chooses the kind later, once Ride has handled its messages.
      D.util.queueDialog = (x, f) => setTimeout(() => f(100), 300);
      D.util.taskDialog = (x, f) => setTimeout(() => f(100), 300);
      D.commands.NWI();
    });
    let token;
    await c.waitUntil(async () => {
      token = await c.execute(() => Object.keys(D.ide.wins).find((k) => +k && D.ide.wins[k].name === 'nwiFoo'));
      return token;
    }, { timeout: 10000, timeoutMsg: 'New item did not open an editor on nwiFoo' });
    await c.execute((k) => {
      const w = D.ide.wins[k];
      w.me.setValue(' nwiFoo ← {\n    ⍺+⍵\n }');
      w.execCommand('FX');
    }, token);
    await c.waitUntil(
      () => c.execute((k) => !!D.ide.wins[k] && !D.ide.saveRequests.has(+k), token),
      { timeout: 10000, timeoutMsg: 'the save was not answered' },
    );
    await c.execute(() => D.ide.exec(['      1 nwiFoo 3'], 0));
    await c.waitUntil(
      async () => (await c.execute(sessionLastLines, 2))[0] === '4',
      { timeout: 10000, timeoutMsg: '1 nwiFoo 3 gave no result while its New item editor was open' },
    );
    t.false(await c.execute(() => !!(D.ide.silex && D.ide.silex.busy())), 'nothing is left waiting on the editor');
    t.true(await c.execute((k) => !!D.ide.wins[k], token), 'the editor is still open');
  },
);

test(
  'New item leaves a pending character input request alone (#264)',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec(['      nwiIn←⍞'], 0));
    await c.waitUntil(() => c.execute(() => D.ide.promptType === 4), { timeout: 10000, timeoutMsg: 'no ⍞ request' });
    await c.execute(() => {
      D.util.stringDialog = (x, f) => f('nwiPending');
      // A person chooses the kind later, once Ride has handled its messages.
      D.util.queueDialog = (x, f) => setTimeout(() => f(100), 300);
      D.util.taskDialog = (x, f) => setTimeout(() => f(100), 300);
      D.commands.NWI();
    });
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    t.false(await c.execute(() => Object.values(D.ide.wins).some((w) => w.name === 'nwiPending')), 'no editor opened');
    t.is(await c.execute(() => D.ide.promptType), 4, 'the ⍞ request is still pending');
    await c.execute(() => D.ide.exec(['typed'], 0));
    await c.waitUntil(() => c.execute(() => D.ide.promptType === 1), { timeout: 10000, timeoutMsg: 'the ⍞ request did not finish' });
    await c.execute(() => D.ide.exec(['      nwiIn'], 0));
    await c.waitUntil(
      async () => (await c.execute(sessionLastLines, 2))[0] === 'typed',
      { timeout: 10000, timeoutMsg: 'nwiIn did not hold the typed text' },
    );
    t.pass();
  },
);

test(
  'an editor that fails to open does not block the Session (#269)',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => {
      const { open } = D.Ed.prototype;
      D.Ed.prototype.open = function failingOpen(ee) {
        if (ee.name === 'nwiBoom') throw new Error('open failed on purpose');
        return open.call(this, ee);
      };
      D.ide.exec(['      )ed nwiBoom'], 0);
    });
    await c.waitUntil(
      () => c.execute(() => Object.values(D.ide.wins).some((w) => w.name === 'nwiBoom')),
      { timeout: 10000, timeoutMsg: 'no editor window for nwiBoom' },
    );
    // The window exists before Monaco is ready and open runs; send only at a ready prompt.
    await c.waitUntil(
      () => c.execute(() => D.ide.promptType === 1 && D.ide.quiescent()),
      { timeout: 10000, timeoutMsg: 'the Session did not return to a ready prompt after the failed open' },
    );
    await c.execute(() => D.ide.exec(['      2+2'], 0));
    await c.waitUntil(
      async () => (await c.execute(sessionLastLines, 2))[0] === '4',
      { timeout: 10000, timeoutMsg: 'the Session gave no result after an editor failed to open' },
    );
    t.pass();
  },
);

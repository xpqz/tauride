const test = require('ava');
const { Key } = require('webdriverio');
const {
  sessionLastLines, tfw, keys, readClipboard,
} = require('./_utils');
const { target, tauriOnly } = require('./_target');

const clipboardTest = tauriOnly(test, 'OS clipboard');
const floatingTest = tauriOnly(test, 'floating windows');
// The desktop app shows messages in native dialogs, which do not stop the page.
const browserTest = target === 'zf' ? test : test.skip;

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
    // A silent query that is waiting when the prompt type is set here would never be sent, as
    // the interpreter has another prompt, and would hold what the Session sends after it.
    const promptType = (type) => c.waitUntil(() => c.execute((x) => {
      if (D.ide.silex && D.ide.silex.running()) return false;
      D.ide.handlers.SetPromptType.call(D.ide, { type: x });
      return true;
    }, type), { timeout: 10000, timeoutMsg: 'a silent query did not end' });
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

const sessionValue = async (c, expression) => {
  const mark = `=${Math.random().toString(36).slice(2)}`;
  await c.waitUntil(
    () => c.execute(() => D.ide.promptType === 1 && D.ide.quiescent()),
    { timeout: 10000 },
  );
  await c.execute((x, m) => D.ide.exec([`      ⎕←'${m}',⎕JSON ${x}`], 0), expression, mark);
  let line;
  await c.waitUntil(async () => {
    line = await c.execute((m) => D.ide.wins[0].me.getModel().getLinesContent()
      .find((x) => x.startsWith(m)), mark);
    return line;
  }, { timeout: 10000, timeoutMsg: `no value of ${expression}` });
  return JSON.parse(line.slice(mark.length));
};

// The first column of ⎕MONITOR has the lines.
const marksOf = (c, name) => sessionValue(
  c,
  `(,⎕STOP'${name}')(,⎕TRACE'${name}')(,(⎕MONITOR'${name}')[;,⎕IO])`,
);

const shownMarks = (c, token) => c.execute((k) => {
  const { stop, trace, monitor } = D.ide.wins[k].getMarks();
  return [stop, trace, monitor];
}, token);

const editMarked = async (c, name) => {
  await c.execute((n) => D.ide.exec([
    `      ⎕FX '${n}' 'a←1' 'b←2' 'c←3' ⋄ 1 ⎕STOP'${n}' ⋄ 2 ⎕TRACE'${n}' ⋄ 3 ⎕MONITOR'${n}' ⋄ ⎕ED'${n}'`,
  ], 0), name);
  await waitForEditor(c);
  let token;
  await c.waitUntil(async () => {
    token = await c.execute((n) => Object.keys(D.ide.wins)
      .find((k) => D.ide.wins[k].name === n && D.ide.wins[k].entityType), name);
    return token;
  }, { timeout: 10000, timeoutMsg: `no editor on ${name}` });
  return token;
};

// Runs Clear trace/stop/monitor for active object, and resolves the messages it shows.
const clearActive = async (c, token) => {
  await c.execute((k) => {
    window.messages = [];
    $.alert = (x) => { window.messages.push(x); };
    D.ide.wins[k].execCommand('CBP');
  }, token);
  await c.waitUntil(
    () => c.execute(() => !D.ide.silex.running()),
    { timeout: 10000, timeoutMsg: 'the interpreter did not reply' },
  );
  return c.execute(() => window.messages
    .concat($('.toast-message').toArray().map((x) => x.textContent)));
};

// Runs a line in the Session and goes back to the editor or tracer.
const runAndReturn = async (c, token, line) => {
  await c.execute(() => D.ide.wins[0].focus());
  await sessionValue(c, line);
  await c.waitUntil(() => c.execute(() => D.ide.promptType === 1 && !D.ide.silex.running()));
  await c.execute((k) => D.ide.wins[k].focus(), token);
};

const waitForMarks = async (c, token, marks) => {
  let shown;
  await c.waitUntil(async () => {
    shown = await shownMarks(c, token);
    return JSON.stringify(shown) === JSON.stringify(marks);
  }, { timeout: 5000 }).catch(() => {});
  return shown;
};

const saveAndClose = async (c, token) => {
  await c.execute((k) => D.ide.wins[k].execCommand('EP'), token);
  await c.waitUntil(
    () => c.execute((k) => !D.ide.wins[k], token),
    { timeout: 10000, timeoutMsg: 'the editor is still open' },
  );
};

test(
  'Clear trace/stop/monitor for active object removes all three at once in an editor',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'cbpEd');
    t.deepEqual(await shownMarks(c, token), [[1], [2], [3]]);
    await clearActive(c, token);
    t.deepEqual(await shownMarks(c, token), [[], [], []]);
    t.deepEqual(await marksOf(c, 'cbpEd'), [[], [], []]);
    t.true(await c.execute((k) => D.ide.wins[k].isSaved(), token), 'there is nothing left to save');
  },
);

test(
  'Clear trace/stop/monitor for active object leaves the changes to the text unsaved',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'cbpText');
    await c.execute((k) => {
      const { me } = D.ide.wins[k];
      me.setPosition({ lineNumber: 1, column: me.getModel().getLineMaxColumn(1) });
      me.trigger('test', 'type', { text: 'X' });
    }, token);
    await clearActive(c, token);
    t.deepEqual(await marksOf(c, 'cbpText'), [[], [], []]);
    t.deepEqual(await sessionValue(c, "(⎕NC'cbpText'),⎕NC'cbpTextX'"), [3, 0], 'the changed text is not fixed');
    t.false(await c.execute((k) => D.ide.wins[k].isSaved(), token), 'the change is still to be saved');
    await saveAndClose(c, token);
    t.deepEqual(await sessionValue(c, "(⎕NC'cbpText'),⎕NC'cbpTextX'"), [3, 3]);
  },
);

test(
  'Clear trace/stop/monitor for active object keeps the time when the function was last changed',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'cbpAt');
    await sessionValue(c, "(0 0 0)(2001 2 3 4 5 6 0)0 'tester'(1159⌶)'cbpAt'");
    await clearActive(c, token);
    t.deepEqual(await marksOf(c, 'cbpAt'), [[], [], []]);
    t.deepEqual(await sessionValue(c, "2⊃⎕AT'cbpAt'"), [2001, 2, 3, 4, 5, 6, 0]);
  },
);

test(
  'Clear trace/stop/monitor for active object clears at once in a script, without running it again',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FIX ':Namespace cbpScr' 'v←1' '∇ f' 'a←1' '∇' ':Namespace in' '∇ g' 'a←1' '∇' ':EndNamespace' ':EndNamespace'",
      "      cbpScr.v←99 ⋄ 1 cbpScr.⎕STOP'f' ⋄ 1 cbpScr.in.⎕TRACE'g' ⋄ ⎕ED'cbpScr'",
    ], 0));
    await waitForEditor(c);
    const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'cbpScr'));
    await clearActive(c, token);
    t.deepEqual(await sessionValue(c, "(,cbpScr.⎕STOP'f')(,cbpScr.in.⎕TRACE'g')cbpScr.v"), [[], [], 99]);
    t.true(await c.execute((k) => D.ide.wins[k].isSaved(), token), 'there is nothing left to save');
  },
);

test(
  'Clear trace/stop/monitor for active object clears in a script that has functions only in a namespace within it',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FIX ':Namespace cbpOuter' ':Namespace in' '∇ g' 'a←1' '∇' ':EndNamespace' ':EndNamespace'",
      "      1 cbpOuter.in.⎕STOP'g' ⋄ ⎕ED'cbpOuter'",
    ], 0));
    await waitForEditor(c);
    const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'cbpOuter'));
    await clearActive(c, token);
    t.deepEqual(await sessionValue(c, "(,cbpOuter.in.⎕STOP'g')(,cbpOuter.in.⎕TRACE'g')"), [[], []]);
  },
);

test(
  'Clear trace/stop/monitor for active object also clears what was set in the Session since the editor opened',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec(["      ⎕FX 'cbpLate' 'a←1' ⋄ ⎕ED'cbpLate'"], 0));
    await waitForEditor(c);
    const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'cbpLate'));
    await sessionValue(c, "1 ⎕STOP'cbpLate'");
    await clearActive(c, token);
    t.deepEqual(await marksOf(c, 'cbpLate'), [[], [], []]);
  },
);

test(
  'Clear trace/stop/monitor for active object leaves a function of the same name elsewhere',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      'cbpNs'⎕NS'' ⋄ cbpNs.⎕FX'cbpName' 'z←1' ⋄ 1 cbpNs.⎕STOP'cbpName'",
    ], 0));
    const token = await editMarked(c, 'cbpName');
    await clearActive(c, token);
    t.deepEqual(await marksOf(c, 'cbpName'), [[], [], []]);
    t.deepEqual(await sessionValue(c, ",cbpNs.⎕STOP'cbpName'"), [1]);
  },
);

test(
  'Clear trace/stop/monitor for active object says that it takes effect on saving if Ride cannot tell which object it is',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      'cbpNs'⎕NS'' ⋄ cbpNs.⎕FX'cbpTwin' 'a←1' 'b←2' 'c←3' ⋄ 1 cbpNs.⎕STOP'cbpTwin'",
    ], 0));
    const token = await editMarked(c, 'cbpTwin');
    t.deepEqual(await clearActive(c, token), ['This takes effect when you save.']);
    t.deepEqual(await marksOf(c, 'cbpTwin'), [[1], [2], [3]]);
    await saveAndClose(c, token);
    t.deepEqual(await marksOf(c, 'cbpTwin'), [[], [], []]);
    t.deepEqual(await sessionValue(c, ",cbpNs.⎕STOP'cbpTwin'"), [1]);
  },
);

floatingTest(
  'Clear trace/stop/monitor for active object clears at once from a floating editor',
  async (t) => {
    const c = t.context.app.client;
    const main = await c.getWindowHandle();
    await c.execute(() => {
      D.prf.floating(1);
      D.ide.exec(["      ⎕FX 'cbpFlt' 'a←1' ⋄ 1 ⎕STOP'cbpFlt' ⋄ ⎕ED'cbpFlt'"], 0);
    });
    let token;
    await c.waitUntil(async () => {
      for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
        await c.switchToWindow(handle);
        token = await c.execute(() => typeof D !== 'undefined' && D.ide && Object.keys(D.ide.wins)
          .find((k) => D.ide.wins[k].name === 'cbpFlt' && D.ide.wins[k].stop.size));
        if (token) return true;
      }
      return false;
    }, { timeout: 10000, timeoutMsg: 'the floating editor did not open' });
    await c.execute((k) => D.ide.wins[k].execCommand('CBP'), token);
    t.deepEqual(await shownMarks(c, token), [[], [], []]);
    await c.waitUntil(
      () => c.execute((k) => D.ide.wins[k].isSaved(), token),
      { timeout: 10000, timeoutMsg: 'the floating editor got no reply' },
    );
    await c.switchToWindow(main);
    t.deepEqual(await sessionValue(c, ",⎕STOP'cbpFlt'"), []);
  },
);

test(
  'Clear trace/stop/monitor for active object removes all three at once in a tracer',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FX 'cbpTc' 'a←1' 'b←2' 'c←3' ⋄ 1 ⎕STOP'cbpTc' ⋄ 2 ⎕TRACE'cbpTc' ⋄ 3 ⎕MONITOR'cbpTc'",
      '      cbpTc',
    ], 0));
    let token;
    await c.waitUntil(async () => {
      token = await c.execute(() => Object.keys(D.ide.wins)
        .find((k) => D.ide.wins[k].tc && D.ide.wins[k].entityType));
      return token;
    }, { timeout: 10000, timeoutMsg: 'no tracer' });
    await c.waitUntil(async () => (await shownMarks(c, token))[0].length, { timeout: 10000 });
    await clearActive(c, token);
    t.deepEqual(await marksOf(c, 'cbpTc'), [[], [], []]);
  },
);

test('Clear trace/stop/monitor for active object shows no message', async (t) => {
  const c = t.context.app.client;
  const token = await editMarked(c, 'cbpQuiet');
  t.deepEqual(await clearActive(c, token), []);
});

test(
  'Clear all trace/stop/monitor removes all three from an open editor and reports how many',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'camEd');
    await c.execute((k) => {
      window.cleared = null;
      $.alert = (x) => { window.cleared = x; };
      D.ide.wins[k].toggleTrace(3);
      D.commands.CAM();
    }, token);
    let cleared;
    await c.waitUntil(async () => {
      cleared = await c.execute(() => window.cleared);
      return cleared;
    }, { timeout: 10000, timeoutMsg: 'nothing was reported' });
    t.regex(cleared, /2 traces\s+1 stop\s+1 monitor$/);
    t.deepEqual(await shownMarks(c, token), [[], [], []]);
    await saveAndClose(c, token);
    t.deepEqual(await marksOf(c, 'camEd'), [[], [], []]);
  },
);

browserTest(
  'Clear all trace/stop/monitor shows the editor without marks before its message',
  async (t) => {
    const c = t.context.app.client;
    await editMarked(c, 'camShown');
    t.is(await c.execute(() => $('.breakpoint, .tracepoint, .monitorpoint').length), 3);
    await c.execute(() => {
      window.drawnMarks = null;
      window.alert = () => { window.drawnMarks = $('.breakpoint, .tracepoint, .monitorpoint').length; };
      D.commands.CAM();
    });
    await c.waitUntil(
      () => c.execute(() => window.drawnMarks !== null),
      { timeout: 10000, timeoutMsg: 'nothing was reported' },
    );
    t.is(await c.execute(() => window.drawnMarks), 0);
  },
);

test(
  'an editor that gets the focus shows the marks that were set and cleared in the Session',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'polled');
    await runAndReturn(c, token, "(2 3⎕STOP'polled')(⍬⎕TRACE'polled')(1⎕MONITOR'polled')");
    t.deepEqual(await waitForMarks(c, token, [[2, 3], [], [1]]), [[2, 3], [], [1]]);
  },
);

test(
  'an editor that has the focus shows the marks that are set after it opened',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FX 'behind' 'a←1' 'b←2'", '      )ED behind', "      ⎕DL 0.5 ⋄ 1 ⎕STOP 'behind'",
    ], 0));
    await waitForEditor(c);
    const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'behind'));
    t.deepEqual(await waitForMarks(c, token, [[1], [], []]), [[1], [], []]);
  },
);

test(
  'a tracer that gets the focus shows the marks that were set in the Session',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FX 'polledTc' 'a←1' 'b←2' 'c←3' ⋄ 1 ⎕STOP'polledTc'", '      polledTc',
    ], 0));
    let token;
    await c.waitUntil(async () => {
      token = await c.execute(() => Object.keys(D.ide.wins)
        .find((k) => D.ide.wins[k].tc && D.ide.wins[k].entityType));
      return token;
    }, { timeout: 10000, timeoutMsg: 'no tracer' });
    await runAndReturn(c, token, "(1 3⎕STOP'polledTc')(2⎕TRACE'polledTc')");
    t.deepEqual(await waitForMarks(c, token, [[1, 3], [2], []]), [[1, 3], [2], []]);
  },
);

test(
  'an editor on a script that gets the focus shows the marks at the lines of the script',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FIX ':Namespace polledScr' '∇ r←f x' 'r←x' '∇' ':Namespace in' '  g←{' '    ⍵' '  }' ':EndNamespace' ':EndNamespace' ⋄ ⎕ED'polledScr'",
    ], 0));
    await waitForEditor(c);
    const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'polledScr'));
    await runAndReturn(c, token, "(1 polledScr.⎕TRACE'f')(1 polledScr.in.⎕STOP'g')");
    t.deepEqual(await waitForMarks(c, token, [[6], [2], []]), [[6], [2], []]);
  },
);

test(
  'an editor on a script with one function shows the mark of that function',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => D.ide.exec([
      "      ⎕FIX ':Namespace single' '∇ r←f x' 'r←x' '∇' ':EndNamespace' ⋄ ⎕ED'single'",
    ], 0));
    await waitForEditor(c);
    const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'single'));
    await runAndReturn(c, token, "1 single.⎕STOP'f'");
    t.deepEqual(await waitForMarks(c, token, [[2], [], []]), [[2], [], []]);
  },
);

test(
  'the marks from the Session leave what the editor has not saved, and go to the right lines',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'merged');
    await c.execute((k) => {
      const ed = D.ide.wins[k];
      ed.toggleTrace(3);
      ed.me.executeEdits('test', [{ range: new monaco.Range(2, 1, 2, 1), text: 'new←0\n' }]);
    }, token);
    await runAndReturn(c, token, "2⎕STOP'merged'");
    const marks = [[3], [3, 4], [4]];
    t.deepEqual(await waitForMarks(c, token, marks), marks);
    await saveAndClose(c, token);
    t.deepEqual(await marksOf(c, 'merged'), marks);
  },
);

floatingTest(
  'a floating editor that gets the focus shows the marks that were set in the Session',
  async (t) => {
    const c = t.context.app.client;
    const main = await c.getWindowHandle();
    await c.execute(() => {
      D.prf.floating(1);
      D.ide.exec(["      ⎕FX 'polledFlt' 'a←1' ⋄ ⎕ED'polledFlt'"], 0);
    });
    let token;
    let floating;
    await c.waitUntil(async () => {
      for (const handle of (await c.getWindowHandles()).filter((h) => h !== main)) {
        await c.switchToWindow(handle);
        token = await c.execute(() => typeof D !== 'undefined' && D.ide && Object.keys(D.ide.wins)
          .find((k) => D.ide.wins[k].name === 'polledFlt' && D.ide.wins[k].oText));
        if (token) { floating = handle; return true; }
      }
      return false;
    }, { timeout: 10000, timeoutMsg: 'the floating editor did not open' });
    await c.switchToWindow(main);
    await runAndReturn(c, token, "1⎕STOP'polledFlt'");
    await c.switchToWindow(floating);
    t.deepEqual(await waitForMarks(c, token, [[1], [], []]), [[1], [], []]);
  },
);

test(
  'a trace and a monitor set in the editor are saved without another change',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'onlyMarks');
    await c.execute((k) => {
      D.ide.wins[k].toggleTrace(3);
      D.ide.wins[k].toggleMonitor(1);
    }, token);
    await saveAndClose(c, token);
    t.deepEqual(await marksOf(c, 'onlyMarks'), [[1], [2, 3], [1, 3]]);
  },
);

test(
  'traces and monitors stay with their lines when a line is inserted above them',
  async (t) => {
    const c = t.context.app.client;
    const token = await editMarked(c, 'movedMarks');
    await c.execute((k) => D.ide.wins[k].me.executeEdits('test', [{
      range: new monaco.Range(2, 1, 2, 1), text: 'new←0\n',
    }]), token);
    await saveAndClose(c, token);
    t.deepEqual(await marksOf(c, 'movedMarks'), [[2], [3], [4]]);
  },
);

const openBox = async (c, action) => {
  await c.execute(() => D.ide.exec(["      ⎕ED'boxFoo'"], 0));
  await waitForEditor(c);
  const token = await c.execute(() => Object.keys(D.ide.wins).find((k) => D.ide.wins[k].name === 'boxFoo'));
  await c.execute((k, id) => {
    const { me } = D.ide.wins[k];
    me.setValue('boxFoo\n one two\n three');
    me.setPosition({ lineNumber: 2, column: 3 });
    me.focus();
    me.trigger('test', id);
  }, token, action);
  await c.waitUntil(
    () => c.execute(() => !!document.activeElement.closest('.quick-input-widget')),
    { timeout: 10000, timeoutMsg: 'the box did not open' },
  );
  return token;
};

const boxIsOpen = () => [...document.querySelectorAll('.quick-input-widget')].some((w) => w.offsetParent);

for (const [box, action] of [
  ['Go to Line', 'editor.action.gotoLine'], ['the command palette', 'editor.action.quickCommand'],
]) {
  test(
    `Escape closes ${box} and leaves the editor open`,
    async (t) => {
      const c = t.context.app.client;
      const token = await openBox(c, action);
      await keys(c, Key.Escape);
      await c.waitUntil(async () => !(await c.execute(boxIsOpen)), { timeout: 10000, timeoutMsg: 'the box is still open' });
      await c.execute(() => D.ide.exec(['      1+1'], 0));
      await c.waitUntil(async () => (await c.execute(sessionLastLines, 2))[0] === '2', { timeout: 10000 });
      t.true(await c.execute((k) => !!D.ide.wins[k], token), 'the editor is open');
      t.true(await c.execute((k) => !!D.ide.wins[k].isModified, token), 'its changes are not saved');
    },
  );
}

test(
  'the keys that edit and choose in the command palette leave the editor alone',
  async (t) => {
    const c = t.context.app.client;
    const token = await openBox(c, 'editor.action.quickCommand');
    const editor = () => c.execute((k) => {
      const w = D.ide.wins[k];
      return w && [w.me.getValue(), w.me.getSelection().toString(), Object.keys(D.ide.wins).length];
    }, token);
    const chosen = () => c.execute(() => {
      const row = document.querySelector('.quick-input-widget .monaco-list-row.focused');
      return row && +row.dataset.index;
    });
    const before = await editor();
    await c.waitUntil(async () => (await chosen()) === 0, { timeout: 10000, timeoutMsg: 'no command is chosen' });
    await keys(c, Key.ArrowDown);
    await c.waitUntil(async () => (await chosen()) === 1, { timeout: 10000, timeoutMsg: 'Down did not choose the next command' });
    for (const chord of [[Key.ArrowRight], [Key.Home], [Key.End], [Key.Tab], [Key.Ctrl, 'a'], [Key.Ctrl, 'z'],
      [Key.Ctrl, Key.ArrowUp], [Key.Shift, Key.Escape]]) {
      await keys(c, ...chord);
      await new Promise((resolve) => { setTimeout(resolve, 100); });
      t.deepEqual(await editor(), before, `the editor after ${chord.join(' ')}`);
    }
  },
);

for (const [what, expression, hasColumn] of [
  ['a function', "⎕FX'stopsOf' '⍝'", true],
  ['an array in array notation', 'stopsOf←(1 1)(1 2)', false],
  ['a namespace in array notation', 'stopsOf←⎕NS⍬ ⋄ stopsOf.x←1 2', false],
]) {
  test(
    `the editor of ${what} has ${hasColumn ? 'a' : 'no'} column for stops`,
    async (t) => {
      const c = t.context.app.client;
      await c.execute((x, kind) => {
        D.prf.breakPts(1);
        D.ide.exec([`      ${x} ⋄ ${kind}⎕ED'stopsOf'`], 0);
      }, expression, hasColumn ? '' : "'⋄'");
      await waitForEditor(c);
      const column = () => c.execute(() => {
        const w = Object.values(D.ide.wins).find((x) => x.name === 'stopsOf');
        return w && w.entityType && {
          width: w.me.getLayoutInfo().glyphMarginWidth, type: w.entityType, id: w.id,
        };
      });
      let found;
      await c.waitUntil(async () => { found = await column(); return found; }, { timeout: 10000 });
      t.is(found.type, hasColumn ? 1 : 262144);
      t.is(found.width > 0, hasColumn);
      // Showing the column again and Toggle Breakpoint leave it that way.
      const stops = await c.execute((id) => {
        D.prf.breakPts(0); D.prf.breakPts(1);
        const w = D.ide.wins[id];
        D.commands.BP(w.me);
        return w.getStops();
      }, found.id);
      t.deepEqual(stops, hasColumn ? [0] : []);
      t.is((await column()).width > 0, hasColumn);
    },
  );
}

// Runs New item with the given answers: names in turn, then the type by its place in the list,
// each a moment after its question, as a person's are. When the names run out, the dialog is
// cancelled. The page keeps the questions in window.nwiAsked.
const newItem = async (c, names, type = 0) => {
  await c.execute((answers, k) => {
    window.nwiAsked = [];
    const later = (f, r) => setTimeout(() => f(r), 300);
    const plain = (text) => [].concat(text).map((x) => (x.code === undefined ? x : x.code)).join('');
    D.util.stringDialog = (x, f) => {
      window.nwiAsked.push(plain(x.text));
      later(f, answers.length ? answers.shift() : null);
    };
    D.util.queueDialog = (x, f) => { window.nwiAsked.push(plain(x.text)); later(f, 100 + k); };
    D.util.taskDialog = D.util.queueDialog;
    D.commands.NWI();
  }, names, type);
};

const itemEditor = async (c, name) => {
  let token;
  await c.waitUntil(async () => {
    token = await c.execute(
      (n) => Object.keys(D.ide.wins)
        .find((k) => +k && D.ide.wins[k].name === n && D.ide.wins[k].entityType),
      name,
    );
    return token;
  }, { timeout: 10000, timeoutMsg: `New item did not open an editor on ${name}` });
  return token;
};

const sessionReady = (c) => c.waitUntil(
  () => c.execute(() => D.ide.promptType === 1 && D.ide.quiescent()),
  { timeout: 10000, timeoutMsg: 'the Session is not at its prompt' },
);

const runLine = async (c, line) => {
  await sessionReady(c);
  await c.execute((l) => D.ide.exec([`      ${l}`], 0), line);
  await c.waitUntil(() => c.execute(() => D.ide.promptType !== 1), { timeout: 1000 })
    .catch(() => {});
  await sessionReady(c);
};

test(
  'New item asks for the type of an undefined name',
  async (t) => {
    const c = t.context.app.client;
    await newItem(c, ['nwiNew'], 1);
    const token = await itemEditor(c, 'nwiNew');
    t.deepEqual(await c.execute(() => window.nwiAsked), ['Name:', 'Choose type for nwiNew']);
    t.is(await c.execute((k) => D.ide.wins[k].entityType, token), 128, 'a character vector');
  },
);

test(
  'New item opens an existing item without asking for a type',
  async (t) => {
    const c = t.context.app.client;
    await runLine(c, "⎕FX'nwiOld' '⍝ here'");
    await newItem(c, ['nwiOld'], 1);
    const token = await itemEditor(c, 'nwiOld');
    t.deepEqual(await c.execute(() => window.nwiAsked), ['Name:']);
    t.is(await c.execute((k) => D.ide.wins[k].entityType, token), 1, 'the function, not a character vector');
  },
);

test(
  'New item can make an interface',
  async (t) => {
    const c = t.context.app.client;
    await newItem(c, ['nwiFace'], 7);
    await itemEditor(c, 'nwiFace');
    t.regex(await c.execute(() => Object.values(D.ide.wins).find((w) => w.name === 'nwiFace').me.getValue()), /:Interface nwiFace/);
  },
);

test(
  'New item accepts accented letters in a name',
  async (t) => {
    const c = t.context.app.client;
    await newItem(c, ['Été']);
    t.truthy(await itemEditor(c, 'Été'));
  },
);

test(
  'New item says that a name is not valid and asks again',
  async (t) => {
    const c = t.context.app.client;
    await newItem(c, ['1a', "it's", 'nwiGood']);
    t.truthy(await itemEditor(c, 'nwiGood'));
    t.deepEqual(await c.execute(() => window.nwiAsked), [
      'Name:', '1a is not a valid name.\nName:', "it's is not a valid name.\nName:", 'Choose type for nwiGood',
    ]);
  },
);

test(
  'New item says that the namespace of a name does not exist',
  async (t) => {
    const c = t.context.app.client;
    await newItem(c, ['nwiNo.such.item']);
    await c.waitUntil(() => c.execute(() => window.nwiAsked.length === 2), { timeout: 10000 });
    t.is((await c.execute(() => window.nwiAsked))[1], 'There is no namespace nwiNo.such.\nName:');
  },
);

test(
  'New item opens a new item in an existing namespace',
  async (t) => {
    const c = t.context.app.client;
    await runLine(c, "'nwiSpace'⎕NS''");
    await newItem(c, ['nwiSpace.item']);
    t.truthy(await itemEditor(c, 'item'));
  },
);

test(
  'New item adds no line to the Session',
  async (t) => {
    const c = t.context.app.client;
    await sessionReady(c);
    const before = await c.execute(() => D.ide.wins[0].me.getValue());
    await newItem(c, ['nwiQuiet']);
    await itemEditor(c, 'nwiQuiet');
    await sessionReady(c);
    t.is(await c.execute(() => D.ide.wins[0].me.getValue()), before);
  },
);

test(
  'New item runs ⎕ED in the Session if the interpreter cannot run it silently',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => { D.silexCore.supports = () => false; });
    await newItem(c, ['nwiSeen']);
    await itemEditor(c, 'nwiSeen');
    t.true((await c.execute(() => D.ide.wins[0].me.getValue())).includes("'∇'⎕ED'nwiSeen'"));
  },
);

test(
  'the line numbers of a script are in one column and those of its functions in another',
  async (t) => {
    const c = t.context.app.client;
    await c.execute(() => {
      D.prf.lineNums(1);
      D.ide.exec(["      ⎕FIX ':Namespace cols' '∇ foo' 'baz' '∇' '' '∇ bar' '∇' '' '⍝' '⍝' '⍝' ':EndNamespace' ⋄ ⎕ED'cols'"], 0);
    });
    await waitForEditor(c);
    // The right edge of each number, from a closing bracket's own box.
    const edges = await c.execute(() => {
      const w = Object.values(D.ide.wins).find((x) => x.name === 'cols');
      return [...w.dom.querySelectorAll('.line-numbers')].map((e) => {
        const text = e.firstChild;
        const right = (at) => {
          const range = document.createRange();
          range.setStart(text, at); range.setEnd(text, at + 1);
          return Math.round(range.getBoundingClientRect().right);
        };
        return [...text.data.matchAll(/\]/g)].map((m) => right(m.index));
      });
    });
    t.is(edges.length, 12);
    // Chrome on Linux rounds the width of a digit to whole pixels, but not that of a space.
    const inColumn = (x) => Math.max(...x) - Math.min(...x) < 4;
    t.true(inColumn(edges.map((x) => x[0])), `the script's: ${JSON.stringify(edges)}`);
    const inner = edges.filter((x) => x.length === 2).map((x) => x[1]);
    t.is(inner.length, 5);
    t.true(inColumn(inner), `the functions': ${JSON.stringify(edges)}`);
  },
);

test(
  'an editor opened by New item and saved while open leaves the Session free (#264)',
  async (t) => {
    const c = t.context.app.client;
    await newItem(c, ['nwiFoo']);
    const token = await itemEditor(c, 'nwiFoo');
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
    await newItem(c, ['nwiPending']);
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

const test = require('ava');
const {
  tfw, click, drag, parkPointer,
} = require('./_utils');

// The Threads and SI Stack panes in the running app. tests-node/debug-panel.js covers what the
// lists show and send.
// A profile saved with the one pane that held both lists has the preference dbg.
const profile = (title) => (/older profile/.test(title) ? { sqp: '0', dbg: '1' } : { sqp: '0' });
tfw.init((t) => ({ src: 'se', interpreter: true, prefs: profile(t.title) }));
// The tooltip of the language bar would cover the panes.
test.beforeEach((t) => parkPointer(t.context.app.client));

const timeout = 10000;
const EDGE = 5; // px, as in test/_layout.js
const near = (t, a, b, message) => t.true(Math.abs(a - b) <= EDGE, `${message}: ${a} and ${b}`);

// The rectangles of the open panes, with their tabs, by component name. The Session is 'session'
// and an editor is 'editor'.
const panes = (c) => c.execute(() => {
  const out = {};
  D.ide.gl.root.getItemsByType('component').forEach((item) => {
    const r = item.parent.element[0].getBoundingClientRect();
    let id = item.componentName;
    if (id === 'win') id = +item.config.componentState.id ? 'editor' : 'session';
    out[id] = {
      left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
    };
  });
  return out;
});
const has = async (c, ...names) => {
  await c.waitUntil(async () => {
    const open = Object.keys(await panes(c)).filter((x) => x !== 'session').sort();
    return open.join() === names.sort().join();
  }, { timeout, timeoutMsg: `the open panes are not ${names.join(' and ') || 'none'}` });
  return panes(c);
};
// GoldenLayout applies a splitter's new place in the animation frame after the button is let go.
const changed = async (c, name, side, old) => {
  await c.waitUntil(async () => (await panes(c))[name][side] !== old[name][side], {
    timeout, timeoutMsg: `the ${side} of ${name} did not change`,
  });
  return panes(c);
};
const show = (c, prefs) => c.execute((p) => {
  Object.keys(p).forEach((k) => D.prf[k](p[k]));
}, prefs);
const tabs = (c) => c.execute(() => [...document.querySelectorAll('.lm_tab .lm_title')]
  .filter((x) => x.offsetWidth).map((x) => x.textContent));

const ready = (c) => c.waitUntil(() => c.execute(
  () => D.ide.promptReceived && D.ide.promptType === 1
    && !D.ide.inputOperation // a line that was sent and that the interpreter has not started on
    && !D.ide.pending.length && D.ide.quiescent(),
), { timeout, timeoutMsg: 'the Session is not at a prompt' });
const run = async (c, text) => {
  await ready(c);
  await c.execute((s) => D.ide.exec([`      ${s}`], 0), text);
};
const openEditor = async (c) => {
  await ready(c);
  await c.execute(() => D.ide.exec([')ED Foo'], 0));
};
const rows = (c, id) => c.execute((x) => [...I[x].querySelectorAll('.ctl_listview_item')]
  .map((r) => r.textContent.trim()), id);
// Waits until the SI Stack pane has these functions, the innermost first.
const stack = async (c, ...names) => {
  let shown;
  await c.waitUntil(async () => {
    shown = await rows(c, 'sistack');
    return shown.map((x) => /^#\.(\w+)/.exec(x)[1]).join() === names.join();
  }, { timeout }).catch(async (error) => {
    const state = await c.execute(() => ({
      session: D.ide.wins[0].me.getModel().getLinesContent().slice(-8),
      promptType: D.ide.promptType,
      messages: D.messageLog.get().slice(-30).map((x) => JSON.stringify(x).slice(0, 200)),
    }));
    throw new Error(`the stack is not ${names.join() || 'empty'}: ${JSON.stringify({ shown, ...state }, null, 1)}`, { cause: error });
  });
};

// The middle of the splitter below or right of a pane.
const below = (p) => ({ x: p.left + p.width / 2, y: p.bottom + 3 });
const before = (p) => ({ x: p.left - 3, y: p.top + p.height / 4 });

test('Threads and SI Stack are two panes, one above the other', async (t) => {
  const c = t.context.app.client;
  await show(c, { threads: 1, sistack: 1 });
  const { session, threads, sistack } = await has(c, 'threads', 'sistack');
  t.deepEqual(await tabs(c), ['Threads', 'SI Stack']);
  t.true(session.right <= threads.left + 1);
  t.is(threads.left, sistack.left);
  t.is(threads.width, sistack.width);
  near(t, threads.width, 300, 'the width');
  t.true(threads.bottom <= sistack.top + 1);
  near(t, threads.height, sistack.height, 'the heights');
  near(t, sistack.bottom, session.bottom, 'the bottom');
});

test('Threads opens above an SI Stack pane that is already open', async (t) => {
  const c = t.context.app.client;
  await show(c, { sistack: 1 });
  await has(c, 'sistack');
  await show(c, { threads: 1 });
  const { threads, sistack } = await has(c, 'threads', 'sistack');
  t.is(threads.left, sistack.left);
  t.true(threads.bottom <= sistack.top + 1);
});

for (const [name, title] of [['threads', 'Threads'], ['sistack', 'SI Stack']]) {
  test(`${title} alone has the whole height`, async (t) => {
    const c = t.context.app.client;
    await show(c, { [name]: 1 });
    const { session, [name]: pane } = await has(c, name);
    t.deepEqual(await tabs(c), [title]);
    near(t, pane.top, session.top, 'the top');
    near(t, pane.height, session.height, 'the height');
    near(t, pane.width, 300, 'the width');
  });
}

test('the splitter between the panes shares the height out', async (t) => {
  const c = t.context.app.client;
  await show(c, { threads: 1, sistack: 1 });
  const old = await has(c, 'threads', 'sistack');
  const from = below(old.threads);
  await drag(c, from, { x: from.x, y: from.y - 100 }, { steps: 20 });
  const now = await changed(c, 'sistack', 'height', old);
  near(t, now.threads.height, old.threads.height - 100, 'the height of Threads');
  near(t, now.sistack.height, old.sistack.height + 100, 'the height of SI Stack');
  t.is(now.sistack.width, old.sistack.width);
});

test('the second pane takes the width that the first one was given', async (t) => {
  const c = t.context.app.client;
  await show(c, { sistack: 1 });
  const old = await has(c, 'sistack');
  const from = before(old.sistack);
  await drag(c, from, { x: from.x - 120, y: from.y }, { steps: 20 });
  const { width } = (await changed(c, 'sistack', 'width', old)).sistack;
  near(t, width, 420, 'the width');
  await show(c, { threads: 1 });
  const both = await has(c, 'threads', 'sistack');
  near(t, both.threads.width, width, 'the width of Threads');
  near(t, both.sistack.width, width, 'the width of SI Stack');
});

test('closing a tab closes that pane and gives its height to the other', async (t) => {
  const c = t.context.app.client;
  await show(c, { threads: 1, sistack: 1 });
  const { width } = (await has(c, 'threads', 'sistack')).sistack;
  await click(c, await c.execute(() => {
    const r = D.ide.gl.root.getComponentsByName('threads')[0].container.tab.closeElement[0]
      .getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }));
  const { session, sistack } = await has(c, 'sistack');
  near(t, sistack.height, session.height, 'the height');
  near(t, sistack.width, width, 'the width');
  t.deepEqual(await c.execute(() => [D.prf.threads(), D.prf.sistack()]), [0, 1]);
});

test('an editor opens left of the panes and leaves their sizes alone', async (t) => {
  const c = t.context.app.client;
  await show(c, { threads: 1, sistack: 1 });
  const old = await has(c, 'threads', 'sistack');
  await openEditor(c);
  const now = await has(c, 'editor', 'threads', 'sistack');
  t.true(now.session.right <= now.editor.left + 1);
  t.true(now.editor.right <= now.threads.left + 1);
  for (const x of ['threads', 'sistack']) {
    near(t, now[x].width, old[x].width, `the width of ${x}`);
    near(t, now[x].height, old[x].height, `the height of ${x}`);
  }
});

// A pane that is dropped below the Session is in a column with it.
test('a pane below the Session keeps its height when an editor opens and the window changes', async (t) => {
  const c = t.context.app.client;
  await show(c, { sistack: 1 });
  const { session, sistack } = await has(c, 'sistack');
  await drag(
    c,
    { x: sistack.left + 30, y: sistack.top + 10 },
    { x: session.left + session.width / 2, y: session.bottom - 20 },
    { steps: 20 },
  );
  const old = await panes(c);
  t.true(old.session.bottom <= old.sistack.top + 1, 'the pane is below the Session');
  await openEditor(c);
  await has(c, 'editor', 'sistack');
  await c.execute(() => D.ide.gl.updateSize(I.ide.clientWidth, I.ide.clientHeight - 100));
  const now = await panes(c);
  near(t, now.sistack.height, old.sistack.height - 50, 'the height of SI Stack');
  near(t, now.session.height, old.session.height - 50, 'the height of the Session');
});

for (const name of ['wse', 'threads', 'sistack']) {
  test(`showing ${name} while the Session is maximised restores the layout`, async (t) => {
    const c = t.context.app.client;
    await show(c, { [name === 'wse' ? 'sistack' : 'wse']: 1 });
    await has(c, name === 'wse' ? 'sistack' : 'wse');
    await c.execute(() => D.ide.wins[0].container.parent.parent.toggleMaximise());
    t.true(await c.execute(() => !!D.ide.gl._maximisedItem));
    await show(c, { [name]: 1 });
    await c.waitUntil(async () => !!(await panes(c))[name], { timeout });
    t.false(await c.execute(() => !!D.ide.gl._maximisedItem));
    const { session, [name]: pane } = await panes(c);
    t.true(name === 'wse' ? pane.right <= session.left + 1 : session.right <= pane.left + 1);
    near(t, pane.height, session.height, 'the height');
  });
}

test('each pane is up to date whether or not the other one or the status bar is open', async (t) => {
  const c = t.context.app.client;
  await show(c, { sbar: 0, sistack: 1 });
  await run(c, "⎕FX 'Wait w' '⎕DL w'");
  await run(c, "⎕FX 'Stop' '÷0'");
  await run(c, 'Wait&30');
  await run(c, 'Stop');
  await c.waitUntil(async () => (await rows(c, 'sistack')).some((x) => x.includes('Stop[1]')), {
    timeout, timeoutMsg: 'SI Stack does not show the suspended function',
  });
  await show(c, { sistack: 0, threads: 1 });
  await c.waitUntil(async () => (await rows(c, 'threads')).length === 2, {
    timeout, timeoutMsg: 'Threads does not show both threads',
  });
  await show(c, { sistack: 1 });
  await c.waitUntil(async () => (await rows(c, 'sistack')).some((x) => x.includes('Stop[1]')), {
    timeout, timeoutMsg: 'SI Stack does not show the suspended function when opened again',
  });
  t.is((await rows(c, 'threads')).length, 2);
});

test('the interpreter is asked only for what is shown', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    window.asked = [];
    const { send } = D;
    D.send = (name, x) => {
      if (name === 'Subscribe') window.asked = x.status.filter((y) => y !== 'statusfields');
      return send(name, x);
    };
  });
  const asked = async (prefs) => {
    await show(c, prefs);
    return c.execute(() => window.asked);
  };
  t.deepEqual(await asked({ threads: 1 }), ['threads']);
  t.deepEqual(await asked({ sistack: 1 }), ['stack', 'threads']);
  t.deepEqual(await asked({ threads: 0 }), ['stack']);
  t.deepEqual(await asked({ sistack: 0 }), []);
});

test('an interpreter without subscriptions is polled only for what is shown', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    D.ide.hasSubscribe = false;
    window.asked = new Set();
    const { send } = D;
    D.send = (name, x) => {
      if (/^Get(SIStack|Threads)$/.test(name)) window.asked.add(name);
      return send(name, x);
    };
  });
  const asked = async (prefs, name) => {
    // The request for a pane can be sent before the next step of the test.
    await c.execute((p) => {
      window.asked.clear();
      Object.keys(p).forEach((k) => D.prf[k](p[k]));
    }, prefs);
    // The second pane does not wait for the next poll, which is up to 5 s away.
    await c.waitUntil(() => c.execute((x) => window.asked.has(x), name), { timeout: 2500 });
    return c.execute(() => [...window.asked].sort());
  };
  t.deepEqual(await asked({ sbar: 0, sistack: 1 }, 'GetSIStack'), ['GetSIStack']);
  t.deepEqual(await asked({ threads: 1 }, 'GetThreads'), ['GetSIStack', 'GetThreads']);
  t.deepEqual(await asked({ sistack: 0 }, 'GetThreads'), ['GetThreads']);
});

// The Session with h, which calls g, which calls f, which stops with an error.
const suspend = async (c) => {
  await show(c, { sistack: 1, threads: 1 });
  await has(c, 'threads', 'sistack');
  await run(c, "⎕FX 'h' 'g' ⋄ ⎕FX 'g' 'f' ⋄ ⎕FX 'f' '∘'");
  await run(c, 'h');
  await stack(c, 'f', 'g', 'h');
  await ready(c);
};
// Clicks the button with this tooltip.
const press = async (c, title) => click(c, await c.$(`#sistack_pane [title="${title}"]`));
const busy = (c) => c.waitUntil(
  () => c.execute(() => D.ide.promptType === 0),
  { timeout, timeoutMsg: 'nothing runs' },
);
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

test('Clear stack empties the stack and closes its tracer without a line in the Session', async (t) => {
  const c = t.context.app.client;
  await suspend(c);
  const text = await c.execute(() => D.ide.wins[0].me.getValue());
  await press(c, 'Clear stack');
  await stack(c);
  await c.waitUntil(
    () => c.execute(() => !Object.values(D.ide.wins).some((w) => w.tc)),
    { timeout, timeoutMsg: 'the tracer is still open' },
  );
  await ready(c);
  t.is(await c.execute(() => D.ide.wins[0].me.getValue()), text);
});

const tracer = (c) => c.execute(() => {
  const w = Object.values(D.ide.wins).find((x) => x.tc);
  return w ? { name: w.name, focus: w.hasFocus() } : null;
});
const inTracer = (c, name) => c.waitUntil(async () => {
  const w = await tracer(c);
  return name ? w && w.name === name && w.focus : !w;
}, { timeout, timeoutMsg: name ? `${name} is not in a tracer with the focus` : 'the tracer is still open' });

test('Quit top function gives the tracer the focus and quits one function at a time', async (t) => {
  const c = t.context.app.client;
  await suspend(c);
  await c.waitUntil(async () => !!(await tracer(c)), { timeout, timeoutMsg: 'no tracer opened' });
  await c.execute(() => D.ide.wins[0].focus());
  for (const names of [['g', 'h'], ['h']]) {
    await press(c, 'Quit top function');
    await stack(c, ...names);
    await inTracer(c, names[0]);
  }
  await press(c, 'Quit top function');
  await stack(c);
  await inTracer(c);
  t.pass();
});

test('Quit top function opens the tracer if there is none, and quits one function', async (t) => {
  const c = t.context.app.client;
  await suspend(c);
  await c.waitUntil(async () => !!(await tracer(c)), { timeout, timeoutMsg: 'no tracer opened' });
  await c.execute(() => D.send('CloseAllWindows', {})); // leaves the stack as it is
  await inTracer(c);
  await stack(c, 'f', 'g', 'h');
  const text = await c.execute(() => D.ide.wins[0].me.getValue());
  await press(c, 'Quit top function');
  await stack(c, 'g', 'h');
  await inTracer(c, 'g');
  await c.execute(() => D.send('CloseAllWindows', {}));
  await inTracer(c);
  await run(c, '⎕←⎕SI');
  await c.waitUntil(
    () => c.execute(() => / g {2}h *\r?\n/.test(D.ide.wins[0].me.getValue())),
    { timeout, timeoutMsg: 'the Session does not run lines any more' },
  );
  t.true((await c.execute(() => D.ide.wins[0].me.getValue())).startsWith(text.trimEnd()));
});

test('Quit top function quits when it is clicked while a message of the interpreter waits to be handled', async (t) => {
  const c = t.context.app.client;
  await suspend(c);
  await c.waitUntil(async () => !!(await tracer(c)), { timeout, timeoutMsg: 'no tracer opened' });
  await ready(c);
  await c.execute(() => {
    const { recv } = D;
    const button = document.querySelector('#sistack_pane [title="Quit top function"]');
    D.recv = (...message) => {
      recv(...message);
      if (D.ide.quiescent()) return;
      D.recv = recv;
      button.click();
    };
    D.send('CloseAllWindows', {}); // leaves the stack as it is
  });
  await stack(c, 'g', 'h');
  await inTracer(c, 'g');
  t.is(await c.execute(() => document.querySelectorAll('.toast').length), 0);
});

test('Weak interrupt in the SI Stack pane stops a function before its next line', async (t) => {
  const c = t.context.app.client;
  await show(c, { sistack: 1 });
  await has(c, 'sistack');
  await run(c, "⎕FX 'loop' ':While 1' 'a←1' ':EndWhile'");
  await run(c, 'loop');
  await busy(c);
  await press(c, 'Weak interrupt');
  await ready(c);
  await stack(c, 'loop');
  t.pass();
});

test('Clear stack works after a line was skipped in the tracer', async (t) => {
  const c = t.context.app.client;
  await suspend(c);
  await c.waitUntil(async () => !!(await tracer(c)), { timeout, timeoutMsg: 'no tracer opened' });
  await c.execute(() => Object.values(D.ide.wins).find((w) => w.tc).execCommand('FD'));
  await press(c, 'Clear stack');
  await stack(c);
  t.pass();
});

for (const [state, prompt, lines] of [
  ['runs', 0, "⎕FX 'waits' '-⍣≡1'"],
  ['waits for ⎕ input', 2, "⎕FX 'waits' 'x←⎕'"],
  ['waits for ⍞ input', 4, "⎕FX 'waits' 'x←⍞'"],
]) {
  // An interrupt does not end ⍞ input on Windows.
  const define = prompt === 4 && process.platform === 'win32' ? test.skip : test;
  define(`Clear stack ends a function that ${state}`, async (t) => {
    const c = t.context.app.client;
    await show(c, { sistack: 1 });
    await has(c, 'sistack');
    await run(c, lines);
    await run(c, 'waits');
    await c.waitUntil(
      () => c.execute((x) => D.ide.promptType === x, prompt),
      { timeout, timeoutMsg: `waits is not in state ${prompt}` },
    );
    await press(c, 'Clear stack');
    await ready(c);
    await stack(c);
    await run(c, "⌽'neddih si'");
    await c.waitUntil(
      () => c.execute(() => D.ide.wins[0].me.getValue().includes('is hidden')),
      { timeout, timeoutMsg: 'the Session does not run lines any more' },
    );
    const text = await c.execute(() => D.ide.wins[0].me.getValue());
    t.false(text.includes(')SIC'));
  });
}

test('Clear stack abandons multi-line input', async (t) => {
  const c = t.context.app.client;
  await suspend(c);
  await run(c, '∇ unfinished');
  await c.waitUntil(
    () => c.execute(() => D.ide.promptType === 3),
    { timeout, timeoutMsg: 'the Session is not in multi-line input' },
  );
  await press(c, 'Clear stack');
  await stack(c);
  await ready(c);
  const input = await c.execute(() => D.ide.wins[0].me.getValue().split('\n').pop());
  t.is(input.trim(), '', 'the number of the unfinished line is still on the input line');
});

for (const title of ['Weak interrupt', 'Strong interrupt']) {
  test(`${title} in the toolbar of the tracer stops the line that it runs`, async (t) => {
    const c = t.context.app.client;
    await show(c, { sistack: 1 });
    await run(c, "⎕FX 'waits' '∘' '⎕DL 60' 'a←1' ⋄ waits");
    await c.waitUntil(async () => !!(await tracer(c)), { timeout, timeoutMsg: 'no tracer opened' });
    await ready(c);
    await c.execute(() => {
      const w = Object.values(D.ide.wins).find((x) => x.tc);
      w.focus();
      w.execCommand('FD');
      w.execCommand('ER');
    });
    await busy(c);
    await pause(500); // the toolbar changes 0.1 s after the line has started
    await click(c, await c.$(`.tracer [title="${title}"]`));
    await ready(c);
    t.pass();
  });
}

test('Strong interrupt in the SI Stack pane stops a line that a weak one does not', async (t) => {
  const c = t.context.app.client;
  await show(c, { sistack: 1 });
  await has(c, 'sistack');
  await run(c, '-⍣≡1');
  await busy(c);
  await press(c, 'Weak interrupt');
  await pause(1000);
  t.is(await c.execute(() => D.ide.promptType), 0);
  await press(c, 'Strong interrupt');
  await ready(c);
  t.pass();
});

test('the command for the former pane opens both panes, and closes what is open', async (t) => {
  const c = t.context.app.client;
  const former = () => c.execute(() => D.commands.DBG());
  await former();
  await has(c, 'threads', 'sistack');
  await former();
  await has(c);
  await c.execute(() => D.commands.SIS());
  await has(c, 'sistack');
  await former();
  await has(c);
  t.pass();
});

test('an older profile with the former pane open gets both panes', async (t) => {
  const c = t.context.app.client;
  await has(c, 'threads', 'sistack');
  t.deepEqual(await c.execute(() => [D.prf.dbg(), D.prf.threads(), D.prf.sistack()]), [0, 1, 1]);
});

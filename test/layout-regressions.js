const test = require('ava');
const { TauriApplication } = require('./_tauri');
const { initialModel, apply, check } = require('./_layout');
const {
  perform, settle, focusObservable, sessionCheck,
} = require('./_layout_driver');
const { click, drag, parkPointer } = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'window geometry');

const must = (condition, message) => { if (!condition) throw new Error(`precondition: ${message}`); };

const start = async (t, prefs) => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  await app.client.execute((p) => {
    D.prf.indentOnOpen(0);
    for (const k of Object.keys(p)) D.prf[k](p[k]);
  }, { floatSingle: 0, ...prefs });
  await parkPointer(app.client);
  // On macOS the app gives the keyboard back to the last used window half a second after the
  // session page has started (src/ide.js), which restores a maximised pane. A timer as long that
  // is set later fires later.
  await app.client.execute(async () => {
    if (!D.mac) return;
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    if (D.wm) await D.wm.main().isFocused(); // the app asks this before it moves the focus
  });
  return { app, c: app.client, model: initialModel(prefs) };
};

const act = async (ctx, action) => {
  await perform(ctx.app, ctx.model, action);
  ctx.model = apply(ctx.model, action);
};

const maximised = (c) => c.execute(() => ({ item: !!D.ide.gl._maximisedItem, marked: document.querySelectorAll('.lm_maximised').length }));

// The maximised session pane fills the viewport.
const sessionFills = async (app) => {
  const main = (await settle(app)).windows[0];
  const session = main.ide.panes.find((p) => p.id === 'session');
  return { session: session.rect, width: main.width };
};

tauriTest('#206 saving a remembered window position leaves editWins.getDefault() intact', async (t) => {
  const ctx = await start(t, { floating: 1, floatSingle: 1, editWinsRememberPos: 1 });
  const before = await ctx.c.execute(() => JSON.stringify(D.prf.editWins.getDefault()));
  await act(ctx, { type: 'openEditor', name: 'Rem1' });
  const label = await ctx.c.execute(() => D.wm.get(D.pwins[0].bwId).label);
  await ctx.c.switchToWindow(label);
  try {
    await ctx.c.setWindowRect(300, 250, 700, 500);
    await ctx.c.waitUntil(
      async () => (await ctx.c.getWindowRect()).width === 700,
      { timeout: 10000, interval: 100, timeoutMsg: 'window did not take the new rect' },
    );
  } finally { await ctx.c.switchToWindow('main'); }
  // editWins holds the content width, which is less than the frame's.
  const { width } = await ctx.c.execute(() => D.wm.get(D.pwins[0].bwId).contentBounds());
  await act(ctx, { type: 'close', id: ctx.model.panes[0].id, via: 'EP' });
  await ctx.c.waitUntil(
    () => ctx.c.execute((w) => Math.abs(D.prf.editWins().width - w) <= 1, width),
    { timeout: 10000, interval: 100, timeoutMsg: 'editWins did not take the saved position' },
  );
  t.is(await ctx.c.execute(() => JSON.stringify(D.prf.editWins.getDefault())), before);
});

// The session has no tab header, so ZM is what maximises it. A stop focuses the session, which
// restores the layout.
tauriTest('#204 a docked tracer opening while the session is maximised restores a layout that fills the window', async (t) => {
  const ctx = await start(t, { wse: 1, threads: 1, sistack: 1 });
  for (const action of [
    { type: 'openTracer' }, { type: 'close', via: 'CAW' }, { type: 'maximise', id: 'session' },
    {
      type: 'resize', target: 'main', width: 811, height: 616,
    },
  ]) await act(ctx, action);
  t.deepEqual(await maximised(ctx.c), { item: true, marked: 1 }, 'session is maximised before the stop');
  const { session, width } = await sessionFills(ctx.app);
  t.true(Math.abs(session.width - width) <= 5, 'session fills the viewport before the stop');
  await act(ctx, { type: 'openTracer' });
  t.true(ctx.model.panes.some((p) => p.kind === 'tracer' && !p.floating), 'a docked tracer is open');
  t.deepEqual(check(await settle(ctx.app), ctx.model), [], 'the layout passes the checks');
  t.deepEqual(await maximised(ctx.c), { item: false, marked: 0 }, 'nothing is maximised');
});

tauriTest('#205 closing the docked tracer while the session is maximised gives the session the whole window', async (t) => {
  const ctx = await start(t);
  await act(ctx, { type: 'openTracer' });
  await act(ctx, { type: 'maximise', id: 'session' });
  t.deepEqual(await maximised(ctx.c), { item: true, marked: 1 }, 'session is maximised before the close');
  await act(ctx, { type: 'close', via: 'CAW' });
  t.is(ctx.model.panes.length, 0, 'the tracer is closed');
  t.deepEqual(check(await settle(ctx.app), ctx.model), [], 'the layout passes the checks');
  const { session, width } = await sessionFills(ctx.app);
  t.true(Math.abs(session.width - width) <= 5, `session is ${session.width} wide in a ${width} px viewport`);
});

tauriTest('a docked tracer opening while the session is maximised alone puts both in the window', async (t) => {
  const ctx = await start(t);
  await act(ctx, { type: 'maximise', id: 'session' });
  await act(ctx, { type: 'openTracer' });
  t.deepEqual(check(await settle(ctx.app), ctx.model), [], 'the layout passes the checks');
  t.deepEqual(await maximised(ctx.c), { item: false, marked: 0 }, 'nothing is maximised');
});

tauriTest('closing one tab of a maximised stack leaves the others maximised', async (t) => {
  const ctx = await start(t);
  for (const name of ['Tab1', 'Tab2', 'Tab3']) await act(ctx, { type: 'openEditor', name });
  const [, second] = ctx.model.panes.map((p) => p.id);
  await act(ctx, { type: 'maximise', id: second });
  await act(ctx, { type: 'close', id: second, via: 'button' });
  t.deepEqual(await maximised(ctx.c), { item: true, marked: 1 }, 'the stack is maximised');
  t.deepEqual(check(await settle(ctx.app), ctx.model), [], 'the layout passes the checks');
  await act(ctx, { type: 'restore' });
  t.deepEqual(check(await settle(ctx.app), ctx.model), [], 'the restored layout passes the checks');
});

// The editor joins the row that holds the session and the fixed panels, so the session and the
// editor share the width the panels leave. A row wrapped around the tracer's column instead put
// the editor left of the Workspace Explorer and squeezed the session at narrow widths.
// A maximised session is restored first, as opening an editor reveals it.
const sharesPanelRow = async (t, { maximise, ...size }) => {
  const ctx = await start(t, { wse: 1, threads: 1, sistack: 1 });
  await act(ctx, { type: 'resize', target: 'main', ...size });
  // GoldenLayout has taken the new size before anything opens.
  const sized = (await settle(ctx.app)).windows[0];
  t.log(`window ${sized.width}x${sized.height}`);
  await act(ctx, { type: 'openTracer' });
  t.true(ctx.model.panes.some((p) => p.kind === 'tracer' && !p.floating), 'a docked tracer is open');
  if (maximise) {
    await act(ctx, { type: 'maximise', id: 'session' });
    t.true((await maximised(ctx.c)).item, 'the session is maximised');
  }
  await act(ctx, { type: 'openEditor', name: 'Sq1' });
  const snap = await settle(ctx.app);
  t.deepEqual(check(snap, ctx.model), [], 'the layout checks pass');
  t.deepEqual(await maximised(ctx.c), { item: false, marked: 0 }, 'nothing is maximised');
  const main = snap.windows[0];
  const of = (kind) => main.ide.panes.find((p) => p.kind === kind).rect;
  const [wse, session, editor, threads, sistack, tracer] = ['wse', 'session', 'editor', 'threads', 'sistack', 'tracer'].map(of);
  const at = `in a ${main.width} px window`;
  const right = (r) => r.left + r.width;
  t.true(right(wse) <= session.left + 1, `the session is right of the Workspace Explorer ${at}`);
  t.true(right(session) <= editor.left + 1, `the editor is right of the session ${at}`);
  t.true(right(editor) <= threads.left + 1, `the editor is left of Threads ${at}`);
  t.true(right(editor) <= sistack.left + 1, `the editor is left of SI Stack ${at}`);
  t.true(editor.top + editor.height <= tracer.top + 1, `the editor is above the tracer ${at}`);
  // The session and the editor share what the panels leave, give or take the splitters.
  const free = main.width - wse.width - threads.width;
  t.true(session.width + editor.width >= free - 30, `session ${session.width} + editor ${editor.width} of ${free} px ${at}`);
  t.true(session.width >= 100, `session is ${session.width} wide ${at}`);
};

tauriTest('#222 a docked editor beside the docked tracer shares the panels row at 811x616', sharesPanelRow, { width: 811, height: 616 });
tauriTest('#222 a docked editor beside the docked tracer shares the panels row at 1920x1200', sharesPanelRow, { width: 1920, height: 1200 });
tauriTest('#222 a docked editor beside the docked tracer restores the maximised session', sharesPanelRow, { width: 811, height: 616, maximise: true });

// Closing a maximised editor that is alone in its stack leaves the layout ready for the next one:
// for a floating editor, its pooled window.
const maximisedClose = (prefs, via) => async (t) => {
  const ctx = await start(t, prefs);
  await act(ctx, { type: 'openEditor', name: 'Max1' });
  await act(ctx, { type: 'maximise', id: ctx.model.panes[0].id });
  await act(ctx, { type: 'close', id: ctx.model.panes[0].id, via });
  await act(ctx, { type: 'openEditor', name: 'Max2' });
  t.deepEqual(check(await settle(ctx.app), ctx.model, null), [], 'the layout passes the checks');
};

tauriTest('#248 a floating editor opened after a maximised one closed fills its window', maximisedClose({ floating: 1 }, 'EP'));
tauriTest('#248 in the single floating window, an editor opened after a maximised one closed by CAW fills it', maximisedClose({ floating: 1, floatSingle: 1 }, 'CAW'));
tauriTest('#248 a docked editor opened after a maximised one closed fills the layout', maximisedClose({}, 'EP'));

// A pane opened second in the single floating window gets its own window proxy, so commands that
// the main window's menu runs for it still reach it after the first pane closes.
const tracerAfterEditorCloses = (via) => async (t) => {
  const ctx = await start(t, { floating: 1, floatSingle: 1 });
  await act(ctx, { type: 'openEditor', name: 'Bx1' });
  await act(ctx, { type: 'openTracer' });
  await act(ctx, { type: 'close', id: ctx.model.panes[0].id, via });
  t.deepEqual(ctx.model.panes.map((p) => p.kind), ['tracer'], 'only the floating tracer is open');
  t.deepEqual(await sessionCheck(ctx.app, ctx.model), [], '1+1 and an expression from the tracer print in the session');
  await ctx.c.execute(() => {
    D.commands.IT(Object.values(D.ide.wins).find((w) => w.tc).me);
  });
  await ctx.c.waitUntil(
    () => ctx.c.execute(() => D.ide.canInspectInline()),
    { timeout: 10000, timeoutMsg: 'the tracer did not start inline tracing' },
  );
};

tauriTest('#249 the floating tracer obeys the menu after the editor beside it closes', tracerAfterEditorCloses('EP'));
tauriTest('#249 the floating tracer obeys the menu after the editor beside it closes by its button', tracerAfterEditorCloses('button'));

const floatingTracerFocus = (withEditor) => async (t) => {
  const { app, c, model } = await start(t, { floating: 1, floatSingle: 1 }).then(async (ctx) => {
    withEditor && await act(ctx, { type: 'openEditor', name: 'Fl1' });
    await act(ctx, { type: 'openTracer' });
    must(ctx.model.panes.some((p) => p.kind === 'tracer' && p.floating), 'a floating tracer is open');
    return ctx;
  });
  // The floating window that holds the tracer, found through the main window's proxy for it.
  const tracer = await c.execute(() => {
    const w = Object.values(D.ide.wins).find((x) => x.tc);
    return D.wm.get(w.bwId).label;
  });
  const sample = async () => {
    const states = await app.getWindowState();
    const of = (label) => !!(states.find((w) => w.label === label) || {}).focused;
    return { main: of('main'), tracer: of(tracer) };
  };
  // The same sample three times, 200 ms apart.
  let last = [];
  await c.waitUntil(async () => {
    last = [...last.slice(-2), JSON.stringify(await sample())];
    return last.length === 3 && last.every((x) => x === last[0]);
  }, { timeout: 10000, interval: 200, timeoutMsg: 'window focus did not settle' });
  const state = JSON.parse(last[0]);
  if (!state.main && !state.tracer) throw new Error('no Tauride window has the focus: another application took it');
  t.true(model.panes.some((p) => p.floating), 'a floating tracer is open');
  // A stop gives the session, in the main window, the focus.
  t.true(state.main, 'the main window is the OS-focused window');
  t.false(state.tracer, 'the floating tracer window does not keep the OS focus');
};

// Without a window manager (Xvfb) the OS focus cannot be observed; the #208
// fix refocuses only a document that has the OS focus.
const focusTest = focusObservable() ? tauriOnly(test, 'OS focus') : test.skip;
focusTest('#207 a tracer joining the floating window with an editor leaves the OS focus on the main window', floatingTracerFocus(true));
focusTest('#207 a tracer alone in a new floating window leaves the OS focus on the main window', floatingTracerFocus(false));

const inEditor = (c) => c.execute(() => {
  const w = Object.values(D.ide.wins).find((x) => x.name === 'Focus1');
  return !!(w && w.dom && w.dom.contains(document.activeElement));
});

// Ride rebinds a tab press to focus its editor (src/ide.js), so a layout gesture on an editor is
// expected to leave the keyboard focus in that editor.
const focusAfterGesture = (gesture) => async (t) => {
  const ctx = await start(t, {});
  await ctx.c.waitUntil(() => ctx.c.execute(async () => {
    await window.__TAURI__.webviewWindow.getCurrentWebviewWindow().setFocus();
    const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
    return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label })).focused;
  }), { timeout: 10000, timeoutMsg: 'The main window did not take the OS focus' });
  await act(ctx, { type: 'openEditor', name: 'Focus1' });
  await settle(ctx.app);
  must(await inEditor(ctx.c), 'the editor has the keyboard focus before the gesture');
  await gesture(ctx);
  await settle(ctx.app);
  t.true(await inEditor(ctx.c), 'document.activeElement lies inside the editor after the gesture');
};
const visibleCentre = (c, selector, text) => c.execute((sel, name) => {
  const el = [...document.querySelectorAll(sel)].filter((e) => e.getBoundingClientRect().width > 0
    && (name == null || e.textContent.trim() === name))[0];
  if (!el) throw new Error(`no visible ${sel}`);
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, selector, text || null);

focusTest('#208 keyboard focus is kept after a tab drag', focusAfterGesture(async ({ c }) => {
  // The held tab's stack is removed, so the session spans the layout: drop on its bottom 25%.
  const root = await c.execute(() => {
    const b = document.querySelector('.lm_goldenlayout').getBoundingClientRect();
    return {
      left: b.left, top: b.top, width: b.width, height: b.height,
    };
  });
  await drag(c, await visibleCentre(c, '.lm_tab', '∇ Focus1'), { x: root.left + root.width / 2, y: root.top + root.height * 0.875 }, { steps: 30 });
}));

focusTest('#208 keyboard focus is kept after the maximise button', focusAfterGesture(async ({ c }) => {
  await click(c, await visibleCentre(c, '.lm_maximise'));
}));

focusTest('#208 keyboard focus is kept after the restore button', focusAfterGesture(async (ctx) => {
  const { c } = ctx;
  await click(c, await visibleCentre(c, '.lm_maximise'));
  ctx.model = apply(ctx.model, { type: 'maximise', id: ctx.model.panes[0].id });
  // Focus is lost by the maximise click; give it back, so that the restore click alone is observed.
  await act(ctx, { type: 'focus', id: ctx.model.panes[0].id });
  must(await inEditor(c), 'the editor has the keyboard focus again before the restore click');
  await click(c, await visibleCentre(c, '.lm_maximise'));
}));

focusTest('#208 maximising another stack does not move the focus into the pane it hides', async (t) => {
  const ctx = await start(t, {});
  const { c } = ctx;
  await act(ctx, { type: 'openEditor', name: 'Focus1' });
  await settle(ctx.app);
  const root = await c.execute(() => {
    const b = document.querySelector('.lm_goldenlayout').getBoundingClientRect();
    return {
      left: b.left, top: b.top, width: b.width, height: b.height,
    };
  });
  await drag(c, await visibleCentre(c, '.lm_tab', '∇ Focus1'), { x: root.left + root.width / 2, y: root.top + root.height * 0.875 }, { steps: 30 });
  await settle(ctx.app);
  await act(ctx, { type: 'focus', id: 'session' });
  const inSession = () => c.execute(() => D.ide.wins[0].dom.contains(document.activeElement));
  must(await inSession(), 'the session has the keyboard focus before the click');
  const button = await c.execute(() => {
    const tab = [...document.querySelectorAll('.lm_tab')].find((e) => e.textContent.trim() === '∇ Focus1');
    const r = tab.closest('.lm_stack').querySelector('.lm_maximise').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await click(c, button);
  await settle(ctx.app);
  must((await maximised(c)).item, 'the editor stack is maximised');
  t.false(await inSession(), 'the keyboard focus is not in the session pane hidden behind the maximised editor stack');
});

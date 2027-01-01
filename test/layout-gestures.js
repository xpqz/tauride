const test = require('ava');
const { TauriApplication } = require('./_tauri');
const {
  initialModel, apply, check, withoutKnownBugs,
} = require('./_layout');
const {
  perform, settle, assertNoModal, installDialogRecorders, focusObservable,
} = require('./_layout_driver');
const {
  click, drag, frame, parkPointer,
} = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'native pointer');

// Gestures change the layout outside the model's actions. After each one the expected model is
// built here, and the snapshot has to pass the same check() as the walks.

// Title bars and frame borders come from the window manager: on Linux only under RIDE_TEST_WM.
const nativeTest = ['darwin', 'win32'].includes(process.platform) || process.env.RIDE_TEST_WM
  ? tauriOnly(test, 'window geometry') : test.skip;
const DEFAULT_PREFS = {
  wse: 0,
  threads: 0,
  sistack: 0,
  lbar: 1,
  sbar: 1,
  showEditorToolbar: 1,
  floating: 0,
  floatSingle: 0,
};
const TIMEOUT = 10000;

const start = async (t, prefs = {}) => {
  const app = new TauriApplication({ src: 'se', interpreter: true });
  t.teardown(() => app.stop());
  await app.start();
  const c = app.client;
  const all = { ...DEFAULT_PREFS, ...prefs };
  await c.execute((p) => {
    D.prf.indentOnOpen(0);
    for (const k of Object.keys(p)) D.prf[k](p[k]);
  }, all);
  // Native input goes to the window with the OS focus, which cannot be observed without a window
  // manager.
  if (focusObservable()) {
    await c.waitUntil(() => c.execute(async () => {
      await window.__TAURI__.webviewWindow.getCurrentWebviewWindow().setFocus();
      const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
      return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label })).focused;
    }), { timeout: TIMEOUT, timeoutMsg: 'The main window did not take the OS focus' });
  }
  await parkPointer(c);
  await settle(app);
  return {
    app, c, model: initialModel(all), prev: null,
  };
};

const act = async (ctx, action) => {
  await perform(ctx.app, ctx.model, action);
  ctx.model = apply(ctx.model, action);
};

// Records in the model that a gesture was performed and which pane should have the keyboard focus.
const gestured = (ctx, focus) => { ctx.model = apply(ctx.model, { type: 'gesture', focus }); };

// Checks the layout after a gesture against `ctx.model` and returns the snapshot.
const verify = async (t, ctx, label) => {
  await installDialogRecorders(ctx.app);
  await ctx.c.waitUntil(
    () => ctx.c.execute(() => document.querySelectorAll('.lm_dragProxy').length === 0),
    { timeout: TIMEOUT, interval: 100, timeoutMsg: `${label}: the drag proxy is still shown` },
  );
  const snap = await settle(ctx.app);
  t.deepEqual(withoutKnownBugs(check(snap, ctx.model, ctx.prev), ctx.model), [], label);
  await assertNoModal(ctx.app);
  ctx.prev = snap;
  return snap;
};

const paneOf = (snap, id) => snap.windows[0].ide.panes.find((p) => p.id === id);

const centreOf = (c, selector, text) => c.execute((sel, name) => {
  const el = [
    ...document.querySelectorAll(sel),
  ].find((e) => name == null || e.textContent.trim() === name);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}, selector, text || null);

const tabPoint = async (c, name) => {
  const p = await centreOf(c, '.lm_tab', name);
  if (!p) throw new Error(`no tab ${name}`);
  return p;
};

// Stacks of the main window with their tab titles, active tab and rect.
const stacks = (c) => c.execute(() => [...document.querySelectorAll('.lm_stack')].map((s) => {
  const r = s.getBoundingClientRect();
  const active = s.querySelector('.lm_tab.lm_active');
  return {
    tabs: [...s.querySelectorAll('.lm_tab')].map((t) => t.textContent.trim()),
    active: active && active.textContent.trim(),
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
  };
}));

// A drop point at `side` of a stack's content. While the only tab of a stack is held, GoldenLayout
// has removed that stack, so the remaining stack spans the whole layout: the layout's rect is used.
const dropPoint = async (c, side) => {
  const r = await c.execute(() => {
    const b = document.querySelector('.lm_goldenlayout').getBoundingClientRect();
    return {
      left: b.left, top: b.top, width: b.width, height: b.height,
    };
  });
  const at = {
    left: [0.125, 0.5], right: [0.875, 0.5], top: [0.5, 0.125], bottom: [0.5, 0.875],
  }[side];
  return { x: r.left + r.width * at[0], y: r.top + r.height * at[1] };
};

// The window rect once three samples 200 ms apart agree: a window still being positioned moves
// under the pointer.
const stableRect = async (c) => {
  let last = [];
  let rect;
  await c.waitUntil(async () => {
    rect = await c.getWindowRect();
    last = [...last.slice(-2), JSON.stringify(rect)];
    return last.length === 3 && last.every((x) => x === last[0]);
  }, { timeout: TIMEOUT, interval: 200, timeoutMsg: 'the window rect did not settle' });
  return rect;
};

const near = (t, got, want, tol, message) => t.true(Math.abs(got - want) <= tol, `${message}: ${got} vs ${want}`);

tauriTest('drag editor tab beside session', async (t) => {
  t.timeout(60000);
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'Beside' });
  const editor = ctx.model.panes[0].id;
  await verify(t, ctx, 'before the drag');
  // The editor starts to the right of the session: dropping it on the left 25% swaps them.
  await drag(ctx.c, await tabPoint(ctx.c, '∇ Beside'), await dropPoint(ctx.c, 'left'), { steps: 30 });
  gestured(ctx, editor);
  let snap = await verify(t, ctx, 'after the drop on the left 25%');
  let [s, e] = [paneOf(snap, 'session'), paneOf(snap, editor)];
  t.true(s.active && e.active && s.display !== 'none' && e.display !== 'none', 'both panes are visible');
  t.true(e.rect.left + e.rect.width <= s.rect.left + 5, 'the editor is left of the session');
  await drag(ctx.c, await tabPoint(ctx.c, '∇ Beside'), await dropPoint(ctx.c, 'right'), { steps: 30 });
  gestured(ctx, editor);
  snap = await verify(t, ctx, 'after the drop on the right 25%');
  [s, e] = [paneOf(snap, 'session'), paneOf(snap, editor)];
  t.true(s.active && e.active && s.display !== 'none' && e.display !== 'none', 'both panes are visible');
  t.true(s.rect.left + s.rect.width <= e.rect.left + 5, 'the editor is right of the session');
  near(t, s.rect.top - s.above, e.rect.top - e.above, 5, 'the panes start at the same height');
});

tauriTest('drag editor tab below session', async (t) => {
  t.timeout(60000);
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'Below' });
  const editor = ctx.model.panes[0].id;
  await verify(t, ctx, 'before the drag');
  await drag(ctx.c, await tabPoint(ctx.c, '∇ Below'), await dropPoint(ctx.c, 'bottom'), { steps: 30 });
  gestured(ctx, editor);
  const snap = await verify(t, ctx, 'after the drop on the bottom 25%');
  const [s, e] = [paneOf(snap, 'session'), paneOf(snap, editor)];
  t.true(s.rect.top + s.rect.height <= e.rect.top + 5, `the editor is below the session: ${JSON.stringify([s.rect, e.rect])}`);
  t.true(s.display !== 'none' && e.display !== 'none', 'both panes are visible');
});

tauriTest('drag editor tab into a stack', async (t) => {
  t.timeout(60000);
  // The session's own tab header is hidden, so it cannot take a tab; an editor stack can.
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'First' });
  await act(ctx, { type: 'openEditor', name: 'Second' });
  const [first, second] = ctx.model.panes.map((p) => p.id);
  t.deepEqual((await stacks(ctx.c)).map((x) => x.tabs.length).sort(), [1, 2], 'two editors share a stack');
  // Out of the stack, onto the bottom of the session.
  await drag(ctx.c, await tabPoint(ctx.c, '∇ Second'), await (async () => {
    const [session] = await stacks(ctx.c);
    return { x: session.left + session.width / 2, y: session.top + session.height * 0.875 };
  })(), { steps: 30 });
  gestured(ctx, second);
  await verify(t, ctx, 'after the tab left its stack');
  t.deepEqual((await stacks(ctx.c)).map((x) => x.tabs.length).sort(), [1, 1, 1], 'three stacks of one tab');
  // Back onto the tab header of the first editor.
  const target = await ctx.c.execute((name) => {
    const tab = [...document.querySelectorAll('.lm_tab')].find((x) => x.textContent.trim() === name);
    const h = tab.closest('.lm_header').getBoundingClientRect();
    const b = tab.getBoundingClientRect();
    return { x: b.right + (h.right - b.right) / 2, y: h.top + h.height / 2 };
  }, '∇ First');
  await drag(ctx.c, await tabPoint(ctx.c, '∇ Second'), target, { steps: 30 });
  gestured(ctx, second);
  const snap = await verify(t, ctx, 'after the tab joined the first editor');
  const all = await stacks(ctx.c);
  const joined = all.filter((x) => x.tabs.length === 2);
  t.is(joined.length, 1, 'one stack has two tabs');
  t.deepEqual([...joined[0].tabs].sort(), ['∇ First', '∇ Second']);
  t.is(all.length, 2, 'the session and the joined stack remain');
  const [a, b] = [paneOf(snap, first), paneOf(snap, second)];
  t.true(a.active !== b.active, 'exactly one of the two tabs is active');
  t.is((a.active ? b : a).display, 'none', 'the inactive tab is hidden');
});

tauriTest('drag splitter', async (t) => {
  t.timeout(60000);
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'Split' });
  const editor = ctx.model.panes[0].id;
  const before = await verify(t, ctx, 'before the drag');
  const [s0, e0] = [paneOf(before, 'session'), paneOf(before, editor)];
  const splitter = await centreOf(ctx.c, '.lm_splitter', null);
  t.truthy(splitter, 'a splitter is shown');
  await drag(ctx.c, splitter, { x: splitter.x + 100, y: splitter.y }, { steps: 20 });
  gestured(ctx, editor);
  const after = await verify(t, ctx, 'after the drag');
  const [s1, e1] = [paneOf(after, 'session'), paneOf(after, editor)];
  near(t, s1.rect.width - s0.rect.width, 100, 4, 'the session grew by the drag distance');
  near(t, e0.rect.width - e1.rect.width, 100, 4, 'the editor shrank by the drag distance');
  near(t, e1.monaco.width, e1.rect.width, 2, 'Monaco fits the editor pane');
});

tauriTest('maximise and restore buttons', async (t) => {
  t.timeout(60000);
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'Max' });
  const editor = ctx.model.panes[0].id;
  const before = await verify(t, ctx, 'before the click');
  const button = async () => {
    // The session's header, with its button, is hidden: only visible buttons count.
    const p = await ctx.c.execute(() => {
      const el = [...document.querySelectorAll('.lm_maximise')].find((e) => e.getBoundingClientRect().width > 0);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    if (!p) throw new Error('no visible maximise button');
    return p;
  };
  await click(ctx.c, await button());
  ctx.model = apply(ctx.model, { type: 'maximise', id: editor });
  gestured(ctx, editor);
  const maxed = await verify(t, ctx, 'after the first click');
  const w = maxed.windows[0];
  t.true(await ctx.c.execute(() => !!D.ide.gl._maximisedItem), 'GoldenLayout reports a maximised item');
  const e = paneOf(maxed, editor);
  near(t, e.rect.width, w.width, 10, 'the maximised editor fills the viewport');
  // GoldenLayout keeps the other stacks in the DOM, covered by the maximised one.
  t.true(await ctx.c.execute(() => {
    const r = D.ide.wins[0].dom.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !D.ide.wins[0].dom.contains(top);
  }), 'the session is covered by the maximised editor');
  // The editor has the focus again, so that the restore click alone is observed.
  await act(ctx, { type: 'focus', id: editor });
  await verify(t, ctx, 'with the editor focused again');
  await click(ctx.c, await button());
  ctx.model = apply(ctx.model, { type: 'restore' });
  gestured(ctx, editor);
  const restored = await verify(t, ctx, 'after the second click');
  t.false(await ctx.c.execute(() => !!D.ide.gl._maximisedItem), 'nothing is maximised');
  for (const id of ['session', editor]) {
    const [a, b] = [paneOf(before, id).rect, paneOf(restored, id).rect];
    for (const k of ['left', 'top', 'width', 'height']) near(t, b[k], a[k], 3, `${id} ${k} is as before`);
  }
});

tauriTest('close button on unmodified editor', async (t) => {
  t.timeout(60000);
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'Closing' });
  const editor = ctx.model.panes[0].id;
  await verify(t, ctx, 'before the click');
  // A native click on the tab's own close button: 'Closing' is the only editor tab.
  const close = await centreOf(ctx.c, '.lm_close_tab', null);
  const visible = await ctx.c.execute(() => [...document.querySelectorAll('.lm_close_tab')]
    .filter((e) => e.getBoundingClientRect().width > 0).map((e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }));
  t.truthy(close);
  t.is(visible.length, 1, 'one close button is shown');
  await click(ctx.c, visible[0]);
  await ctx.c.waitUntil(
    () => ctx.c.execute(() => !Object.keys(D.ide.wins).some((k) => +k)),
    { timeout: TIMEOUT, interval: 100, timeoutMsg: 'the editor did not close' },
  );
  ctx.model = apply(ctx.model, { type: 'close', id: editor, via: 'button' });
  const snap = await verify(t, ctx, 'after the click');
  const { ide } = snap.windows[0];
  t.false(ide.panes.some((p) => p.id === editor), 'the pane is gone from the panes');
  t.false(ide.gl.includes(editor), 'the pane is gone from the GoldenLayout components');
  t.false(ide.wins.includes(editor), 'the pane is gone from D.ide.wins');
});

// Drags the floating editor's title bar 150 points to the right and checks that the window
// moved by that much and that the editor's text and selection are unchanged.
const titleBarDrag = async (t, ctx, prepare = async () => {}) => {
  await act(ctx, { type: 'openEditor', name: 'Moving' });
  const label = await ctx.c.execute(() => D.wm.get(D.pwins[0].bwId).label);
  await prepare(label);
  const before = await verify(t, ctx, 'before the drag');
  await ctx.c.switchToWindow(label);
  let from;
  let to;
  let rect;
  try {
    const f = await frame(ctx.c);
    t.true(f.inset.top > 0, 'the window has a title bar');
    // The horizontal middle of the title bar, clear of the window buttons.
    from = { x: f.outer.width / 2, y: f.inset.top / 2 };
    to = { x: from.x + 150, y: from.y };
    rect = await stableRect(ctx.c);
    await drag(ctx.c, from, to, { steps: 30, frame: 'outer' });
  } finally { await ctx.c.switchToWindow('main'); }
  gestured(ctx, ctx.model.panes[0].id);
  let moved;
  await ctx.c.waitUntil(async () => {
    await ctx.c.switchToWindow(label);
    try { moved = await ctx.c.getWindowRect(); } finally { await ctx.c.switchToWindow('main'); }
    return Math.abs(moved.x - rect.x) > 100;
  }, { timeout: TIMEOUT, interval: 100, timeoutMsg: 'the window did not move' });
  near(t, moved.x - rect.x, 150, 5, 'the window moved by the drag distance horizontally');
  near(t, moved.y - rect.y, 0, 5, 'the window did not move vertically');
  near(t, moved.width, rect.width, 2, 'the window width is unchanged');
  near(t, moved.height, rect.height, 2, 'the window height is unchanged');
  const after = await verify(t, ctx, 'after the drag');
  const [a, b] = [before, after].map(
    (snap) => snap.windows.find((x) => x.label === label).ide.panes[0],
  );
  t.is(b.text, a.text, 'the editor text is unchanged');
  t.deepEqual(b.selection, a.selection, 'the selection is unchanged');
  return label;
};

// The displays in logical points, as WebDriver window rects use them.
const displays = (c) => c.execute(async () => (await window.__TAURI__.window.availableMonitors())
  .map((m) => ({
    x: m.position.x / m.scaleFactor,
    y: m.position.y / m.scaleFactor,
    width: m.size.width / m.scaleFactor,
    height: m.size.height / m.scaleFactor,
  })));
const holds = (d, x, y) => x >= d.x && x < d.x + d.width && y >= d.y && y < d.y + d.height;

nativeTest('title bar drag moves floating window', async (t) => {
  t.timeout(60000);
  const ctx = await start(t, { floating: 1, floatSingle: 1 });
  await titleBarDrag(t, ctx);
});

nativeTest('title bar drag moves floating window on another display than the main window', async (t) => {
  t.timeout(60000);
  const ctx = await start(t, { floating: 1, floatSingle: 1 });
  const all = await displays(ctx.c);
  if (all.length < 2) {
    t.log('needs two displays');
    t.pass();
    return;
  }
  const { x, y } = await ctx.c.execute(() => D.prf.editWins());
  const other = all.find((d) => !holds(d, x, y));
  const to = { x: Math.round(other.x + 50), y: Math.round(other.y + 50) };
  await ctx.c.setWindowRect(to.x, to.y, null, null);
  await ctx.c.waitUntil(async () => {
    const r = await ctx.c.getWindowRect();
    return Math.abs(r.x - to.x) <= 2 && Math.abs(r.y - to.y) <= 2;
  }, { timeout: TIMEOUT, interval: 100, timeoutMsg: 'the main window did not move to the other display' });
  await parkPointer(ctx.c);
  const label = await titleBarDrag(t, ctx);
  await ctx.c.switchToWindow(label);
  let editor;
  try { editor = await ctx.c.getWindowRect(); } finally { await ctx.c.switchToWindow('main'); }
  const main = await ctx.c.getWindowRect();
  t.false(holds(other, editor.x, editor.y), 'the editor is not on the main window\'s display');
  t.true(holds(other, main.x, main.y), 'the main window is on the other display');
});

nativeTest('title bar drag moves floating window moved to another display', async (t) => {
  t.timeout(60000);
  const ctx = await start(t, { floating: 1, floatSingle: 1 });
  const all = await displays(ctx.c);
  if (all.length < 2) {
    t.log('needs two displays');
    t.pass();
    return;
  }
  const main = await ctx.c.getWindowRect();
  const other = all.find((d) => !holds(d, main.x, main.y));
  const to = { x: Math.round(other.x + 50), y: Math.round(other.y + 50) };
  await titleBarDrag(t, ctx, async (label) => {
    await ctx.c.switchToWindow(label);
    try {
      await ctx.c.setWindowRect(to.x, to.y, null, null);
      await ctx.c.waitUntil(async () => {
        const r = await ctx.c.getWindowRect();
        return Math.abs(r.x - to.x) <= 2 && Math.abs(r.y - to.y) <= 2;
      }, { timeout: TIMEOUT, interval: 100, timeoutMsg: 'the editor did not move to the other display' });
    } finally { await ctx.c.switchToWindow('main'); }
  });
});

nativeTest('edge drag resizes main window', async (t) => {
  t.timeout(60000);
  const ctx = await start(t);
  await act(ctx, { type: 'openEditor', name: 'Resizing' });
  await verify(t, ctx, 'before the drag');
  const rect = await stableRect(ctx.c);
  const f = await frame(ctx.c);
  // 2 px inside the bottom-right corner of the outer frame. Windows puts the resize
  // border outside the visible frame, so there the press goes in the middle of it.
  let from = { x: f.outer.width - 2, y: f.outer.height - 2 };
  if (process.platform === 'win32') {
    const border = f.outer.x - rect.x;
    from = { x: f.outer.width + border / 2, y: f.outer.height + border / 2 };
  }
  await drag(ctx.c, from, { x: from.x + 120, y: from.y + 80 }, { steps: 30, frame: 'outer' });
  let grown;
  await ctx.c.waitUntil(async () => {
    grown = await ctx.c.getWindowRect();
    return grown.width > rect.width + 50 && grown.height > rect.height + 40;
  }, { timeout: TIMEOUT, interval: 100, timeoutMsg: `the window did not grow: ${JSON.stringify(rect)} ${JSON.stringify(f)}` });
  near(t, grown.width - rect.width, 120, 5, 'the width grew by the drag distance');
  near(t, grown.height - rect.height, 80, 5, 'the height grew by the drag distance');
  ctx.model = apply(ctx.model, {
    type: 'resize', target: 'main', width: grown.width, height: grown.height,
  });
  gestured(ctx, ctx.model.panes[0].id);
  await verify(t, ctx, 'after the drag');
});

const test = require('ava');
const { tfw } = require('./_utils');
const { focusObservable } = require('./_layout_driver');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'connection screen');

tfw.init({ src: 'cn' });

async function layout(c) {
  return c.execute(async () => {
    const w = window.__TAURI__.window.getCurrentWindow();
    const size = await w.innerSize();
    return {
      width: size.width,
      height: size.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      fullscreen: await w.isFullscreen(),
      maximized: await w.isMaximized(),
      expanded: $('#cn_rhs').is(':visible'),
    };
  });
}

async function settledLayout(c, matches = () => true) {
  let previous;
  let stableSince;
  let result;
  await c.waitUntil(async () => {
    result = await layout(c);
    const current = JSON.stringify(result);
    if (current !== previous) {
      previous = current;
      stableSince = Date.now();
    }
    return matches(result) && Date.now() - stableSince >= 400;
  }, { timeout: 10000, interval: 100, timeoutMsg: 'Connection window layout did not settle' });
  return result;
}

// WebDriver's window rect is the outer frame, which the plugin converts to a
// content size with the frame size it measures at the time of the call. Under
// a window manager that measurement can be stale just after the app has
// resized the window, so the content height is set directly.
async function setContentHeight(c, height) {
  await c.execute(async (h) => {
    const w = window.__TAURI__.window.getCurrentWindow();
    const size = (await w.innerSize()).toLogical(await w.scaleFactor());
    await w.setSize(new window.__TAURI__.dpi.LogicalSize(size.width, h));
  }, height);
}

// The cog shows or hides #cn_rhs at once, but queues the native resize
// (setContentWidth, a 'setSize' step in the main window's sizing queue). A
// layout sampled before that step has run can be stable at the old width, so a
// toggle counts the queued resizes and waits for the cog's to be queued and the
// queue to drain. A drained queue
// means the resize was requested, not that the window manager has applied it,
// so at normal size, where the cog changes the width, a toggle also waits for
// the width to change.
async function queuedResizes(c) {
  return c.execute(() => {
    const w = D.wm.main();
    if (w.queuedResizes === undefined) {
      const queued = w.queued.bind(w);
      w.queuedResizes = 0;
      w.queued = (what, f) => {
        if (what === 'setSize') w.queuedResizes += 1;
        return queued(what, f);
      };
    }
    return w.queuedResizes;
  });
}

async function toggle(c, expanded, resizes = false) {
  const { width } = await layout(c);
  const before = await queuedResizes(c);
  await (await c.$('#cn_favs .list_sel .cog')).click();
  await c.waitUntil(async () => (await queuedResizes(c)) > before, {
    timeout: 10000, interval: 50, timeoutMsg: 'The cog did not queue its native resize',
  });
  await c.execute(() => D.wm.main().settled());
  return settledLayout(c, (result) => result.expanded === expanded
    && (!resizes || result.width !== width));
}

tauriTest('cn-normal-height-resizes-after-cog-toggles', async (t) => {
  const c = t.context.app.client;
  await (await c.$('#cn_neu')).click();
  await settledLayout(c);
  for (const expanded of [false, true, false]) {
    const current = await layout(c);
    if (current.expanded !== expanded) await toggle(c, expanded, true);
    if (process.platform === 'darwin') {
      const main = (await t.context.app.getWindowState()).find((w) => w.label === 'main');
      const minimum = main.nativeConstraints.contentMinSize;
      t.is(minimum.height, 400, 'Cog leaves the native minimum content height at 400');
      t.is(minimum.width, expanded ? 885 : 400, 'Cog sets the native minimum content width');
    }
    await setContentHeight(c, 475);
    const shorter = await settledLayout(c);
    await setContentHeight(c, 625);
    const taller = await settledLayout(c);
    t.true(taller.height > shorter.height + 100, 'Native connection window grows vertically');
    t.true(taller.viewportHeight > shorter.viewportHeight + 100, 'Connection viewport grows vertically');
    await setContentHeight(c, 475);
    const shrunk = await settledLayout(c);
    t.is(shrunk.height, shorter.height, 'Native connection window shrinks back');
    t.is(shrunk.viewportHeight, shorter.viewportHeight, 'Connection viewport shrinks back');
    t.is(shrunk.expanded, expanded);
  }
});

// The state is saved 2 seconds after a change, which can be before the window has followed the cog.
tauriTest('a save before the window has its new size keeps the normal width', async (t) => {
  const c = t.context.app.client;
  await (await c.$('#cn_neu')).click();
  if ((await settledLayout(c)).expanded) await toggle(c, false, true);
  const normal = await settledLayout(c);
  await toggle(c, true, true);
  const stored = () => c.execute(() => ({ ...D.el.getGlobal('winstate').launchWin }));
  const before = await stored();
  await queuedResizes(c);
  await c.execute(() => {
    const w = D.wm.main();
    const { queued } = w;
    const released = new Promise((resolve) => { window.releaseResize = resolve; });
    w.queued = (what, f) => queued(what, what === 'setSize' ? (x) => released.then(() => f(x)) : f);
  });
  await (await c.$('#cn_favs .list_sel .cog')).click();
  // The cog has reported the new state. The next save replaces this position.
  const MARK = 98765;
  await c.execute((x) => { D.el.getGlobal('winstate').launchWin.x = x; }, MARK);
  await c.waitUntil(async () => (await stored()).x !== MARK, { timeout: 10000, timeoutMsg: 'The state was not saved' });
  const during = await stored();
  t.false(during.expanded);
  t.is(during.width, before.width);
  t.is(during.expandedWidth, before.expandedWidth);
  await c.execute(() => { window.releaseResize(); });
  const { width } = await settledLayout(c, (x) => !x.expanded && x.width === normal.width);
  t.is(width, normal.width);
});

const spread = (c, mode, on) => c.execute(
  (m, x) => window.__TAURI_INTERNALS__.invoke('ui_test_spread', { mode: m, on: x }),
  mode,
  on,
);
const near = (t, actual, expected, what) => {
  t.true(Math.abs(actual - expected) <= 2, `${what}: ${actual}, expected ${expected}`);
};

for (const from of ['normal', 'maximized']) {
  tauriTest(`minimising a ${from} window keeps its size and place as they are stored (#474)`, async (t) => {
    const c = t.context.app.client;
    const save = () => c.execute(() => window.__TAURI_INTERNALS__.invoke('ui_test_save_state'));
    const stored = () => c.execute(() => ({ ...D.el.getGlobal('winstate').launchWin }));
    // The page sets its size when it starts.
    await c.execute(() => D.wm.main().settled());
    const { width } = await settledLayout(c);
    if (from === 'maximized') {
      await spread(c, from, true);
      await settledLayout(c, (x) => x.maximized && x.width > width);
    }
    await save();
    const before = await stored();
    t.true(before.width > 0 && before.height > 0);
    await spread(c, 'minimized', true);
    await c.waitUntil(save, { timeout: 10000, timeoutMsg: 'The window was not minimised' });
    t.deepEqual(await stored(), before);
    await spread(c, 'minimized', false);
    await c.waitUntil(async () => !await save(), { timeout: 10000, timeoutMsg: 'The window did not come back' });
  });
}

for (const mode of ['fullscreen', 'maximized']) {
  tauriTest(`a ${mode} connection window goes back to the normal size for what it shows (#473)`, async (t) => {
    const c = t.context.app.client;
    await (await c.$('#cn_neu')).click();
    if ((await settledLayout(c)).expanded) await toggle(c, false, true);
    await setContentHeight(c, 475);
    const normal = await settledLayout(c);
    const shown = await toggle(c, true, true);
    await toggle(c, false, true);
    const stored = () => c.execute(() => ({ ...D.el.getGlobal('winstate').launchWin }));
    await c.waitUntil(async () => Math.abs((await stored()).height - 475) < 1, { timeout: 10000, timeoutMsg: 'The normal size was not saved' });
    const before = await stored();

    await spread(c, mode, true);
    await settledLayout(c, (x) => x[mode] && x.width > shown.width);
    if (mode === 'maximized') {
      await c.waitUntil(async () => (await stored()).maximized, { timeout: 10000, timeoutMsg: 'The maximised state was not saved' });
      t.deepEqual(await stored(), { ...before, maximized: true }, 'the normal size and place are kept');
    }
    await toggle(c, true);
    await c.execute(() => {
      window.seenWidths = [];
      window.addEventListener('resize', () => window.seenWidths.push(window.innerWidth));
    });
    await spread(c, mode, false);
    const restored = await settledLayout(
      c,
      (x) => !x[mode] && Math.abs(x.width - shown.width) <= 2,
    );
    // A save at any moment may store the width, so it is never the minimum for the details.
    const seen = await c.execute(() => window.seenWidths);
    t.false(seen.some((x) => Math.abs(x - 885) <= 2), `no width in between: ${seen}`);
    near(t, restored.height, normal.height, 'height after the restore');
    const hidden = await toggle(c, false, true);
    near(t, hidden.width, normal.width, 'width without details');

    // Hidden while the window is large.
    await toggle(c, true, true);
    await spread(c, mode, true);
    await settledLayout(c, (x) => x[mode] && x.width > shown.width);
    await toggle(c, false);
    await spread(c, mode, false);
    await settledLayout(c, (x) => !x[mode] && Math.abs(x.width - normal.width) <= 2);
    await c.waitUntil(async () => !(await stored()).maximized, { timeout: 10000, timeoutMsg: 'The restored state was not saved' });
    const after = await stored();
    near(t, after.width, before.width, 'stored width');
    near(t, after.expandedWidth, before.expandedWidth, 'stored width with details');
  });
}

for (const mode of ['fullscreen', 'maximized']) {
  tauriTest(`cn-cog-preserves-${mode}-size`, async (t) => {
    const c = t.context.app.client;
    await (await c.$('#cn_neu')).click();
    const initial = await settledLayout(c);
    if (initial.expanded) await toggle(c, false, true);
    const normal = await settledLayout(c);
    const expandedNormal = await toggle(c, true, true);
    t.true(expandedNormal.width > normal.width);
    t.true(expandedNormal.viewportWidth > normal.viewportWidth);
    t.is(expandedNormal.height, normal.height);
    t.is(expandedNormal.viewportHeight, normal.viewportHeight);
    const collapsedNormal = await toggle(c, false, true);
    for (const dimension of ['width', 'height', 'viewportWidth', 'viewportHeight']) {
      t.is(collapsedNormal[dimension], normal[dimension], `Normal ${dimension} did not restore after collapse`);
    }
    // Fullscreen and maximised sizes are granted by a window manager, which
    // the X11 test display has only when RIDE_TEST_WM is set.
    if (!focusObservable()) return;
    if (mode === 'fullscreen') await c.fullscreenWindow();
    else await c.maximizeWindow();
    const before = await settledLayout(c, (result) => result[mode]);
    t.true(before[mode]);
    for (const expanded of [true, false, true, false]) {
      const after = await toggle(c, expanded);
      t.is(after.expanded, expanded);
      t.true(after[mode]);
      for (const dimension of ['width', 'height', 'viewportWidth', 'viewportHeight']) {
        t.is(after[dimension], before[dimension], `${mode} ${dimension} changed after the cog toggle`);
      }
    }
    await c.setWindowRect(null, null, 900, 500);
    const restored = await settledLayout(c, (result) => !result.fullscreen && !result.maximized);
    t.false(restored.fullscreen);
    t.false(restored.maximized);
    t.true((await toggle(c, true)).expanded);
    t.false((await toggle(c, false)).expanded);
  });
}

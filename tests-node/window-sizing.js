/* eslint-disable max-classes-per-file, class-methods-use-this -- test doubles */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const cnCore = require('../src/cn_core');

const source = fs.readFileSync(path.join(__dirname, '../src/wm.js'), 'utf8');
const coreSource = fs.readFileSync(path.join(__dirname, '../src/wm_core.js'), 'utf8');
const drain = () => new Promise((resolve) => { setImmediate(resolve); });

function load({
  visible = true, fullscreen = false, maximized = false, platform = 'macos',
  frame = { x: 9, y: 36 }, scale = 1.2,
} = {}) {
  const calls = [];
  const state = {
    visible, fullscreen, maximized, resized: [], frame, scale, outer: { x: 120, y: 240 },
  };
  class Size {
    constructor(width, height) { this.width = width; this.height = height; }
  }
  class Position {
    constructor(x, y) { this.x = x; this.y = y; }
  }
  const dimensions = (size) => size && [size.width, size.height];
  const listeners = {};
  class Window {
    constructor(label) { this.label = label; }

    once(event, handler) { if (event === 'tauri://created') handler(); }

    // Physical pixels; the content is `frame` inside the window's origin.
    async outerPosition() {
      if (!state.frame) throw new Error('no position');
      return new Position(state.outer.x, state.outer.y);
    }

    async innerPosition() {
      if (!state.frame) throw new Error('no position');
      return new Position(state.outer.x + state.frame.x, state.outer.y + state.frame.y);
    }

    async scaleFactor() { return state.scale; }

    async setPosition(p) { calls.push(['position', [p.x, p.y]]); }

    async isVisible() { return state.visible; }

    async innerSize() { return { toLogical: () => ({ width: 500, height: state.height || 700 }) }; }

    async isFullscreen() { return state.fullscreen; }

    async isMaximized() { return state.maximized; }

    async setMinSize(size) { calls.push(['min', dimensions(size)]); }

    async setMaxSize(size) { calls.push(['max', dimensions(size)]); }

    async setSize(size) { calls.push(['size', dimensions(size)]); }

    async show() { state.visible = true; calls.push(['show']); }

    async hide() { state.visible = false; calls.push(['hide']); }

    async setFocus() { calls.push(['focus']); }

    async close() { calls.push(['close', this.label]); }

    async onResized(handler) {
      state.resized.push(handler);
      return () => { state.resized = state.resized.filter((h) => h !== handler); };
    }
  }
  const D = {};
  const context = vm.createContext({
    D,
    window: {
      __RIDE__: { platform },
      __TAURI__: {
        webviewWindow: { WebviewWindow: Window },
        dpi: { LogicalSize: Size, LogicalPosition: Position },
        event: { listen(event, handler) { listeners[event] = handler; } },
      },
      __TAURI_INTERNALS__: { metadata: { currentWindow: { label: 'main' } }, invoke: () => Promise.resolve() },
      __rideSync() {},
    },
    setTimeout(callback) { callback(); },
  });
  context.window.D = D; // a page's D is a property of window
  vm.runInContext(coreSource, context);
  vm.runInContext(source, context);
  const pageLoaded = (label) => listeners['ride-page-load']({ payload: { label } });
  return {
    D, win: D.wm.main(), calls, state, pageLoaded,
  };
}

for (const mode of ['fullscreen', 'maximized']) {
  test(`content size changes preserve a ${mode} window`, async () => {
    const { win, calls } = load({ [mode]: true });
    win.setContentSize(900, 1000);
    win.setContentSize(400, 1000);
    await drain();
    assert.deepEqual(calls, []);
  });

  test(`a hidden size request does not resize a ${mode} window when shown`, async () => {
    const { win, calls, state } = load({ visible: false });
    win.setContentSize(900, 400);
    await drain();
    assert.deepEqual(calls, []);
    state[mode] = true;
    win.show();
    await drain();
    assert.deepEqual(calls, [['show'], ['focus']]);
    state[mode] = false;
    win.setContentSize(400, 400);
    await drain();
    assert.deepEqual(calls.slice(2), [
      ['min', [400, 400]], ['max', [400, 400]], ['size', [400, 400]],
      ['max', null], ['min', null],
    ]);
  });
}

test('normal content sizes remain queued and restore the configured minimum', async () => {
  const { win, calls } = load();
  win.setMinSize(400, 400);
  win.setContentSize(900, 500);
  win.setContentSize(400, 500);
  await drain();
  assert.deepEqual(calls, [
    ['min', [400, 400]],
    ['min', [900, 500]], ['max', [900, 500]], ['size', [900, 500]],
    ['max', null], ['min', [400, 400]],
    ['min', [400, 500]], ['max', [400, 500]], ['size', [400, 500]],
    ['max', null], ['min', [400, 400]],
  ]);
});

test('hidden content size requests apply the latest size after showing', async () => {
  const { win, calls } = load({ visible: false });
  win.setMinSize(400, 400);
  win.setContentSize(900, 500);
  win.setContentSize(1000, 600);
  await drain();
  assert.deepEqual(calls, [['min', [400, 400]]]);
  win.show();
  await drain();
  assert.deepEqual(calls.slice(1), [
    ['show'], ['focus'],
    ['min', [1000, 600]], ['max', [1000, 600]], ['size', [1000, 600]],
    ['max', null], ['min', [400, 400]],
  ]);
  win.hide();
  await drain();
  assert.deepEqual(calls.slice(-3), [['max', null], ['min', [400, 400]], ['hide']]);
});

for (const mode of ['fullscreen', 'maximized']) {
  test(`on Windows a minimum set while ${mode} waits until the window is restored`, async () => {
    const { win, calls, state } = load({ platform: 'windows', [mode]: true });
    win.setMinSize(885, 400);
    win.setMinSize(900, 400);
    await drain();
    assert.deepEqual(calls, [], 'no native size limit while the window is spread');
    assert.equal(state.resized.length, 1, 'one restore listener');
    state.resized[0]();
    await drain();
    assert.deepEqual(calls, [], 'a resize that leaves the window spread changes nothing');
    state[mode] = false;
    state.resized[0]();
    await drain();
    assert.deepEqual(calls, [['max', null], ['min', [900, 400]]]);
    assert.equal(state.resized.length, 0, 'the listener is removed once applied');
  });

  test(`on Windows hiding a ${mode} window leaves its size alone`, async () => {
    const { win, calls, state } = load({ platform: 'windows', [mode]: true });
    win.hide();
    await drain();
    assert.deepEqual(calls, [['hide']]);
    assert.equal(state.resized.length, 1);
  });

  test(`on Windows a deferred limit applies when the next minimum finds the window no longer ${mode}`, async () => {
    const { win, calls, state } = load({ platform: 'windows', [mode]: true });
    win.setMinSize(885, 400);
    await drain();
    state[mode] = false;
    win.setMinSize(900, 400);
    await drain();
    assert.deepEqual(calls, [['max', null], ['min', [900, 400]]]);
    assert.equal(state.resized.length, 0, 'the pending listener is removed');
  });
}

const sizes = (calls) => calls.filter(([what]) => what === 'size').map(([, size]) => size);

for (const mode of ['fullscreen', 'maximized']) {
  test(`a width set while ${mode} applies with the normal height once the window is restored (#473)`, async () => {
    const { win, calls, state } = load({ [mode]: true });
    win.setContentWidth(900);
    win.setContentWidth(400);
    win.setContentWidth(950);
    await drain();
    assert.equal(state.resized.length, 1, 'one restore listener');
    state.resized[0]();
    await drain();
    assert.deepEqual(calls, [], 'a resize that leaves the window spread changes nothing');
    state[mode] = false;
    state.height = 450;
    state.resized[0]();
    state.resized[0]();
    await drain();
    assert.deepEqual(sizes(calls), [[950, 450]]);
    assert.equal(state.resized.length, 0);
  });

  for (const platform of ['linux', 'macos', 'windows']) {
    test(`a minimum set after a width while ${mode} on ${platform} waits for the restore with it (#473)`, async () => {
      const { win, calls, state } = load({ [mode]: true, platform });
      win.setContentWidth(900);
      win.setMinSize(885, 400);
      await drain();
      assert.deepEqual(calls, []);
      state[mode] = false;
      state.resized.slice().forEach((listener) => listener());
      await drain();
      assert.deepEqual(calls.find(([what]) => what === 'min'), ['min', [900, 700]], 'the width comes first');
      assert.deepEqual(calls.filter(([what]) => what === 'min').pop(), ['min', [885, 400]]);
      assert.deepEqual(sizes(calls), [[900, 700]]);
      assert.equal(state.resized.length, 0);
    });
  }

  test(`a session does not get a width that the connection page set while ${mode}`, async () => {
    const {
      D, win, calls, state,
    } = load({ [mode]: true });
    win.setContentWidth(900);
    await drain();
    const [listener] = state.resized;
    D.wm.saveLaunchState(false);
    state[mode] = false;
    listener();
    await drain();
    assert.deepEqual(sizes(calls), []);
    assert.equal(state.resized.length, 0);
  });
}

test('a width for a normal window replaces one that waits for a restore', async () => {
  const { win, calls, state } = load({ maximized: true });
  win.setContentWidth(900);
  await drain();
  const [listener] = state.resized;
  state.maximized = false;
  win.setContentWidth(400);
  listener();
  await drain();
  assert.deepEqual(sizes(calls), [[400, 700]]);
});

test('on Windows a minimum for a normal window applies at once', async () => {
  const { win, calls, state } = load({ platform: 'windows' });
  win.setMinSize(885, 400);
  await drain();
  assert.deepEqual(calls, [['min', [885, 400]]]);
  assert.equal(state.resized.length, 0);
});

test('on macOS a minimum applies at once to a maximised window', async () => {
  const { win, calls, state } = load({ maximized: true });
  win.setMinSize(885, 400);
  await drain();
  assert.deepEqual(calls, [['min', [885, 400]]]);
  assert.equal(state.resized.length, 0);
});

test('connection cog uses content minima without legacy frame offsets', async () => {
  const { win, calls } = load();
  const winstate = { launchWin: { width: 400, expandedWidth: 900, expanded: false } };
  const toggle = cnCore.createToggleConfig({
    winstate,
    rhsVisible: () => false,
    wm: { main: () => win, saveLaunchState() {} },
    toggleMaximize() {},
    setTimer(callback) { callback(); },
  });
  for (const expanded of [false, true, false]) {
    calls.length = 0;
    toggle(expanded);
    await drain();
    const width = expanded ? 900 : 400;
    assert.deepEqual(calls[0], ['min', [width, expanded ? 700 : 400]], 'no width in between');
    assert.deepEqual(sizes(calls), [[width, 700]]);
    assert.deepEqual(calls.at(-1), ['min', [expanded ? 885 : 400, 400]]);
  }
});

test('a configuration pane toggle reports the new state before it asks for another size (#470)', async () => {
  const steps = [];
  const toggle = cnCore.createToggleConfig({
    winstate: { launchWin: { width: 400, expandedWidth: 900, expanded: true } },
    rhsVisible: () => true,
    wm: {
      main: () => ({
        setMinSize(...x) { steps.push(['min', ...x]); },
        setContentWidth(...x) { steps.push(['width', ...x]); },
      }),
      saveLaunchState(...x) { steps.push(['save', ...x]); },
    },
    toggleMaximize() {},
    setTimer() {},
  });
  toggle();
  await drain();
  assert.deepEqual(steps, [['save', true, false], ['min', 400, 400], ['width', 400]]);
});

test('a configuration pane toggle reports back once the pane is shown (#320)', () => {
  const steps = [];
  const timers = [];
  const toggle = cnCore.createToggleConfig({
    winstate: { launchWin: { width: 400, expandedWidth: 900, expanded: false } },
    rhsVisible: () => false,
    wm: {
      main: () => ({
        setMinSize() {}, setContentWidth() {},
      }),
      saveLaunchState() {},
    },
    toggleMaximize() { steps.push('shown'); },
    setTimer(callback) { timers.push(callback); },
  });
  toggle(true, () => { steps.push('done'); });
  assert.deepEqual(steps, []);
  timers.forEach((f) => f());
  assert.deepEqual(steps, ['shown', 'done']);
});

test('launch/session geometry reports use the native window adapter with the exact saved state', async () => {
  const calls = [];
  const D = {};
  const context = vm.createContext({
    D,
    window: {
      __RIDE__: { platform: 'macos' },
      __TAURI__: {
        webviewWindow: { WebviewWindow: class {} },
        dpi: { LogicalSize: class {}, LogicalPosition: class {} },
        event: { listen() {} },
      },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' } },
        invoke(command, args) { calls.push([command, args]); return Promise.resolve(); },
      },
    },
  });
  context.window.D = D;
  vm.runInContext(coreSource, context);
  vm.runInContext(source, context);
  await D.wm.saveLaunchState(false);
  await D.wm.saveLaunchState(true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['save_win', { onLaunch: false }], ['save_win', { onLaunch: true }],
  ]);
});

test('content bounds place the frame so that the content lands at the given position', async () => {
  const { win, calls } = load();
  win.setContentBounds({ x: 200, y: 200 });
  await drain();
  // 9 and 36 physical pixels at scale 1.2 are 7.5 and 30 logical.
  assert.deepEqual(calls, [['position', [192.5, 170]]]);
});

test('a hidden window on Linux takes the content position when shown', async () => {
  const { win, calls } = load({ visible: false, platform: 'linux' });
  win.setContentBounds({ x: 200, y: 200 });
  await drain();
  assert.deepEqual(calls, []);
  win.show();
  await drain();
  assert.deepEqual(calls, [['show'], ['position', [192.5, 170]], ['focus']]);
});

test('a window whose frame cannot be measured is placed by its frame', async () => {
  const { win, calls } = load({ frame: null });
  win.setContentBounds({ x: 200, y: 200 });
  await drain();
  assert.deepEqual(calls, [['position', [200, 200]]]);
});

test('a created window is placed by its content once its page has loaded', async () => {
  const { D, calls, pageLoaded } = load();
  const win = D.wm.create({ x: 200, y: 200 }, 'editor.html');
  await drain();
  assert.deepEqual(calls, []);
  pageLoaded(win.label);
  await drain();
  assert.deepEqual(calls, [['position', [192.5, 170]]]);
});

test('a position set before a created window loads its page is not overwritten', async () => {
  const { D, calls, pageLoaded } = load();
  const win = D.wm.create({ x: 200, y: 200 }, 'editor.html');
  win.setContentBounds({ x: 400, y: 300 });
  await drain();
  pageLoaded(win.label);
  await drain();
  assert.deepEqual(calls, [['position', [392.5, 270]]]);
});

// Tauri runs its window commands side by side, so a later one can finish first.
test('a window keeps the title that was set last', async () => {
  const { win } = load();
  let title;
  win.ww.setTitle = async (t) => {
    if (t === 'first') await drain();
    title = t;
  };
  win.setTitle('first');
  win.setTitle('second');
  await drain();
  await drain();
  await drain();
  assert.equal(title, 'second');
});

test('a Tauride page is asked to close only once it has loaded', async () => {
  const { D, calls, pageLoaded } = load();
  const win = D.wm.create({}, 'about.html');
  win.close();
  await drain();
  assert.deepEqual(calls, []);
  pageLoaded(win.label);
  await drain();
  assert.deepEqual(calls, [['close', win.label]]);
});

test('an outside page closes before it has loaded', async () => {
  const { D, calls } = load();
  const win = D.wm.create({}, 'file:///tmp/ride3500/page.html');
  assert.ok(win.label.startsWith('x'));
  win.close();
  await drain();
  assert.deepEqual(calls, [['close', win.label]]);
});

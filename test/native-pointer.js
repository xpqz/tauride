const test = require('ava');
const {
  tfw, click, drag, frame, moveTo,
} = require('./_utils');
const { focusObservable } = require('./_layout_driver');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'native pointer');

tfw.init({ src: 'se', interpreter: true });

// Pointer commands run everywhere; only the frame test needs a window manager (a title bar).
const frameTest = ['darwin', 'win32'].includes(process.platform) || process.env.RIDE_TEST_WM
  ? tauriOnly(test, 'window geometry') : test.skip;

async function ready(c) {
  await c.waitUntil(() => c.execute(() => !!(window.D && D.ide && D.ide.promptReceived
    && D.ide.promptType === 1 && !D.ide.inputOperation && D.ide.quiescent())), { timeout: 15000 });
}

async function focus(c) {
  // Without a window manager the OS focus cannot be observed.
  if (!focusObservable()) return;
  await c.waitUntil(() => c.execute(async () => {
    await window.__TAURI__.webviewWindow.getCurrentWebviewWindow().setFocus();
    const { label } = window.__TAURI_INTERNALS__.metadata.currentWindow;
    return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label })).focused;
  }), { timeout: 10000 });
}

async function addProbe(c) {
  await ready(c);
  await focus(c);
  await c.execute(() => {
    const button = document.createElement('button');
    button.id = 'probe-button';
    button.style.cssText = 'position:fixed;left:200px;top:200px;width:40px;height:40px;z-index:99999';
    button.onclick = () => { window.probeClicks = (window.probeClicks || 0) + 1; };
    const track = document.createElement('div');
    track.id = 'probe-track';
    track.style.cssText = 'position:fixed;left:300px;top:300px;width:400px;height:40px;z-index:99999;background:#888;touch-action:none';
    window.probeMoves = [];
    // Only moves after the press belong to the drag; the approach to the start point precedes it.
    track.addEventListener('pointerdown', () => { window.probeMoves = []; });
    track.addEventListener('pointermove', (e) => window.probeMoves.push(e.buttons));
    track.addEventListener('pointerup', () => window.probeMoves.push('up'));
    document.body.append(button, track);
  });
}

tauriTest('click hits the element under the point', async (t) => {
  const c = t.context.app.client;
  await addProbe(c);
  await click(c, await c.$('#probe-button'));
  t.is(await c.execute(() => window.probeClicks), 1);
});

tauriTest('drag delivers intermediate moves', async (t) => {
  const c = t.context.app.client;
  await addProbe(c);
  await drag(c, { x: 305, y: 320 }, { x: 695, y: 320 }, { steps: 20 });
  const events = await c.execute(() => window.probeMoves);
  // WebView2 follows the release with a hover move; only moves before it belong to the drag.
  t.true(events.includes('up'), `no pointerup: ${events}`);
  const moves = events.slice(0, events.indexOf('up'));
  t.true(moves.length >= 10, `only ${moves.length} pointermove events`);
  t.true(moves.every((buttons) => buttons === 1), `buttons seen: ${moves}`);
});

tauriTest('failed drag releases the button', async (t) => {
  const c = t.context.app.client;
  await addProbe(c);
  await t.throwsAsync(drag(c, { x: 210, y: 210 }, { x: 1e9, y: 1e9 }, { steps: 5 }));
  // The failure comes after the press, so only the guard can have released the button.
  await t.throwsAsync(
    drag(c, { x: 305, y: 320 }, { x: 695, y: 320 }, { steps: 5, failAfterPress: true }),
  );
  await c.execute(() => { window.probeMoves = []; });
  await moveTo(c, await c.$('#probe-track'));
  await c.waitUntil(() => c.execute(() => window.probeMoves.length > 0), { timeout: 5000 });
  const moves = await c.execute(() => window.probeMoves);
  t.true(moves.every((buttons) => buttons === 0), `buttons seen after the failure: ${moves}`);
});

frameTest('frame matches webdriver window rect', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  const f = await frame(c);
  const rect = await c.getWindowRect();
  const near = (a, b, label) => t.true(Math.abs(a - b) <= 2, `${label}: frame ${JSON.stringify(f.outer)} vs rect ${JSON.stringify(rect)}`);
  if (process.platform === 'win32') {
    // The frame is the visible window; the WebDriver rect adds the invisible resize
    // borders, which Windows puts on the left, right and bottom but not the top.
    const border = f.outer.x - rect.x;
    t.true(border > 0, `no left resize border: frame ${JSON.stringify(f.outer)} vs rect ${JSON.stringify(rect)}`);
    near(f.outer.y, rect.y, 'top edge');
    near(f.outer.width + 2 * border, rect.width, 'width');
    near(f.outer.height + border, rect.height, 'height');
  } else {
    near(f.outer.width, rect.width, 'width');
  }
  t.true(f.scale > 0);
  t.true(f.inset.left >= 0);
  t.true(f.inset.top > 0, `inset.top ${f.inset.top}`);
});

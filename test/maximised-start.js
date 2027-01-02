// A connection window that was left maximised (#473).
const test = require('ava');
const { tfw } = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'window state');
const launchWin = {
  width: 400, expandedWidth: 900, height: 450, expanded: false, maximized: true,
};
const connects = 'the session gets its own size after a maximised connection window';

tfw.init((t) => ({
  src: t.title.includes(connects) ? 'se' : 'cn',
  interpreter: t.title.includes(connects),
  winstate: { launchWin, mainWin: { width: 820, height: 610, maximized: false } },
}));

const size = (c) => c.execute(async () => {
  const w = window.__TAURI__.window.getCurrentWindow();
  const { width, height } = (await w.innerSize()).toLogical(await w.scaleFactor());
  return { width: Math.round(width), height: Math.round(height), maximized: await w.isMaximized() };
});
const reaches = async (t, width, height) => {
  const c = t.context.app.client;
  let last;
  await c.waitUntil(async () => {
    last = await size(c);
    return !last.maximized && Math.abs(last.width - width) <= 2
      && Math.abs(last.height - height) <= 2;
  }, { timeout: 10000, timeoutMsg: `The window did not get ${width} x ${height}` })
    .catch((e) => { throw new Error(`${e.message}: ${JSON.stringify(last)}`); });
  t.pass();
};

tauriTest('a connection window that was left maximised opens maximised, and keeps its normal size', async (t) => {
  const c = t.context.app.client;
  await c.waitUntil(async () => {
    const now = await size(c);
    return now.maximized && now.width > 900;
  }, { timeout: 10000, timeoutMsg: 'The window did not open maximised' });
  await c.execute(() => window.__TAURI_INTERNALS__.invoke('ui_test_spread', { mode: 'maximized', on: false }));
  await reaches(t, 400, 450);
});

tauriTest(connects, async (t) => {
  await reaches(t, 820, 610);
});

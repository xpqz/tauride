const test = require('ava');
const { Key } = require('webdriverio');
const { TauriApplication } = require('./_tauri');
const { tauriOnly } = require('./_target');
const { keys, setFieldValue, openPreferences } = require('./_utils');

const tauriTest = tauriOnly(test, 'connection screen');

tauriTest('connection screen opens Preferences on first use without startup helper webviews', async (t) => {
  const app = new TauriApplication({ src: 'cn' });
  t.teardown(() => app.stop());
  await app.start();
  const c = app.client;
  t.true(await c.execute(() => {
    const node = document.getElementById('cn');
    return !!node && !node.hidden && !!node.getClientRects().length;
  }));
  t.false(await c.execute(() => !!document.getElementById('splash')));
  t.deepEqual(
    await c.execute(async () => (await window.__TAURI__.webviewWindow.getAllWebviewWindows())
      .map((win) => win.label)),
    ['main'],
  );
  await openPreferences(c);
  t.deepEqual(await c.getWindowHandles(), ['main'], 'it is in the same window');
});

const start = async (t) => {
  const app = new TauriApplication({ src: 'cn' });
  t.teardown(() => app.stop());
  await app.start();
  return app.client;
};
const pageHeight = () => document.getElementById('prf_page').offsetHeight;

tauriTest('Preferences covers the connection screen until Escape closes it', async (t) => {
  const c = await start(t);
  await openPreferences(c, 'title');
  const [page, screen] = await c.execute(() => [I.prf_page, I.cn].map((e) => {
    const r = e.getBoundingClientRect();
    return [r.left, r.top, r.right, r.bottom].map(Math.round);
  }));
  t.deepEqual(page, screen);
  await c.waitUntil(() => c.execute(() => document.activeElement === I.title_inp));
  await setFieldValue(c, await c.$('#title_inp'), 'Mine');
  await c.waitUntil(() => c.execute(() => D.prf.title() === 'Mine'), { timeoutMsg: 'The title was not used' });
  await c.execute(() => I.title_inp.focus());
  await keys(c, Key.Escape);
  await c.waitUntil(async () => !(await c.execute(pageHeight)), { timeoutMsg: 'Escape did not close Preferences' });
  t.true(await c.execute(() => I.cn.offsetHeight > 0));
  await openPreferences(c, 'code');
  await (await c.$('#prf_page_close')).click();
  t.is(await c.execute(pageHeight), 0);
});

tauriTest('Preferences on the connection screen gives way to the session that starts', async (t) => {
  const c = await start(t);
  await openPreferences(c, 'title');
  t.true(await c.execute(() => new D.IDE() === D.ide));
  t.is(await c.execute(pageHeight), 0);
  await openPreferences(c, 'title');
  t.is(await c.execute(() => D.ide.gl.root.getComponentsByName('prf').length), 1);
});

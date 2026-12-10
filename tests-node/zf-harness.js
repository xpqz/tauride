const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { writeLauncher } = require('./support/zf-fixture');

const chrome = process.env.CHROME || {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  win32: path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
}[process.platform] || '/opt/google/chrome/chrome';

// The page becomes ready a little after it loads, as Ride does once the
// interpreter's first prompt arrives.
const PAGE = `<!doctype html><meta charset="utf-8"><input id="x" value="v"><input class="y"><input class="y" value="second"><input id="k">
<b onclick="window.clicked = this.textContent">⍣</b><b>\xA0</b><b>say "it's"</b><a>a link</a>
<script>
window.prefsAtStart = JSON.stringify({ ...localStorage });
window.D = { ide: { connected: false, promptType: 0, wins: [] } };
window.clicks = 0;
document.getElementById('x').onclick = () => { window.clicks += 1; };
setTimeout(() => { Object.assign(D.ide, { connected: true, promptReceived: true, promptType: 1, wins: [{}] }); }, 200);
setTimeout(() => { document.body.insertAdjacentHTML('afterbegin', '<div class="menu"></div>'); window.menuAt = Date.now(); }, 400);
setTimeout(() => { D.ide.bannerDone = 0; window.logAt = Date.now(); }, 600);
console.log('page says hi');
</script>`;

const gone = (pid) => {
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
};

// The fixture launcher is a script run through its shebang line.
const skip = (process.platform === 'win32' && 'the fixture launcher needs a shebang line')
  || (!fs.existsSync(chrome) && `Chrome is not installed at ${chrome}`);

test('ZfApplication', { skip }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-harness-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const install = path.join(root, 'install');
  const bundle = path.join(root, 'bundle');
  fs.mkdirSync(install);
  fs.mkdirSync(bundle);
  fs.writeFileSync(path.join(bundle, 'index.html'), PAGE);
  const saved = process.env.RIDE_TEST_DYALOG;
  t.after(() => {
    if (saved === undefined) delete process.env.RIDE_TEST_DYALOG;
    else process.env.RIDE_TEST_DYALOG = saved;
  });
  process.env.RIDE_TEST_DYALOG = writeLauncher(install);
  const { ZfApplication } = require('../test/_zf'); // eslint-disable-line global-require
  ZfApplication.bundle = bundle;
  t.after(() => ZfApplication.shutdown());
  assert.equal(ZfApplication.zf, true);

  const app = new ZfApplication({ prefs: { sqp: '0', foo: 'bar', editWins: { x: 1 } } });
  const { client } = await Promise.all([app.start(), app.start()]).then(([a, b]) => {
    assert.equal(a, app);
    assert.equal(b, app);
    return app;
  });
  const pids = [...app.output.matchAll(/fixture pid (\d+)/g)].map((m) => +m[1]);

  await t.test('the interpreter runs in the installation copy', () => {
    const cwd = fs.realpathSync(/fixture cwd (.+)/.exec(app.output)[1]);
    assert.equal(path.dirname(path.dirname(cwd)), fs.realpathSync(os.tmpdir()));
    assert.match(path.basename(path.dirname(cwd)), /^zf-real-/);
  });

  await t.test('start() waits for the menu bar after the first prompt', async () => {
    assert.equal(typeof await client.execute(() => window.menuAt), 'number');
  });

  await t.test('start() waits for the session log after the menu bar', async () => {
    assert.equal(typeof await client.execute(() => window.logAt), 'number');
  });

  await t.test('start() called twice starts one interpreter', () => {
    assert.equal(pids.length, 1);
    assert.ok(app.isRunning());
    assert.equal(client.zf, true);
  });

  await t.test('prefs are in localStorage when the page starts, other than strings as JSON', async () => {
    assert.deepEqual(JSON.parse(await client.execute(() => window.prefsAtStart)), { sqp: '0', foo: 'bar', editWins: '{"x":1}' });
  });

  await t.test('output holds page console lines', () => {
    assert.match(app.output, /page says hi/);
  });

  await t.test('execute passes args, awaits promises and rejects with page errors', async () => {
    assert.equal(await client.execute((a, b) => a + b, 2, 3), 5);
    assert.equal(await client.execute(async (x) => {
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      return x * 2;
    }, 4), 8);
    await assert.rejects(client.execute(() => { throw new Error('boom'); }), { message: 'boom' });
  });

  await t.test('$ elements click, read and pass to execute', async () => {
    const x = client.$('#x');
    await x.click();
    assert.equal(await client.execute(() => window.clicks), 1);
    assert.equal(await client.execute((el) => el.id, x), 'x');
    assert.equal(await x.getValue(), 'v');
    assert.equal(await x.isDisplayed(), true);
    assert.equal(await x.waitForDisplayed({ timeout: 1000 }), true);
    await assert.rejects(client.execute((el) => el, client.$('#none')), { message: 'no such element: #none' });
    await client.$('#none').waitForExist({ timeout: 100, reverse: true });
    const ys = await client.$$('.y');
    assert.equal(ys.length, 2);
    assert.equal(await ys[1].getValue(), 'second');
    assert.equal(await client.execute((el) => el.value, ys[1]), 'second');
  });

  await t.test('tag=text and tag*=text select by text, as in WebdriverIO', async () => {
    await client.$('b=⍣').click();
    assert.equal(await client.execute(() => window.clicked), '⍣');
    const text = (selector) => client.execute((el) => el.textContent, client.$(selector));
    assert.equal(await text('b=\xA0'), '\xA0');
    assert.equal(await text('b=say "it\'s"'), 'say "it\'s"');
    assert.equal(await text('*=link'), 'a link');
    assert.equal((await client.$$('b*=it')).length, 1);
    assert.equal(await client.$('b=none').isDisplayed(), false);
  });

  await t.test('getText reads the rendered text', async () => {
    assert.equal(await client.$('b*=say').getText(), 'say "it\'s"');
  });

  await t.test('zfKeys types, holds modifiers to the end and releases them', async () => {
    const { zfKeys } = require('../test/_zf'); // eslint-disable-line global-require
    await client.$('#k').click();
    await zfKeys(client.page, ['a<', '\uE008', 'p1']);
    await zfKeys(client.page, ['b']);
    assert.equal(await client.$('#k').getValue(), 'a<P!b');
  });

  await t.test('waitUntil rejects with timeoutMsg', async () => {
    const begun = Date.now();
    await assert.rejects(client.waitUntil(() => false, { timeout: 300, timeoutMsg: 'never' }), { message: 'never' });
    assert.ok(Date.now() - begun >= 300);
    assert.equal(await client.waitUntil(() => client.execute(() => 7)), 7);
    await assert.rejects(client.waitUntil(() => new Promise(() => {}), { timeout: 200, timeoutMsg: 'hung' }), { message: 'hung' });
  });

  await t.test('there is one window', async () => {
    assert.equal(await client.getWindowHandle(), 'main');
    assert.deepEqual(await client.getWindowHandles(), ['main']);
    await client.switchToWindow('main');
    await assert.rejects(client.switchToWindow('ed'), { message: "zero-footprint Ride has one page; 'ed' does not exist" });
    assert.match(await client.getUrl(), /^http:\/\/127\.0\.0\.1:\d+\/$/);
  });

  await t.test('stop() leaves no fixture process', async () => {
    await Promise.all([app.stop(), app.stop()]);
    assert.ok(!app.isRunning());
    assert.ok(gone(pids[0]));
  });

  await t.test('connection options throw', () => {
    for (const options of [{ src: 'cn' }, { RIDE_CONNECT: '127.0.0.1:4502' }, { connections: [] }]) {
      assert.throws(() => new ZfApplication(options), { message: 'zero-footprint Ride has no connection screen' });
    }
  });

  await t.test('options it cannot honour throw', () => {
    for (const [options, name] of [[{ noSession: true }, 'noSession'], [{ interpreter: false }, 'interpreter: false'],
      [{ expectStartupDialog: /x/ }, 'expectStartupDialog'], [{ RIDE_SPAWN: '/bin/dyalog' }, 'RIDE_SPAWN']]) {
      assert.throws(() => new ZfApplication(options), { message: `zero-footprint Ride cannot honour ${name}; gate the test with tauriOnly` });
    }
    assert.doesNotThrow(() => new ZfApplication({ src: 'se', interpreter: true }));
  });
});

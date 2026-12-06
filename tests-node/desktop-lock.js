const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const { Worker } = require('node:worker_threads');
const { DesktopLock, lockPort, BASE_PORT } = require('../test/_desktop_lock');
const { TauriApplication } = require('../test/_tauri');

const RUN_SERIALLY = /npm test -- <files>/;
const LOCK = path.resolve(__dirname, '../test/_desktop_lock');

// A loopback port that nothing listens on now.
function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen({ host: '127.0.0.1', port: 0 }, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// Kills a fixture app named by the text of its pid file. Only a whole
// decimal pid above 1 that is not this process is signalled: Number('') is 0,
// and a signal to pid 0 goes to this runner's whole process group.
function killFixture(text, kill = process.kill) {
  const value = String(text).trim();
  const pid = /^\d+$/.test(value) ? Number(value) : 0;
  if (pid <= 1 || pid === process.pid) return false;
  try { kill(pid, 'SIGKILL'); } catch (_) { /* ended */ }
  return true;
}

// The pids in an append-only log of newline-terminated records. A last record
// without its newline may still be being written, so it is left out.
function pidRecords(text) {
  return text.split('\n').slice(0, -1).filter((r) => /^\d+$/.test(r)).map(Number);
}

// A child process that takes the lock on `port`, prints held or refused, and
// keeps whatever it got until killed.
function contender(t, port) {
  const script = `
    const { DesktopLock } = require(${JSON.stringify(LOCK)});
    new DesktopLock(Number(process.argv[1])).acquire({}).then(
      () => process.stdout.write('held'),
      (e) => process.stdout.write(/npm test -- <files>/.test(e.message) ? 'refused' : e.message),
    );
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['-e', script, String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  const outcome = new Promise((resolve) => { child.stdout.once('data', (d) => resolve(String(d))); });
  return { child, outcome };
}

test('the lock port is per display on Linux and per desktop elsewhere', () => {
  assert.equal(lockPort({}, 'darwin'), BASE_PORT);
  assert.equal(lockPort({ DISPLAY: ':0' }, 'darwin'), BASE_PORT);
  assert.equal(lockPort({}, 'linux'), BASE_PORT);
  assert.notEqual(lockPort({ DISPLAY: ':0' }, 'linux'), lockPort({ DISPLAY: ':1' }, 'linux'));
  const wayland = lockPort({ WAYLAND_DISPLAY: 'wayland-1' }, 'linux');
  assert.equal(lockPort({ WAYLAND_DISPLAY: 'wayland-1', DISPLAY: ':0' }, 'linux'), wayland);
  assert.equal(lockPort({ TAURIDE_UI_APP_LOCK_PORT: '0' }, 'linux'), 0);
});

test('with GDK_BACKEND=x11 the lock port follows the X display, not Wayland', () => {
  const env = (display) => ({ WAYLAND_DISPLAY: 'wayland-1', DISPLAY: display, GDK_BACKEND: 'x11' });
  assert.equal(lockPort(env(':91'), 'linux'), lockPort({ DISPLAY: ':91' }, 'linux'));
  assert.notEqual(lockPort(env(':91'), 'linux'), lockPort(env(':92'), 'linux'));
  assert.equal(
    lockPort({ WAYLAND_DISPLAY: 'wayland-1', DISPLAY: ':91', GDK_BACKEND: 'wayland' }, 'linux'),
    lockPort({ WAYLAND_DISPLAY: 'wayland-1' }, 'linux'),
  );
});

test('one app at a time holds the lock within a process', async () => {
  const lock = new DesktopLock(await freePort());
  await lock.acquire('a');
  await lock.acquire('a');
  await assert.rejects(lock.acquire('b'), RUN_SERIALLY);
  lock.release('b');
  await assert.rejects(new DesktopLock(lock.port).acquire('c'), RUN_SERIALLY);
  lock.release('a');
  await new Promise((resolve) => { setImmediate(resolve); });
  await lock.acquire('b');
  lock.release('b');
});

test('another process holding the lock refuses the app and names npm test', async (t) => {
  const port = await freePort();
  assert.equal(await contender(t, port).outcome, 'held');
  await assert.rejects(new DesktopLock(port).acquire('app'), RUN_SERIALLY);
});

test('another thread of this process holding the lock refuses the app', async (t) => {
  const port = await freePort();
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const { DesktopLock } = require(workerData.lock);
    new DesktopLock(workerData.port).acquire({}).then(() => parentPort.postMessage('held'));
    setInterval(() => {}, 1000); // an AVA worker stays alive while its tests run
  `, { eval: true, workerData: { lock: LOCK, port } });
  t.after(() => worker.terminate());
  assert.equal(await new Promise((resolve) => { worker.once('message', resolve); }), 'held');
  await assert.rejects(new DesktopLock(port).acquire('app'), RUN_SERIALLY);
});

test('of two processes taking the lock at once, exactly one gets it', async (t) => {
  const port = await freePort();
  const both = [contender(t, port), contender(t, port)];
  const outcomes = await Promise.all(both.map((c) => c.outcome));
  assert.deepEqual(outcomes.sort(), ['held', 'refused']);
});

test('a holder that is killed frees the lock at once', async (t) => {
  const port = await freePort();
  const { child, outcome } = contender(t, port);
  assert.equal(await outcome, 'held');
  child.kill('SIGKILL');
  await new Promise((resolve) => { child.once('exit', resolve); });
  const lock = new DesktopLock(port);
  await lock.acquire('app');
  lock.release('app');
});

test('an app released while its claim is pending is refused and leaves the lock free', async () => {
  const lock = new DesktopLock(await freePort());
  const pending = lock.acquire('a');
  lock.release('a');
  await assert.rejects(pending, /released before it was taken/);
  await new Promise((resolve) => { setImmediate(resolve); });
  const other = new DesktopLock(lock.port);
  await other.acquire('b');
  other.release('b');
});

test('starting an app while another process holds the lock makes no profile', async (t) => {
  const port = await freePort();
  assert.equal(await contender(t, port).outcome, 'held');
  const previous = TauriApplication.desktopLock;
  TauriApplication.desktopLock = new DesktopLock(port);
  t.after(() => { TauriApplication.desktopLock = previous; });
  const app = new TauriApplication({ src: 'cn' });
  await assert.rejects(app.start(), RUN_SERIALLY);
  assert.equal(app.userData, undefined);
  assert.equal(app.child, null);
  await app.stop();
});

test('a profile setup failure frees the lock and removes the profile', async (t) => {
  const previous = TauriApplication.desktopLock;
  TauriApplication.desktopLock = new DesktopLock(await freePort());
  t.after(() => { TauriApplication.desktopLock = previous; });
  const circular = {};
  circular.self = circular;
  const failed = new TauriApplication({ src: 'cn', prefs: circular });
  await assert.rejects(failed.start(), /circular/i);
  assert.equal(failed.child, null);
  assert.equal(failed.userData === undefined || !fs.existsSync(failed.userData), true);
  await new Promise((resolve) => { setImmediate(resolve); });
  const next = new DesktopLock(TauriApplication.desktopLock.port);
  await next.acquire('next');
  next.release('next');
});

test('overlapping claims for one app against a taken port both fail', async (t) => {
  const port = await freePort();
  assert.equal(await contender(t, port).outcome, 'held');
  const lock = new DesktopLock(port);
  const app = {};
  const results = await Promise.allSettled([lock.acquire(app), lock.acquire(app)]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected']);
  assert.equal(lock.holder, null);
});

test('stopping an app while it starts spawns nothing and frees the lock', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tauride-stop-start-'));
  const marker = path.join(dir, 'spawned');
  const script = path.join(dir, 'app.js');
  // The marker appears complete: written beside it, then renamed into place.
  fs.writeFileSync(script, `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(`${marker}.tmp`)}, String(process.pid)); fs.renameSync(${JSON.stringify(`${marker}.tmp`)}, ${JSON.stringify(marker)}); setInterval(() => {}, 1000);\n`);
  const saved = [process.env.RIDE_TEST_BINARY, process.env.RIDE_TEST_BINARY_ARGS];
  process.env.RIDE_TEST_BINARY = process.execPath;
  process.env.RIDE_TEST_BINARY_ARGS = JSON.stringify([script]);
  const previous = TauriApplication.desktopLock;
  TauriApplication.desktopLock = new DesktopLock(await freePort());
  t.after(() => {
    TauriApplication.desktopLock = previous;
    ['RIDE_TEST_BINARY', 'RIDE_TEST_BINARY_ARGS'].forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
    });
    if (fs.existsSync(marker)) {
      killFixture(fs.readFileSync(marker, 'utf8'));
    }
    fs.rmSync(dir, { recursive: true, force: true }); // after the survivor is killed
  });
  const a = new TauriApplication({ src: 'cn', timeout: 2000 });
  const starting = a.start();
  await a.stop();
  await assert.rejects(starting, /stopped before it started/);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(fs.existsSync(marker), false, 'no app was spawned after stop()');
  assert.equal(a.child, null);
  const b = new DesktopLock(TauriApplication.desktopLock.port);
  await b.acquire('b');
  b.release('b');
});

test('two starts of one app spawn it once and leave nothing after stop', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tauride-double-start-'));
  const pids = path.join(dir, 'pids');
  const script = path.join(dir, 'app.js');
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n'); setInterval(() => {}, 1000);\n`);
  const saved = [process.env.RIDE_TEST_BINARY, process.env.RIDE_TEST_BINARY_ARGS];
  process.env.RIDE_TEST_BINARY = process.execPath;
  process.env.RIDE_TEST_BINARY_ARGS = JSON.stringify([script]);
  const previous = TauriApplication.desktopLock;
  TauriApplication.desktopLock = new DesktopLock(await freePort());
  const spawned = () => (fs.existsSync(pids) ? pidRecords(fs.readFileSync(pids, 'utf8')) : []);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
  t.after(() => {
    TauriApplication.desktopLock = previous;
    ['RIDE_TEST_BINARY', 'RIDE_TEST_BINARY_ARGS'].forEach((key, i) => {
      if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
    });
    spawned().forEach((pid) => killFixture(String(pid)));
    fs.rmSync(dir, { recursive: true, force: true }); // after the survivors are killed
  });
  const app = new TauriApplication({ src: 'cn', timeout: 1500 });
  const first = app.start();
  first.catch(() => {}); // the fixture serves no WebDriver, so startup fails
  assert.equal(app.start(), first);
  const deadline = Date.now() + 5000;
  while (spawned().length === 0 && Date.now() < deadline) {
    await new Promise((resolve) => { setTimeout(resolve, 25); });
  }
  await app.stop();
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(spawned().length, 1, 'one app was spawned');
  assert.deepEqual(spawned().filter(alive), [], 'nothing survives stop()');
});

test('fixture cleanup signals only a whole pid above 1 that is not the runner', () => {
  const calls = [];
  const kill = (pid) => calls.push(pid);
  for (const text of ['', ' ', '0', '1', 'abc', '12x', String(process.pid)]) {
    assert.equal(killFixture(text, kill), false, JSON.stringify(text));
  }
  assert.deepEqual(calls, []);
  assert.equal(killFixture('424242\n', kill), true);
  assert.deepEqual(calls, [424242]);
});

test('a pid log yields only complete records', () => {
  assert.deepEqual(pidRecords(''), []);
  assert.deepEqual(pidRecords('4242'), [], 'an unterminated record may be partial');
  assert.deepEqual(pidRecords('4242\n12'), [4242]);
  assert.deepEqual(pidRecords('4242\n4343\n'), [4242, 4343]);
  const calls = [];
  pidRecords('4242\n12').forEach((pid) => killFixture(String(pid), (p) => calls.push(p)));
  assert.deepEqual(calls, [4242]);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const test = require('node:test');
const { Worker } = require('node:worker_threads');
const { DesktopLock, lockFile } = require('../test/_desktop_lock');
const { TauriApplication } = require('../test/_tauri');

const RUN_SERIALLY = /npm test -- <files>/;

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tauride-desktop-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'ui-app.pid');
}

// A live process that is not this one, ended when the test ends.
function otherProcess(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  return child.pid;
}

function deadPid() {
  return Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']).stdout.toString());
}

test('the lock file is per display on Linux and per desktop elsewhere', () => {
  assert.equal(lockFile({ DISPLAY: ':99' }, 'linux', '/t'), path.join('/t', 'tauride-ui-app-_99.pid'));
  assert.equal(lockFile({ WAYLAND_DISPLAY: 'wayland-1', DISPLAY: ':0' }, 'linux', '/t'), path.join('/t', 'tauride-ui-app-wayland-1.pid'));
  assert.equal(lockFile({ DISPLAY: ':99' }, 'darwin', '/t'), path.join('/t', 'tauride-ui-app.pid'));
  assert.equal(lockFile({}, 'win32', '/t'), path.join('/t', 'tauride-ui-app.pid'));
  assert.equal(lockFile({ TAURIDE_UI_APP_LOCK: '/x/own.pid', DISPLAY: ':99' }, 'linux', '/t'), '/x/own.pid');
});

test('one app at a time holds the lock within a process', (t) => {
  const file = scratch(t);
  const lock = new DesktopLock(file);
  const first = {};
  const second = {};
  lock.acquire(first);
  lock.acquire(first);
  assert.equal(fs.readFileSync(file, 'utf8'), `${process.pid}:0`);
  assert.throws(() => lock.acquire(second), RUN_SERIALLY);
  lock.release(second);
  assert.ok(fs.existsSync(file), 'an app that does not hold the lock cannot free it');
  lock.release(first);
  assert.equal(fs.existsSync(file), false);
  lock.acquire(second);
  lock.release(second);
});

test('a live process holding the lock refuses the app and names it', (t) => {
  const file = scratch(t);
  const other = otherProcess(t);
  fs.writeFileSync(file, String(other));
  const lock = new DesktopLock(file);
  assert.throws(() => lock.acquire({}), (error) => {
    assert.match(error.message, new RegExp(`^Process ${other} is already running a Tauride UI test app`));
    assert.match(error.message, RUN_SERIALLY);
    return true;
  });
  assert.equal(fs.readFileSync(file, 'utf8'), String(other), 'the holder keeps its lock');
});

test('another thread of this process holding the lock refuses the app', (t) => {
  const file = scratch(t);
  const other = new DesktopLock(file, process.pid, 7);
  const app = {};
  other.acquire(app);
  assert.equal(fs.readFileSync(file, 'utf8'), `${process.pid}:7`);
  assert.throws(() => new DesktopLock(file).acquire({}), (error) => {
    assert.match(error.message, new RegExp(`^Process ${process.pid} in another thread of this process`));
    assert.match(error.message, RUN_SERIALLY);
    return true;
  });
  other.release(app);
  assert.equal(fs.existsSync(file), false);
});

test('of two worker threads taking the lock at once, exactly one gets it', async (t) => {
  const file = scratch(t);
  const script = `
    const { parentPort, workerData } = require('node:worker_threads');
    const { DesktopLock } = require(${JSON.stringify(path.resolve(__dirname, '../test/_desktop_lock'))});
    let held = false;
    try { new DesktopLock(workerData).acquire({}); held = true; } catch (_) { /* Refused. */ }
    parentPort.postMessage(held ? 'held' : 'refused');
    parentPort.once('message', () => process.exit(0));
  `;
  const workers = [0, 1].map(() => new Worker(script, { eval: true, workerData: file }));
  t.after(() => Promise.all(workers.map((w) => w.terminate())));
  const outcomes = await Promise.all(workers.map((w) => new Promise((resolve) => { w.once('message', resolve); })));
  assert.deepEqual(outcomes.sort(), ['held', 'refused']);
  await Promise.all(workers.map((w) => new Promise((resolve) => { w.once('exit', resolve); w.postMessage('end'); })));
  assert.equal(fs.existsSync(file), false, 'the holding thread freed the lock as it exited');
});

test('a lock left by a process that has ended is taken over', (t) => {
  const file = scratch(t);
  const lock = new DesktopLock(file);
  for (const stale of [String(deadPid()), '', 'not a pid']) {
    fs.writeFileSync(file, stale);
    const app = {};
    lock.acquire(app);
    assert.equal(fs.readFileSync(file, 'utf8'), `${process.pid}:0`);
    lock.release(app);
  }
});

test('a contender that read a stale holder does not remove a lock taken since', (t) => {
  const file = scratch(t);
  fs.writeFileSync(file, 'not a pid');
  const late = new DesktopLock(file, process.pid, 1);
  const early = new DesktopLock(file, process.pid, 2);
  const read = late.owner.bind(late);
  let paused = false;
  late.owner = () => {
    const holder = read();
    if (!paused) { paused = true; early.acquire('early'); }
    return holder;
  };
  assert.throws(() => late.acquire('late'), /in another thread of this process/);
  assert.equal(early.holder, 'early');
  assert.equal(late.holder, null);
  assert.equal(fs.readFileSync(file, 'utf8'), `${process.pid}:2`);
  early.release('early');
});

test('a recovery file left by a thread that died while recovering ages out', (t) => {
  const file = scratch(t);
  fs.writeFileSync(file, `${deadPid()}:0`);
  fs.writeFileSync(`${file}.recover`, `${deadPid()}:0`);
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(`${file}.recover`, old, old);
  const lock = new DesktopLock(file);
  lock.acquire('app');
  assert.equal(fs.readFileSync(file, 'utf8'), `${process.pid}:0`);
  assert.equal(fs.existsSync(`${file}.recover`), false);
  lock.release('app');
});

test('of two processes taking the lock at once, exactly one gets it', async (t) => {
  const file = scratch(t);
  const script = `
    const { DesktopLock } = require(${JSON.stringify(path.resolve(__dirname, '../test/_desktop_lock'))});
    const lock = new DesktopLock(process.argv[1]);
    let held = false;
    try { lock.acquire({}); held = true; } catch (_) { /* Refused. */ }
    process.stdout.write(held ? 'held' : 'refused');
    process.stdin.resume();
    process.stdin.on('end', () => process.exit(0));
  `;
  const children = [0, 1].map(() => spawn(process.execPath, ['-e', script, file], { stdio: ['pipe', 'pipe', 'inherit'] }));
  t.after(() => children.forEach((child) => child.kill('SIGKILL')));
  const outcomes = await Promise.all(children.map((child) => new Promise((resolve) => {
    child.stdout.once('data', (data) => resolve(String(data)));
  })));
  assert.deepEqual(outcomes.sort(), ['held', 'refused']);
  children.forEach((child) => child.stdin.end());
});

test('starting an app while another process holds the lock fails before any profile is made', async (t) => {
  const file = scratch(t);
  const other = otherProcess(t);
  fs.writeFileSync(file, String(other));
  const previous = TauriApplication.desktopLock;
  TauriApplication.desktopLock = new DesktopLock(file);
  t.after(() => { TauriApplication.desktopLock = previous; });
  const app = new TauriApplication({ src: 'cn' });
  await assert.rejects(app.start(), RUN_SERIALLY);
  assert.equal(app.userData, undefined);
  assert.equal(app.child, null);
  await app.stop();
  assert.equal(fs.readFileSync(file, 'utf8'), String(other));
});

test('a profile setup failure frees the lock and removes the profile', async (t) => {
  const previous = TauriApplication.desktopLock;
  TauriApplication.desktopLock = new DesktopLock(scratch(t));
  t.after(() => { TauriApplication.desktopLock = previous; });
  const circular = {};
  circular.self = circular;
  const failed = new TauriApplication({ src: 'cn', prefs: circular });
  await assert.rejects(failed.start(), /circular/i);
  assert.equal(fs.existsSync(failed.userData), false);
  assert.equal(failed.child, null);
  const next = {};
  TauriApplication.desktopLock.acquire(next);
  TauriApplication.desktopLock.release(next);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const processes = require('../test/_processes');
const { TauriApplication } = require('../test/_tauri');

async function childProcess(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  await once(child, 'spawn');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
  });
  return child;
}

test('tracked process reports a leak before cleanup and disappears after cleanup', async (t) => {
  const child = await childProcess(t);
  const owned = await processes.track(child.pid);
  assert.equal(owned.pid, child.pid);
  assert.equal(await processes.alive(owned), true);
  await assert.rejects(processes.waitForExit(owned, 20), /survived session close/);
  await processes.cleanup(owned);
  assert.equal(await processes.alive(owned), false);
  await processes.waitForExit(owned, 20);
  await processes.cleanup(owned);
});

test('cleanup leaves a live PID alone when its recorded process identity differs', async (t) => {
  const child = await childProcess(t);
  const owned = await processes.track(child.pid);
  const stale = { ...owned, started: `${owned.started} stale identity` };
  assert.equal(await processes.alive(stale), false);
  await processes.waitForExit(stale, 20);
  await processes.cleanup(stale);
  assert.equal(await processes.alive(owned), true);
});

test('naturally exited process needs no cleanup and cannot be newly tracked', async (t) => {
  const child = await childProcess(t);
  const owned = await processes.track(child.pid);
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  await exited;
  await processes.waitForExit(owned);
  await processes.cleanup(owned);
  await assert.rejects(processes.track(child.pid), /exited before it could be tracked/);
});

test('process ownership rejects the test runner and invalid PIDs', async () => {
  for (const pid of [process.pid, 0, 1, -1, NaN, '123', 1.5]) {
    await assert.rejects(processes.track(pid), /Invalid interpreter PID/);
  }
});

test('identity uses PowerShell on win32', async (t) => {
  const calls = [];
  t.after(() => processes.deps.reset());
  processes.deps.platform = () => 'win32';
  processes.deps.run = async (command, args) => { calls.push([command, args]); return { stdout: '2026-12-02T10:00:00.0000000+01:00\n' }; };
  assert.equal(await processes.identity(1234), '2026-12-02T10:00:00.0000000+01:00');
  assert.equal(calls[0][0], 'powershell');
  assert.ok(calls[0][1].join(' ').includes('Get-Process -Id 1234'));
});

test('identity of a missing process is null on win32', async (t) => {
  t.after(() => processes.deps.reset());
  processes.deps.platform = () => 'win32';
  processes.deps.run = async () => { throw Object.assign(new Error('not found'), { code: 1, stdout: '', stderr: 'Cannot find a process' }); };
  assert.equal(await processes.identity(1234), null);
});

test('teardown error names surviving pid', async (t) => {
  t.after(() => processes.deps.reset());
  processes.deps.run = async () => ({ stdout: 'same start\n' });
  processes.deps.kill = () => {};
  const app = Object.create(TauriApplication.prototype);
  app.owned = [{ pid: 4321, started: 'same start' }];
  app.exitTimeout = 50;
  await assert.rejects(app.verifyOwnedExited(), /Interpreter 4321 outlived the app/);
});

test('teardown cleans up every survivor and names them all', async (t) => {
  t.after(() => processes.deps.reset());
  const killed = [];
  processes.deps.run = async () => ({ stdout: 'same start\n' });
  processes.deps.kill = (pid) => { killed.push(pid); };
  const app = Object.create(TauriApplication.prototype);
  app.owned = [{ pid: 4321, started: 'same start' }, { pid: 4322, started: 'same start' }];
  app.exitTimeout = 50;
  await assert.rejects(app.verifyOwnedExited(), /Interpreters 4321, 4322 outlived the app/);
  assert.ok(killed.includes(4321) && killed.includes(4322), `killed ${killed}`);
});

test('teardown with nothing owned does nothing', async () => {
  const app = Object.create(TauriApplication.prototype);
  app.owned = [];
  await app.verifyOwnedExited();
});

function stubApp(pidLists) {
  const app = Object.create(TauriApplication.prototype);
  const calls = [];
  app.owned = [];
  app.child = { pid: 1, exitCode: null, signalCode: null };
  app.client = {
    execute: async (fn) => {
      const text = String(fn);
      calls.push(text.includes('quit_all') ? 'quit_all' : 'pids');
      if (text.includes('quit_all')) { app.child.exitCode = 0; return null; }
      return pidLists.shift();
    },
    deleteSession: async () => {},
  };
  return { app, calls };
}

test('refreshOwned skips a listed PID that already exited', async (t) => {
  t.after(() => processes.deps.reset());
  // The stub answers the POSIX ps lookup, whose arguments carry the PID on its own.
  processes.deps.platform = () => 'linux';
  processes.deps.run = async (command, args) => {
    if (args.includes('4001')) throw Object.assign(new Error('gone'), { code: 1, stdout: '' });
    return { stdout: 'started\n' };
  };
  const { app } = stubApp([[4001, 4002]]);
  await app.refreshOwned();
  assert.deepEqual(app.owned.map((o) => o.pid), [4002]);
});

test('refreshOwned keeps tracked PIDs and adds new ones', async (t) => {
  t.after(() => processes.deps.reset());
  processes.deps.platform = () => 'linux';
  processes.deps.run = async (command, args) => ({ stdout: `start ${args.join(' ')}\n` });
  const { app } = stubApp([[4001], [4002]]);
  await app.refreshOwned();
  const first = app.owned[0];
  await app.refreshOwned();
  assert.deepEqual(app.owned.map((o) => o.pid), [4001, 4002]);
  assert.equal(app.owned[0], first);
});

test('cleanup refreshes owned processes before quit_all', async (t) => {
  t.after(() => processes.deps.reset());
  processes.deps.run = async () => ({ stdout: 'started\n' });
  const { app, calls } = stubApp([[4003]]);
  app.exitTimeout = 20;
  // The recorded process is reported exited once the app quit.
  processes.deps.run = async () => { if (calls.includes('quit_all')) throw Object.assign(new Error('gone'), { code: 1, stdout: '' }); return { stdout: 'started\n' }; };
  await app.cleanup();
  assert.deepEqual(calls, ['pids', 'quit_all']);
  assert.deepEqual(app.owned.map((o) => o.pid), [4003]);
});

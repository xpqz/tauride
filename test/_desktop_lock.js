const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { threadId } = require('node:worker_threads');

// UI test apps on one desktop take the OS focus from each other, so only one
// may run at a time. The lock is a file naming the process and thread whose
// app is running, as `pid:thread`; AVA runs test files in worker threads of
// one process unless told not to. A pid that is no longer alive leaves the
// file free to take.

const RUN_SERIALLY = 'Run UI test files with `npm test -- <files>`, which runs one app at a time.';

// One file per desktop the apps appear on: each X or Wayland display on Linux,
// the one desktop elsewhere. TAURIDE_UI_APP_LOCK names another file, for
// fixture apps that show no windows.
function lockFile(env = process.env, platform = process.platform, dir = os.tmpdir()) {
  if (env.TAURIDE_UI_APP_LOCK) return env.TAURIDE_UI_APP_LOCK;
  const display = platform === 'linux' && (env.WAYLAND_DISPLAY || env.DISPLAY);
  const name = display ? `-${display.replace(/[^A-Za-z0-9_.-]/g, '_')}` : '';
  return path.join(dir, `tauride-ui-app${name}.pid`);
}

const ATTEMPTS = 100;
const RECOVERY_LIMIT_MS = 10000;

function pause(ms) {
  global.Atomics.wait(new Int32Array(new global.SharedArrayBuffer(4)), 0, 0, ms);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) { return error.code === 'EPERM'; }
}

class DesktopLock {
  constructor(file = lockFile(), pid = process.pid, thread = threadId) {
    this.file = file;
    this.pid = pid;
    this.id = `${pid}:${thread}`;
    this.holder = null;
    this.exitHook = false;
  }

  // Takes the lock for `app`, or throws if another app holds it.
  acquire(app) {
    if (this.holder === app) return;
    if (this.holder) {
      throw new Error(`A Tauride UI test app is already running in this process. ${RUN_SERIALLY}`);
    }
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      if (this.link(this.file)) {
        this.hold(app);
        return;
      }
      const owner = this.owner();
      if (owner && owner.id === this.id) {
        this.hold(app);
        return;
      }
      if (owner && alive(owner.pid)) {
        const thread = owner.pid === this.pid ? ' in another thread of this process' : '';
        throw new Error(`Process ${owner.pid}${thread} is already running a Tauride UI test app on this desktop (${this.file}). ${RUN_SERIALLY}`);
      }
      if (!this.removeStale()) pause(10);
    }
    throw new Error(`Could not take the UI test app lock ${this.file}`);
  }

  // Removes the lock file if its holder has ended, and says whether it could
  // look. One thread at a time does this, while it holds the recovery file,
  // and reads the holder again there. A contender that read the same stale
  // holder earlier therefore never removes a lock taken since. A recovery
  // file older than RECOVERY_LIMIT_MS was left by a thread that died in this
  // step and is removed.
  removeStale() {
    const recovery = `${this.file}.recover`;
    if (!this.link(recovery)) {
      try {
        const age = Date.now() - fs.statSync(recovery).mtimeMs;
        if (age > RECOVERY_LIMIT_MS) fs.rmSync(recovery, { force: true });
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      return false;
    }
    try {
      const owner = this.owner();
      if (!owner || !alive(owner.pid)) fs.rmSync(this.file, { force: true });
    } finally { fs.rmSync(recovery, { force: true }); }
    return true;
  }

  // A thread that ends with its app unreleased frees the lock as it exits.
  hold(app) {
    this.holder = app;
    if (this.exitHook) return;
    this.exitHook = true;
    process.once('exit', () => { if (this.holder) this.release(this.holder); });
  }

  // Creates `target` naming this thread, or returns false if it exists. The
  // file appears with its content already written, so a reader never takes a
  // half-written file for a stale one.
  link(target) {
    const draft = `${target}.${this.id.replace(':', '-')}`;
    fs.writeFileSync(draft, this.id);
    try {
      fs.linkSync(draft, target);
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return false;
    } finally { fs.rmSync(draft, { force: true }); }
  }

  // Frees the lock if `app` holds it.
  release(app) {
    if (this.holder !== app) return;
    this.holder = null;
    if (this.owner()?.id === this.id) {
      try { fs.unlinkSync(this.file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }

  // The lock file's holder, or null if there is none or it names no process.
  owner() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8').trim(); } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    const match = /^(\d+)(?::(\d+))?$/.exec(text);
    if (!match) return null;
    const pid = Number(match[1]);
    return pid > 0 ? { pid, id: `${pid}:${match[2] || 0}` } : null;
  }
}

module.exports = { DesktopLock, lockFile };

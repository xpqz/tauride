// Serves a zero-footprint bundle from a real Dyalog interpreter over HTTP on
// loopback (RIDE_INIT=HTTP:127.0.0.1:<port>).
// The interpreter serves [DYALOG]/RIDEapp and resolves [DYALOG] from the real
// path of its binary, so the installation is copied without RIDEapp into a
// temporary directory and RIDEapp there points at the bundle.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const WAIT_MS = 20000;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// The real path of RIDE_TEST_DYALOG, else of dyalog on PATH.
const resolveLauncher = (env = process.env) => {
  const named = env.RIDE_TEST_DYALOG
    || execFileSync(process.platform === 'win32' ? 'where' : 'which', ['dyalog'], { env }).toString().split(/\r?\n/)[0].trim();
  return fs.realpathSync(named);
};

const copyInstallation = (launcher, bundle) => {
  const install = path.dirname(launcher);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-real-'));
  const remove = () => {
    fs.rmSync(root, {
      recursive: true, force: true, maxRetries: 10, retryDelay: 100,
    });
  };
  try {
    const dir = path.join(root, 'dyalog');
    fs.cpSync(install, dir, { recursive: true, filter: (src) => src !== path.join(install, 'RIDEapp') });
    fs.symlinkSync(bundle, path.join(dir, 'RIDEapp'));
    return { dir, launcher: path.join(dir, path.basename(launcher)), remove };
  } catch (e) {
    remove();
    throw e;
  }
};

// env is added to the interpreter's environment; it cannot change the
// settings that bind the interpreter to loopback. The interpreter runs in the
// launcher's directory, so a core file it writes goes with the copy.
// onSpawn(handle) is called as soon as the interpreter is spawned, before it
// serves, so a caller can stop it if it is cancelled while it waits.
const startInterpreter = async (copy, {
  port, env = {}, onSpawn, timeoutMs = WAIT_MS,
}) => {
  const base = `http://127.0.0.1:${port}/`;
  const child = spawn(copy.launcher, ['+s', '-q'], {
    cwd: path.dirname(copy.launcher),
    env: {
      ...process.env, ...env, ENABLE_CEF: '0', RIDE_INIT: `HTTP:127.0.0.1:${port}`, TRACE_ON_ERROR: '1',
    },
    detached: true,
    // A stdin pipe, kept open, as Tauride gives the interpreter: with stdin on
    // /dev/null a ⍞ answer ends in NONCE ERROR and runs as a new line.
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  // The launcher and the interpreter share the group the detached spawn leads.
  // Signals the group once: a second call could reach a reused group number.
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { /* ended */ }
  };
  const handle = {
    child, base, output: () => out, stop,
  };
  await new Promise((ok, no) => {
    child.once('spawn', ok);
    child.once('error', (e) => no(new Error(`cannot run the interpreter: ${e.message}`)));
  });
  if (onSpawn) onSpawn(handle);
  try {
    for (let end = Date.now() + timeoutMs; ; await sleep(200)) {
      try { if ((await fetch(base)).ok) break; } catch (_) { /* not serving yet */ }
      if (Date.now() > end) throw new Error(`the interpreter did not serve ${base}\n${out}`);
    }
  } catch (e) {
    stop();
    throw e;
  }
  return handle;
};

module.exports = { resolveLauncher, copyInstallation, startInterpreter };

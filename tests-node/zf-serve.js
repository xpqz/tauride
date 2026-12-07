const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const test = require('node:test');
const { copyInstallation, startInterpreter } = require('../tools/zf-serve');
const { writeLauncher, freePort } = require('./support/zf-fixture');

// The fixture launcher is a script run through its shebang line.
const skip = process.platform === 'win32' && 'the fixture launcher needs a shebang line';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zf-serve-test-'));

test('copyInstallation copies all but RIDEapp and links RIDEapp to the bundle', { skip: process.platform === 'win32' && 'symlinkSync needs privileges on Windows' }, (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const install = path.join(root, 'install');
  fs.mkdirSync(path.join(install, 'RIDEapp'), { recursive: true });
  fs.mkdirSync(path.join(install, 'sub'));
  fs.writeFileSync(path.join(install, 'RIDEapp', 'x'), '');
  fs.writeFileSync(path.join(install, 'mapl'), '');
  fs.writeFileSync(path.join(install, 'sub', 'y'), '');
  const bundle = path.join(root, 'bundle');
  fs.mkdirSync(bundle);
  const copy = copyInstallation(path.join(install, 'mapl'), bundle);
  assert.ok(fs.existsSync(path.join(copy.dir, 'mapl')));
  assert.ok(fs.existsSync(path.join(copy.dir, 'sub', 'y')));
  assert.equal(fs.readlinkSync(path.join(copy.dir, 'RIDEapp')), bundle);
  assert.equal(copy.launcher, path.join(copy.dir, 'mapl'));
  copy.remove();
  assert.ok(!fs.existsSync(copy.dir));
});

test('startInterpreter resolves once the launcher serves and stop ends it', { skip }, async (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const launcher = writeLauncher(root);
  const port = await freePort();
  const apl = await startInterpreter({ launcher }, { port });
  assert.equal(apl.base, `http://127.0.0.1:${port}/`);
  assert.ok((await fetch(apl.base)).ok);
  apl.stop();
  apl.stop();
  await new Promise((resolve) => { apl.child.once('exit', resolve); if (apl.child.exitCode !== null || apl.child.signalCode) resolve(); });
  await assert.rejects(fetch(apl.base));
});

test('startInterpreter rejects a launcher that cannot be run', { skip }, async (t) => {
  const root = tmp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const launcher = writeLauncher(root, 0o644);
  await assert.rejects(startInterpreter({ launcher }, { port: await freePort() }), /cannot run the interpreter/);
});

test('a runner cancelled before the interpreter serves leaves neither it nor its copy', { skip }, async (t) => {
  // A launcher that never serves HTTP: it writes its pid and waits.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zf-cancel-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const install = path.join(root, 'install');
  fs.mkdirSync(install);
  const pidFile = path.join(root, 'pid');
  fs.writeFileSync(path.join(install, 'mapl'), `#!/usr/bin/env node
require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  const tempDir = path.join(root, 'tmp');
  fs.mkdirSync(tempDir);
  const smoke = path.join(__dirname, '..', 'tools', 'zf-real-smoke.js');
  const runner = spawn(process.execPath, [smoke, path.join(root, 'bundle')], {
    env: { ...process.env, RIDE_TEST_DYALOG: path.join(install, 'mapl'), TMPDIR: tempDir },
    stdio: 'ignore',
  });
  t.after(() => { try { runner.kill('SIGKILL'); } catch (_) { /* ended */ } });
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  for (let end = Date.now() + 10000; !fs.existsSync(pidFile); await pause(50)) {
    if (Date.now() > end) throw new Error('the launcher did not start');
  }
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  const exited = new Promise((r) => { runner.once('exit', r); });
  runner.kill('SIGTERM');
  await exited;
  await pause(300);
  let alive = true;
  try { process.kill(pid, 0); } catch (_) { alive = false; }
  if (alive) process.kill(pid, 'SIGKILL');
  assert.equal(alive, false, 'the launcher outlived the cancelled runner');
  const copies = fs.readdirSync(tempDir).filter((f) => f.startsWith('zf-real-'));
  assert.deepEqual(copies, [], 'the installation copy was left behind');
});

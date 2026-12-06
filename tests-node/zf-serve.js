const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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

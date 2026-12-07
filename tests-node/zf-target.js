const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');

const target = path.resolve(__dirname, '..', 'test', '_target.js');
const tauri = path.resolve(__dirname, '..', 'test', '_tauri.js');

// Runs a script in a process whose RIDE_TEST_TARGET is value, or unset.
const inChild = (script, value) => {
  const env = { ...process.env };
  delete env.RIDE_TEST_TARGET;
  if (value !== undefined) env.RIDE_TEST_TARGET = value;
  const r = spawnSync(process.execPath, ['-e', script], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

const gates = `const t = require(${JSON.stringify(target)}); const base = { skip: 's', failing: 'f' };
console.log([t.target, t.tauriOnly(base, 'native menu'), t.zfFailing(base, 263)].join());`;

test('without the variable the gates return the test itself', () => {
  assert.equal(inChild(gates), 'tauri,[object Object],[object Object]');
});

test('under zf, tauriOnly skips and zfFailing is expected to fail', () => {
  assert.equal(inChild(gates, 'zf'), 'zf,s,f');
});

test('the gates throw without a reason or an issue number', () => {
  const script = `const t = require(${JSON.stringify(target)}); const base = { skip: 's', failing: 'f' };
const throws = (f) => { try { f(); return false; } catch (_) { return true; } };
console.log([
  throws(() => t.tauriOnly(base)), throws(() => t.tauriOnly(base, '')), throws(() => t.tauriOnly(base, '  ')),
  throws(() => t.zfFailing(base)), throws(() => t.zfFailing(base, '263')), throws(() => t.zfFailing(base, 0)),
].join());`;
  assert.equal(inChild(script), 'true,true,true,true,true,true');
  assert.equal(inChild(script, 'zf'), 'true,true,true,true,true,true');
});

test('only the zf target makes test/_tauri.js export ZfApplication', () => {
  const script = `const a = require(${JSON.stringify(tauri)}).TauriApplication; console.log(!!a.zf)`;
  assert.equal(inChild(script), 'false');
  assert.equal(inChild(script, 'zf'), 'true');
});

test('only the active target handles signals', () => {
  const script = `require(${JSON.stringify(tauri)}); console.log(process.listenerCount('SIGINT'))`;
  assert.equal(inChild(script), '1');
  assert.equal(inChild(script, 'zf'), '0');
});

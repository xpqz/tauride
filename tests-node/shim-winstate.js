// npm run test:unit
// The shim's winstate global (tauri/shim_core.js, createWinstate) against a stand-in for the sync
// bridge that holds the main process's copy.
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../tauri/shim_core');

function winstateShim(initial) {
  const stored = JSON.parse(JSON.stringify(initial));
  const writes = [];
  const sync = (route, body) => {
    if (route === 'winstate/get') return JSON.parse(JSON.stringify(stored));
    if (route === 'winstate/set') {
      writes.push(JSON.parse(JSON.stringify(body)));
      stored[body.key] = JSON.parse(JSON.stringify(body.value));
      return null;
    }
    throw new Error(`unexpected route ${route}`);
  };
  const winstate = core.createWinstate(sync);
  return { winstate, stored, writes };
}

test('a field set on a winstate entry reaches the stored copy', () => {
  const s = winstateShim({ launchWin: { width: 400, expandedWidth: 900, expanded: true }, theme: 'light' });
  s.winstate.launchWin.expanded = false;
  assert.deepEqual(s.stored.launchWin, { width: 400, expandedWidth: 900, expanded: false });
  s.winstate.launchWin.width = 420;
  assert.equal(s.winstate.launchWin.width, 420);
  assert.equal(s.winstate.launchWin.expanded, false);
  assert.equal(s.writes.length, 2);
});

test('top-level values are read and written as before', () => {
  const s = winstateShim({ theme: 'light' });
  assert.equal(s.winstate.theme, 'light');
  s.winstate.theme = 'dark';
  assert.deepEqual(s.writes, [{ key: 'theme', value: 'dark' }]);
  assert.equal(s.winstate.theme, 'dark');
  assert.equal(s.winstate.missing, undefined);
  assert.equal('theme' in s.winstate, true);
});

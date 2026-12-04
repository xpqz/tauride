const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const prfCore = require('../src/prf_core');

const source = fs.readFileSync(path.join(__dirname, '../src/prf.js'), 'utf8');

// Loads the preferences over a prefs.json with the given contents (null: no
// file, as on a first run) and returns D and the file as last written.
function load(prefs) {
  const files = prefs ? { 'prefs.json': JSON.stringify(prefs) } : {};
  const modules = {
    fs: {
      existsSync: (f) => f in files,
      readFileSync: (f) => files[f],
      writeFileSync(f, s) { files[f] = s; },
    },
    '@electron/remote': { process: { env: { RIDE_PREFS: 'prefs.json' } } },
  };
  const context = vm.createContext({ D: { lb: { order: '' }, prfCore }, console, nodeRequire: (name) => modules[name] });
  vm.runInContext(source, context);
  return { D: context.D, saved: () => JSON.parse(files['prefs.json'] || '{}') };
}

test('a new profile follows the system theme with the Dyalog schemes', () => {
  const { D, saved } = load(null);
  assert.equal(D.prf.colourSchemeFollowSystem(), 1);
  assert.equal(D.prf.colourSchemeLight(), 'Dyalog Light');
  assert.equal(D.prf.colourSchemeDark(), 'Dyalog Dark');
  assert.deepEqual(saved(), { colourSchemeFollowSystem: '1' });
});

test('an existing profile on Default, stored as no colourScheme, keeps Default', () => {
  const { D, saved } = load({ sqp: '0' });
  assert.equal(D.prf.colourSchemeFollowSystem(), 0);
  assert.equal(D.prf.colourScheme(), 'Default');
  assert.deepEqual(saved(), { sqp: '0', colourSchemeFollowSystem: '0' });
});

test('an existing profile keeps the scheme it chose', () => {
  const { D } = load({ colourScheme: 'Nord' });
  assert.equal(D.prf.colourSchemeFollowSystem(), 0);
  assert.equal(D.prf.colourScheme(), 'Nord');
});

test('a profile that has settled whether to follow the system is left alone', () => {
  for (const follow of ['0', '1']) {
    const { D, saved } = load({ colourSchemeFollowSystem: follow, colourScheme: 'Nord' });
    assert.equal(D.prf.colourSchemeFollowSystem(), +follow);
    assert.deepEqual(saved(), { colourSchemeFollowSystem: follow, colourScheme: 'Nord' });
  }
});

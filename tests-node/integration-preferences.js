// Preferences > General > Integration: the same three-way level as the menu,
// with a question before Full Control, and Confirm each action enabled under
// it only. The real prf.js and prf_code.js run against stand-in form controls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadFrontend, root } = require('./support/frontend');

function setup(saved = {}, answer = 1) {
  const nodes = {};
  const q = new Proxy(nodes, {
    get(target, key) {
      if (!target[key]) {
        target[key] = {
          value: '', checked: false, disabled: false, hidden: false, select() {},
        };
      }
      return target[key];
    },
  });
  const window = { __RIDE__: {}, __TAURI_INTERNALS__: { invoke: () => new Promise(() => {}) } };
  const { D, store } = loadFrontend({
    electron: false,
    files: ['src/prf_core.js', 'src/prf.js'],
    extra: { J: { code: q }, window },
  });
  Object.assign(store, saved);
  // km.js, which defines these commands, needs Monaco.
  const levels = { AGN: null, AGR: 'observe', AGF: 'control' };
  D.commands = Object.fromEntries(Object.keys(levels)
    .map((k) => [k, () => D.setIntegrationLevel(levels[k])]));
  const asked = [];
  const $ = { confirm: (message, title, f) => { asked.push(message); f(answer); } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'src/prf_code.js'), 'utf8'), {
    D, $, J: { code: q }, window,
  });
  const tab = D.prf_tabs.code;
  tab.init({}, (f) => f());
  tab.load();
  const radios = () => ['off', 'observe', 'control'].filter((x) => nodes[`agl_${x}`].checked);
  const choose = (x) => {
    ['off', 'observe', 'control'].forEach((y) => { nodes[`agl_${y}`].checked = x === y; });
    tab.save(nodes[`agl_${x}`]);
  };
  return {
    D, nodes, tab, radios, choose, asked,
  };
}

test('loading shows the saved preferences as exactly one level', () => {
  [
    [{}, 'off'],
    [{ agent: '1' }, 'observe'],
    [{ agent: '1', agentControl: '1' }, 'control'],
    [{ agentControl: '1' }, 'control'],
  ].forEach(([saved, level]) => {
    const { radios, nodes } = setup(saved);
    assert.deepEqual(radios(), [level], JSON.stringify(saved));
    assert.equal(nodes.agk.disabled, level !== 'control', `confirm enabled under ${level}`);
  });
});

test('a chosen level is saved to both preferences and decides whether Confirm each action is enabled', () => {
  const {
    D, nodes, radios, choose,
  } = setup({ agentControl: '1', agentConfirm: '1' });
  [['observe', 1, 0], ['control', 1, 1], ['off', 0, 0]].forEach(([level, agent, control]) => {
    choose(level);
    assert.deepEqual([D.prf.agent(), D.prf.agentControl()], [agent, control], level);
    assert.deepEqual(radios(), [level]);
    assert.equal(nodes.agk.disabled, level !== 'control', level);
  });
  assert.equal(D.integrationLevel(), null);
  assert.equal(D.prf.agentConfirm(), 1, 'Confirm each action is kept');
});

test('Full Control is asked about first, and the level stays as it was when the answer is no', () => {
  const no = setup({ agent: '1' }, 0);
  no.choose('control');
  assert.equal(no.asked.length, 1);
  assert.deepEqual([no.D.integrationLevel(), no.radios()], ['observe', ['observe']]);
  const yes = setup();
  yes.choose('control');
  assert.equal(yes.asked.length, 1);
  assert.deepEqual([yes.D.integrationLevel(), yes.radios()], ['control', ['control']]);
});

test('a level that allows no more than the current one is not asked about', () => {
  const { choose, asked } = setup({ agentControl: '1' });
  ['control', 'observe', 'off', 'observe'].forEach(choose);
  assert.deepEqual(asked, []);
});

test('Revert restores the level as a whole, with the question before Full Control', () => {
  const lower = setup({ agent: '1', agentControl: '1' });
  lower.choose('off');
  lower.tab.restore({ agent: 1, agentControl: 1 });
  assert.equal(lower.D.integrationLevel(), 'control');
  assert.equal(lower.asked.length, 1);
  const higher = setup({ agent: '1' });
  higher.choose('control');
  higher.tab.restore({ agentControl: 0 });
  assert.equal(higher.D.integrationLevel(), 'observe');
  assert.equal(higher.asked.length, 1);
});

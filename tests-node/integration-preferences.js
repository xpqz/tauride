// Preferences > General > Integration: the same three-way level as the menu,
// and Confirm each action enabled under Full Control only. The real prf.js
// and prf_code.js run against stand-in form controls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { loadFrontend, root } = require('./support/frontend');

function setup(saved = {}) {
  const nodes = {};
  const q = new Proxy(nodes, {
    get(target, key) {
      if (!target[key]) {
        target[key] = {
          value: '', checked: false, disabled: false, hidden: false, children: [], appendChild(n) { this.children.push(n); }, select() {},
        };
      }
      return target[key];
    },
  });
  const window = { __RIDE__: {}, __TAURI_INTERNALS__: { invoke: () => new Promise(() => {}) } };
  const { D, store } = loadFrontend({
    electron: false,
    files: ['src/prf_core.js', 'src/prf.js'],
    extra: { J: { code: q }, window, document: { createElement: () => ({}) } },
  });
  Object.assign(store, saved);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'src/prf_code.js'), 'utf8'), {
    D, J: { code: q }, window, document: { createElement: () => ({}) },
  });
  const tab = D.prf_tabs.code;
  tab.init();
  tab.load();
  const radios = () => ['off', 'observe', 'control'].filter((x) => nodes[`agl_${x}`].checked);
  const choose = (x) => {
    ['off', 'observe', 'control'].forEach((y) => { nodes[`agl_${y}`].checked = x === y; });
    nodes[`agl_${x}`].onchange();
  };
  return {
    D, nodes, tab, radios, choose,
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

test('Confirm each action follows the chosen level before saving', () => {
  const { nodes, choose } = setup();
  assert.equal(nodes.agk.disabled, true);
  choose('control');
  assert.equal(nodes.agk.disabled, false);
  choose('observe');
  assert.equal(nodes.agk.disabled, true);
});

test('saving writes the chosen level to both preferences and keeps confirm', () => {
  const {
    D, nodes, tab, choose,
  } = setup({ agentControl: '1' });
  choose('observe');
  tab.save();
  assert.deepEqual([D.prf.agent(), D.prf.agentControl()], [1, 0]);
  choose('control');
  nodes.agk.checked = true;
  tab.save();
  assert.deepEqual([D.prf.agent(), D.prf.agentControl(), D.prf.agentConfirm()], [1, 1, 1]);
  choose('off');
  tab.save();
  assert.deepEqual([D.prf.agent(), D.prf.agentControl()], [0, 0]);
  assert.equal(D.integrationLevel(), null);
});

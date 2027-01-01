/* eslint-disable no-bitwise -- Monaco key bindings are modifier bit flags. */
// Keyboard shortcut tables and key mapping on Windows and Linux. The real cmds.js, km.js,
// kbds.js and prf_shc.js run against a recording Monaco; nothing here needs a display.
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadFrontend } = require('./support/frontend');

const plain = (x) => JSON.parse(JSON.stringify(x));
const files = ['src/cmds.js', 'src/prf_core.js', 'src/prf.js', 'src/kbds.js', 'src/prf_shc_core.js', 'src/prf_shc.js', 'src/km.js'];
const nonMac = ['win', 'linux'];
const page = { J: {}, I: { prf: { contains: () => false } }, document: {} };

function load({ platform = 'win', language = 'en-US' } = {}) {
  const timers = [];
  const frontend = loadFrontend({
    platform,
    electron: false,
    language,
    files,
    extra: { ...page, setTimeout: (fn) => timers.push(fn) },
  });
  timers.forEach((fn) => fn()); // prf_shc.js builds the active key map on a timer
  return frontend;
}

test('the key map is complete once prf_shc.js has loaded, before any timer runs', () => {
  ['win', 'linux', 'darwin'].forEach((platform) => {
    const { D } = loadFrontend({
      platform, electron: false, files, extra: { ...page, setTimeout() {} },
    });
    assert.equal(D.keyMap.dyalog.Enter, 'ER', `${platform} Enter executes`);
  });
});

function keyFor(D, command) { return plain(D.effectiveKeys()[command]); }

test('Windows and Linux default shortcuts use Ctrl, and macOS-only bindings stay unbound', () => {
  nonMac.forEach((platform) => {
    const { D } = load({ platform });
    const keys = {
      QIT: ['Ctrl+Q'],
      NEW: ['Ctrl+N'],
      OWS: ['Ctrl+O'],
      SA: ['Ctrl+A'],
      SC: ['Ctrl+F'],
      UND: ['Ctrl+Z'],
      RDO: ['Ctrl+Y'],
      ZMI: ['Ctrl+=', 'Ctrl+Shift+='],
      ZMO: ['Ctrl+-'],
      ZMR: ['Ctrl+0'],
      WI: ['Ctrl+PauseBreak'],
      EXP: ['Shift+Alt+Up'],
      RD: ['NumPad_Divide'],
      TB: ['Ctrl+Tab'],
      BT: ['Ctrl+Shift+Tab'],
      ED: ['Shift+Enter'],
      TC: ['Ctrl+Enter'],
      // Bound only on macOS, where they replace Ride's Ctrl-based and unbound behaviour.
      CLS: [],
      FX: [],
      PRF: [],
      QCP: [],
      RP: [],
      SI: [],
      TGC: [],
    };
    Object.entries(keys).forEach(([command, expected]) => assert.deepEqual(keyFor(D, command), expected, `${platform} ${command}`));
    const all = Object.values(D.effectiveKeys()).flat();
    assert.ok(all.length > 60);
    assert.ok(!all.some((stroke) => /\b(Cmd|Option|Meta|Win)\b/.test(stroke)), 'no macOS modifier names in the defaults');
  });
});

test('no two default shortcuts share a keystroke', () => {
  nonMac.forEach((platform) => {
    const { D } = load({ platform });
    const owners = {};
    Object.entries(D.effectiveKeys()).forEach(([command, strokes]) => strokes.forEach((stroke) => {
      (owners[stroke] ||= []).push(command);
    }));
    assert.deepEqual(Object.entries(owners).filter(([, commands]) => commands.length > 1), []);
  });
});

test('every default key resolves to a label Monaco can bind', () => {
  const { D } = load();
  const labelled = new Set(Object.keys(D.keyMap.labels));
  const modifiers = new Set(['Ctrl', 'Shift', 'Alt']);
  D.cmds.forEach(([command, , defaults]) => {
    defaults.forEach((stroke) => {
      stroke.replace(/\+(.)/g, '\n$1').split('\n').forEach((part) => {
        assert.ok(labelled.has(part) || modifiers.has(part), `${command}: ${stroke} (${part})`);
      });
    });
  });
});

test('non-macOS keystrokes are used as written, not normalised', () => {
  nonMac.forEach((platform) => {
    const { D } = load({ platform });
    ['Ctrl+Shift+Z', 'Shift+Ctrl+Z', 'Win+X', 'Meta+X', 'Alt+X'].forEach((stroke) => {
      assert.equal(D.canonicalShortcut(stroke), stroke);
    });
  });
  const mac = load({ platform: 'mac' }).D;
  assert.equal(mac.canonicalShortcut('Shift+Ctrl+Z'), 'Ctrl+Shift+Z', 'macOS normalises, so the two platforms differ');
});

test('saved shortcuts replace defaults per command, and an empty list unbinds', () => {
  const { D } = load({ platform: 'linux' });
  D.prf.keys({ UND: ['Ctrl+Alt+U'], QIT: [], NEW: ['Ctrl+N', 'Alt+N'] });
  assert.deepEqual(keyFor(D, 'UND'), ['Ctrl+Alt+U']);
  assert.deepEqual(keyFor(D, 'QIT'), []);
  assert.deepEqual(keyFor(D, 'NEW'), ['Ctrl+N', 'Alt+N']);
  assert.deepEqual(keyFor(D, 'OWS'), ['Ctrl+O'], 'untouched commands keep defaults');
  assert.deepEqual(plain(D.keyMap.dyalog['Ctrl+Alt+U']), 'UND', 'the active key map follows the preference');
  assert.equal(D.keyMap.dyalog['Ctrl+Q'], undefined);
});

test('a saved shortcut does not displace the default of another command on non-macOS', () => {
  // Unlike macOS, Windows and Linux report the clash in Preferences rather than resolving it.
  const { D } = load({ platform: 'win' });
  D.prf.keys({ UND: ['Ctrl+Y'] });
  assert.deepEqual(keyFor(D, 'RDO'), ['Ctrl+Y']);
  assert.deepEqual(keyFor(D, 'UND'), ['Ctrl+Y']);
});

test('the default keyboard layout follows the OS language and avoids the macOS variants', () => {
  const cases = [['en-GB', 'en_GB'], ['da-DK', 'da_DK'], ['de-DE', 'de_DE'], ['fr-FR', 'fr_FR'], ['xx-ZZ', 'en_US']];
  nonMac.forEach((platform) => {
    cases.forEach(([language, layout]) => {
      assert.equal(load({ platform, language }).D.prf.kbdLocale(), layout, `${platform} ${language}`);
    });
  });
  assert.equal(load({ platform: 'mac', language: 'en-GB' }).D.prf.kbdLocale(), 'en_GB_Mac');
});

test('every layout is selectable on Windows and Linux and well formed', () => {
  const { D } = load();
  const names = Object.keys(D.kbds.layouts);
  names.forEach((name) => {
    const rows = D.kbds.layouts[name];
    assert.equal(rows.length, 4, name);
    assert.equal(new Set(rows.map((row) => row.length)).size, 1, `${name}: rows have equal length`);
    if (name.endsWith('_Mac')) assert.ok(names.includes(name.slice(0, -4)), `${name} has a non-Mac layout`);
    else {
      const [language, country] = name.split('_');
      assert.equal(load({ language: `${language}-${country}` }).D.prf.kbdLocale(), name);
    }
  });
});

test('the prefix key defaults to backquote, and to < for Danish and German layouts', () => {
  const { D } = load();
  assert.equal(D.defaultPrefix('en_US'), '`');
  assert.equal(D.defaultPrefix('en_GB'), '`');
  assert.equal(D.defaultPrefix('fr_FR'), '`');
  assert.equal(D.defaultPrefix('da_DK'), '<');
  assert.equal(D.defaultPrefix('de_DE'), '<');
  assert.equal(load({ language: 'da-DK' }).D.prf.prefixKey(), '<');
  assert.equal(load({ language: 'en-GB' }).D.prf.prefixKey(), '`');
});

test('the prefix key maps the layout through the APL rows and is doubled to type itself', () => {
  const { D } = load({ language: 'en-US' });
  assert.equal(D.bq.i, '⍳');
  assert.equal(D.bq.I, '⍸');
  assert.equal(D.bq['`'], '⋄');
  assert.equal(D.getBQKeyFor('⍳'), 'i');
  assert.equal(D.getBQKeyFor('⋄'), '``', 'the prefix key itself is typed twice');
  const danish = load({ language: 'da-DK' }).D;
  const symbol = danish.bq['<'];
  assert.ok(symbol, 'the Danish prefix key has an APL symbol');
  assert.equal(danish.getBQKeyFor(symbol), '<<');
});

test('prefix maps override one locale and changing the prefix key moves its key map entry', () => {
  const { D } = load({ language: 'en-US' });
  D.prf.prefixMaps({ en_US: ['i', 'Z'], de_DE: ['i', 'Q'] });
  assert.equal(D.bq.i, 'Z');
  assert.equal(D.getBQKeyFor('Z'), 'i');
  D.keyMap.dyalogDefault["'`'"] = 'BQC';
  D.prf.prefixKey('<');
  assert.equal(D.keyMap.dyalogDefault["'<'"], 'BQC');
  assert.equal(D.keyMap.dyalogDefault["'`'"], undefined);
  D.prf.kbdLocale('de_DE');
  assert.equal(D.bq.i, 'Q', 'maps are per locale');
});

// Monaco stand-in that records bindings; key codes are small integers that cannot
// collide with the modifier bits.
function monacoStub(known) {
  let next = 0;
  // Like Monaco, an unknown key name has no code.
  const codes = new Proxy({}, {
    get(target, key) {
      if (!known.has(key)) return undefined;
      if (!target[key]) {
        next += 1;
        target[key] = next;
      }
      return target[key];
    },
  });
  return {
    KeyCode: codes,
    KeyMod: {
      CtrlCmd: 2048, WinCtrl: 256, Shift: 1024, Alt: 512,
    },
  };
}

function mapEditor(platform, keys) {
  const frontend = load({ platform });
  const { D, context } = frontend;
  const monaco = monacoStub(new Set(Object.keys(D.keyMap.labels)));
  context.monaco = monaco;
  const bound = [];
  const commands = {};
  const actions = [];
  const remove = (list, x) => ({ dispose() { list.splice(list.indexOf(x), 1); } });
  monaco.editor = {
    registerCommand(command, run) {
      commands[command] = run;
      return { dispose() { delete commands[command]; } };
    },
    addKeybindingRules([{ command, keybinding, when }]) {
      const entry = { key: keybinding, run: (...x) => commands[command](...x), condition: when };
      bound.push(entry);
      return remove(bound, entry);
    },
  };
  const ran = [];
  const disposed = [];
  if (keys) D.prf.keys(keys);
  const me = {
    id: 'editor-1',
    getId: () => '1',
    addAction: (action) => { actions.push(action); return remove(actions, action); },
    onDidDispose: (f) => { disposed.push(f); },
    trigger: (...args) => { ran.push(['trigger', ...args]); },
  };
  const ed = {
    me, FX: () => ran.push(['ed.FX']), indentOrComplete() {}, DC() {}, UC() {}, RC() {}, STL() {},
  };
  D.mapKeys(ed);
  const kc = monaco.KeyCode; const km = monaco.KeyMod;
  const find = (key) => bound.find((entry) => entry.key === key);
  return {
    D, kc, km, bound, actions, ran, find, ed, me, disposed, commands,
  };
}

test('Windows and Linux bind Ctrl to Monaco CtrlCmd and the Win key to WinCtrl', () => {
  nonMac.forEach((platform) => {
    const {
      D, kc, km, find, ran,
    } = mapEditor(platform);
    const undo = find(km.CtrlCmd | kc.KeyZ);
    assert.ok(undo, 'Ctrl+Z is bound with the control modifier');
    undo.run();
    assert.deepEqual(plain(ran), [['trigger', 'D', 'undo']], 'the binding runs Undo on its editor');
    assert.ok(find(km.CtrlCmd | km.Shift | kc.Tab), 'Ctrl+Shift+Tab');
    assert.ok(find(km.Shift | km.Alt | kc.UpArrow), 'Shift+Alt+Up');
    assert.ok(find(kc.F2), 'PF2 binds a bare function key');
    assert.ok(find(km.CtrlCmd | kc.PauseBreak), 'Ctrl+PauseBreak');
    D.prf.keys({ UND: ['Win+Z', 'Meta+Z', 'Cmd+Z'] });
    const rebound = mapEditor(platform, { UND: ['Win+Z', 'Meta+Z', 'Cmd+Z'] });
    assert.ok(rebound.find(rebound.km.WinCtrl | rebound.kc.KeyZ), 'Win and Cmd both mean the Windows/Super key');
    assert.ok(rebound.find(rebound.km.CtrlCmd | rebound.kc.KeyZ), 'Meta means the control modifier');
  });
});

test('conditions keep Enter, Escape and the limit keys out of the way of widgets', () => {
  const { find, kc } = mapEditor('linux');
  assert.match(find(kc.Enter).condition, /tracer && !editorHasMultipleSelections/);
  assert.match(find(kc.Escape).condition, /!suggestWidgetVisible/);
  assert.match(find(kc.Home).condition, /!suggestWidgetVisible && !findInputFocussed/);
  assert.match(find(kc.End).condition, /!suggestWidgetVisible/);
});

test('Fix is handled by the editor on non-macOS rather than the focused-window dispatcher', () => {
  nonMac.forEach((platform) => {
    const {
      actions, find, kc, km, ran,
    } = mapEditor(platform, { FX: ['Ctrl+S'] });
    const fix = actions.find((action) => action.id === 'dyalog-fix');
    assert.equal(fix.precondition, '!tracer && !session');
    assert.equal(fix.keybindings.length, 1);
    assert.equal(fix.keybindings[0], km.CtrlCmd | kc.KeyS);
    assert.equal(find(km.CtrlCmd | kc.KeyS), undefined, 'Fix is an action, not a plain command');
    fix.run('event');
    assert.deepEqual(ran, [['ed.FX']]);
  });
});

test('mapping the keys of an editor again replaces its bindings on Windows and Linux', () => {
  const {
    D, ed, bound, actions, disposed, commands, find, km, kc,
  } = mapEditor('win', { WSE: ['Ctrl+U'] });
  const before = bound.length;
  assert.ok(find(km.CtrlCmd | kc.KeyU));
  D.prf.keys({ WSE: ['Ctrl+M'] });
  D.mapKeys(ed);
  assert.equal(bound.length, before);
  assert.equal(actions.length, 2);
  assert.equal(find(km.CtrlCmd | kc.KeyU), undefined, 'the former shortcut does nothing');
  assert.ok(find(km.CtrlCmd | kc.KeyM), 'the new one works');
  disposed.forEach((f) => f());
  assert.deepEqual([bound.length, actions.length, Object.keys(commands).length], [0, 0, 0], 'they go with the editor');
  D.mapKeys(ed);
  assert.equal(bound.length, 0);
});

const test = require('ava');
const { tfw } = require('./_utils');
const { tauriOnly } = require('./_target');

tfw.init({ src: 'se', interpreter: true });
const nativeTest = process.platform === 'darwin' ? tauriOnly(test, 'native menu') : test.skip;
const wait = (c, predicate, ...args) => c.waitUntil(
  () => c.execute(predicate, ...args),
  { timeout: 15000 },
);
const ready = (c) => wait(c, () => !!(D.ide && D.ide.promptReceived && D.ide.promptType === 1
  && !D.ide.inputOperation && !D.ide.pending.length && D.ide.quiescent()));

async function execute(c, line) {
  await ready(c);
  const start = await c.execute((text) => {
    const count = D.ide.wins[0].lines.length;
    D.ide.exec([text], 0);
    return count;
  }, line);
  await ready(c);
  return c.execute((index) => D.ide.wins[0].lines.slice(index)
    .filter((item) => item.type !== 14).map((item) => item.text).join(''), start);
}

const settled = (c) => wait(c, () => !D.ide.silex.busy());

// Menu items are found by their label path, as a user would walk the menu
// (e.g. ['View', 'Boxing', 'Minimal']); both kinds run item.action().
const installFinder = (c) => c.execute(() => {
  window.findMenuItem = (path) => {
    let items = D.parseMenuDSL(D.prf.menu());
    let item = null;
    for (const label of path) {
      item = (items || []).find((x) => x[''].replace(/&/g, '') === label);
      if (!item) throw new Error(`Missing menu item ${path.join(' > ')}`);
      items = item.items;
    }
    return item;
  };
});

// Runs a silent menu item and returns the session text it added: none.
async function silent(c, ...path) {
  await ready(c);
  await installFinder(c);
  const before = await c.execute(() => D.ide.wins[0].lines.map((x) => x.text).join(''));
  const expr = await c.execute((labels) => {
    const item = window.findMenuItem(labels);
    if (!item.silex) throw new Error(`${labels.join(' > ')} is not a silent item`);
    item.action();
    return item.silex;
  }, path);
  await ready(c);
  await settled(c);
  const after = await c.execute(() => D.ide.wins[0].lines.map((x) => x.text).join(''));
  return { expr, added: after.slice(before.length), unchanged: after === before };
}

// A command-code item (the queries and help): its output is meant to show.
async function command(c, code) {
  await ready(c);
  await c.execute((name) => {
    const find = (items) => items.reduce((found, item) => found || (item.cmd === name ? item
      : item.items && find(item.items)), null);
    const item = find(D.parseMenuDSL(D.prf.menu()));
    if (!item) throw new Error(`Missing output menu command ${name}`);
    item.action();
  }, code);
  await ready(c);
}

const VIEW = (group, label) => ['View', group, label];

async function focus(c) {
  await wait(c, async () => {
    const current = window.__TAURI__.webviewWindow.getCurrentWebviewWindow();
    await current.setFocus();
    return (await window.__TAURI_INTERNALS__.invoke('ui_test_window_state', { label: current.label })).focused;
  });
}

async function nativeItem(c, commandName, enabled, dispatch = false, label = null) {
  let id;
  await c.waitUntil(async () => {
    try {
      id = await c.execute((code, state, click, name) => window.__TAURI_INTERNALS__.invoke(
        'ui_test_menu_command',
        {
          command: code, expectedEnabled: state, dispatch: click, label: name,
        },
      ), commandName, enabled, dispatch, label);
      return true;
    } catch (_) { return false; }
  }, { timeout: 10000, timeoutMsg: `${commandName} did not reach enabled=${enabled}` });
  return id;
}

test('Boxing and Rows choices change live interpreter settings without resetting other options', async (t) => {
  const c = t.context.app.client;
  await execute(c, ']rows off');
  await execute(c, ']box off -view=max -trains=tree -fns=on');
  for (const [label, style] of [['No Borders', 'non'], ['Minimal', 'min'], ['Medium', 'mid'], ['Maximum', 'max']]) {
    const run = await silent(c, ...VIEW('Boxing', label));
    t.true(run.unchanged, `Boxing > ${label} leaves no trace in the session: ${JSON.stringify(run.added)}`);
    t.regex(await execute(c, ']box ?'), new RegExp(`Box ON -style=${style} -view=max -trains=tree -fns=on`));
    const output = await execute(c, "'abc' (1 2 3)");
    t.is(/[┌┐└┘]/.test(output), style !== 'non', `${style} has the expected visible borders`);
  }
  t.true((await silent(c, ...VIEW('Boxing', 'Off'))).unchanged);
  t.regex(await execute(c, ']box ?'), /Box OFF -style=max -view=max -trains=tree -fns=on/);
  await execute(c, ']rows off -style=long -fold=off -fns=on -dots=:');
  for (const [label, style] of [['Extend', 'long'], ['Cut', 'cut'], ['Wrap', 'wrap']]) {
    t.true((await silent(c, ...VIEW('Rows', label))).unchanged, `Rows > ${label}`);
    t.regex(await execute(c, ']rows ?'), new RegExp(`Rows ON -style=${style} -fold=off -fns=on -dots=:`));
  }
  t.true((await silent(c, ...VIEW('Rows', 'Cut'))).unchanged);
  const trailing = (n) => (n === 1 ? '1 Trailing Row' : `${n} Trailing Rows`);
  for (let n = 0; n <= 9; n += 1) {
    t.true((await silent(c, ...VIEW('Rows', 'Off'))).unchanged);
    t.true((await silent(c, 'View', 'Rows', 'Folding', trailing(n))).unchanged);
    t.regex(await execute(c, ']rows ?'), new RegExp(`Rows ON -style=cut -fold=${n} -fns=on -dots=:`));
  }
  t.true((await silent(c, 'View', 'Rows', 'Folding', 'Off')).unchanged);
  t.regex(await execute(c, ']rows ?'), /Rows ON -style=cut -fold=off -fns=on -dots=:/);
  t.true((await silent(c, ...VIEW('Rows', 'Off'))).unchanged);
  t.regex(await execute(c, ']rows ?'), /Rows OFF -style=cut -fold=off -fns=on -dots=:/);
});

test('silent menu items are found by their expression and leave the session untouched', async (t) => {
  const c = t.context.app.client;
  await execute(c, ']box off');
  const expr = "⎕SE.UCMD'box on -style=min'";
  await ready(c);
  const before = await c.execute(() => D.ide.wins[0].lines.length);
  const found = await c.execute((e) => {
    const walk = (items) => items.reduce((all, item) => all.concat(
      item.silex === e ? [item] : [],
      item.items ? walk(item.items) : [],
    ), []);
    const items = walk(D.parseMenuDSL(D.prf.menu()));
    items.forEach((item) => item.action());
    return items.map((item) => item['']);
  }, expr);
  t.deepEqual(found, ['Minimal']);
  await ready(c); await settled(c);
  t.is(await c.execute(() => D.ide.wins[0].lines.length), before, 'no session lines were added');
  t.regex(await execute(c, ']box ?'), /Box ON -style=min/);
});

test('Rows modes visibly extend, cut, wrap and fold output', async (t) => {
  const c = t.context.app.client;
  await execute(c, ']box off');
  await execute(c, ']rows off -fold=off -fns=off -dots=:');
  const expression = "(512⍴'x'),'END'";
  const lines = (text) => text.split('\n').filter((line) => line.length);
  await silent(c, ...VIEW('Rows', 'Extend'));
  const long = lines(await execute(c, expression));
  t.true(long.some((line) => line.length >= 515 && line.endsWith('END')));
  await silent(c, ...VIEW('Rows', 'Cut'));
  const cut = lines(await execute(c, expression));
  t.true(cut.some((line) => line.endsWith(':::')));
  t.false(cut.some((line) => line.includes('END')));
  await silent(c, ...VIEW('Rows', 'Wrap'));
  const wrapped = lines(await execute(c, expression));
  t.true(wrapped.length > 1);
  t.true(wrapped.some((line) => line.endsWith('END')));
  t.true(Math.max(...wrapped.map((line) => line.length)) < 515);
  await silent(c, 'View', 'Rows', 'Folding', '3 Trailing Rows');
  t.deepEqual(lines(await execute(c, expression)), wrapped, 'Wrap ignores the folding option');
  await silent(c, ...VIEW('Rows', 'Extend'));
  const folded = lines(await execute(c, "1000 1⍴'x'"));
  t.true(folded.length < 1000);
  t.true(folded.some((line) => /^:+$/.test(line)), 'tall output contains a fold marker');
  t.deepEqual(folded.slice(-3), ['x', 'x', 'x'], 'three trailing rows remain visible');
});

// Silent items by label path, the code items (queries, help) by code.
const OUTPUT_ACTIONS = [['silent', ...VIEW('Boxing', 'Medium')], ['silent', ...VIEW('Rows', 'Extend')],
  ['code', 'BXQ'], ['code', 'RWQ'], ['code', 'BXH'], ['code', 'RWH']];
const act = (c, [kind, ...rest]) => (kind === 'silent' ? silent(c, ...rest) : command(c, rest[0]));
const actName = ([, ...rest]) => rest.join(' > ');

test('output menu items and help preserve modified history, unfinished input and selection', async (t) => {
  const c = t.context.app.client;
  await execute(c, ']box off');
  await execute(c, ']rows off');
  await execute(c, '1+1');
  await c.execute(() => {
    const se = D.ide.wins[0];
    const model = se.me.getModel();
    const last = model.getLineCount();
    se.me.executeEdits('test', [
      { range: new monaco.Range(1, 1, 1, model.getLineMaxColumn(1)), text: '      ⍝ modified history' },
      { range: new monaco.Range(last, 1, last, model.getLineMaxColumn(last)), text: '      unsubmitted←42' },
    ]);
    se.me.setSelection(new monaco.Selection(last, 21, last, 9));
  });
  for (const action of OUTPUT_ACTIONS) {
    await act(c, action);
    const state = await c.execute(() => {
      const se = D.ide.wins[0]; const model = se.me.getModel(); const sel = se.me.getSelection();
      return {
        first: model.getLineContent(1),
        last: model.getLineContent(model.getLineCount()),
        selected: model.getValueInRange(sel),
        reversed: sel.selectionStartColumn > sel.positionColumn,
        atTail: sel.positionLineNumber === model.getLineCount(),
        preserving: !!se.preserveDraft,
      };
    });
    t.deepEqual(state, {
      first: '      ⍝ modified history',
      last: '      unsubmitted←42',
      selected: 'submitted←42',
      reversed: true,
      atTail: true,
      preserving: false,
    }, actName(action));
  }
});

test('output actions retain an empty prompt and selections in clean history', async (t) => {
  const c = t.context.app.client;
  await execute(c, '2+2');
  for (const action of OUTPUT_ACTIONS) {
    await act(c, action);
    t.deepEqual(await c.execute(() => {
      const se = D.ide.wins[0]; const model = se.me.getModel(); const pos = se.me.getPosition();
      return {
        tail: model.getLineContent(model.getLineCount()),
        column: pos.column,
        atTail: pos.lineNumber === model.getLineCount(),
        dirty: Object.keys(se.dirty),
      };
    }), {
      tail: '      ', column: 7, atTail: true, dirty: [],
    }, actName(action));
  }
  const selection = await c.execute(() => {
    const { me } = D.ide.wins[0];
    const lines = me.getModel().getLinesContent();
    const line = lines.findIndex((text) => text.trim() === '2+2') + 1;
    const column = lines[line - 1].indexOf('2+2') + 1;
    me.setSelection(new monaco.Selection(line, column + 3, line, column));
    return { line, text: me.getModel().getValueInRange(me.getSelection()) };
  });
  t.is(selection.text, '2+2');
  await command(c, 'BXQ');
  t.deepEqual(await c.execute(() => {
    const { me } = D.ide.wins[0]; const model = me.getModel(); const sel = me.getSelection();
    return {
      line: sel.positionLineNumber,
      text: model.getValueInRange(sel),
      reversed: sel.selectionStartColumn > sel.positionColumn,
      tail: model.getLineContent(model.getLineCount()),
    };
  }), { ...selection, reversed: true, tail: '      ' });
  await silent(c, ...VIEW('Boxing', 'Minimal'));
  t.deepEqual(await c.execute(() => {
    const { me } = D.ide.wins[0]; const sel = me.getSelection();
    return { line: sel.positionLineNumber, text: me.getModel().getValueInRange(sel) };
  }), { line: selection.line, text: '2+2' }, 'a silent item leaves the selection alone');
});

test('queries and help still print in the session', async (t) => {
  const c = t.context.app.client;
  await execute(c, ']box off');
  await execute(c, ']rows off');
  for (const [code, pattern] of [['BXQ', /Box OFF/], ['RWQ', /Rows OFF/], ['BXH', /\S/], ['RWH', /\S/]]) {
    await ready(c);
    const before = await c.execute(() => D.ide.wins[0].lines.length);
    await command(c, code);
    const added = await c.execute((start) => D.ide.wins[0].lines.slice(start).map((x) => x.text).join(''), before);
    t.regex(added, pattern, `${code} prints in the session`);
  }
});

test('output choices refuse busy, quad and quote-quad prompts without queuing commands', async (t) => {
  const c = t.context.app.client;
  await ready(c);
  await c.execute(() => {
    window.outputExecutes = [];
    const { send } = D;
    D.send = (name, payload) => {
      if (name === 'Execute') window.outputExecutes.push(payload.text);
      return send(name, payload);
    };
    D.ide.exec(['⎕DL 3'], 0);
  });
  await wait(c, () => D.ide.promptType === 0);
  for (const type of [0, 2, 4]) {
    if (type) {
      await ready(c);
      await c.execute((prompt) => D.ide.exec([prompt === 2 ? '⎕←⎕' : '⍞'], 0), type);
      await wait(c, (prompt) => D.ide.promptType === prompt, type);
    }
    const before = await c.execute(() => window.outputExecutes.length);
    await installFinder(c);
    await c.execute(() => {
      window.findMenuItem(['View', 'Boxing', 'Maximum']).action();
      window.findMenuItem(['View', 'Rows', 'Wrap']).action();
      D.commands.BXQ(); D.commands.RWQ();
    });
    t.deepEqual(
      await c.execute(() => ({
        count: window.outputExecutes.length,
        pending: D.ide.pending.length,
        busy: D.ide.silex.busy(),
        preserving: !!D.ide.wins[0].preserveDraft,
      })),
      {
        count: before, pending: 0, busy: false, preserving: false,
      },
      `prompt ${type}`,
    );
    if (type) await c.execute(() => D.ide.exec(['42'], 0));
    await ready(c);
  }
});

nativeTest('native output commands follow session focus and reject helper windows', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await execute(c, ']box off');
  const id = await c.execute(() => D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe }));
  const second = `w${id}`;
  await c.switchToWindow(second);
  await execute(c, ']box off');
  await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
  await focus(c);
  await nativeItem(c, 'SILEX', true, false, 'Maximum');
  await c.switchToWindow(first); await focus(c);
  const before = await c.execute(() => D.ide.wins[0].lines.length);
  await nativeItem(c, 'SILEX', true, true, 'Maximum');
  await wait(c, () => !D.ide.silex.busy()); await ready(c);
  t.regex(await execute(c, ']box ?'), /Box ON -style=max/);
  t.false(
    await c.execute((start) => D.ide.wins[0].lines.slice(start).some((line) => line.text.includes(']box on')), before),
    'native Boxing Maximum leaves no trace in the session',
  );
  await nativeItem(c, 'SILEX', true, true, 'Cut');
  await wait(c, () => !D.ide.silex.busy()); await ready(c);
  t.regex(
    await execute(c, ']rows ?'),
    /Rows ON -style=cut/,
    'native Rows Cut runs the interpreter setting rather than the clipboard action',
  );
  t.false(
    await c.execute((start) => D.ide.wins[0].lines.slice(start).some((line) => line.text.includes(']rows on')), before),
    'native Rows Cut leaves no trace in the session',
  );
  await c.switchToWindow(second);
  t.regex(await execute(c, ']box ?'), /Box OFF/);
  await focus(c);
  await c.execute(() => D.ide.exec(['⎕DL 3'], 0));
  await wait(c, () => D.ide.promptType === 0);
  await nativeItem(c, 'SILEX', false, false, 'Maximum');
  await ready(c);
  const handles = await c.getWindowHandles();
  await c.execute(async () => {
    window.outputMenuBarrier = false;
    await window.__TAURI__.event.listen('ui-test-output-menu-barrier', () => { window.outputMenuBarrier = true; });
    D.commands.ABT();
  });
  await c.waitUntil(
    async () => (await c.getWindowHandles()).length > handles.length,
    { timeout: 10000 },
  );
  const helper = (await c.getWindowHandles()).find((handle) => !handles.includes(handle));
  await c.switchToWindow(helper); await focus(c);
  await nativeItem(c, 'SILEX', false, true, 'Maximum');
  await c.execute(() => window.__TAURI__.event.emit('ui-test-output-menu-barrier'));
  await c.switchToWindow(second);
  await wait(c, () => window.outputMenuBarrier);
  t.regex(await execute(c, ']box ?'), /Box OFF/, 'helper focus cannot change a background interpreter');
});

nativeTest('native output choices from a floating editor affect only its owning interpreter', async (t) => {
  const c = t.context.app.client;
  const first = await c.getWindowHandle();
  await execute(c, ']box off');
  await c.execute(() => {
    D.prf.floating(1); D.prf.floatSingle(0);
    D.send('Edit', { win: 0, pos: 0, text: 'outputMenuFixture' });
  });
  let floating;
  await c.waitUntil(async () => {
    for (const handle of (await c.getWindowHandles()).filter((h) => h !== first)) {
      await c.switchToWindow(handle);
      if (await c.execute(() => !!(D.ide && D.ide.floating && Object.values(D.ide.wins).some((w) => w.name === 'outputMenuFixture')))) {
        floating = handle; return true;
      }
    }
    return false;
  }, { timeout: 15000 });
  await c.switchToWindow(first);
  const before = await c.execute(() => D.ide.wins[0].lines.length);
  const id = await c.execute(() => D.wm.newSession({ RIDE_SPAWN: D.lastSpawnedExe }));
  const second = `w${id}`;
  await c.switchToWindow(second); await execute(c, ']box off');
  await c.execute(() => D.installMenu(D.parseMenuDSL(D.prf.menu())));
  await c.switchToWindow(floating); await focus(c);
  await wait(c, () => {
    const editor = Object.values(D.ide.wins).find((w) => w.name === 'outputMenuFixture');
    if (!editor || !editor.me || !editor.me.getModel()) return false;
    editor.focus();
    return editor.me.hasTextFocus();
  });
  await nativeItem(c, 'SILEX', true, true, 'Minimal');
  await c.switchToWindow(first);
  await wait(c, () => !D.ide.silex.busy()); await ready(c);
  t.regex(await execute(c, ']box ?'), /Box ON -style=min/);
  t.false(
    await c.execute((start) => D.ide.wins[0].lines.slice(start).some((line) => line.text.includes(']box on')), before),
    'the silent item leaves no trace in the owning session',
  );
  await c.switchToWindow(second);
  t.regex(await execute(c, ']box ?'), /Box OFF/);
});

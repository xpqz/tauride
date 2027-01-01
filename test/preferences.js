const test = require('ava');
const { Key } = require('webdriverio');
const {
  tfw, keys, click, clickAt, drag, parkPointer, setFieldValue, openPreferences, setPageSize,
} = require('./_utils');
const { target, tauriOnly } = require('./_target');

const zfTest = target === 'zf' ? test : test.skip;

// The Preferences pane in the running app. The colour scheme is a chosen one, so that the system's
// appearance does not decide what the tests see.
tfw.init({
  src: 'se',
  interpreter: true,
  prefs: { sqp: '0', colourSchemeFollowSystem: '0', colourScheme: 'Dyalog Light' },
});

const WAIT = { timeout: 10000, interval: 50 };
const PAGES = ['code', 'lyt', 'shc', 'col', 'title', 'pmenu', 'pribbon', 'wins'];
const TITLES = ['General', 'Keyboard', 'Shortcuts', 'Style', 'Title', 'Menu', 'Ribbon', 'Trace/Edit'];

// Waits until the function f of the page gives the expected value, and reports the last one if it
// does not.
const becomes = async (c, f, expected, ...args) => {
  let now;
  await c.waitUntil(async () => {
    now = await c.execute(f, ...args);
    return JSON.stringify(now) === JSON.stringify(expected);
  }, { ...WAIT, timeoutMsg: 'timeout' })
    .catch(() => { throw new Error(`got ${JSON.stringify(now)} instead of ${JSON.stringify(expected)}`); });
};
const pref = (name) => D.prf[name]();
const saved = () => JSON.stringify(Object.keys(D.prf).sort().map((k) => [k, D.prf[k]()]));

// The main layout, for example "row(Preferences, Session)".
const layout = (c) => c.execute(() => {
  const shape = (x) => (x.type === 'component' ? x.config.title
    : `${x.type}(${x.contentItems.map(shape).join(', ')})`);
  return D.ide.gl.root.contentItems.map(shape).join().replace(/stack\(([^,()]*)\)/g, '$1');
});
// The tabs of the pane, those in the drop-down list included, the one in front, and how many of
// them have something to close them with.
const tabs = (c) => c.execute(() => {
  const all = [...document.querySelectorAll('#prf .lm_tab')];
  const close = [...document.querySelectorAll('#prf .lm_close_tab, #prf .lm_controls > li:not(.lm_tabdropdown)')];
  return {
    titles: all.map((x) => x.textContent.trim()),
    front: all.filter((x) => x.classList.contains('lm_active')).map((x) => x.textContent.trim()),
    closers: close.filter((x) => x.offsetWidth).length,
  };
});
const tabAt = (c, title, within = '') => c.execute((x, w) => {
  const e = [...document.querySelectorAll(`${w} .lm_tab`)]
    .find((y) => y.textContent.trim().startsWith(x) && y.offsetWidth);
  const r = e.getBoundingClientRect();
  return { x: r.left + 15, y: r.top + r.height / 2 };
}, title, within);
const at = (c, id, fx, fy) => c.execute((x, w, h) => {
  const r = (x ? document.getElementById(x) : D.ide.wins[0].dom).getBoundingClientRect();
  return { x: r.left + r.width * w, y: r.top + r.height * h };
}, id, fx, fy);
const press = async (c, id) => {
  await c.execute((x) => document.getElementById(x).scrollIntoView({ block: 'nearest' }), id);
  await click(c, await c.$(`#${id}`));
};
const isOpen = () => document.getElementById('prf').offsetHeight > 0;
const inSession = () => D.ide.wins[0].dom.contains(document.activeElement);
const field = async (c, id, value) => setFieldValue(c, await c.$(`#${id}`), value);
const choose = (c, id, text) => c.execute((x, s) => {
  const e = document.getElementById(x);
  e.selectedIndex = [...e.options].findIndex((o) => o.textContent === s);
  e.dispatchEvent(new Event('change', { bubbles: true }));
}, id, text);
// What is reported on a page, and which of its fields are marked as wrong.
const faults = (id) => ({
  said: [...document.querySelectorAll(`#${id} .prf_fault`)].filter((x) => x.offsetHeight).map((x) => x.textContent),
  marked: [...document.querySelectorAll(`#${id} [aria-invalid=true]`)].map((x) => x.id),
});
const NONE = { said: [], marked: [] };

test('Preferences opens in a pane left of the Session, with a tab for each group of settings', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c);
  t.is(await layout(c), 'row(Preferences, Session)');
  t.deepEqual(await tabs(c), { titles: TITLES, front: ['General'], closers: 0 });
  const [pane, session] = [await at(c, 'prf', 1, 0), await at(c, null, 0, 0)];
  t.true(pane.x <= session.x);
  await becomes(c, () => document.getElementById('code').contains(document.activeElement), true);
  const [all, half] = await c.execute(
    () => [D.ide.dom, D.ide.wins[0].dom].map((x) => x.clientWidth),
  );
  t.true(half >= all / 2 - 10, `the Session has ${half} of ${all} px`);
});

test('Preferences opens on the tab asked for, and comes to the front if it is open', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'title');
  t.deepEqual((await tabs(c)).front, ['Title']);
  await becomes(c, () => document.activeElement.id, 'title_inp');
  await openPreferences(c, 'pmenu');
  t.deepEqual((await tabs(c)).front, ['Menu']);
  // Another pane in the same stack, in front of it.
  await c.execute(() => { D.prf.sistack(1); });
  await becomes(c, () => D.ide.gl.root.getComponentsByName('sistack').length, 1);
  await drag(c, await tabAt(c, 'SI Stack'), await tabAt(c, 'Preferences'), { steps: 30 });
  await becomes(c, isOpen, false);
  await openPreferences(c);
  t.true(await c.execute(isOpen));
  t.deepEqual((await tabs(c)).front, ['Menu'], 'the tab shown last');
  t.is((await layout(c)).match(/Preferences/g).length, 1);
});

test('the tabs of Preferences stay where they are', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'title');
  const [before, shape] = [await tabs(c), await layout(c)];
  await drag(c, await tabAt(c, 'Title', '#prf'), await at(c, null, 0.5, 0.5), { steps: 20 });
  t.deepEqual(await tabs(c), before);
  await drag(c, await tabAt(c, 'Title', '#prf'), await tabAt(c, 'General', '#prf'), { steps: 20 });
  t.deepEqual(await tabs(c), before);
  if (c.zf) {
    const { x, y } = await tabAt(c, 'Title', '#prf');
    await c.page.mouse.click(x, y, { button: 'middle' });
    t.deepEqual(await tabs(c), before);
  }
  t.is(await layout(c), shape);
});

test('the pane can be moved, keeping what is typed in it, and closed with its tab', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'shc');
  await c.execute(() => { document.getElementById('shc_sc').value = 'inline'; });
  await drag(c, await tabAt(c, 'Preferences'), await at(c, null, 0.5, 0.95), { steps: 30 });
  await becomes(c, () => D.ide.gl.root.contentItems[0].type, 'column');
  t.is(await layout(c), 'column(Session, Preferences)');
  t.is(await c.execute(() => document.getElementById('shc_sc').value), 'inline');
  const [host, inner] = await c.execute(() => ['#prf', '#prf .lm_root']
    .map((x) => document.querySelector(x).getBoundingClientRect()).map((r) => [r.width, r.height]));
  t.deepEqual(inner.map(Math.round), host.map(Math.round), 'the tabs follow the size of the pane');
  await click(c, await c.execute(() => {
    const e = [...document.querySelectorAll('.lm_tab')].find((x) => x.textContent.startsWith('Preferences'));
    const r = e.querySelector('.lm_close_tab').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }));
  await becomes(c, isOpen, false);
  t.is(await layout(c), 'Session');
  await becomes(c, inSession, true);
  await openPreferences(c, 'code');
  t.is(await layout(c), 'row(Preferences, Session)');
});

test('Escape closes Preferences and returns to the Session', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'title');
  await becomes(c, () => document.activeElement.id, 'title_inp');
  await keys(c, 'x', Key.Escape);
  await becomes(c, isOpen, false);
  await becomes(c, inSession, true);
  t.true((await c.execute(pref, 'title')).includes('x'), 'what was typed is used');
});

test('Escape and Enter keep their own uses in Preferences', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'pmenu');
  const menu = await c.execute(() => {
    const ta = document.getElementById('pmenu_ta');
    ta.setSelectionRange(0, 0);
    ta.focus();
    return ta.value;
  });
  await keys(c, Key.Enter);
  t.is(await c.execute(() => document.getElementById('pmenu_ta').value), `\n${menu}`);

  await openPreferences(c, 'shc');
  const add = async (key) => {
    await c.execute(() => document.querySelector('#shc_itm_AC .shc_add').click());
    await c.waitUntil(() => c.execute(() => !!document.activeElement.closest('.monaco-editor')), WAIT);
    await keys(c, key);
    await c.waitUntil(() => c.execute(() => !document.querySelector('#shc .shc_editor')), WAIT);
  };
  await add(Key.Escape);
  t.true(await c.execute(isOpen), 'Escape is the new shortcut');
  t.true(await c.execute(() => [...document.querySelectorAll('#shc_itm_AC .shc_text')].some((x) => /^Esc/.test(x.title))));
  await add(Key.Enter);
  t.true(await c.execute(() => [...document.querySelectorAll('#shc_itm_AC .shc_text')].some((x) => x.title === 'Enter')));

  await openPreferences(c, 'col');
  await c.execute(() => { document.getElementById('col_cln').click(); document.getElementById('col_ren').click(); });
  await becomes(c, () => document.activeElement.id, 'col_new_name');
  await keys(c, 'Other', Key.Escape);
  t.true(await c.execute(isOpen), 'Escape ends the renaming');
  t.is(await c.execute(() => document.getElementById('col_scm').value), 'Dyalog Light (1)');
  await press(c, 'col_ren');
  await becomes(c, () => document.activeElement.id, 'col_new_name');
  await c.execute(() => document.getElementById('col_new_name').select());
  await keys(c, 'Other', Key.Enter);
  await becomes(c, () => document.getElementById('col_scm').value, 'Other');
});

test('Enter in Preferences leaves it open and does not reach the Session', async (t) => {
  const c = t.context.app.client;
  const lines = () => D.ide.wins[0].me.getModel().getLineCount();
  const before = await c.execute(lines);
  // A text field, a checkbox and a drop-down list, whose list Escape closes if Enter opened it.
  for (const [page, id] of [['title', 'title_inp'], ['code', 'code_mb'], ['col', 'col_scm']]) {
    await openPreferences(c, page);
    await c.execute((x) => document.getElementById(x).focus(), id);
    await keys(c, Key.Enter);
    if (page === 'col') await c.execute(() => document.activeElement.blur());
    t.true(await c.execute(isOpen), page);
  }
  t.is(await c.execute(lines), before);
});

test('a setting takes effect when it is changed', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  const bracket = () => D.ide.wins[0].me.getOption(monaco.editor.EditorOption.matchBrackets);
  t.is(await c.execute(bracket), 'always');
  await press(c, 'code_mb');
  t.is(await c.execute(pref, 'matchBrackets'), 0);
  t.is(await c.execute(bracket), 'never');
  await press(c, 'code_rlh_all');
  await becomes(c, pref, 'all', 'renderLineHighlight');
  await openPreferences(c, 'wins');
  await press(c, 'wins_io');
  t.is(await c.execute(pref, 'indentOnOpen'), 0);
  await openPreferences(c, 'lyt');
  const key = await c.execute(() => { document.querySelector('#lyt_17 .lyt_g1').focus(); return document.querySelector('#lyt_17 .lyt_g0').textContent; });
  await keys(c, '⍣', Key.Tab);
  await becomes(c, (k) => D.bq[k], '⍣', key);
  t.is(await c.execute(() => document.querySelectorAll('.prf_fault').length), 0);
});

test('a number takes effect when its field is left or Enter is pressed, not while it is typed', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  await c.execute(() => { document.getElementById('code_sls').select(); document.getElementById('code_sls').focus(); });
  await keys(c, '12');
  await new Promise((r) => { setTimeout(r, 1500); });
  t.is(await c.execute(pref, 'sessionLogSize'), 0);
  await keys(c, '34', Key.Enter);
  await becomes(c, pref, 1234, 'sessionLogSize');
  await c.execute(() => { document.getElementById('code_sls').select(); });
  await keys(c, '56', Key.Tab);
  await becomes(c, pref, 56, 'sessionLogSize');
  t.pass();
});

test('a number that is not valid is reported at its field and not used, and the rest still works', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  await field(c, 'code_acd', 'abc');
  t.deepEqual(await c.execute(faults, 'code'), {
    said: ['Autocompletion delay must be a non-negative integer.'], marked: ['code_acd'],
  });
  const gap = await c.execute(() => document.querySelector('#code .prf_fault').getBoundingClientRect().top
    - document.getElementById('code_acd').getBoundingClientRect().bottom);
  t.true(gap >= -2 && gap < 20, `the message is ${gap} px below the field`);
  t.is(await c.execute(pref, 'autocompletionDelay'), 500);
  t.true(await c.execute(() => [...document.querySelectorAll('#prf .lm_tab')][0].classList.contains('prf_wrong')), 'the tab is marked');
  await press(c, 'code_bc');
  t.is(await c.execute(pref, 'blockCursor'), 1, 'another setting on the tab');
  t.is(await c.execute(() => document.getElementById('code_acd').value), 'abc', 'what was typed stays');
  await field(c, 'code_acd', '250');
  t.deepEqual(await c.execute(faults, 'code'), NONE);
  t.is(await c.execute(pref, 'autocompletionDelay'), 250);
  t.false(await c.execute(() => !!document.querySelector('#prf .prf_wrong')));
});

test('a field that is switched off drops what is wrong in it', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  await c.execute(() => { document.getElementById('code_ph').checked || document.getElementById('code_ph').click(); });
  await field(c, 'code_phs', '-3');
  t.deepEqual((await c.execute(faults, 'code')).marked, ['code_phs']);
  await press(c, 'code_ph');
  t.deepEqual(await c.execute(faults, 'code'), NONE);
  await press(c, 'code_ph');
  t.deepEqual(await c.execute(() => [document.getElementById('code_phs').value, D.prf.persistentHistorySize()]), ['100', 100]);
});

test('each field for a number says what it takes', async (t) => {
  const c = t.context.app.client;
  const numbers = {
    code: {
      code_acd: ['-1', '1.5', ''], code_acl: ['x'], code_phs: ['0', ''], code_sls: ['-1', ''],
    },
    wins: {
      wins_isw: ['-1', 'x'],
      wins_swm: ['-1', 'x'],
      wins_sw: ['399', ''],
      wins_sh: ['399', 'x'],
      wins_px: ['x', ''],
      wins_ox: ['-1'],
    },
  };
  for (const [page, fields] of Object.entries(numbers)) {
    await openPreferences(c, page);
    await c.execute(() => ['code_ph', 'wins_aim', ...(D.el ? ['wins_fw'] : [])].forEach((id) => {
      const e = document.getElementById(id);
      e.checked || e.click();
    }));
    await c.execute(() => {
      const e = document.getElementById('wins_fs');
      e.checked && !e.disabled && e.click();
    });
    for (const [id, values] of Object.entries(fields)) {
      const usable = await c.execute((x) => !document.getElementById(x).disabled, id);
      if (usable) {
        const before = await c.execute(saved);
        for (const value of values) {
          await field(c, id, value);
          const { said, marked } = await c.execute(faults, page);
          t.deepEqual(marked, [id], `${id} "${value}"`);
          t.regex(said.join(), /must be/, `${id} "${value}"`);
        }
        t.is(await c.execute(saved), before, `${id} left all settings alone`);
        await field(c, id, '700');
        t.deepEqual(await c.execute(faults, page), NONE, id);
      } else t.true(id.startsWith('wins_') && target === 'zf', `${id} can be used`);
    }
  }
});

test('a text takes effect after a pause in typing', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'title');
  await becomes(c, () => document.activeElement.id, 'title_inp');
  await c.execute(() => { document.getElementById('title_inp').select(); });
  await keys(c, 'Mine');
  await becomes(c, pref, 'Mine', 'title');
  t.is(await c.execute(() => document.activeElement.id), 'title_inp', 'the field keeps the focus');
  await c.execute(() => { [...document.querySelectorAll('#title_subs a')].find((a) => a.textContent === '{VER}').click(); });
  await becomes(c, pref, 'Mine{VER}', 'title');

  await openPreferences(c, 'pmenu');
  await c.execute(() => { const ta = document.getElementById('pmenu_ta'); ta.focus(); ta.setSelectionRange(0, 0); });
  await keys(c, 'Extra', Key.Enter, '  Item=PRF', Key.Enter);
  await becomes(c, (p) => D.prf[p]().split('\n').slice(0, 2), ['Extra', '  Item=PRF'], 'menu');
  if (await c.execute(() => !D.mac || !D.el)) {
    t.is(await c.execute(() => document.querySelector('.menu .m-top').textContent), 'Extra');
  }
  t.is(await c.execute(() => document.activeElement.id), 'pmenu_ta', 'the field keeps the focus');
});

test('a menu with a mistake is reported, not used, and kept until it is corrected', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'pmenu');
  const menu = await c.execute(pref, 'menu');
  await field(c, 'pmenu_ta', 'File\n  Quit=QIT');
  t.deepEqual(await c.execute(faults, 'pmenu'), {
    said: ['Menu must contain the PRF (Preferences) command'], marked: ['pmenu_ta'],
  });
  t.is(await c.execute(pref, 'menu'), menu);
  await c.execute(() => { D.ide.hidePreferences(); });
  await becomes(c, isOpen, false);
  await openPreferences(c, 'pmenu');
  t.is(await c.execute(() => document.getElementById('pmenu_ta').value), 'File\n  Quit=QIT');
  t.deepEqual((await c.execute(faults, 'pmenu')).marked, ['pmenu_ta']);
  await field(c, 'pmenu_ta', 'File\n  Quit=QIT\n  Preferences=PRF');
  t.deepEqual(await c.execute(faults, 'pmenu'), NONE);
  t.is(await c.execute(pref, 'menu'), 'File\n  Quit=QIT\n  Preferences=PRF');
});

test('a setting changed elsewhere is shown in Preferences, and stays', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'wins');
  t.true(await c.execute(() => document.getElementById('wins_set').checked));
  await c.execute(() => { D.commands.TTB(); });
  t.false(await c.execute(() => document.getElementById('wins_set').checked));
  await press(c, 'wins_io');
  t.is(await c.execute(pref, 'showEditorToolbar'), 0);
  await c.execute(() => { D.prf.confirmations({ 'some question': 1 }); });
  t.deepEqual(await c.execute(() => [...document.getElementById('wins_qns').options].map((o) => o.text)), ['some question']);
  await press(c, 'wins_rvt');
  t.is(await c.execute(pref, 'showEditorToolbar'), 0, 'Revert leaves what was changed elsewhere alone');
  t.is(await c.execute(pref, 'indentOnOpen'), 1);
});

// A change on each tab. Each returns once the change is made.
const CHANGES = {
  code: (c) => press(c, 'code_bc'),
  lyt: (c) => field(c, 'lyt_pfx', '§'),
  shc: (c) => c.execute(() => { document.querySelector('#shc_itm_UND .shc_del').click(); }),
  col: (c) => c.execute(() => {
    const e = document.getElementById('col_scm');
    e.value = 'Dracula';
    e.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('col_cln').click();
  }),
  title: (c) => field(c, 'title_inp', 'Mine'),
  pmenu: (c) => field(c, 'pmenu_ta', 'File\n  Preferences=PRF'),
  pribbon: (c) => field(c, 'pribbon_rows', '2'),
  wins: (c) => press(c, 'wins_dce'),
};

test('Revert undoes what was changed on its tab since Preferences was opened, and nothing else', async (t) => {
  const c = t.context.app.client;
  // Not the defaults, so that Revert differs from Reset.
  await c.execute(() => {
    D.prf.cursorBlinking('solid'); D.prf.prefixKey('¤'); D.prf.pfkeys(D.prf.pfkeys().map((x, i) => (i === 3 ? 'three' : x)));
    D.prf.colourScheme('Nord'); D.prf.title('Yours'); D.prf.menu(`${D.prf.menu.getDefault()}\n# mine`); D.prf.ribbonRows(3); D.prf.indent(2);
  });
  await openPreferences(c);
  const start = await c.execute(saved);
  for (const page of PAGES) {
    await openPreferences(c, page);
    const disabled = () => c.execute((x) => document.getElementById(`${x}_rvt`).disabled, page);
    t.true(await disabled(), `${page} has nothing to undo at first`);
    await c.execute(() => { D.prf.valueTips.toggle(); }); // changed elsewhere
    const before = await c.execute(saved);
    await CHANGES[page](c);
    t.not(await c.execute(saved), before, `${page} changed`);
    t.false(await disabled(), page);
    await press(c, `${page}_rvt`);
    t.is(await c.execute(saved), before, page);
    t.true(await disabled(), `${page} has nothing to undo afterwards`);
    await c.execute(() => { D.prf.valueTips.toggle(); });
    // Another tab is left alone.
    if (page !== 'title') {
      await openPreferences(c, 'title');
      await field(c, 'title_inp', `with ${page}`);
      await openPreferences(c, page);
      await CHANGES[page](c);
      await press(c, `${page}_rvt`);
      t.is(await c.execute(pref, 'title'), `with ${page}`);
      await openPreferences(c, 'title');
      await press(c, 'title_rvt');
    }
    t.is(await c.execute(saved), start, page);
  }
});

test('Reset gives a tab its defaults, which Revert undoes', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    D.prf.cursorBlinking('solid'); D.prf.matchBrackets(0); D.prf.sessionLogSize(5);
    D.prf.prefixKey('¤'); D.prf.keys({ UND: ['Ctrl+U'] });
    D.prf.customAplFont('Mine'); D.prf.colourScheme('Own');
    D.prf.colourSchemes([{ name: 'Own', theme: 'dark', styles: 'norm=fg:f,bg:0' }]);
    D.prf.title('Yours'); D.prf.menu('File\n  Preferences=PRF'); D.prf.indent(2);
    D.prf.ribbonItems('Mine\n  _  ⍳  _'); D.prf.ribbonRows(2); D.prf.confirmations({ q: 1 });
  });
  await openPreferences(c);
  const start = await c.execute(saved);
  const expected = {
    code: [['cursorBlinking', 'blink'], ['matchBrackets', 1], ['sessionLogSize', 0]],
    lyt: [['prefixKey', '`']],
    shc: [['keys', {}]],
    col: [['customAplFont', ''], ['colourSchemeFollowSystem', 1]],
    title: [['title', '{CAPTION}']],
    pmenu: [['menu', await c.execute(() => D.prf.menu.getDefault())]],
    pribbon: [['ribbonItems', await c.execute(() => D.prf.ribbonItems.getDefault())], ['ribbonRows', 4]],
    wins: [['indent', 4], ['confirmations', {}]],
  };
  for (const page of PAGES) {
    await openPreferences(c, page);
    await press(c, `${page}_rst`);
    const names = expected[page].map(([k]) => k);
    const values = await c.execute((ks) => ks.map((k) => D.prf[k]()), names);
    t.deepEqual(values, expected[page].map(([, v]) => v), page);
    if (page === 'col') t.is(await c.execute(() => D.prf.colourSchemes().length), 1, 'own colour schemes are kept');
    await press(c, `${page}_rvt`);
    t.is(await c.execute(saved), start, page);
  }
  const shown = await c.execute(() => ['title_inp', 'code_sls', 'col_scm', 'lyt_pfx']
    .map((x) => document.getElementById(x).value));
  t.deepEqual(shown, ['Yours', '5', 'Own', '¤']);
});

test('a duplicate shortcut is marked, and used once it is the only one', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'shc');
  const before = await c.execute(pref, 'keys');
  const record = async (command, ...stroke) => {
    await c.execute((x) => document.querySelector(`#shc_itm_${x} .shc_add`).click(), command);
    await c.waitUntil(() => c.execute(() => !!document.activeElement.closest('.shc_editor')), WAIT);
    await keys(c, ...stroke);
    await c.waitUntil(() => c.execute(() => !document.querySelector('#shc .shc_editor')), WAIT);
  };
  const stroke = await c.execute(() => D.effectiveKeys().LN.slice(-1)[0] || 'Ctrl+Alt+X');
  t.true(!!stroke);
  await c.execute(() => { D.prf.keys({ LN: ['Ctrl+Alt+Y'] }); });
  await record('WSE', Key.Control, Key.Alt, 'y');
  t.deepEqual(await c.execute(() => document.querySelectorAll('#shc .shc_dup').length), 2);
  t.regex((await c.execute(faults, 'shc')).said.join(), /^Duplicate shortcuts/);
  t.deepEqual(await c.execute(pref, 'keys'), { LN: ['Ctrl+Alt+Y'] });
  await c.execute(() => document.querySelector('#shc_itm_LN .shc_del').click());
  t.deepEqual(await c.execute(faults, 'shc'), NONE);
  const recorded = await c.execute(() => (D.mac ? 'Ctrl+Option+Y' : 'Ctrl+Alt+Y'));
  t.deepEqual((await c.execute(pref, 'keys')).WSE, [recorded]);
  t.deepEqual(before, {});
});

test('a changed shortcut works at once in the windows that are open, and the former one does not', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.keys({ WSE: ['Ctrl+Alt+Y'] }); });
  const type = async (letter) => {
    await c.execute(() => { D.ide.wins[0].focus(); });
    await becomes(c, inSession, true);
    await keys(c, Key.Control, Key.Alt, letter);
    await new Promise((r) => { setTimeout(r, 300); });
    return c.execute(pref, 'wse');
  };
  t.is(await type('y'), 1);
  t.is(await type('y'), 0);
  await openPreferences(c, 'shc');
  await c.execute(() => document.querySelector('#shc_itm_WSE .shc_del').click());
  t.is(await type('y'), 0, 'the shortcut is gone');
  await openPreferences(c, 'shc');
  await c.execute(() => document.querySelector('#shc_itm_WSE .shc_add').click());
  await c.waitUntil(() => c.execute(() => !!document.activeElement.closest('.shc_editor')), WAIT);
  await keys(c, Key.Control, Key.Alt, 'u');
  await c.waitUntil(() => c.execute(() => (D.prf.keys().WSE || []).length === 1), WAIT);
  t.is(await type('u'), 1, 'the new one works');
});

// The colours of the Session, and of the rest of Ride.
const looks = () => [
  getComputedStyle(D.ide.wins[0].dom.querySelector('.monaco-editor-background')).backgroundColor,
  document.getElementById('theme_dark').sheet.disabled ? 'light' : 'dark',
];
const NORD = ['rgb(46, 52, 64)', 'dark'];
const LIGHT = ['rgb(255, 255, 255)', 'light'];

test('a chosen colour scheme, and a change to one, show in all of Ride', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'col');
  await becomes(c, looks, LIGHT);
  await choose(c, 'col_scm', 'Nord');
  await becomes(c, looks, NORD);
  t.is(await c.execute(pref, 'colourScheme'), 'Nord');
  await c.execute(() => { document.getElementById('col_cln').click(); });
  t.is(await c.execute(pref, 'colourScheme'), 'Nord (1)');
  await choose(c, 'col_grp', 'Normal code');
  await field(c, 'col_bg', '#102030');
  await becomes(c, looks, ['rgb(16, 32, 48)', 'dark']);
  const preview = await c.execute(() => document.getElementById('col_me').getBoundingClientRect().height);
  t.true(preview > 100, `the sample is ${preview} px high`);
  await press(c, 'col_del');
  t.false((await c.execute(pref, 'colourSchemes')).some((x) => x.name === 'Nord (1)'));
  await press(c, 'col_rvt');
  await becomes(c, looks, LIGHT);
});

test('while following the system, a scheme that is not in use is shown until the tab is left', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    D.prf.colourSchemeLight('Dyalog Light'); D.prf.colourSchemeDark('Dyalog Light'); D.prf.colourSchemeFollowSystem(1);
  });
  await openPreferences(c, 'col');
  await becomes(c, looks, LIGHT);
  const note = () => document.getElementById('col_note').textContent;
  t.is(await c.execute(note), '');
  await choose(c, 'col_scm', 'Nord');
  await becomes(c, looks, NORD);
  t.regex(await c.execute(note), /Nord/);
  t.is(await c.execute(pref, 'colourSchemeFollowSystem'), 1);
  await openPreferences(c, 'title');
  await becomes(c, looks, LIGHT);
  await openPreferences(c, 'col');
  await choose(c, 'col_scm', 'Nord');
  await becomes(c, looks, NORD);
  await c.execute(() => { D.ide.hidePreferences(); });
  await becomes(c, looks, LIGHT);
});

test('the menu acts on the field that has the focus', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.ide.wins[0].loadLine('      untouched'); });
  const session = () => D.ide.wins[0].me.getModel().getValue();
  const before = await c.execute(session);
  await openPreferences(c, 'title');
  await becomes(c, () => document.activeElement.id, 'title_inp');
  await c.execute(() => { document.getElementById('title_inp').setSelectionRange(2, 2); D.commands.SA(D.ide.focusedWin.me); });
  t.deepEqual(await c.execute(() => {
    const e = document.getElementById('title_inp');
    return [e.selectionStart, e.selectionEnd, e.value.length];
  }), [0, 9, 9]);
  await keys(c, 'typed');
  await becomes(c, () => document.getElementById('title_inp').value, 'typed');
  await c.execute(() => { D.commands.UND(D.ide.focusedWin.me); });
  await becomes(c, () => document.getElementById('title_inp').value !== 'typed', true);
  await c.execute(() => { D.commands.RDO(D.ide.focusedWin.me); });
  await becomes(c, () => document.getElementById('title_inp').value, 'typed');
  t.is(await c.execute(session), before);
});

zfTest('Paste in the menu goes into the field that has the focus', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'title');
  await becomes(c, () => document.activeElement.id, 'title_inp');
  const before = await c.execute(() => D.ide.wins[0].me.getModel().getValue());
  await c.execute(() => {
    const value = { readText: () => Promise.resolve('pasted') };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
    document.getElementById('title_inp').select();
    D.commands.PT(D.ide.focusedWin.me);
  });
  await becomes(c, () => document.getElementById('title_inp').value, 'pasted');
  await becomes(c, pref, 'pasted', 'title');
  t.is(await c.execute(() => D.ide.wins[0].me.getModel().getValue()), before);
});

(process.platform === 'darwin' ? test.skip : test)('Alt and a letter goes to Preferences only while it has the focus', async (t) => {
  const c = t.context.app.client;
  const menu = () => !!document.querySelector('.menu .m-open');
  await openPreferences(c, 'code');
  await becomes(c, () => document.activeElement.id, 'code_ast');
  await keys(c, Key.Alt, 't'); // Auto-close brackets
  await becomes(c, pref, 0, 'autoCloseBrackets');
  t.false(await c.execute(menu));
  await c.execute(() => { D.ide.wins[0].focus(); });
  await becomes(c, inSession, true);
  await keys(c, Key.Alt, 'v'); // the View menu, and Show value tips
  await becomes(c, menu, true);
  t.is(await c.execute(pref, 'valueTips'), 1);
});

zfTest('Print prints the page alone, with what is typed in it', async (t) => {
  const c = t.context.app.client;
  for (const [page, id] of [['lyt', 'lyt_prnt'], ['shc', 'shc_prnt']]) {
    await openPreferences(c, page);
    await c.execute(() => {
      window.shown = null;
      window.print = () => { window.shown = 'printed'; };
    });
    await press(c, id);
    t.is(await c.execute(() => window.shown), 'printed');
    await c.page.emulateMedia({ media: 'print' });
    const seen = await c.execute((x) => {
      const visible = (e) => !!e && e.offsetHeight > 0;
      const copy = document.querySelector(`#prf_print #${x}`);
      const glyphs = (e) => [...e.querySelectorAll('input.lyt_g1')].map((i) => i.value).join('');
      return {
        ide: visible(document.getElementById('ide')),
        menu: visible(document.querySelector('.menu')),
        page: visible(copy),
        rows: copy.querySelectorAll('tr').length === document.querySelectorAll(`#prf #${x} tr`).length,
        glyphs: glyphs(copy) === glyphs(document.querySelector(`#prf #${x}`)),
        buttons: [...copy.querySelectorAll('.prf_btns button')].filter(visible).length,
        fits: copy.getBoundingClientRect().height + 1 >= Math.max(...[...copy.querySelectorAll('.lyt_k, tr')]
          .map((e) => e.getBoundingClientRect().bottom)) - copy.getBoundingClientRect().top,
      };
    }, page);
    t.deepEqual(seen, {
      ide: false, menu: false, page: true, rows: true, glyphs: true, buttons: 0, fits: true,
    }, page);
    await c.page.emulateMedia({ media: 'screen' });
    await c.execute(() => { window.dispatchEvent(new Event('afterprint')); });
    t.is(await c.execute(() => document.querySelectorAll('#prf_print').length), 0);
    t.true(await c.execute(isOpen));
  }
});

test('Preferences fits a small window, where the tabs that have no room are in a list', async (t) => {
  const c = t.context.app.client;
  await setPageSize(c, 600, 420);
  await openPreferences(c, 'code');
  const box = await c.execute(() => {
    const r = document.getElementById('prf').getBoundingClientRect();
    return [r.left >= 0, r.top >= 0, r.right <= window.innerWidth, r.bottom <= window.innerHeight];
  });
  t.deepEqual(box, [true, true, true, true]);
  // A tooltip of the language bar would take the click.
  await parkPointer(c);
  await click(c, await c.$('#prf .lm_tabdropdown'));
  await becomes(c, () => document.querySelector('#prf .lm_tabdropdown_list').offsetHeight > 0, true);
  const item = await c.execute(() => {
    const r = [...document.querySelectorAll('#prf .lm_tabdropdown_list .lm_tab')]
      .find((e) => e.textContent.trim() === 'Trace/Edit').getBoundingClientRect();
    return { x: r.left + 15, y: r.top + r.height / 2 };
  });
  await clickAt(c, item.x, item.y);
  await becomes(c, () => document.getElementById('wins').offsetHeight > 0, true);
  const { titles, front, closers } = await tabs(c);
  t.deepEqual([titles.sort(), front, closers], [[...TITLES].sort(), ['Trace/Edit'], 0]);
});

const tauriTest = tauriOnly(test, 'the integration port');
tauriTest('Full Control is asked about first', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  const levels = () => [
    D.integrationLevel(),
    ['off', 'observe', 'control'].find((x) => document.getElementById(`code_agl_${x}`).checked),
  ];
  await c.execute(() => {
    window.asked = [];
    $.confirm = (message, title, f) => { window.asked.push(message); f(window.answer); };
    window.answer = 0;
    document.getElementById('code_agl_control').click();
  });
  t.is(await c.execute(() => window.asked.length), 1);
  t.deepEqual(await c.execute(levels), [null, 'off']);
  await c.execute(() => { document.getElementById('code_agl_observe').click(); });
  t.deepEqual(await c.execute(levels), ['observe', 'observe']);
  t.is(await c.execute(() => window.asked.length), 1, 'Read only is not asked about');
  t.true(await c.execute(() => document.getElementById('code_agk').disabled));
  await c.execute(() => { window.answer = 1; document.getElementById('code_agl_control').click(); });
  t.deepEqual(await c.execute(levels), ['control', 'control']);
  t.false(await c.execute(() => document.getElementById('code_agk').disabled));
  await press(c, 'code_rvt');
  t.deepEqual(await c.execute(levels), [null, 'off']);
});

tauriOnly(test, 'floating windows')('a floating editor opens Preferences in the session window', async (t) => {
  const c = t.context.app.client;
  const main = await c.getWindowHandle();
  const before = await c.getWindowHandles();
  await c.execute(() => { D.prf.floating(1); D.ide.exec(['      )ED floatingeditor'], 0); });
  await c.waitUntil(async () => (await c.getWindowHandles()).length > before.length, WAIT);
  const editor = (await c.getWindowHandles()).find((h) => !before.includes(h));
  await c.switchToWindow(editor);
  const ready = () => !!(window.D && D.ide && Object.keys(D.ide.wins).length);
  await c.waitUntil(() => c.execute(ready), WAIT);
  await c.execute(() => { D.prf_ui('title'); });
  await c.switchToWindow(main);
  await c.waitUntil(() => c.execute(() => document.getElementById('title').offsetHeight > 0), WAIT);
  t.regex(await layout(c), /Preferences/);
  await field(c, 'title_inp', 'from the pane');
  await c.switchToWindow(editor);
  await becomes(c, pref, 'from the pane', 'title');
});

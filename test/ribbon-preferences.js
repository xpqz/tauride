const test = require('ava');
const { tfw, setFieldValue } = require('./_utils');
const { target } = require('./_target');

// Preferences > Ribbon. tests-node/ribbon.js covers the syntax, and test/ribbon.js what the ribbon
// makes of a description.
tfw.init({ src: 'se', interpreter: true, prefs: { sqp: '0', ribbon: '1' } });

const timeout = 10000;

// Opens the tab, which on the desktop is in a window of its own, and leaves the client there. An
// error that Preferences reports is kept in window.reported, as its dialog is a native one.
const open = async (c) => {
  await c.execute(() => { D.prf_ui('pribbon'); });
  if (target !== 'zf') {
    await c.waitUntil(() => c.execute(() => !!(D.prf_bw && D.prf_bw.socket)), {
      timeout, timeoutMsg: 'the Preferences window did not connect',
    });
    await c.switchToWindow(await c.execute(() => D.prf_bw.win.label));
  }
  await c.waitUntil(() => c.execute(() => {
    const ta = document.getElementById('pribbon_ta');
    return !!ta && ta.offsetHeight > 0;
  }), { timeout, timeoutMsg: 'the Ribbon tab did not open' });
  await c.execute(() => {
    window.reported = [];
    $.err = (message, title, done) => {
      window.reported.push(message);
      const f = typeof title === 'function' ? title : done;
      f && f();
    };
  });
};
const describe = async (c, ...lines) => setFieldValue(c, await c.$('#pribbon_ta'), lines.join('\n'));
const press = (c, id) => c.execute((x) => { document.getElementById(x).click(); }, id);

// The groups on the ribbon of the session window, each with its items.
const ribbon = async (c, main) => {
  if (main) await c.switchToWindow(main);
  return c.execute(() => [...I.rbn.querySelectorAll('.rbn_group')].map((g) => [
    g.dataset.name, ...[...g.querySelectorAll('.rbn_item')].map((b) => b.dataset.text),
  ].join(' ')));
};
const becomes = (c, main, expected) => c.waitUntil(
  async () => JSON.stringify(await ribbon(c, main)) === JSON.stringify(expected),
  { timeout, timeoutMsg: `the ribbon did not become ${expected.join(', ')}` },
);

test.beforeEach(async (t) => {
  t.context.main = target === 'zf' ? null : await t.context.app.client.getWindowHandle();
});

test('the Ribbon tab comes after Menu, and shows the description of the ribbon and its number of rows', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const {
    tabs, text, saved, rows, label,
  } = await c.execute(() => ({
    tabs: [...I.prf_nav.querySelectorAll('a')].map((a) => a.textContent),
    text: I.pribbon_ta.value,
    saved: D.prf.ribbonItems(),
    rows: I.pribbon_rows.value,
    label: I.pribbon_rows_lb.textContent,
  }));
  t.is(tabs.indexOf('Ribbon'), tabs.indexOf('Menu') + 1, tabs.join());
  t.is(text, saved);
  t.is(rows, '4');
  t.is(label, 'Max number of rows:');
  t.true(text.includes('\nArith[metic]\n  Plus '), text.slice(0, 200));
});

test('Apply gives the ribbon its new description', async (t) => {
  const c = t.context.app.client;
  await open(c);
  await describe(c, '# Phrases', 'Mine', '  _  {(+⌿⍵)÷≢⍵}  Average', '  _  ┌  Corner');
  await press(c, 'prf_dlg_apply');
  t.deepEqual(await c.execute(() => window.reported), []);
  await becomes(c, t.context.main, ['Mine {(+⌿⍵)÷≢⍵} ┌']);
  t.pass();
});

test('Apply gives the ribbon its new number of rows', async (t) => {
  const c = t.context.app.client;
  const { main } = t.context;
  const height = await c.execute(() => I.rbn.offsetHeight);
  await open(c);
  await setFieldValue(c, await c.$('#pribbon_rows'), '2');
  await press(c, 'prf_dlg_apply');
  if (main) await c.switchToWindow(main);
  await c.waitUntil(() => c.execute(() => I.rbn.querySelector('.rbn_column').children.length === 2), {
    timeout, timeoutMsg: 'the ribbon did not get two rows',
  });
  t.true(await c.execute(() => I.rbn.offsetHeight) < height);
});

test('Reset brings back the default', async (t) => {
  const c = t.context.app.client;
  const { main } = t.context;
  const before = await ribbon(c, main);
  await c.execute(() => { D.prf.ribbonItems('Mine\n  _  ⍳  _'); D.prf.ribbonRows(2); });
  t.deepEqual(await ribbon(c, main), ['Mine ⍳']);
  await open(c);
  t.deepEqual(await c.execute(() => [I.pribbon_ta.value, I.pribbon_rows.value]), ['Mine\n  _  ⍳  _', '2']);
  await press(c, 'pribbon_rst');
  await press(c, 'prf_dlg_apply');
  await becomes(c, main, before);
  t.true(before.length > 10);
  await c.waitUntil(() => c.execute(() => D.prf.ribbonRows() === 4), {
    timeout, timeoutMsg: 'the ribbon did not get its four rows back',
  });
});

// The message about a line at fault, and that line as the text box shows it: selected, in view and
// with the focus.
const fault = async (c, line) => {
  await c.waitUntil(() => c.execute(() => window.reported.length > 0), {
    timeout, timeoutMsg: 'nothing was reported',
  });
  return c.execute((n) => {
    const ta = I.pribbon_ta;
    const height = ta.scrollHeight / ta.value.split('\n').length;
    return {
      messages: window.reported,
      selection: ta.value.slice(ta.selectionStart, ta.selectionEnd),
      inView: ta.scrollTop <= (n - 1) * height && ta.scrollTop + ta.clientHeight >= n * height,
      focus: document.activeElement === ta,
    };
  }, line);
};

test('a line that does not follow the syntax is reported with its number, and shown', async (t) => {
  const c = t.context.app.client;
  await open(c);
  const lines = ['Mine', ...Array(199).fill('  _  ⍳  _')];
  lines[149] = '  _  ⍴';
  await describe(c, ...lines);
  await press(c, 'prf_dlg_apply');
  const { messages, ...shown } = await fault(c, 150);
  t.is(messages.length, 1);
  t.regex(messages[0], /^Line 150\b/);
  t.deepEqual(shown, { selection: '  _  ⍴', inView: true, focus: true });
});

test('nothing is saved while a line does not follow the syntax', async (t) => {
  const c = t.context.app.client;
  const { main } = t.context;
  const before = await ribbon(c, main);
  await open(c);
  const title = await c.execute(() => I.title_inp.value);
  await setFieldValue(c, await c.$('#title_inp'), `${title} changed`);
  await describe(c, 'Mine', '  _  ⍳  _', '  _  ⍴');
  await press(c, 'prf_dlg_apply');
  await fault(c, 3);
  t.is(await c.execute(() => D.prf.title()), title);
  t.deepEqual(await ribbon(c, main), before);
  if (main) await c.switchToWindow(await c.execute(() => D.prf_bw.win.label));
  await describe(c, 'Mine', '  _  ⍳  _', '  _  ⍴  _');
  await press(c, 'prf_dlg_apply');
  await becomes(c, main, ['Mine ⍳ ⍴']);
});

test('a number of rows that is not a whole number from 0 to 9 is reported, and not saved', async (t) => {
  const c = t.context.app.client;
  await open(c);
  for (const rows of ['-1', '2.5', '10', '']) {
    await c.execute(() => { window.reported = []; });
    await setFieldValue(c, await c.$('#pribbon_rows'), rows);
    await press(c, 'prf_dlg_apply');
    await c.waitUntil(() => c.execute(() => window.reported.length > 0), {
      timeout, timeoutMsg: `"${rows}" was not reported`,
    });
    const [[message], focus, saved] = await c.execute(() => [
      window.reported, document.activeElement.id, D.prf.ribbonRows(),
    ]);
    t.regex(message, /rows/);
    t.deepEqual([focus, saved], ['pribbon_rows', 4]);
  }
});

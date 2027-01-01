const test = require('ava');
const { tfw, openPreferences } = require('./_utils');
const { target, tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'Tauri commands');

tfw.init({ src: 'se', interpreter: true });

const BUNDLED = ['APL387 Unicode', 'APL385 Unicode'];

// The width of a text in a font, per em. ♡ has 0.6 in APL387 and 0.52 in APL385.
const width = (c, font, text) => c.execute(async (f, x) => {
  await document.fonts.load(`100px ${f}`, x);
  const g = document.createElement('canvas').getContext('2d');
  g.font = `100px ${f}`;
  return Math.round(g.measureText(x).width) / 100;
}, font, text);

async function openStyleTab(c) {
  await openPreferences(c, 'col');
  await c.waitUntil(
    async () => c.execute(() => !I.col_fnt_sel.hidden),
    { timeout: 20000, timeoutMsg: 'The APL font list did not appear' },
  );
}

tauriTest('the APL font list offers installed fonts and stores the names local() matches', async (t) => {
  const c = t.context.app.client;
  const fonts = await c.execute(() => window.__TAURI_INTERNALS__.invoke(
    'list_apl_fonts',
    { glyphs: [...D.lb.order].filter((ch) => ch.codePointAt(0) > 0x7f).join('') },
  ));
  t.true(Array.isArray(fonts));
  fonts.forEach((f) => t.truthy(f.family && f.fullName && f.postscript));
  await openStyleTab(c);
  const options = await c.execute(() => [...I.col_fnt_sel.options].map((o) => o.textContent));
  // An installed font that also comes with Ride is not listed a second time.
  const others = fonts.filter((f) => !BUNDLED.includes(f.fullName));
  t.deepEqual(options, [...BUNDLED.map((x) => `${x} (bundled)`), ...others.map((f) => f.family), 'Other…']);
  t.true(await c.execute(() => I.col_fnt_sel.selectedIndex === 0 && I.col_fnt.hidden));

  if (others.length) {
    const stored = await c.execute((i) => {
      I.col_fnt_sel.selectedIndex = i;
      I.col_fnt_sel.dispatchEvent(new Event('change', { bubbles: true }));
      return I.col_fnt.value;
    }, BUNDLED.length);
    t.is(stored, `${others[0].fullName},${others[0].postscript}`);
    // A family name saved by hand selects its font and is stored as above.
    t.deepEqual(await c.execute((family) => {
      I.col_fnt.value = family;
      I.col_fnt.dispatchEvent(new Event('change', { bubbles: true }));
      return [I.col_fnt_sel.selectedIndex, I.col_fnt.value];
    }, others[0].family), [BUNDLED.length, stored]);
  }

  const unknown = await c.execute(() => {
    I.col_fnt.value = 'No Such APL Font';
    I.col_fnt.dispatchEvent(new Event('change', { bubbles: true }));
    return { sel: I.col_fnt_sel.value, shown: !I.col_fnt.hidden, missing: I.col_fnt.classList.contains('missing') };
  });
  t.deepEqual(unknown, { sel: 'other', shown: true, missing: true });
  await c.waitUntil(
    async () => c.execute(() => D.prf.customAplFont() === 'No Such APL Font'),
    { timeout: 10000, timeoutMsg: 'The typed font name was not used' },
  );
});

// Dyalog refuses new HTTP connections once the session's WebSocket is open,
// and Firefox fetches fonts and images on new connections.
const zfTest = target === 'zf' ? test : test.skip;
zfTest('zero-footprint Ride fetches stylesheet fonts and images before connecting', async (t) => {
  const c = t.context.app.client;
  const faces = await c.execute(() => [...document.fonts].map((f) => [f.family, f.status]));
  t.true(faces.some(([family]) => family === 'codicon'));
  t.deepEqual(faces.filter(([, status]) => status !== 'loaded'), []);
  t.true(await c.execute(() => D.preloaded.some((img) => img.complete && img.naturalWidth > 0
    && new URL(img.src).pathname === '/style/img/dlg_warn.png')));
});

test('the APL font is APL387 unless another one is chosen', async (t) => {
  const c = t.context.app.client;
  t.is(await width(c, 'apl', '♡'), 0.6);
  await c.execute(() => { D.prf.customAplFont('No Such APL Font'); });
  t.is(await width(c, 'apl', '♡'), 0.6, 'a name that no font has');
});

test('APL385 can be chosen in a running session, also by its name alone', async (t) => {
  const c = t.context.app.client;
  for (const name of ['APL385 Unicode,APL385', 'apl385 unicode']) {
    await c.execute((x) => { D.prf.customAplFont(x); }, name);
    t.is(await width(c, 'apl', '♡'), 0.52, name);
    await c.execute(() => { D.prf.customAplFont(''); });
    t.is(await width(c, 'apl', '♡'), 0.6);
  }
});

zfTest('Preferences offers both bundled fonts in a browser', async (t) => {
  const c = t.context.app.client;
  const choose = async (i) => {
    await openStyleTab(c);
    const seen = await c.execute((x) => {
      const options = [...I.col_fnt_sel.options].map((o) => o.textContent);
      if (x !== undefined) {
        I.col_fnt_sel.selectedIndex = x;
        I.col_fnt_sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const field = !I.col_fnt.hidden;
      const chosen = I.col_fnt_sel.selectedIndex;
      return {
        options, field, chosen, stored: D.prf.customAplFont(),
      };
    }, i);
    await c.execute(() => { D.prfPane.close(); });
    return seen;
  };
  const options = [...BUNDLED.map((x) => `${x} (bundled)`), 'Other…'];
  t.deepEqual(await choose(), {
    options, field: false, chosen: 0, stored: '',
  });
  t.deepEqual(await choose(1), {
    options, field: false, chosen: 1, stored: 'APL385 Unicode,APL385',
  });
  t.deepEqual(await choose(), {
    options, field: false, chosen: 1, stored: 'APL385 Unicode,APL385',
  });
  t.deepEqual(await choose(0), {
    options, field: false, chosen: 0, stored: '',
  });
});

// The families a part of the page asks for.
const fontOf = (c, selector) => c.execute((x) => {
  const e = document.querySelector(x);
  return e && getComputedStyle(e).fontFamily;
}, selector);

test('tabs, panes with names and the integration warning have proportional APL text', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => {
    D.ide.exec(["⎕FX'f' '⎕DL 9' ⋄ f&⍬"], 0);
    D.prf.wse(1);
    D.prf.threads(1);
    D.prf.sistack(1);
    // The warning is in the page only while a program waits for an answer.
    $('<div id=toast-container><div class=agent-confirm><pre>').appendTo('body');
  });
  for (const x of ['.lm_title', '#wse', '#threads td', '#sistack td', '.agent-confirm pre']) {
    await c.waitUntil(() => fontOf(c, x), { timeout: 10000, timeoutMsg: `${x} is not in the page` });
    const font = await fontOf(c, x);
    const [narrow, wide, apl] = [await width(c, font, 'i'), await width(c, font, 'M'), await width(c, font, '⍋')];
    t.true(narrow < wide / 2, `${x}: i has ${narrow}, M has ${wide}`);
    t.is(apl, await width(c, 'apl335', '⍋'), x);
  }
});

test('the status fields are monospaced', async (t) => {
  const c = t.context.app.client;
  const font = await fontOf(c, '#sb_io');
  for (const x of ['1', 'O', '⎕']) t.is(await width(c, font, x), 0.6, x);
});

test('the input state has the font of the menus, which takes APL characters from APL335', async (t) => {
  const c = t.context.app.client;
  const font = await fontOf(c, '#sb_input_state');
  // The menus of the macOS desktop app are not in the page.
  if (!await c.execute(() => !!(window.__RIDE__ && D.mac))) t.is(font, await fontOf(c, '.menu'));
  t.is(await width(c, font, 'Ready'), await width(c, 'Roboto', 'Ready'));
  t.is(await width(c, font, '⍋'), await width(c, 'apl335', '⍋'));
});

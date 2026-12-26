const test = require('ava');
const { tfw, openPreferences } = require('./_utils');
const { target, tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'Tauri commands');

tfw.init({ src: 'se', interpreter: true });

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
  t.deepEqual(options, ['APL385 Unicode (bundled)', ...fonts.map((f) => f.family), 'Other…']);
  t.true(await c.execute(() => I.col_fnt_sel.value === '' && I.col_fnt.hidden));

  if (fonts.length) {
    const stored = await c.execute(() => {
      I.col_fnt_sel.value = '0';
      I.col_fnt_sel.dispatchEvent(new Event('change', { bubbles: true }));
      return I.col_fnt.value;
    });
    t.is(stored, `${fonts[0].fullName},${fonts[0].postscript}`);
    // A family name saved by hand selects its font and is stored as above.
    t.deepEqual(await c.execute((family) => {
      I.col_fnt.value = family;
      I.col_fnt.dispatchEvent(new Event('change', { bubbles: true }));
      return [I.col_fnt_sel.value, I.col_fnt.value];
    }, fonts[0].family), ['0', stored]);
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

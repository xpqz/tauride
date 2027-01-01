const test = require('ava');
const { tfw, openPreferences } = require('./_utils');
const { tauriOnly } = require('./_target');

const tauriTest = tauriOnly(test, 'native theme');

// A first run: no prefs.json.
tfw.init({ src: 'se', interpreter: true, prefs: null });

// The theme sheet enabled, the native theme source and the theme recorded
// for helper pages, as the main window sees them.
async function themeState(c) {
  return c.execute(() => ({
    dark: !document.getElementById('theme_dark').sheet.disabled,
    light: !document.getElementById('theme_light').sheet.disabled,
    theme: D.theme,
    source: D.el.nativeTheme.themeSource,
    winstate: D.el.getGlobal('winstate').theme,
    systemDark: D.el.nativeTheme.shouldUseDarkColors,
    osDark: D.el.nativeTheme.systemUsesDarkColors,
    follow: D.prf.colourSchemeFollowSystem(),
  }));
}

test('the page has the colours of a scheme as soon as it is chosen', async (t) => {
  const c = t.context.app.client;
  const seen = await c.execute(() => {
    D.prf.colourSchemeFollowSystem(0);
    return ['Dyalog Light', 'Dyalog Dark', 'Dyalog Light', 'Dyalog Dark'].map((name) => {
      D.prf.colourScheme(name);
      const { color, backgroundColor } = getComputedStyle(document.querySelector('.lm_header'));
      return { color, backgroundColor };
    });
  });
  const [light, dark] = seen;
  t.not(light.backgroundColor, dark.backgroundColor);
  t.false(seen.some((x) => x.backgroundColor === 'rgba(0, 0, 0, 0)'), 'a background is missing');
  t.deepEqual(seen, [light, dark, light, dark]);
});

tauriTest('a new profile follows the system theme with the light or dark scheme', async (t) => {
  const c = t.context.app.client;
  const s = await themeState(c);
  t.is(s.follow, 1);
  t.is(s.source, 'system');
  t.is(s.osDark, s.systemDark);
  t.is(s.theme, s.systemDark ? 'dark' : 'light');
  t.is(s.winstate, s.theme);
  t.true(s.dark !== s.light);
  t.is(s.dark, s.systemDark);
});

tauriTest('a chosen scheme sets the native theme until the system is followed again', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.colourSchemeFollowSystem(0); D.prf.colourScheme('Dracula'); });
  t.like(await themeState(c), {
    dark: true, light: false, theme: 'dark', source: 'dark', winstate: 'dark',
  });
  await c.execute(() => D.prf.colourScheme('Albrecht Dürer'));
  t.like(await themeState(c), {
    dark: false, light: true, theme: 'light', source: 'light', winstate: 'light',
  });
  await c.execute(() => D.prf.colourSchemeFollowSystem(1));
  const s = await themeState(c);
  t.is(s.source, 'system');
  t.is(s.theme, s.systemDark ? 'dark' : 'light');
});

tauriTest('ticking follow-system in Preferences takes effect at once, and Revert restores the chosen theme', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.colourSchemeFollowSystem(0); D.prf.colourScheme('Dracula'); });
  t.like(await themeState(c), { theme: 'dark', source: 'dark' });
  await openPreferences(c, 'col');
  await c.execute(() => I.col_follow.click());
  const s = await themeState(c);
  t.like(s, { source: 'system', follow: 1, theme: s.systemDark ? 'dark' : 'light' });
  await c.execute(() => I.col_rvt.click());
  t.like(await themeState(c), {
    theme: 'dark', source: 'dark', winstate: 'dark', follow: 0,
  });
});

tauriTest('the Style tab offers light and dark schemes for following the system', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'col');
  const lists = await c.execute(() => {
    const names = (sel) => [...sel.options].map((o) => o.textContent);
    return {
      follow: I.col_follow.checked,
      light: names(I.col_lscm),
      dark: names(I.col_dscm),
    };
  });
  t.true(lists.follow);
  t.deepEqual(lists.light, ['Dyalog Light', 'Default', 'Albrecht Dürer']);
  t.deepEqual(lists.dark, ['Dyalog Dark', 'Francisco Goya', 'Dracula', 'New Moon', 'Nord']);

  await c.execute(() => {
    I.col_dscm.value = [...I.col_dscm.options].find((o) => o.textContent === 'Nord').value;
    I.col_dscm.dispatchEvent(new Event('change', { bubbles: true }));
  });
  t.is(await c.execute(() => I.col_scm.value), 'Nord');
  t.is(await c.execute(() => D.prf.colourSchemeDark()), 'Nord');
  // Not following, the scheme shown is the one in use.
  await c.execute(() => I.col_follow.click());
  t.true(await c.execute(() => I.col_lscm.disabled && I.col_dscm.disabled));
  t.deepEqual(await c.execute(() => [D.prf.colourSchemeFollowSystem(), D.prf.colourScheme()]), [0, 'Nord']);
});

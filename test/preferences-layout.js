const test = require('ava');
const { tfw } = require('./_utils');
const { target } = require('./_target');

tfw.init({ src: 'se', interpreter: true });

// Opens Preferences, which has its own window on the desktop, with the given
// room, and returns a function that resizes that room.
async function openPreferences(c, width, height) {
  const resize = (w, h) => (c.zf ? c.page.setViewportSize({ width: w, height: h })
    : c.setWindowRect(null, null, w, h));
  if (c.zf) await resize(width, height);
  await c.execute(() => { D.commands.PRF(); });
  if (!c.zf) {
    await c.waitUntil(
      async () => c.execute(() => !!(D.prf_bw && D.prf_bw.socket)),
      { timeout: 10000, timeoutMsg: 'Preferences window did not connect' },
    );
    await c.switchToWindow(await c.execute(() => D.prf_bw.win.label));
  }
  await c.waitUntil(
    async () => c.execute(() => !I.prf_dlg.hidden),
    { timeout: 10000, timeoutMsg: 'Preferences did not open' },
  );
  if (!c.zf) {
    await resize(width, height);
    await c.waitUntil(
      async () => c.execute((h) => window.innerHeight <= h, height),
      { timeout: 5000, timeoutMsg: 'Preferences window did not resize' },
    );
  }
}

// Selects a tab and returns the edges of the dialog's parts and of the named elements.
const measure = (c, tab, ids) => c.execute((name, names) => {
  document.querySelector(`#prf_nav a[href="#${name}"]`)
    .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  const box = (e) => {
    const {
      left, top, right, bottom,
    } = e.getBoundingClientRect();
    return {
      left, top, right, bottom,
    };
  };
  const r = {
    window: window.innerHeight,
    nav: box(I.prf_nav),
    tab: box(document.getElementById(name)),
    // The right edge of the content, short of a scrollbar that takes room.
    inner: box(document.getElementById(name)).left + document.getElementById(name).clientWidth,
    buttons: box(I.prf_dlg.querySelector('.dlg_btns')),
  };
  names.forEach((id) => { r[id] = box(document.getElementById(id)); });
  return r;
}, tab, ids);

const TABS = {
  code: ['code_mb'],
  lyt: ['lyt_rst'],
  shc: ['shc_rst_all', 'shc_sc', 'shc_defined', 'shc_defined_lb', 'shc_tbl_wr'],
  col: ['col_fnt_rst', 'col_scm', 'col_me'],
  title: ['title_rst'],
  pmenu: ['pmenu_rst', 'pmenu_ta_wr'],
  pribbon: ['pribbon_rst', 'pribbon_rows', 'pribbon_ta_wr'],
  wins: ['wins_dce'],
};
const RESETS = {
  lyt: 'lyt_rst',
  shc: 'shc_rst_all',
  col: 'col_fnt_rst',
  title: 'title_rst',
  pmenu: 'pmenu_rst',
  pribbon: 'pribbon_rst',
};
const middle = (b) => (b.top + b.bottom) / 2;

// The Preferences window of the desktop app is at least 600 high (src/init.js).
[640, target === 'zf' ? 480 : 600].forEach((height) => {
  test(`Preferences content fits between the tabs and the buttons, ${height} high (#335)`, async (t) => {
    const c = t.context.app.client;
    await openPreferences(c, 1000, height);
    const m = {};
    for (const tab of Object.keys(TABS)) m[tab] = await measure(c, tab, TABS[tab]);
    Object.entries(m).forEach(([tab, r]) => {
      t.true(r.nav.top >= 0, `${tab}: the tabs are in the window`);
      t.true(r.buttons.bottom <= r.window + 1, `${tab}: the buttons are in the window`);
      t.true(r.tab.top >= r.nav.bottom - 1, `${tab}: starts below the tabs`);
      t.true(r.tab.bottom <= r.buttons.top + 1, `${tab}: ends above the buttons`);
      t.true(r[TABS[tab][0]].top >= r.nav.bottom + 5, `${tab}: has room above its first control`);
    });
    t.true(m.col.col_me.top >= m.col.col_scm.bottom, 'the preview is below the colour scheme');
    t.true(m.col.col_me.bottom - m.col.col_me.top > 100, 'the preview keeps a usable height');
    ['shc_defined', 'shc_defined_lb', 'shc_rst_all'].forEach((id) => {
      t.true(Math.abs(middle(m.shc[id]) - middle(m.shc.shc_sc)) <= 1.5, `${id} is centred on the search field`);
    });
    const at = (tab) => {
      const b = m[tab][RESETS[tab]];
      return [b.top, m[tab].inner - b.right].map(Math.round);
    };
    Object.keys(RESETS).forEach((tab) => {
      t.deepEqual(at(tab), at('lyt'), `Reset is in the same place on ${tab}`);
    });
  });
});

test('the colour settings sit beside the preview while a scheme is edited (#335)', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 1000, 640);
  await measure(c, 'col', []);
  await c.execute(() => { document.getElementById('col_cln').click(); });
  const r = await measure(c, 'col', ['col_top', 'col_me', 'col_settings']);
  t.true(r.col_settings.right - r.col_settings.left > 200, 'the settings are shown');
  t.true(r.col_settings.left >= r.col_me.right, 'the settings do not cover the preview');
  t.true(r.col_settings.top >= r.col_top.bottom - 1, 'the settings are below the controls');
  t.true(r.col_settings.bottom <= r.buttons.top, 'the settings end above the buttons');
});

test('an empty shortcut search says so right under the search field (#335)', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 1000, 640);
  await measure(c, 'shc', []);
  await c.execute(() => {
    const e = document.getElementById('shc_sc');
    e.value = 'zzzz';
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true }));
  });
  await c.waitUntil(
    async () => c.execute(() => !document.getElementById('shc_no_res').hidden),
    { timeout: 5000, timeoutMsg: 'The empty search was not reported' },
  );
  const r = await measure(c, 'shc', ['shc_ctrls', 'shc_no_res']);
  t.true(Math.abs(r.shc_no_res.top - r.shc_ctrls.bottom) <= 1);
});

const test = require('ava');
const { Key } = require('webdriverio');
const {
  tfw, keys, openPreferences, setPageSize,
} = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

// Gives Preferences the whole layout of a window with the given size.
async function maximise(c, width, height) {
  await setPageSize(c, width, height);
  await openPreferences(c);
  await c.execute(() => {
    D.ide.gl.root.getComponentsByName('prf')[0].container.parent.parent.toggleMaximise();
  });
  await c.waitUntil(
    () => c.execute((w) => document.getElementById('prf').clientWidth > w - 100, width),
    { timeout: 5000, timeoutMsg: 'Preferences was not maximised' },
  );
}

// Selects a tab and returns the edges of the pane, its tabs, the page and the named elements.
async function measure(c, tab, ids) {
  await openPreferences(c, tab);
  return c.execute((name, names) => {
    const box = (e) => {
      const {
        left, top, right, bottom,
      } = e.getBoundingClientRect();
      return {
        left, top, right, bottom,
      };
    };
    const r = {
      pane: box(document.getElementById('prf')),
      tabs: box(document.querySelector('#prf .lm_header')),
      tab: box(document.getElementById(name)),
    };
    names.forEach((id) => { r[id] = box(document.getElementById(id)); });
    return r;
  }, tab, ids);
}

// The controls of each tab that the test looks at. The first one is the topmost.
const TABS = {
  code: ['code_rst'],
  lyt: ['lyt_rst'],
  shc: ['shc_rst', 'shc_sc', 'shc_defined', 'shc_defined_lb', 'shc_tbl_wr'],
  col: ['col_rst', 'col_scm', 'col_me'],
  title: ['title_rst'],
  pmenu: ['pmenu_rst', 'pmenu_ta_wr'],
  pribbon: ['pribbon_rst', 'pribbon_rows', 'pribbon_ta_wr'],
  wins: ['wins_rst'],
};
const middle = (b) => (b.top + b.bottom) / 2;
// WebKit can put a tab's controls at half a pixel.
const sameBox = (t, actual, expected, message) => {
  Object.keys(expected).forEach((k) => t.true(Math.abs(actual[k] - expected[k]) < 1, `${message}: ${k} is ${actual[k]}, not ${expected[k]}`));
};

[640, 480].forEach((height) => {
  test(`each tab of Preferences fits the pane, with its buttons at the top right, ${height} high`, async (t) => {
    const c = t.context.app.client;
    await maximise(c, 1000, height);
    const m = {};
    for (const tab of Object.keys(TABS)) m[tab] = await measure(c, tab, [...TABS[tab], `${tab}_rvt`]);
    Object.entries(m).forEach(([tab, r]) => {
      t.true(r.tabs.top >= r.pane.top, `${tab}: the tabs are in the pane`);
      t.true(r.tab.top >= r.tabs.bottom - 1, `${tab}: starts below the tabs`);
      t.true(r.tab.bottom <= r.pane.bottom + 1, `${tab}: ends in the pane`);
      t.true(r[TABS[tab][0]].top >= r.tabs.bottom + 5, `${tab}: has room above its first control`);
      const [revert, reset] = [r[`${tab}_rvt`], r[`${tab}_rst`]];
      t.is(revert.top, reset.top);
      t.true(revert.right < reset.left && reset.left - revert.right < 10, `${tab}: Revert is just left of Reset`);
      sameBox(t, reset, m.code.code_rst, `Reset is in the same place on ${tab}`);
    });
    t.true(m.col.col_me.top >= m.col.col_scm.bottom, 'the preview is below the colour scheme');
    t.true(m.col.col_me.bottom - m.col.col_me.top > 100, 'the preview keeps a usable height');
    ['shc_defined', 'shc_defined_lb', 'shc_rst'].forEach((id) => {
      t.true(Math.abs(middle(m.shc[id]) - middle(m.shc.shc_sc)) <= 1.5, `${id} is centred on the search field`);
    });
  });
});

// Changes the width of the window around the maximised pane.
const setWidth = async (c, width) => {
  await setPageSize(c, width, 640);
  await c.waitUntil(() => c.execute(() => Math.abs(document.querySelector('#prf .lm_root').offsetWidth
    - window.innerWidth) <= 10), {
    timeout: 5000, timeoutMsg: `Preferences did not become ${width} px wide`,
  });
};
// The boxes of the contents of some elements, without the empty space of a block. Those that are
// hidden have none.
const contents = (c, tab, ...selectors) => c.execute((name, list) => {
  const box = (e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const {
      left, top, right, bottom,
    } = (/^(INPUT|SELECT|BUTTON)$/.test(e.nodeName) ? e : range).getBoundingClientRect();
    return {
      left, top, right, bottom,
    };
  };
  const page = document.getElementById(name);
  return list.map((x) => [...page.querySelectorAll(x)].filter((e) => e.offsetWidth).map(box));
}, tab, selectors);

// What is at the top of a tab, besides its buttons.
const CONTROLS = {
  lyt: '#lyt_pfx,#lyt_lc_lbl,#lyt_lc',
  shc: '#shc_sc,#shc_defined,#shc_defined_lb',
  col: 'label[for=col_fnt_sel],#col_fnt,#col_fnt_sel',
  title: 'label[for=title_inp],#title_inp',
  pmenu: 'label[for=pmenu_ta]',
  pribbon: 'label[for=pribbon_ta],#pribbon_rows_lb,#pribbon_rows',
};

test('controls at the top of a tab are beside its buttons, or below for lack of room', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  for (const [width, beside] of [[1000, true], [250, false]]) {
    await setWidth(c, width);
    await openPreferences(c, 'code');
    const [[top]] = await contents(c, 'code', '#code_rst');
    for (const [tab, selector] of Object.entries(CONTROLS)) {
      await openPreferences(c, tab);
      const [controls, buttons] = await contents(c, tab, selector, 'button[id$=_rvt],button[id$=_rst]');
      const where = `${tab}, ${width} px wide`;
      sameBox(t, buttons[1], top, `Reset stays in its place on ${where}`);
      t.true(controls.length > 0);
      controls.forEach((x) => {
        if (beside) t.true(Math.abs(middle(x) - middle(top)) <= 2, `beside the buttons on ${where}`);
        else t.true(x.top >= top.bottom, `below the buttons on ${where}`);
      });
    }
  }
});

// The name of each tab that is in view: the space on both sides of it, and its font.
const tabNames = (c) => c.execute(() => [...document.querySelectorAll('#prf .lm_tabs .lm_tab')]
  .filter((e) => e.offsetWidth).map((e) => {
    const title = e.querySelector('.lm_title');
    const range = document.createRange();
    range.selectNodeContents(title);
    const [tab, name] = [e, range].map((x) => x.getBoundingClientRect());
    return {
      name: title.textContent,
      left: name.left - tab.left,
      right: tab.right - name.right,
      font: getComputedStyle(title).fontFamily.split(',')[0],
    };
  }));

test('the names of the tabs have as much space on the right as on the left', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  const names = await tabNames(c);
  t.is(names.length, 8);
  names.forEach((x) => t.true(Math.abs(x.left - x.right) <= 2, JSON.stringify(x)));
});

test('the names of the tabs are in the font of the rest of Preferences', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  const font = await c.execute(() => getComputedStyle(document.querySelector('#code label')).fontFamily.split(',')[0]);
  t.deepEqual((await tabNames(c)).map((x) => x.font), Array(8).fill(font));
});

test('the buttons stay in place while a tab is scrolled, which is only downwards', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  for (const width of [1000, 440, 300]) {
    await setPageSize(c, width, 320);
    for (const tab of Object.keys(TABS)) {
      await openPreferences(c, tab);
      const m = await c.execute((name) => {
        const page = document.getElementById(name);
        const top = () => page.querySelector('.prf_btns').getBoundingClientRect().top;
        const before = top();
        const body = page.querySelector('.prf_body');
        [page, ...page.querySelectorAll('.prf_body')].forEach((e) => { e.scrollTop = 1e6; });
        return { moved: top() - before, wider: body ? body.scrollWidth - body.clientWidth : 0 };
      }, tab);
      t.is(m.moved, 0, `${tab}, ${width} px wide`);
      // A keyboard does not shrink.
      if (tab !== 'lyt') t.is(m.wider, 0, `${tab}, ${width} px wide`);
    }
  }
});

test('the APL font and the title fill the room up to the buttons, down to 16 characters', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  const seen = { col: new Set(), title: new Set() };
  for (const width of [1000, 600, 440, 400, 360, 320, 280]) {
    await setWidth(c, width);
    for (const [tab, selector] of [['col', '#col_fnt,#col_fnt_sel'], ['title', '#title_inp']]) {
      await openPreferences(c, tab);
      const [[field], [revert, reset]] = await contents(c, tab, selector, 'button[id$=_rvt],button[id$=_rst]');
      const least = await c.execute((name, list) => {
        const fields = [...document.getElementById(name).querySelectorAll(list)];
        const e = fields.find((x) => x.offsetWidth);
        const s = document.createElement('span');
        s.style.font = getComputedStyle(e).font;
        s.textContent = '0'.repeat(16);
        document.body.append(s);
        const { width: w } = s.getBoundingClientRect();
        s.remove();
        return w;
      }, tab, selector);
      const where = `${tab}, ${width} px wide: ${JSON.stringify([field, revert, least])}`;
      const beside = field.top < reset.bottom;
      seen[tab].add(beside);
      const gap = (beside ? revert.left : reset.right) - field.right;
      t.true(gap >= -1 && gap <= 12, `fills its line on ${where}`);
      if (beside) t.true(field.right - field.left >= least, `not too narrow on ${where}`);
    }
  }
  t.deepEqual(Object.values(seen).map((x) => x.size), [2, 2], 'both are beside the buttons, and below them');
});

test('the light and dark schemes go below Follow system appearance together, indented', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  const seen = [];
  for (const width of [1000, 700, 600, 500, 440]) {
    await setWidth(c, width);
    await openPreferences(c, 'col');
    const [[follow], [light], [dark]] = await contents(c, 'col', '#col_follow', '#col_lscm', '#col_dscm');
    const where = `${width} px wide: ${JSON.stringify([follow, light, dark])}`;
    const below = light.top >= follow.bottom;
    seen.push(below);
    t.is(light.top, dark.top, `side by side, ${where}`);
    t.is(dark.top >= follow.bottom, below, `together, ${where}`);
    const [[label]] = await contents(c, 'col', 'label:has(#col_lscm)');
    if (below) t.true(label.left - follow.left >= 20, `indented, ${where}`);
  }
  t.deepEqual([seen[0], seen.at(-1)], [false, true]);
});

test('the list of texts for the title is as wide as its cells need, and wraps for lack of room', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  await openPreferences(c, 'title');
  const measureTable = () => c.execute(() => {
    const e = document.getElementById('title_subs');
    const width = e.offsetWidth;
    const height = e.offsetHeight;
    e.style.whiteSpace = 'nowrap';
    const whole = [e.offsetWidth, e.offsetHeight];
    e.style.whiteSpace = '';
    return {
      width, height, whole, room: e.parentElement.clientWidth - 20,
    };
  });
  for (const width of [1000, 420]) {
    await setWidth(c, width);
    const m = await measureTable();
    t.deepEqual([m.width, m.height], m.whole, `${width} px wide`);
    t.true(m.width < m.room, `${width} px wide`);
  }
  await setWidth(c, 250);
  const m = await measureTable();
  t.true(m.width <= m.room && m.height > m.whole[1], JSON.stringify(m));
});

test('the fields for the place of a floating window have labels on one line, and do not overlap', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  for (const width of [1000, 440, 320]) {
    await setWidth(c, width);
    await openPreferences(c, 'wins');
    const [cells] = await contents(c, 'wins', '#wins_pos label,#wins_pos input');
    t.is(cells.length, 12);
    cells.forEach((x, i) => {
      const where = `cell ${i}, ${width} px wide`;
      if (i % 4) t.true(x.left >= cells[i - 1].right, `right of the one before it, ${where}`);
      if (i >= 4) t.true(Math.abs(x.left - cells[i - 4].left) <= 1, `below the one above it, ${where}`);
      t.true(x.bottom - x.top < 40, `on one line, ${where}`);
    });
  }
});

test('General starts with the settings of the Session', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  const headings = await c.execute(() => [...document.querySelectorAll('#code h2')]
    .filter((e) => e.offsetWidth).map((e) => e.textContent));
  t.deepEqual(headings.slice(0, 2), ['Session', 'Contextual help']);
  t.is(await c.execute(() => document.activeElement.id), 'code_ast', 'the first setting has the focus');
});

test('the part of a tab that scrolls is below its buttons, with its scroll bar', async (t) => {
  const c = t.context.app.client;
  for (const width of [1000, 440]) {
    if (width === 1000) await maximise(c, width, 640); else await setWidth(c, width);
    for (const tab of Object.keys(TABS)) {
      await openPreferences(c, tab);
      const tops = await c.execute((name) => {
        const page = document.getElementById(name);
        const { bottom } = page.querySelector('.prf_btns').getBoundingClientRect();
        return [...page.querySelectorAll('.prf_body')].map((e) => e.getBoundingClientRect().top - bottom);
      }, tab);
      tops.forEach((x) => t.true(x >= 0, `${tab}, ${width} px wide: ${x}`));
    }
  }
});

const editScheme = async (c) => {
  await openPreferences(c, 'col');
  await c.execute(() => { document.getElementById('col_cln').click(); });
  return measure(c, 'col', ['col_top', 'col_me', 'col_settings']);
};

test('the colour settings sit beside the preview while a scheme is edited (#335)', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  const r = await editScheme(c);
  t.true(r.col_settings.right - r.col_settings.left > 200, 'the settings are shown');
  t.true(r.col_settings.left >= r.col_me.right, 'the settings do not cover the preview');
  t.true(r.col_settings.top >= r.col_top.bottom - 1, 'the settings are below the controls');
  t.true(r.col_settings.bottom <= r.pane.bottom, 'the settings end in the pane');
});

test('the colour settings are below the preview where there is no room beside it', async (t) => {
  const c = t.context.app.client;
  await setPageSize(c, 1000, 640);
  const r = await editScheme(c);
  t.true(r.col_settings.top >= r.col_me.bottom - 1, 'the settings are below the preview');
  t.true(r.col_settings.right <= r.pane.right, 'the settings are as wide as the pane at most');
  t.true(r.col_me.bottom - r.col_me.top > 100, 'the preview keeps a usable height');
});

test('an empty shortcut search says so right under the search field (#335)', async (t) => {
  const c = t.context.app.client;
  await maximise(c, 1000, 640);
  await openPreferences(c, 'shc');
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

test('a check box shows that Tab gave it the focus', async (t) => {
  const c = t.context.app.client;
  await openPreferences(c, 'code');
  await c.execute(() => { I.code_mb.focus(); });
  await keys(c, Key.Tab);
  const next = await c.execute(() => {
    const box = document.activeElement;
    const { outlineStyle, outlineWidth } = getComputedStyle(box);
    // An outline of 2px is drawn as a whole number of device pixels, rounded down.
    const drawn = Math.round(parseFloat(outlineWidth) * devicePixelRatio);
    return {
      type: box.type,
      moved: box !== I.code_mb,
      outline: outlineStyle,
      width: drawn === Math.floor(2 * devicePixelRatio) ? '2px' : outlineWidth,
    };
  });
  t.deepEqual(next, {
    type: 'checkbox', moved: true, outline: 'solid', width: '2px',
  });
});

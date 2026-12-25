// Where 3500⌶ pages are shown: one or several windows, a pane beside the Session or a box in
// the Session's log. The interpreter sends the pages; a script in a page posts
// what it finds to the session page, as neither can read the other.
const fs = require('node:fs');
const http = require('node:http');
const test = require('ava');
const {
  tfw, keys, moveTo, clickAt, click,
} = require('./_utils');
const { target, tauriOnly } = require('./_target');

tfw.init({ src: 'se', interpreter: true });

// On macOS the app gives the keyboard back to the last used window half a second after the
// session page has started (src/ide.js). A timer as long that is set later fires later.
test.beforeEach(async (t) => {
  await t.context.app.client.execute(async () => {
    if (!D.mac) return;
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    if (D.wm) await D.wm.main().isFocused(); // the app asks this before it moves the focus
  });
});

const FRAME = { pane: '.html_pane iframe', session: '.html_box iframe' };
const PLACES = Object.keys(FRAME);
const delay = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
// A string in one line of APL.
const quote = (s) => `'${s.replace(/\s*\n\s*/g, ' ').replace(/'/g, "''")}'`;
const block = (height) => `<div style="height:${height}">x</div>`;
const post = (expression) => `<script>parent.postMessage({probe:${expression}},'*')</script>`;

const wait = (c, predicate, timeoutMsg, ...args) => c.waitUntil(
  () => c.execute(predicate, ...args),
  { timeout: 10000, timeoutMsg },
);
const isReady = () => D.ide.promptReceived && D.ide.promptType === 1
  && !D.ide.inputOperation && !D.ide.pending.length && D.ide.quiescent();
const ready = (c, timeout = 10000) => c.waitUntil(
  () => c.execute(isReady),
  { timeout, timeoutMsg: 'The Session is not ready' },
);

// For a line that shows about 50 pages, each of which takes a while on a busy machine. A test that
// uses it needs more than the 60 s that AVA waits for a result.
const MANY = 90000;
const MANY_TEST = 2 * MANY;

async function run(c, line, timeout) {
  await ready(c);
  await c.execute((text) => { D.ide.exec([text], 0); }, line);
  await ready(c, timeout);
}

// An APL expression that shows html without printing a result.
const page = (html, title) => `{}${title === undefined ? '' : quote(title)}(3500⌶)${quote(html)}`;
const show = (c, html, title) => run(c, page(html, title));
const choose = (c, place) => c.execute((x) => { D.prf.htmlOutput(x); }, place);
const count = (c, selector) => c.execute((s) => document.querySelectorAll(s).length, selector);

const collect = (c) => c.execute(() => {
  window.probes = [];
  window.addEventListener('message', (e) => {
    if (e.data && e.data.probe !== undefined) window.probes.push(e.data.probe);
  });
});
const probes = (c) => c.execute(() => window.probes);
async function probed(c, n = 1) {
  await wait(c, (x) => window.probes.length >= x, 'The page did not report', n);
  return probes(c);
}

// Checks that the line at the prompt becomes text, which a key taken by a page
// would prevent.
async function typed(t, c, text) {
  const line = () => c.execute(() => D.ide.wins[0].me.getModel().getLinesContent().at(-1).trim());
  await c.waitUntil(async () => await line() === text, { timeout: 3000 }).catch(() => {});
  t.is(await line(), text);
}

// Chrome sends the mouse to a frame only some time after the frame has become live, and to the
// Session some time after it has become inactive. Moves the pointer about at a point until a
// move gets where it should.
const moveUntil = (c, { x, y }, arrived, timeoutMsg) => {
  let n = 0;
  return c.waitUntil(async () => {
    n += 1;
    await moveTo(c, { x: x + (n % 2), y });
    return arrived();
  }, { timeout: 10000, interval: 50, timeoutMsg });
};
// Script for a page that tells when the mouse gets to it.
const TELL_MOUSE = "addEventListener('mousemove', () => parent.postMessage({ probe: 'mouse' }, '*'), { once: true });";
const mouseInPage = (c, at) => moveUntil(
  c,
  at,
  async () => (await probes(c)).includes('mouse'),
  'The page does not get the mouse',
);

const rect = (c, selector) => c.execute((s) => {
  const e = s === 'session' ? D.ide.wins[0].dom : document.querySelector(s);
  const {
    left, right, top, bottom, width, height,
  } = e.getBoundingClientRect();
  return {
    left, right, top, bottom, width, height,
  };
}, selector);

const tab = (c, title) => c.execute((text) => {
  const found = [...document.querySelectorAll('.lm_tab')]
    .find((e) => e.querySelector('.lm_title').textContent === text);
  const close = found && found.querySelector('.lm_close_tab').getBoundingClientRect();
  return found && { x: close.x + close.width / 2, y: close.y + close.height / 2 };
}, title);

// The Session's visible lines and boxes from the top down.
const column = (c) => c.execute(() => {
  const { dom } = D.ide.wins[0];
  const place = (e, item) => {
    const { top, bottom, height } = e.getBoundingClientRect();
    return {
      item, top, bottom, height,
    };
  };
  return [
    ...[...dom.querySelectorAll('.view-line')].map((e) => place(e, e.textContent.replace(/\u00a0/g, ' ').trim())),
    ...[...dom.querySelectorAll('.html_box')].map((e) => place(e, 'BOX')),
  ].sort((x, y) => x.top - y.top);
});
// Those from the last line with this text on, which none may overlap.
async function columnFrom(t, c, text) {
  const all = await column(c);
  const from = all.slice(all.map((x) => x.item).lastIndexOf(text));
  from.slice(1).forEach((x, i) => {
    t.true(x.top >= from[i].bottom - 1, `${x.item} at ${x.top} overlaps ${from[i].item}, which ends at ${from[i].bottom}`);
  });
  return from;
}
const items = async (t, c, text) => (await columnFrom(t, c, text)).map((x) => x.item);

// Waits until the boxes in view have the height of their pages.
const measured = (c) => wait(c, () => {
  const boxes = [...document.querySelectorAll('.html_box')];
  const shown = boxes.filter((e) => e.checkVisibility({ visibilityProperty: true }));
  return boxes.length && shown.every((e) => e.clientHeight > 0);
}, 'The boxes have no height');

async function boxHeight(c, from, to) {
  await wait(c, (least, most) => {
    const e = document.querySelector('.html_box');
    const h = e ? e.getBoundingClientRect().height : 0;
    return h >= least && h <= most;
  }, `The box did not become between ${from} and ${to} high`, from, to);
}

test('a page opens in a window of its own by default and for a value that names no place', async (t) => {
  const c = t.context.app.client;
  await show(c, 'one');
  await wait(c, () => !!D.ide.w3500, 'No window opened');
  await c.execute(() => { D.ide.w3500.close(); delete D.ide.w3500; });
  await choose(c, 'elsewhere');
  await show(c, 'two');
  await wait(c, () => !!D.ide.w3500, 'No window opened');
  t.is(await count(c, `${FRAME.pane}, ${FRAME.session}`), 0);
});

// The windows that show pages. The desktop driver cannot look into a window with
// an outside page, so there each page keeps telling a server that it is shown.
async function outputWindows(t, c) {
  const others = () => c.page.context().pages().filter((x) => x !== c.page);
  if (target === 'zf') {
    return {
      html: (text) => `<p>${text}</p>`,
      texts: async () => (await Promise.all(others().map((x) => x.innerText('body')))).sort(),
      titles: async () => (await Promise.all(others().map((x) => x.title()))).sort(),
    };
  }
  let seen = [];
  const server = http.createServer((req, res) => {
    seen.push(new URL(req.url, 'http://localhost').searchParams.get('text'));
    res.end();
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.teardown(() => { server.closeAllConnections(); server.close(); });
  return {
    html: (text) => `<script>setInterval(() => {
      new Image().src = 'http://127.0.0.1:${server.address().port}/?text=${text}&t=' + Date.now();
    }, 100)</script>`,
    texts: async () => { seen = []; await delay(1500); return [...new Set(seen)].sort(); },
    titles: () => c.execute(async () => {
      const all = await window.__TAURI__.webviewWindow.getAllWebviewWindows();
      return (await Promise.all(all.filter((w) => w.label.startsWith('x')).map((w) => w.title()))).sort();
    }),
  };
}

const showsInWindows = async (t, c, windows, expected) => {
  let texts;
  await c.waitUntil(async () => {
    texts = await windows.texts();
    return JSON.stringify(texts) === JSON.stringify(expected);
  }, { timeout: 10000 }).catch(() => {});
  t.deepEqual(texts, expected);
};

// An APL expression for a page that shows p and the argument of the dfn it is in.
const numbered = (windows) => quote(windows.html('p#')).replace('#', "',(⍕⍵),'");

test('Single Window shows each page in the same window', async (t) => {
  const c = t.context.app.client;
  const windows = await outputWindows(t, c);
  await show(c, windows.html('first'), 'First');
  await showsInWindows(t, c, windows, ['first']);
  await show(c, windows.html('second'), 'Second');
  await showsInWindows(t, c, windows, ['second']);
  t.deepEqual(await windows.titles(), ['Second']);
});

test('Single Window shows the last of the pages that come while it is opening', async (t) => {
  const c = t.context.app.client;
  const windows = await outputWindows(t, c);
  await run(c, `{}{(⍕⍵)(3500⌶)${numbered(windows)}}¨⍳2`);
  await showsInWindows(t, c, windows, ['p2']);
  t.deepEqual(await windows.titles(), ['2']);
});

test('Multiple Windows opens a window for each page, and the earlier ones keep theirs', async (t) => {
  const c = t.context.app.client;
  const windows = await outputWindows(t, c);
  await choose(c, 'windows');
  await run(c, `{}{(⍕⍵)(3500⌶)${numbered(windows)}}¨⍳3`);
  await showsInWindows(t, c, windows, ['p1', 'p2', 'p3']);
  t.deepEqual(await windows.titles(), ['1', '2', '3']);
  t.is(await count(c, `${FRAME.pane}, ${FRAME.session}`), 0);
});

test('a page for the single window does not replace one of the several', async (t) => {
  const c = t.context.app.client;
  const windows = await outputWindows(t, c);
  await show(c, windows.html('a'));
  await showsInWindows(t, c, windows, ['a']);
  await choose(c, 'windows');
  await show(c, windows.html('b'));
  await choose(c, 'window');
  await show(c, windows.html('c'));
  await showsInWindows(t, c, windows, ['b', 'c']);
});

const tauriTest = tauriOnly(test, 'native windows');
const pageFiles = (dir) => fs.readdirSync(dir).filter((x) => /^ib3500-/.test(x)).length;

tauriTest('the file of one of several windows goes when the window or the session closes', async (t) => {
  const c = t.context.app.client;
  const dir = await c.execute(() => D.el.app.getPath('userData'));
  const files = (n) => c.waitUntil(() => pageFiles(dir) === n, { timeout: 10000 })
    .catch(() => {}).then(() => t.is(pageFiles(dir), n));
  await choose(c, 'windows');
  await run(c, "{}{(⍕⍵)(3500⌶)'page'}¨⍳3");
  await files(3);
  await c.execute(async () => {
    const all = await window.__TAURI__.webviewWindow.getAllWebviewWindows();
    await all.find((w) => w.label.startsWith('x')).destroy();
  });
  await files(2);
  await c.execute(() => { D.prf.sqp(0); setTimeout(() => window.close(), 100); });
  await files(0);
});

const zfTest = target === 'zf' ? test : test.skip;
zfTest('Multiple Windows keeps the latest 50 windows, not counting those the user closed', async (t) => {
  t.timeout(MANY_TEST);
  const c = t.context.app.client;
  const windows = await outputWindows(t, c);
  const from = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => `p${first + i}`).sort();
  await choose(c, 'windows');
  await run(c, `{}{(⍕⍵)(3500⌶)${numbered(windows)}}¨⍳52`, MANY);
  await showsInWindows(t, c, windows, from(3, 52));
  await c.page.context().pages().at(-1).close();
  await show(c, windows.html('new'));
  await showsInWindows(t, c, windows, ['new', ...from(3, 51)]);
});

// A website has nothing that could answer a request to close its window.
['window', 'windows'].forEach((place) => {
  tauriTest(`a window whose page has gone to a website closes (${place})`, async (t) => {
    const c = t.context.app.client;
    let visits = 0;
    const server = http.createServer((req, res) => {
      visits += req.url === '/' ? 1 : 0;
      res.setHeader('Content-Type', 'text/html');
      res.end('<title>Site</title>site');
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    t.teardown(() => { server.closeAllConnections(); server.close(); });
    const labels = () => c.execute(async () => {
      const all = await window.__TAURI__.webviewWindow.getAllWebviewWindows();
      return all.map((w) => w.label).filter((x) => x !== 'main');
    });
    await choose(c, place);
    await show(c, `<meta http-equiv="refresh" content="0;url='http://127.0.0.1:${server.address().port}/'">`);
    await c.waitUntil(() => visits > 0, { timeout: 10000, timeoutMsg: 'The site was not visited' });
    await delay(500);
    const [label] = await labels();
    // close() takes the same path as the title bar's close button.
    await c.execute(async (x) => {
      await (await window.__TAURI__.webviewWindow.WebviewWindow.getByLabel(x)).close();
    }, label);
    await c.waitUntil(async () => !(await labels()).length, { timeout: 5000, timeoutMsg: 'The window did not close' });
    t.pass();
  });
});

['window', 'windows'].forEach((place) => {
  zfTest(`a window that the browser blocks is reported, and the Session goes on (${place})`, async (t) => {
    const c = t.context.app.client;
    await c.execute(() => { window.open = () => null; });
    await choose(c, place);
    await show(c, 'text');
    await wait(c, () => /pop-up/i.test(document.querySelector('#toast-container')?.textContent), 'Nothing is reported');
    await run(c, '⎕←1+1');
    t.true(await c.execute(() => D.ide.wins[0].me.getValue().includes('\n2\n')));
  });
});

test('the pane opens right of the Session, half as wide, and leaves the keyboard with the Session', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.ide.wins[0].focus());
  const before = await rect(c, 'session');
  await choose(c, 'pane');
  await show(c, 'text', 'Chart');
  await wait(c, (s) => !!document.querySelector(s), 'No pane opened', FRAME.pane);
  const session = await rect(c, 'session');
  const pane = await rect(c, FRAME.pane);
  t.true(pane.left >= session.right, 'the pane is right of the Session');
  t.true(Math.abs(pane.width - before.width / 2) < 30, `the pane is ${pane.width} of ${before.width} wide`);
  t.true(pane.top < session.top + 40 && pane.bottom > session.bottom - 5, 'the page fills the pane below its tab');
  await keys(c, 'abc');
  t.is(await c.execute(() => D.ide.wins[0].me.getModel().getLinesContent().at(-1).trim()), 'abc');
});

test('the pane opens left of SI Stack', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => D.prf.sistack(1));
  await wait(c, () => !!D.ide.sistack && document.body.contains(D.ide.sistack.dom), 'SI Stack did not open');
  await choose(c, 'pane');
  await show(c, 'text');
  await wait(c, (s) => !!document.querySelector(s), 'No pane opened', FRAME.pane);
  const session = await rect(c, 'session');
  const pane = await rect(c, FRAME.pane);
  const stack = await c.execute(() => D.ide.sistack.dom.getBoundingClientRect().left);
  t.true(session.right <= pane.left && pane.right <= stack, JSON.stringify([session, pane, stack]));
});

test('each page replaces the last in the one pane, and its title is shown as text', async (t) => {
  const c = t.context.app.client;
  await collect(c);
  await choose(c, 'pane');
  await show(c, post(1), 'First');
  await probed(c, 1);
  t.truthy(await tab(c, 'First'));
  await show(c, post(2), '<img src=x>');
  t.deepEqual(await probed(c, 2), [1, 2]);
  t.falsy(await tab(c, 'First'));
  t.truthy(await tab(c, '<img src=x>'));
  await show(c, post(3));
  await probed(c, 3);
  t.truthy(await tab(c, '3500⌶'), 'a page without a title is named after the I-beam');
  t.is(await count(c, FRAME.pane), 1);
});

const paneInView = (c) => wait(c, () => {
  const e = document.querySelector('.html_pane');
  if (!e) return false;
  const r = e.getBoundingClientRect();
  return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
}, 'The pane is not in view');

test('the pane is in view when the Session was maximised', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'pane');
  await c.execute(() => { D.ide.wins[0].focus(); D.commands.ZM(D.ide.wins[0].me); });
  await show(c, 'text');
  await paneInView(c);
  t.true((await rect(c, 'session')).right <= (await rect(c, FRAME.pane)).left);
});

test('the pane is in view when an editor was maximised', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'pane');
  await run(c, ')ED abc');
  await wait(c, () => Object.keys(D.ide.wins).length === 2, 'The editor did not open');
  const maximise = () => c.execute(() => {
    const button = [...document.querySelectorAll('.lm_maximise')].find((e) => e.offsetWidth);
    const r = button && button.getBoundingClientRect();
    return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await c.waitUntil(maximise, { timeout: 5000 });
  await click(c, await maximise());
  await wait(c, () => !!document.querySelector('.lm_maximised'), 'The editor was not maximised');
  await show(c, 'text');
  await paneInView(c);
  t.pass();
});

test('a closed pane stays closed until the next page', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'pane');
  await show(c, 'text', 'Chart');
  await wait(c, (s) => !!document.querySelector(s), 'No pane opened', FRAME.pane);
  await click(c, await tab(c, 'Chart'));
  await wait(c, (s) => !document.querySelector(s), 'The pane did not close', FRAME.pane);
  await run(c, '⎕←1');
  t.is(await count(c, FRAME.pane), 0);
  await show(c, 'text', 'Chart');
  await wait(c, (s) => !!document.querySelector(s), 'The pane did not open again', FRAME.pane);
  t.truthy(await tab(c, 'Chart'));
});

test('a box appears below the output so far and keeps its place when more follows', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'session');
  await run(c, `⎕←'aa' ⋄ ${page(block('40px'))} ⋄ ⎕←'bb' ⋄ ${page(block('90px'))} ⋄ ⎕←'cc'`);
  await wait(c, () => document.querySelectorAll('.html_box').length === 2, 'Two boxes did not appear');
  await measured(c);
  const shown = await columnFrom(t, c, 'aa');
  t.deepEqual(shown.map((x) => x.item), ['aa', 'BOX', 'bb', 'BOX', 'cc', '']);
  t.true(shown[1].height < shown[3].height, 'the boxes are in the order of the pages');
  await run(c, "⎕←'dd'");
  t.deepEqual(await items(t, c, 'aa'), ['aa', 'BOX', 'bb', 'BOX', 'cc', "⎕←'dd'", 'dd', '']);
});

test('a box that appears while a line is being typed goes above that line', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'session');
  await c.execute(() => D.ide.wins[0].focus());
  const line = `{_←⎕DL 1 ⋄ _←(3500⌶)⍵}&${quote(block('40px'))}`;
  await run(c, line);
  await keys(c, 'abc');
  t.is(await count(c, FRAME.session), 0, 'the line is typed before the page arrives');
  await measured(c);
  t.deepEqual(await items(t, c, line), [line, 'BOX', 'abc']);
  await keys(c, 'def');
  await wait(c, () => D.ide.wins[0].dom.querySelector('.view-lines').textContent.includes('abcdef'), 'The text is not shown');
  t.deepEqual(await items(t, c, line), [line, 'BOX', 'abcdef']);
});

test('Clear Visible History removes the boxes, with or without text above them', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'session');
  await show(c, 'text');
  await wait(c, (s) => !!document.querySelector(s), 'No box appeared', FRAME.session);
  await c.execute(() => { D.commands.CVH(); });
  t.is(await count(c, FRAME.session), 0);
  await run(c, "{_←⎕DL 1 ⋄ _←(3500⌶)⍵}&'text'");
  await c.execute(() => { D.commands.CVH(); });
  await wait(c, (s) => !!document.querySelector(s), 'No box appeared', FRAME.session);
  t.is(await c.execute(() => D.ide.wins[0].me.getModel().getLineCount()), 1);
  await c.execute(() => { D.commands.CVH(); });
  t.is(await count(c, FRAME.session), 0);
});

test('the log size limit removes a box together with the lines above it', async (t) => {
  const c = t.context.app.client;
  await c.execute(() => { D.prf.sessionLogSize(40); });
  await choose(c, 'session');
  await show(c, 'text');
  await run(c, '⍪⍳5');
  t.is(await count(c, FRAME.session), 1);
  await run(c, '⍪⍳60');
  t.is(await count(c, FRAME.session), 0);
});

test('the Session keeps the latest 50 boxes', async (t) => {
  t.timeout(MANY_TEST);
  const c = t.context.app.client;
  await choose(c, 'session');
  await run(c, "{}{⎕←'n',⍕⍵ ⋄ (3500⌶)'text'}¨⍳55", MANY);
  const after = async (text) => {
    await measured(c);
    await c.execute((x) => {
      const { me } = D.ide.wins[0];
      me.revealLineInCenter(me.getModel().getLinesContent().indexOf(x) + 1);
    }, text);
    await delay(300);
    await measured(c);
    return (await items(t, c, text))[1];
  };
  t.is(await after('n5'), 'n6');
  t.is(await after('n6'), 'BOX');
  t.is(await after('n55'), 'BOX');
});

test('a box is as tall as its page, also when a script changes the page later', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'session');
  await show(c, `<div id=d style="height:40px">x</div><script>
    setTimeout(() => { document.getElementById('d').style.height = '160px'; }, 1500);
  </script>`);
  await boxHeight(c, 40, 80);
  await boxHeight(c, 160, 200);
  t.pass();
});

test('a box with a long page fits the Session together with the prompt', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'session');
  await show(c, block('5000px'));
  await boxHeight(c, 200, 5000);
  await delay(300);
  const session = await rect(c, 'session');
  const [box, prompt] = (await column(c)).slice(-2);
  t.deepEqual([box.item, prompt.item], ['BOX', '']);
  t.true(box.top >= session.top - 1, `the box starts at ${box.top}, the Session at ${session.top}`);
  t.true(prompt.bottom <= session.bottom + 1, `the prompt ends at ${prompt.bottom}, the Session at ${session.bottom}`);
  t.true(box.height > session.height / 2, 'the box makes use of the height there is');
});

test('a page sized by its window does not make its box grow without end', async (t) => {
  const c = t.context.app.client;
  await choose(c, 'session');
  await show(c, block('calc(100vh + 9px)'));
  await boxHeight(c, 50, 5000);
  await delay(500);
  const { height } = await rect(c, '.html_box');
  await delay(700);
  t.is((await rect(c, '.html_box')).height, height);
  const prompt = (await column(c)).at(-1);
  t.true(prompt.item === '' && prompt.bottom <= (await rect(c, 'session')).bottom + 1, 'the prompt is in view');
});

test('pages stay shown when a panel opens beside the Session', async (t) => {
  const c = t.context.app.client;
  await collect(c);
  await choose(c, 'session');
  await show(c, block('40px') + post(1));
  await boxHeight(c, 40, 80);
  await probed(c, 1);
  await c.execute(() => D.prf.sistack(1));
  await wait(c, () => !!D.ide.sistack && document.body.contains(D.ide.sistack.dom), 'SI Stack did not open');
  await delay(1000);
  await boxHeight(c, 40, 80);
  // Moving the Session within the page reloads the frames in it.
  t.deepEqual([...new Set(await probes(c))], [1]);
  const frame = await rect(c, FRAME.session);
  t.true(frame.right <= (await rect(c, 'session')).right, 'the box follows the width of the Session');
});

test('a page from a notebook cell is shown in the notebook, whatever the choice', async (t) => {
  const c = t.context.app.client;
  const notebook = JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { kernelspec: { name: 'dyalog_apl', language: 'apl' } },
    cells: [{
      cell_type: 'code', execution_count: null, metadata: {}, source: [page('<b>cell</b>')], outputs: [],
    }],
  });
  await c.execute((text) => {
    $.confirm = () => {}; // leaves the offer to clear the workspace unanswered
    window.notebook = D.nb.open(text, 'test.ipynb', null);
  }, notebook);
  for (const place of PLACES) {
    await choose(c, place);
    await c.execute(() => { document.querySelectorAll('.nb_html').forEach((e) => e.remove()); window.notebook.runCell(0); });
    await wait(c, () => !!document.querySelector('.nb_html b'), `The notebook does not show the page (${place})`);
    await ready(c);
    t.is(await count(c, `${FRAME.pane}, ${FRAME.session}`), 0, place);
  }
});

// Dyalog answers no new HTTP connection while a session is open.
zfTest('browser-only Ride shows a page without a request to the interpreter', async (t) => {
  const c = t.context.app.client;
  const requests = [];
  await c.page.route('**/*', (route) => { requests.push(route.request().url()); route.abort(); });
  await collect(c);
  for (const place of PLACES) {
    await choose(c, place);
    await show(c, post(`'${place}'`));
  }
  t.deepEqual(await probed(c, 2), PLACES);
  t.deepEqual(requests.filter((x) => new URL(x).pathname.endsWith('.html')), []);
});

// The desktop driver has no wheel input.
zfTest('the wheel scrolls the Session over a box, and the page once the box is clicked', async (t) => {
  const c = t.context.app.client;
  await collect(c);
  await choose(c, 'session');
  await run(c, '⍪⍳200');
  await show(c, `${block('5000px')}<script>
    addEventListener('scroll', () => parent.postMessage({ probe: scrollY }, '*'));
    ${TELL_MOUSE}
  </script>`);
  await boxHeight(c, 200, 5000);
  await delay(300);
  const top = () => c.execute(() => D.ide.wins[0].me.getScrollTop());
  // Chrome sends the wheel to what it first turned over until it has been still
  // for half a second, which starts when the last turn has had its effect.
  const wheel = async (dy, effect) => {
    await c.page.mouse.wheel(0, dy);
    await c.waitUntil(effect, { timeout: 5000 }).catch(() => {});
    await delay(700);
  };
  const middle = async () => {
    const r = await rect(c, FRAME.session); // the box around it is as wide as the longest line
    return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
  };
  const start = await top();
  const above = async () => await top() < start;
  await moveTo(c, await middle());
  await wheel(-60, above);
  t.true(await top() < start, 'the Session scrolls while the box is not active');
  await wheel(60, async () => await top() === start);
  t.is(await top(), start);
  t.deepEqual(await probes(c), []);

  const at = await middle();
  await clickAt(c, at.x, at.y);
  await mouseInPage(c, at);
  await wheel(100, async () => (await probes(c)).at(-1) === 100);
  t.is(await top(), start, 'the Session stays');
  t.deepEqual((await probes(c)).slice(-1), [100], 'the page scrolls');

  const session = await rect(c, 'session');
  await moveTo(c, { x: at.x, y: session.bottom - 5 });
  await wait(c, () => !document.querySelector('.html_box.active'), 'The box is still active');
  await c.execute(() => {
    document.addEventListener('mousemove', (e) => { window.overBox = !!e.target.closest('.html_box'); }, true);
  });
  await moveUntil(c, await middle(), () => c.execute(() => window.overBox), 'The page still gets the mouse');
  await wheel(-60, above);
  t.true(await top() < start, 'the box is inactive again once the pointer has left it');
});

PLACES.forEach((place) => {
  test(`scripts and redirects work in the ${place}`, async (t) => {
    const c = t.context.app.client;
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(post("'redirected'"));
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    t.teardown(() => { server.closeAllConnections(); server.close(); });
    await collect(c);
    await choose(c, place);
    await show(c, post("'script ran'"));
    t.deepEqual(await probed(c, 1), ['script ran']);
    await show(c, `<meta http-equiv="refresh" content="0;url='http://127.0.0.1:${server.address().port}/'">`);
    t.deepEqual(await probed(c, 2), ['script ran', 'redirected']);
  });

  test(`a page in the ${place} cannot take the keyboard from the Session`, async (t) => {
    const c = t.context.app.client;
    await collect(c);
    await choose(c, place);
    await c.execute(() => D.ide.wins[0].focus());
    await show(c, `<input id=i autofocus><script>
      setInterval(() => { window.focus(); document.getElementById('i').focus(); }, 50);
      setTimeout(() => parent.postMessage({ probe: 1 }, '*'), 300);
    </script>`);
    await probed(c, 1);
    await keys(c, 'abc');
    await typed(t, c, 'abc');
  });

  test(`a field in the ${place} gets what is typed once it is clicked, also when the pointer has left`, async (t) => {
    const c = t.context.app.client;
    await collect(c);
    await choose(c, place);
    await show(c, `<body style="margin:0"><input id=i style="display:block;width:200px;height:60px">
      <script>i.oninput = () => parent.postMessage({ probe: i.value }, '*');
      i.onfocus = () => parent.postMessage({ probe: 'focus' }, '*');
      ${TELL_MOUSE}
      parent.postMessage({ probe: '' }, '*')</script>`);
    await probed(c, 1);
    await wait(c, (s) => document.querySelector(s).parentElement.clientHeight >= 60, 'The page has no height', FRAME[place]);
    const { left, top } = await rect(c, FRAME[place]);
    await clickAt(c, left + 40, top + 30); // a box takes the first click to become live
    await mouseInPage(c, { x: left + 40, y: top + 30 });
    await clickAt(c, left + 42, top + 31);
    await wait(c, () => window.probes.includes('focus'), 'The field did not get the focus');
    const session = await rect(c, 'session');
    await moveTo(c, { x: session.left + 300, y: session.bottom - 20 });
    await keys(c, 'abc');
    await wait(c, () => window.probes.at(-1) === 'abc', 'The field did not get the text');
    await clickAt(c, session.left + 300, session.bottom - 20);
    await keys(c, 'de');
    await typed(t, c, 'de');
  });

  test(`a page in the ${place} reaches neither the session window nor Ride's port`, async (t) => {
    const c = t.context.app.client;
    let sockets = 0;
    const server = http.createServer((req, res) => { res.end(); });
    server.on('upgrade', (req, socket) => { sockets += 1; socket.destroy(); });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    t.teardown(() => { server.closeAllConnections(); server.close(); });
    await collect(c);
    await choose(c, place);
    await show(c, `<script>
      const r = {};
      const attempt = (name, f) => { try { r[name] = f() ? 'worked' : 'nothing'; } catch (e) { r[name] = 'refused'; } };
      attempt('session', () => parent.D);
      attempt('storage', () => localStorage);
      attempt('cookies', () => { document.cookie = 'a=1'; return document.cookie; });
      attempt('popup', () => open('about:blank'));
      attempt('window', () => { top.location = 'about:blank'; return true; });
      attempt('socket', () => { new WebSocket('ws://127.0.0.1:${server.address().port}/'); return false; });
      setTimeout(() => parent.postMessage({ probe: r }, '*'), 700);
    </script>`);
    const [found] = await probed(c, 1);
    t.deepEqual(Object.entries(found).filter(([, x]) => x === 'worked'), []);
    t.is(sockets, 0, 'no socket was opened');
    t.true(await c.execute(() => !!D.ide.connected), 'the session window is still there');
  });

  test(`a site reached from a page in the ${place} is not given the page's HTML`, async (t) => {
    const c = t.context.app.client;
    // The site repeats what the frame page would say to get its HTML.
    const said = JSON.stringify([
      { ready: true }, { ready: 1 }, { ready: '' }, { ready: 'token' }, 'ready',
    ]);
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(`<script>
        addEventListener('message', (e) => parent.postMessage({ probe: ['given', e.data] }, '*'));
        ${said}.forEach((x) => parent.postMessage(x, '*'));
        setTimeout(() => parent.postMessage({ probe: 'asked' }, '*'), 700);
      </script>`);
    });
    await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    t.teardown(() => { server.closeAllConnections(); server.close(); });
    await collect(c);
    await choose(c, place);
    await show(c, `secret<meta http-equiv="refresh" content="0;url=http://127.0.0.1:${server.address().port}/">`);
    t.deepEqual(await probed(c, 1), ['asked']);
  });
});

test('the frame page does nothing outside a sandboxed frame', async (t) => {
  const c = t.context.app.client;
  const result = await c.execute(async () => {
    const said = [];
    const f = document.createElement('iframe');
    window.addEventListener('message', (e) => { if (e.source === f.contentWindow) said.push(e.data); });
    const { ok } = await fetch('html_frame.html');
    f.src = 'html_frame.html#token';
    document.body.append(f);
    await new Promise((resolve) => { f.onload = resolve; });
    await new Promise((resolve) => { setTimeout(resolve, 500); });
    const text = f.contentDocument.body.textContent.trim();
    f.remove();
    return { ok, said, text };
  });
  t.deepEqual(result, { ok: true, said: [], text: '' });
});

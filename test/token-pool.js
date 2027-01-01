// The Token Pool pane in the running app. tests-node/debug-panel.js covers what it shows when the
// pool cannot be read.
const test = require('ava');
const { tfw, click } = require('./_utils');

tfw.init({ src: 'se', interpreter: true, prefs: { sqp: '0' } });

const timeout = 10000;
const ready = (c) => c.waitUntil(() => c.execute(
  () => D.ide.promptReceived && D.ide.promptType === 1
    && !D.ide.inputOperation && !D.ide.pending.length && D.ide.quiescent(),
), { timeout, timeoutMsg: 'the Session is not at a prompt' });
const run = async (c, text) => {
  await ready(c);
  await c.execute((s) => D.ide.exec([`      ${s}`], 0), text);
};
const show = async (c, ...names) => {
  await ready(c);
  await c.execute((x) => x.forEach((name) => D.prf[name](1)), names);
  await c.waitUntil(() => c.execute(
    (x) => x.every((name) => D.ide.gl.root.getComponentsByName(name).length),
    names,
  ), { timeout, timeoutMsg: `${names.join(' and ')} did not open` });
};
const rows = (c) => c.execute(() => [...I.tokens.querySelectorAll('tr')]
  .map((row) => [...row.cells].map((x) => x.innerText.trim()).join(': ')));
const lists = (c, expected, limit = timeout) => c.waitUntil(
  async () => (await rows(c)).join() === expected.join(),
  { timeout: limit, timeoutMsg: `the pane does not list ${expected.join()}` },
);
// The timer does not ask for the pool while the page is hidden.
const hide = (c, hidden) => c.execute((x) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => x });
}, hidden);
// Lets another thread put a token in the pool, and waits until it has ended.
const change = async (c) => {
  await ready(c);
  await hide(c, true);
  await run(c, '{⎕TPUT 7⊣⎕DL .5}&0');
  await run(c, '⎕DL 1');
  await ready(c);
};

test('the pane lists the tokens and follows each line that the Session runs', async (t) => {
  const c = t.context.app.client;
  await run(c, '⎕TPUT 2 1 2 ¯3');
  await show(c, 'tokens');
  await lists(c, ['1: 1 token', '2: 2 tokens', '¯3: 1 token']);
  await run(c, '⎕TGET 2');
  await lists(c, ['1: 1 token', '2: 1 token', '¯3: 1 token'], 3000);
  await run(c, '⎕TGET ⎕TPOOL');
  await lists(c, ['<no tokens>'], 3000);
  t.pass();
});

// Opens the pane with a timer that is 25 times as fast, and counts how often it reads the pool.
const showFast = async (c) => {
  await ready(c);
  await c.execute(() => {
    const { setInterval: usual } = window;
    const { silex } = D;
    window.reads = 0;
    D.silex = (...x) => { window.reads += x[0].includes('⎕TPOOL'); return silex(...x); };
    window.setInterval = (f, ms) => usual(f, ms / 25);
    D.prf.tokens(1);
    window.setInterval = usual;
  });
};

test('a change by a running thread shows by itself, and leaves no trace in the Session', async (t) => {
  const c = t.context.app.client;
  await showFast(c);
  await run(c, '{⎕DL 20⊣⎕TPUT 7⊣⎕DL 1}&0');
  await ready(c);
  await lists(c, ['<no tokens>']);
  const before = await c.execute(() => {
    const { me } = D.ide.wins[0];
    const line = me.getModel().getLineCount();
    me.executeEdits('test', [{ range: new monaco.Range(line, 7, line, 7), text: 'half typed' }]);
    me.setPosition({ lineNumber: line, column: 9 });
    window.states = new Set();
    new MutationObserver(() => window.states.add(I.sb_input_state.textContent))
      .observe(I.sb_input_state, { childList: true, characterData: true, subtree: true });
    return [me.getValue(), me.getPosition()];
  });
  await lists(c, ['7: 1 token'], 5000);
  t.deepEqual(await c.execute(() => {
    const { me } = D.ide.wins[0];
    return [me.getValue(), me.getPosition()];
  }), before);
  t.false(await c.execute(() => window.states.has('Busy')), 'the status bar stays at Ready');
});

test('the pool is not read again and again while only the thread of the Session exists', async (t) => {
  const c = t.context.app.client;
  await showFast(c);
  await run(c, '⎕TPUT 5');
  await lists(c, ['5: 1 token']);
  await ready(c);
  const reads = () => c.execute(() => window.reads);
  const before = await reads();
  await new Promise((resolve) => { setTimeout(resolve, 1500); });
  t.is(await reads(), before);
  await run(c, '{⎕TPUT 6⊣⎕DL .5}&0');
  await lists(c, ['5: 1 token', '6: 1 token'], 5000);
});

test('the log that the interpreter sends to a new connection shows no silent lines', async (t) => {
  const c = t.context.app.client;
  await show(c, 'tokens');
  await run(c, '⎕TPUT ⍳60'); // the answer is longer than a line of the Session
  await c.waitUntil(async () => (await rows(c)).length === 60, { timeout });
  await run(c, "⌽'dne eht'");
  await ready(c);
  const text = () => c.execute(() => D.ide.wins[0].me.getValue());
  const count = (s) => s.split('the end').length - 1;
  t.is(count(await text()), 1);
  await c.execute(() => D.ide.rawSend('GetLog', { format: 'json' }));
  await c.waitUntil(async () => count(await text()) === 2, { timeout, timeoutMsg: 'no log came' });
  t.notRegex(await text(), /RIDE:|\],\[|⎕TPOOL/);
});

test('Refresh now shows a change at once', async (t) => {
  const c = t.context.app.client;
  await show(c, 'tokens');
  await change(c);
  t.deepEqual(await rows(c), ['<no tokens>']);
  await click(c, await c.$('#tokens_pane .tb_TFR'));
  await lists(c, ['7: 1 token'], 3000);
});

// The same text can be at places that differ by a fraction of a pixel.
const same = (t, places, expected, message) => {
  t.true(
    places.length === expected.length && places.every((x, i) => Math.abs(x - expected[i]) < 1),
    `${message}: ${JSON.stringify(places)}, not ${JSON.stringify(expected)}`,
  );
};

// Where the word token begins in each row, and where the pane ends, from the left edge of the pane.
const words = (c) => c.execute(() => {
  const pane = I.tokens.getBoundingClientRect();
  const lefts = [...I.tokens.querySelectorAll('.token_count')].map((cell) => {
    const range = document.createRange();
    const [word] = [...cell.querySelectorAll('span')].map((x) => x.firstChild)
      .filter((x) => x.data.includes('token'));
    const at = word.data.indexOf('token');
    range.setStart(word, at); range.setEnd(word, at + 5);
    return range.getBoundingClientRect().left - pane.left;
  });
  return { lefts, width: pane.width };
});

const setWidth = (c, width) => c.execute((x) => {
  I.tokens_pane.style.width = `${x}px`;
}, width);

test('the counts stay in place whatever the tokens are', async (t) => {
  const c = t.context.app.client;
  await run(c, '⎕TPUT 2');
  await show(c, 'tokens');
  await setWidth(c, 400); // the longest type fits beside its count
  await lists(c, ['2: 1 token']);
  const { lefts: [place], width } = await words(c);
  t.true(place > width / 2 && place < width, `${place} of ${width}`);
  await run(c, '⎕TPUT 2');
  await lists(c, ['2: 2 tokens']);
  same(t, (await words(c)).lefts, [place], 'with a second token');
  await run(c, '⎕TPUT (-⌊/⍬),12⍴7'); // the longest type there is
  await lists(c, ['2: 2 tokens', '7: 12 tokens', '¯1.7976931348623157E308: 1 token']);
  same(t, (await words(c)).lefts, [place, place, place], 'with a longer type and a longer count');
});

test('a positive type lines up with its negative equivalent', async (t) => {
  const c = t.context.app.client;
  await run(c, '⎕TPUT 25 ¯25');
  await show(c, 'tokens');
  await lists(c, ['25: 1 token', '¯25: 1 token']);
  const [positive, negative] = await c.execute(
    () => [...I.tokens.querySelectorAll('.token_type')].map((cell) => {
      const range = document.createRange();
      const { data } = cell.firstChild;
      range.setStart(cell.firstChild, data.indexOf('25'));
      range.setEnd(cell.firstChild, data.length);
      const { left, right } = range.getBoundingClientRect();
      return [left, right];
    }),
  );
  same(t, positive, negative, 'the digits of the two');
});

test('all counts are abbreviated while a type does not fit beside its count', async (t) => {
  const c = t.context.app.client;
  const full = ['2: 2 tokens', '1234567890: 1 token'];
  const short = ['2: 2T', '1234567890: 1T'];
  await run(c, '⎕TPUT 2 2 1234567890');
  await show(c, 'tokens');
  await lists(c, full);
  await setWidth(c, 190);
  await lists(c, short);
  await run(c, '⎕TGET 1234567890');
  await lists(c, ['2: 2 tokens']);
  await run(c, '⎕TPUT 1234567890');
  await lists(c, short);
  await setWidth(c, 280);
  await lists(c, full);
  const zoom = await c.execute(() => D.prf.zoom());
  await c.execute((x) => D.prf.zoom(x), zoom + 6);
  await lists(c, short);
  await c.execute((x) => D.prf.zoom(x), zoom);
  await lists(c, full);
  t.pass();
});

test('a pane that is too narrow even for the abbreviations scrolls sideways', async (t) => {
  const c = t.context.app.client;
  await run(c, '⎕TPUT 2 2 1234567890');
  await show(c, 'tokens');
  await setWidth(c, 80);
  await lists(c, ['2: 2T', '1234567890: 1T']);
  // Which sides of each cell are in view: L, R or both. The text of no cell is cut short.
  const seen = () => c.execute(() => {
    const { left } = I.tokens.getBoundingClientRect();
    const right = left + I.tokens.clientWidth;
    return [...I.tokens.querySelectorAll('tr')].map((row) => [...row.cells].map((cell) => {
      const at = cell.getBoundingClientRect();
      if (cell.scrollWidth > cell.clientWidth) return 'cut';
      return `${at.left >= left - 1 ? 'L' : ''}${at.right <= right + 1 ? 'R' : ''}`;
    }));
  });
  const [[type], [longType]] = await seen();
  t.deepEqual([type, longType], ['LR', 'L']);
  await c.execute(() => { I.tokens.scrollLeft = 1e6; });
  t.deepEqual((await seen()).map(([, count]) => count), ['LR', 'LR']);
  const at = () => c.execute(() => I.tokens.scrollLeft);
  const before = await at();
  await run(c, '⎕TPUT 2');
  await lists(c, ['2: 3T', '1234567890: 1T']);
  t.is(await at(), before, 'a new list stays where the user has scrolled to');
});

test('the counts are at the right edge until the pane has room for the longest token type', async (t) => {
  const c = t.context.app.client;
  await run(c, '⎕TPUT 2 2');
  await show(c, 'tokens');
  await lists(c, ['2: 2 tokens']);
  const at = async (width) => {
    await setWidth(c, width);
    return (await words(c)).lefts[0];
  };
  const [narrow, wider] = [await at(200), await at(250)];
  same(t, [wider - narrow], [50], 'the way that the word moves with the edge');
  const [wide, widest] = [await at(700), await at(900)];
  same(t, [widest], [wide], 'the word in a pane that is wider still');
  const long = '2'.repeat(24);
  const room = await c.execute((text) => {
    const cell = I.tokens.querySelector('.token_type');
    const range = document.createRange();
    const before = cell.textContent;
    cell.textContent = text;
    range.selectNodeContents(cell);
    const { right } = range.getBoundingClientRect();
    cell.textContent = before;
    return right - I.tokens.getBoundingClientRect().left;
  }, long);
  t.true(room < wide && wide < room + 100, `24 characters end at ${room}, the word begins at ${wide}`);
});

test('the pane opens below Threads and SI Stack, and the three share the height', async (t) => {
  const c = t.context.app.client;
  const places = () => c.execute(() => ['threads', 'sistack', 'tokens'].map((name) => {
    const [x] = D.ide.gl.root.getComponentsByName(name);
    const r = x && x.container.parent.parent.element[0].getBoundingClientRect();
    return r && {
      left: r.left, top: r.top, bottom: r.bottom, height: r.height,
    };
  }));
  await show(c, 'tokens');
  const [, , alone] = await places();
  await show(c, 'threads');
  await show(c, 'sistack');
  const [threads, sistack, tokens] = await places();
  t.is(threads.left, tokens.left);
  t.is(sistack.left, tokens.left);
  t.true(threads.bottom <= sistack.top + 1 && sistack.bottom <= tokens.top + 1);
  for (const x of [threads, sistack, tokens]) {
    t.true(Math.abs(x.height - alone.height / 3) <= 10, `${x.height} of ${alone.height}`);
  }
  await c.execute(() => D.prf.sistack(0));
  await c.waitUntil(async () => !(await places())[1], { timeout });
  const [first, , last] = await places();
  t.true(Math.abs(first.height - last.height) <= 5, 'the two that are left share the height');
  t.true(Math.abs(first.height + last.height - alone.height) <= 10);
});

const test = require('ava');
const { Key } = require('webdriverio');
const { tfw, keys } = require('./_utils');

tfw.init({ src: 'se', interpreter: true });

const TIMEOUT = 10000;
const BLOCK = ['      :For i :In ⍳2', '      i', '      :EndFor'];

const ready = (c, type = 1) => c.waitUntil(
  () => c.execute((x) => D.ide.promptReceived && D.ide.promptType === x
    && !D.ide.pending.length && D.ide.quiescent(), type),
  { timeout: TIMEOUT, timeoutMsg: `the prompt type is not ${type}` },
);
const run = async (c, lines) => {
  await ready(c);
  await c.execute((x) => D.ide.exec(x, 0), lines);
  await c.waitUntil(
    () => c.execute((x) => D.ide.wins[0].me.getModel().getLinesContent().includes(x), lines.at(-1)),
    { timeout: TIMEOUT, timeoutMsg: 'the lines did not run' },
  );
  await ready(c);
};
// The numbers of the last lines with these texts that follow each other.
const find = (c, texts) => c.execute((x) => {
  const lines = D.ide.wins[0].me.getModel().getLinesContent();
  const first = lines.findLastIndex((_, j) => x.every((text, i) => lines[j + i] === text));
  return x.map((_, i) => first + i + 1);
}, texts);
// Types at the end of a line.
const type = async (c, line, ...text) => {
  await c.execute((lineNumber) => {
    const { me } = D.ide.wins[0];
    me.focus();
    me.setPosition({ lineNumber, column: me.getModel().getLineMaxColumn(lineNumber) });
  }, line);
  await keys(c, ...text);
};
// The colours in the margin beside lines: of the vertical line of a bracket, or of a dot. Empty
// where there is neither.
const colours = (c, lines) => c.execute(async (numbers) => {
  const { me } = D.ide.wins[0];
  me.render(true);
  const node = me.getDomNode();
  const colour = async (line) => {
    const { top, height } = me.getScrolledVisiblePosition({ lineNumber: line, column: 1 });
    const y = node.getBoundingClientRect().top + top + height / 2;
    // Monaco can replace the marks while an image is decoded.
    const mark = [...node.querySelectorAll('.sessionmargin')].find((x) => {
      const box = x.getBoundingClientRect();
      return box.top <= y && y < box.bottom;
    });
    if (!mark) return '';
    const css = getComputedStyle(mark, '::before');
    const url = /^url\("(data:.*)"\)$/.exec(css.backgroundImage);
    if (!url) return css.content === 'none' ? '' : css.backgroundColor;
    const image = new Image();
    image.src = url[1].replace(/\\(.)/g, '$1');
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0, 512, 512);
    const { data } = context.getImageData(192, 0, 1, 512);
    const at = data.findIndex((x, i) => i % 4 === 3 && x === 255) - 3;
    return `rgb(${data.slice(at, at + 3).join(', ')})`;
  };
  const result = [];
  for (const line of numbers) result.push(await colour(line));
  return result;
}, lines);
const become = (c, lines, expected, message) => {
  let now;
  return c.waitUntil(async () => {
    now = await colours(c, lines);
    return now.every((x) => x === expected);
  }, { timeout: TIMEOUT, interval: 100 }).catch(() => {
    throw new Error(`${message}: ${now.join(' ')}, not ${expected}`);
  });
};
// The colour beside a line that has a mark or is about to get one.
const colourOf = async (c, line) => {
  let colour;
  await c.waitUntil(async () => {
    [colour] = await colours(c, [line]);
    return !!colour;
  }, { timeout: TIMEOUT, timeoutMsg: `there is no mark beside line ${line}` });
  return colour;
};
// Runs a line and a block, and changes the line. The result has the lines of the block, the
// colour of the dot, and that of the bracket before the block is changed.
const prepare = async (c) => {
  await run(c, ['      1+1']);
  await run(c, BLOCK);
  const block = await find(c, BLOCK);
  const grey = await colourOf(c, block[0]);
  const [line] = await find(c, ['      1+1']);
  await type(c, line, '1');
  const red = await colourOf(c, line);
  return { block, red, grey };
};

for (const theme of ['Dyalog Light', 'Dyalog Dark']) {
  test(`the bracket of a changed block has the colour of the dot of a changed line in ${theme}`, async (t) => {
    const c = t.context.app.client;
    await c.execute((x) => {
      D.prf.colourSchemeFollowSystem(0);
      D.prf.colourScheme(x);
    }, theme);
    const { block, red, grey } = await prepare(c);
    t.not(red, grey);
    await become(c, block, grey, 'the block is not changed yet');
    await type(c, block[1], '1');
    await become(c, block, red, 'the block is changed');
  });
}

test('the bracket beside a line that is inserted into a block has the colour too', async (t) => {
  const c = t.context.app.client;
  const { block, red } = await prepare(c);
  await c.execute((line) => {
    const { me } = D.ide.wins[0];
    const end = me.getModel().getLineMaxColumn(line);
    me.executeEdits('test', [{ range: new monaco.Range(line, end, line, end), text: '\n      i' }]);
  }, block[1]);
  await become(c, [...block, block[2] + 1], red, 'the block has a new line');
  t.pass();
});

test('the bracket loses the colour when the change is undone', async (t) => {
  const c = t.context.app.client;
  const { block, red, grey } = await prepare(c);
  await type(c, block[1], '1');
  await become(c, block, red, 'the block is changed');
  await c.execute(() => D.commands.QT(D.ide.wins[0].me));
  await become(c, block, grey, 'the change is undone');
  t.pass();
});

test('the bracket loses the colour when the block has run', async (t) => {
  const c = t.context.app.client;
  const { block, red, grey } = await prepare(c);
  await type(c, block[1], '+5');
  await become(c, block, red, 'the block is changed');
  await keys(c, Key.Enter);
  const changed = [BLOCK[0], `${BLOCK[1]}+5`, BLOCK[2]];
  await c.waitUntil(async () => (await find(c, [changed[2], '6', '7']))[0] > 0, { timeout: TIMEOUT });
  await ready(c);
  await become(c, block, grey, 'the old block');
  await become(c, await find(c, changed), grey, 'the block that has run');
  t.pass();
});

test('the brackets of output and of other blocks keep their colour', async (t) => {
  const c = t.context.app.client;
  await run(c, BLOCK);
  const other = await find(c, BLOCK);
  await run(c, ['      ⍪⍳3']);
  const output = await find(c, ['1', '2', '3']);
  const { block, red, grey } = await prepare(c);
  await type(c, block[1], '1');
  await become(c, block, red, 'the block is changed');
  t.deepEqual(await colours(c, [...other, ...output]), Array(6).fill(grey));
});

test('in unfinished input, the bracket has the colour beside the line being typed', async (t) => {
  const c = t.context.app.client;
  const { red, grey } = await prepare(c);
  await c.execute(() => D.commands.QT(D.ide.wins[0].me));
  await ready(c);
  const last = () => c.execute(() => D.ide.wins[0].me.getModel().getLineCount());
  await type(c, await last(), ':If 1', Key.Enter);
  await ready(c, 3);
  const line = await last();
  await become(c, [line - 1, line], grey, 'nothing is typed');
  await type(c, line, '2');
  await become(c, [line], red, 'a line is typed');
  await become(c, [line - 1], grey, 'the line that has been entered');
  t.true(await c.execute(() => !!D.ide.wins[0].me.getDomNode().querySelector('.group_end.cancelable')));
});

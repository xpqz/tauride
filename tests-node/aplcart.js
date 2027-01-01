// npm run test:unit
// The APLcart palette without the DOM (src/aplcart_core.js): the table, the search, what an entry
// gives to the Session, the editors and the clipboard, and the place of the palette in the window.
// Also its command, preferences and menu item.
// test/aplcart.js covers the palette in the running app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');
const { loadFrontend, root } = require('./support/frontend');

// Loaded by each test, so that a missing or broken module fails the tests that need it.
// eslint-disable-next-line import/no-dynamic-require, global-require -- root is computed
const core = () => require(path.join(root, 'src/aplcart_core.js'));
const snapshot = () => fs.readFileSync(path.join(root, 'lib/aplcart.tsv'), 'utf8');

const HEADER = 'SYNTAX\tDESCRIPTION\tCLASS\tTYPE\tGROUP\tCATEGORY\tKEYWORDS\tTIO\tDOCS';
const DOCS = 'https://docs.dyalog.com/20.0/language-reference-guide/primitive-functions/tally/';

// A link as tio.run makes them.
const tio = (parts, language = 'apl-dyalog') => {
  const state = Buffer.concat([language, ...parts].flatMap((x, i) => [
    ...(i ? [Buffer.from([255])] : []), Buffer.from(x),
  ]));
  return `https://tio.run/##${zlib.deflateRawSync(state).toString('base64')
    .replace(/\+/g, '@').replace(/=/g, '')}`;
};
const EXAMPLE = tio(['', '⎕← ≢ 1 2 3', '', '']);
const row = (...cells) => cells.join('\t');
const TABLE = [
  HEADER,
  row('≢Y', 'Tally: Number of major cells of Y', 'Primitive', 'Monadic Function', '', 'Structural', 'count length', EXAMPLE, DOCS),
  row('Xs(≠⊆⊢)Yv', 'Split Yv at separator Xs', 'Tacit', 'Dyadic Function', '', 'Text', 'cut tokenise', EXAMPLE, ''),
  row('⌽⍣≡Y', 'Palindromise', 'Tacit', 'Monadic Function', '', 'Text', '', '', DOCS),
  '',
].join('\n');
const find = (query, table = TABLE) => {
  const { matcher, parse } = core();
  const matches = matcher(query);
  return matches && parse(table).filter(matches).map((x) => x.expression);
};

test('a table gives the expression, the description and the links of each entry', () => {
  const [tally, split, palindrome] = core().parse(TABLE);
  assert.equal(tally.expression, '≢Y');
  assert.equal(tally.description, 'Tally: Number of major cells of Y');
  assert.equal(tally.example, EXAMPLE);
  assert.equal(tally.help, DOCS);
  assert.equal(split.help, '');
  assert.equal(palindrome.example, '');
});

test('a table with Windows line endings and a byte order mark is the same table', () => {
  assert.deepEqual(core().parse(`\ufeff${TABLE.replace(/\n/g, '\r\n')}`), core().parse(TABLE));
});

test('a text that is not such a table is refused', () => {
  const { parse } = core();
  assert.equal(parse('<!DOCTYPE html><title>Not found</title>'), null);
  assert.equal(parse(''), null);
  assert.equal(parse(`${HEADER}\n`), null, 'no entries');
  assert.equal(parse(TABLE.replace('KEYWORDS', 'TAGS')), null, 'other columns');
  assert.equal(parse(`${TABLE}⍳N\tIndices\n`), null, 'an entry without all columns');
});

test('a link that is not a secure web address is left out', () => {
  const [entry] = core().parse(`${HEADER}\n${row('≢Y', 'Tally', '', '', '', '', '', 'data:text/html,x', 'file:///etc/passwd')}\n`);
  assert.equal(entry.example, '');
  assert.equal(entry.help, '');
});

test('no search terms find all entries', () => {
  assert.equal(find('').length, 3);
  assert.equal(find('  ').length, 3);
});

test('an entry is found by any column, in any case', () => {
  assert.deepEqual(find('TALLY'), ['≢Y']);
  assert.deepEqual(find('⊆⊢'), ['Xs(≠⊆⊢)Yv']);
  assert.deepEqual(find('tokenise'), ['Xs(≠⊆⊢)Yv']);
});

test('an entry has to have all terms', () => {
  assert.deepEqual(find('text tacit'), ['Xs(≠⊆⊢)Yv', '⌽⍣≡Y']);
  assert.deepEqual(find('text  palin'), ['⌽⍣≡Y']);
  assert.deepEqual(find('text tally'), []);
});

test('a term between slashes is a regular expression', () => {
  assert.deepEqual(find('/tally|split/'), ['≢Y', 'Xs(≠⊆⊢)Yv']);
  assert.deepEqual(find('/^.Y/ count'), ['≢Y']);
});

test('one slash is the function', () => {
  assert.deepEqual(find('/', `${TABLE}${row('f/Y', 'Reduce', '', '', '', '', '', '', '')}\n`), ['f/Y']);
});

test('a regular expression that is not valid gives no matcher', () => {
  assert.equal(find('/(/'), null);
});

test('(>) and (?) find the entries with an example and with help', () => {
  assert.deepEqual(find('(>)'), ['≢Y', 'Xs(≠⊆⊢)Yv']);
  assert.deepEqual(find('(?)'), ['≢Y', '⌽⍣≡Y']);
  assert.deepEqual(find('tio.run'), [], 'the addresses are not searched');
});

test('identifiers are the names that APLcart uses for arrays', () => {
  const { bare } = core();
  assert.equal(bare('Xs(≠⊆⊢)Yv'), '(≠⊆⊢)');
  assert.equal(bare('X⊢Y'), '⊢');
  assert.equal(bare('+/Nm'), '+/');
  assert.equal(bare('name[I]←Y'), 'name[]←', 'other names stay');
  assert.equal(bare('X f⍤g Y'), 'f⍤g', 'and so do functions');
});

test('system names and character literals keep their letters', () => {
  const { bare } = core();
  assert.equal(bare('⎕A⍳⎕C Y'), '⎕A⍳⎕C');
  assert.equal(bare('⎕D∊⍨D'), '⎕D∊⍨');
  assert.equal(bare("20⎕DT'Z'"), "20⎕DT'Z'");
  assert.equal(bare("('it''s A' ≡ C)"), "('it''s A' ≡ )");
});

test('an example has the header, the code and the input of a TIO link', async () => {
  const { example } = core();
  assert.deepEqual(await example(EXAMPLE), ['⎕← ≢ 1 2 3']);
  assert.deepEqual(
    await example(tio(["'disp'⎕CY'dfns'", 'f←{\n  ⍵ ⍵\n}\n\n⎕← f 1', '', 'disp f 2'])),
    ["'disp'⎕CY'dfns'", 'f←{', '  ⍵ ⍵', '}', '⎕← f 1', 'disp f 2'],
  );
});

test('an example has no lines that are for TIO only', async () => {
  const { example } = core();
  assert.deepEqual(await example(tio(['⍝ Click ⃝⏵ to refresh', '⎕← ⎕TS', '', ''])), ['⎕← ⎕TS']);
  assert.deepEqual(await example(tio(['', "⎕CY'salt' ⋄ enableSALT", '', ']box -??'])), [']box -??']);
});

test('a link to another language is refused', async () => {
  await assert.rejects(core().example(tio(['', 'print(1)', '', ''], 'python3')));
});

test('the table that comes with Ride can be used', () => {
  const entries = core().parse(snapshot());
  assert.ok(entries && entries.length > 3500, `${entries && entries.length} entries`);
});

test('all examples of the table that comes with Ride can be read', async () => {
  const { example, isExample, parse } = core();
  const entries = parse(snapshot());
  const links = entries.flatMap((x) => [x.example, x.help].filter(isExample));
  assert.ok(links.length > 700, `${links.length} examples`);
  await Promise.all(links.map(async (link) => {
    const lines = await example(link);
    assert.ok(lines.length && lines.every((x) => /\S/.test(x) && !/[\n\r\0\ufffd]/.test(x)), link);
  }));
});

test('the command has a shortcut on each platform', () => {
  const shortcut = (platform) => {
    const { D } = loadFrontend({ platform, files: ['src/cmds.js'] });
    return Array.from((D.cmds.find(([code]) => code === 'APC') || [])[2] || []);
  };
  assert.deepEqual(shortcut('linux'), ['Ctrl+Shift+Space']);
  assert.deepEqual(shortcut('win'), ['Ctrl+Shift+Space']);
  assert.deepEqual(shortcut('mac'), ['Cmd+Shift+Space']);
});

test('the Help menu has the palette as "Tell me about..."', () => {
  const { D } = loadFrontend({ files: ['src/prf_core.js', 'src/prf.js'] });
  const [, help] = D.prf.menu().split('\n&Help\n');
  const item = /^ {2}(.*?) *=APC$/m.exec(help);
  assert.equal(item && item[1].replace('&', ''), 'Tell me about...');
});

test('a click inserts the entry as it is until the user chooses something else', () => {
  const { D } = loadFrontend({ files: ['src/prf_core.js', 'src/prf.js'] });
  assert.equal(D.prf.aplcartAction(), 'insert');
  assert.equal(D.prf.aplcartIdentifiers(), 1);
});

test('an action that is not known is insert', () => {
  const { action } = core();
  assert.equal(action('copy'), 'copy');
  assert.equal(action('insert'), 'insert');
  assert.equal(action('launch'), 'insert');
});

const ROOM = [1000, 800]; // the size of the window
const LEAST = [300, 200];

test('the palette fits in a window that has become smaller', () => {
  const { fit } = core();
  assert.deepEqual(fit([100, 50, 500, 400], ROOM, LEAST), [100, 50, 500, 400]);
  assert.deepEqual(fit([700, 600, 500, 400], ROOM, LEAST), [500, 400, 500, 400], 'it moves');
  assert.deepEqual(fit([700, 600, 1500, 900], ROOM, LEAST), [0, 0, 1000, 800], 'it shrinks');
  assert.deepEqual(fit([0, 0, 10, 10], [200, 100], LEAST), [0, 0, 200, 100], 'the window has no room for the least size');
});

test('a drag of the whole palette moves it and keeps its size', () => {
  const { dragged } = core();
  const place = [100, 50, 500, 400];
  assert.deepEqual(dragged(place, '', [30, 20], ROOM, LEAST), [130, 70, 500, 400]);
  assert.deepEqual(dragged(place, '', [-300, 900], ROOM, LEAST), [0, 400, 500, 400], 'it stays in the window');
});

test('a drag of an edge or a corner leaves the opposite one where it is', () => {
  const { dragged } = core();
  const place = [100, 50, 500, 400];
  const to = (edge, by) => dragged(place, edge, by, ROOM, LEAST);
  assert.deepEqual(to('e', [30, 20]), [100, 50, 530, 400]);
  assert.deepEqual(to('w', [30, 20]), [130, 50, 470, 400]);
  assert.deepEqual(to('n', [30, 20]), [100, 70, 500, 380]);
  assert.deepEqual(to('s', [30, 20]), [100, 50, 500, 420]);
  assert.deepEqual(to('se', [30, 20]), [100, 50, 530, 420]);
  assert.deepEqual(to('nw', [30, 20]), [130, 70, 470, 380]);
});

test('a drag of an edge stops at the least size and at the window', () => {
  const { dragged } = core();
  const place = [100, 50, 500, 400];
  const to = (edge, by) => dragged(place, edge, by, ROOM, LEAST);
  assert.deepEqual(to('se', [-900, -900]), [100, 50, 300, 200]);
  assert.deepEqual(to('nw', [900, 900]), [300, 250, 300, 200]);
  assert.deepEqual(to('se', [900, 900]), [100, 50, 900, 750]);
  assert.deepEqual(to('nw', [-900, -900]), [0, 0, 600, 450]);
});

// npm run test:unit
// The description of the ribbon, by default (src/prf.js) and as a syntax, the decisions behind its
// display (src/ribbon_core.js), and the command, preference and menu item that choose it over the
// language bar. test/ribbon.js covers the ribbon in the running app, and
// test/ribbon-preferences.js its tab in Preferences.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { loadFrontend, root } = require('./support/frontend');
const { createJQuery } = require('./support/dom');

// Loaded by each test, so that a missing or broken module fails the tests that need it.
// eslint-disable-next-line import/no-dynamic-require, global-require -- root is computed
const core = () => require(path.join(root, 'src/ribbon_core.js'));

const { D: bundled } = loadFrontend({ files: ['src/lb.js'] });
const { order, tips } = bundled.lb;

// The ribbon by default, one item per line: the label left of the glyph, the glyph, the label right
// of it. A function has its dyadic meaning on the left and its monadic meaning on the right; an
// operator or a piece of syntax has its label on the right.
const CONTENT = {
  Arithmetic: `
    Plus · + · Conj
    Minus · - · Neg
    Times · × · Sign
    Divide · ÷ · Recip
    Mod · | · Abs
    Max · ⌈ · Ceil
    Min · ⌊ · Floor
    Circ · ○ · π ×
    GCD · ∨ ·
    LCM · ∧ ·`,
  Algebra: `
    Power · * · Exp
    Log · ⍟ · Ln
    Binom · ! · Fact
    Deal · ? · Roll
    Decode · ⊥ ·
    Encode · ⊤ ·
    · ⍉ · Transp
    Mat div · ⌹ · Mat inv
    Mat mult · +.× ·
    Root · *∘÷⍨ ·`,
  Logic: `
    AND · ∧ ·
    OR · ∨ ·
    XOR · ≠ ·
    · ~ · NOT
    NAND · ⍲ ·
    NOR · ⍱ ·
    XNOR · = ·
    IMPLY · ≤ ·
    CIMPLY · ≥ ·
    NIMPLY · > ·
    CNIMPLY · < ·`,
  Comparison: `
    Equal · = ·
    Not Eq · ≠ ·
    Less · < ·
    Greater · > ·
    Match · ≡ ·
    Not match · ≢ ·
    Less or eq · ≤ ·
    Greater or eq · ≥ ·`,
  Structure: `
    Reshape · ⍴ · Shape
    Catenate · , · Ravel
    Take · ↑ · Mix
    Drop · ↓ · Split
    · ≢ · Tally
    Cat first · ⍪ · Table
    · ∊ · Enlist
    Rotate · ⌽ · Reverse
    Rot first · ⊖ · Rev first
    Re-axis · ⍉ · Transp
    · ≡ · Depth
    Part encl · ⊂ · Enclose
    Partition · ⊆ · Nest`,
  Selection: `
    Pick · ⊃ · First
    Index · ⌷ ·
    Replicate · / ·
    Repl first · ⌿ ·
    Expand · \\ ·
    Exp first · ⍀ ·
    Left · ⊣ · Same
    Right · ⊢ · Same
    Index · [;] ·`,
  Sets: `
    Union · ∪ · Unique
    Intersect · ∩ ·
    Without · ~ ·
    · ≠ · Uniq mask
    Sym diff · (∪~∩) ·`,
  'Search & Order': `
    Index of · ⍳ · Indices
    Member · ∊ ·
    Interval · ⍸ · Where
    Find · ⍷ ·
    Grades up · ⍋ · Grade up
    Grades down · ⍒ · Grade down
    Sorts up · ⊂⍤⍋⍛⌷ · Sort up
    Sorts down · ⊂⍤⍒⍛⌷ · Sort down`,
  Combinators: `
    · ⍥ · Over
    · ⍤ · Atop
    · ∘ · Beside
    · ⍛ · Behind`,
  'Function Application': `
    · ⍨ · Const/Commute
    · ∘ · Bind
    · / · Reduce
    · ⌿ · Reduce first
    · \\ · Scan
    · ⍀ · Scan first
    · @ · At
    · & · Spawn
    · ⍠ · Variant
    · ⌶ · I-beam`,
  Iteration: `
    · ⍣ · Power
    · ¨ · Each
    · ⍤ · Rank
    · . · Inner prod
    · ⌸ · Key
    · ⌺ · Stencil
    · ∘. · Outer prod
    · [] · Axis`,
  Execution: `
    · ⋄ · Statement sep
    · ⍝ · Comment
    · ⎕ · Eval input/stdout
    · ⍞ · stdin/stderr
    · ⍎ · Execute
    · → · Branch
    · : · Label
    · # · Root
    · ## · Parent
    · () · Precede`,
  Values: `
    · ← · Assign
    · ¯ · Negative
    · ⍬ · Empty num vec
    · ⍕ · Format
    · ⌷ · Materialise
    · '' · Char vec
    · [⋄] · High-rank
    · (⋄) · Vector
    · (:) · Namespace`,
  'Dfns & Dops': `
    · {} · Dfn/dop
    · ⍺ · Left arg
    · ⍵ · Right arg
    · : · Guard
    · ∇ · Recur fn
    · ⍺⍺ · Left op
    · ⍵⍵ · Right op
    · :: · Err guard
    · ∇∇ · Recur op`,
};

// What stands for a group that has no room for its labels: an icon and a short name.
const TILES = `
  Arithmetic · + · Arith
  Algebra · * · Alg
  Logic · ∧ · Logic
  Comparison · = · Comp
  Structure · ⍴ · Struct
  Selection · ⊃ · Select
  Sets · ∪ · Sets
  Search & Order · ⍳ · Order
  Combinators · ⍥ · Comb
  Function Application · ⍨ · Func
  Iteration · ⍣ · Iter
  Execution · ⋄ · Exec
  Values · ← · Vals
  Dfns & Dops · {} · Dfns`;

// The commands, the preferences and the default menu, over the stand-in DOM.
function commands() {
  const dom = createJQuery();
  const $ = Object.assign(dom.$, { extend: Object.assign, err: () => {} });
  const timers = [];
  // electron: false keeps km.js off os-locale; the Tauri shim (window.__RIDE__) stays.
  const { D } = loadFrontend({
    electron: false,
    files: [
      'src/cmds.js', 'src/prf_core.js', 'src/menu_dsl.js', 'src/prf.js', 'src/prf_menu.js',
      'src/kbds.js', 'src/prf_shc_core.js', 'src/prf_shc.js', 'src/km.js', 'src/menu.js',
    ],
    extra: {
      $, document: dom.document, J: {}, setTimeout: (fn) => timers.push(fn),
    },
  });
  timers.forEach((fn) => fn());
  return { D, dom };
}

const description = () => commands().D.prf.ribbonItems.getDefault();
const groups = () => core().parse(description());
const group = (name) => groups().find((g) => g.name === name);
const ROWS = 4; // by default
const arranged = (name) => core().arrange(group(name), ROWS);
const texts = (items) => items.map((x) => x.text);
const shown = (items) => items.map((x) => `${x.left} · ${x.text} · ${x.right}`.trim());
const listed = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);

test('the groups are in order of priority', () => {
  assert.deepEqual(groups().map((g) => g.name), Object.keys(CONTENT));
});

Object.entries(CONTENT).forEach(([name, content]) => {
  test(`${name} has its items in order, with each label on its side`, () => {
    assert.deepEqual(shown(group(name).items), listed(content));
  });
});

test('each group has an icon and a short name', () => {
  assert.deepEqual(
    groups().map((g) => `${g.name} · ${core().arrange(g, ROWS).icon} · ${g.short}`),
    listed(TILES),
  );
});

// parse(description): the groups that a description lists

const parsed = (...lines) => core().parse(lines.join('\n'));
const onlyItem = (line) => {
  const [{ items }] = parsed('Mine', line);
  assert.equal(items.length, 1);
  return items[0];
};

test('a line that starts in the first column starts a group', () => {
  assert.deepEqual(parsed('One', '  a  +  b', 'Two', '  c  -  d', '  e  ×  f').map((g) => [g.name, texts(g.items)]), [
    ['One', ['+']], ['Two', ['-', '×']],
  ]);
});

test('the short name of a group leaves out what is in brackets', () => {
  const names = (line) => { const [g] = parsed(line); return [g.name, g.short]; };
  assert.deepEqual(names('Func[tion Application]'), ['Function Application', 'Func']);
  assert.deepEqual(names('[Search & ]Order'), ['Search & Order', 'Order']);
  assert.deepEqual(names('Val[ue]s'), ['Values', 'Vals']);
  assert.deepEqual(names('Logic'), ['Logic', 'Logic']);
});

test('the name of a group can have an icon after it', () => {
  const icon = (line) => { const [g] = parsed(line); return [g.name, g.short, g.icon]; };
  assert.deepEqual(icon('Func[tion Application]  ⍨'), ['Function Application', 'Func', '⍨']);
  assert.deepEqual(icon('Axis     []  '), ['Axis', 'Axis', '[]']);
  assert.deepEqual(icon('My phrases  +.×'), ['My phrases', 'My phrases', '+.×']);
  assert.deepEqual(icon('My phrases'), ['My phrases', 'My phrases', '']);
});

test('an item has a label on the left, the text to type and a label on the right', () => {
  assert.deepEqual(onlyItem('  Mat div  ⌹  Mat inv'), { left: 'Mat div', text: '⌹', right: 'Mat inv' });
});

test('_ stands for a label that is missing', () => {
  assert.deepEqual(onlyItem('  _  ⍨  Commute'), { left: '', text: '⍨', right: 'Commute' });
  assert.deepEqual(onlyItem('  GCD  ∨  _'), { left: 'GCD', text: '∨', right: '' });
  assert.deepEqual(onlyItem('  _  ┌  _'), { left: '', text: '┌', right: '' });
});

test('more spaces than two can line up the parts', () => {
  assert.deepEqual(onlyItem('    Not Eq      ≠        Uniq mask   '), { left: 'Not Eq', text: '≠', right: 'Uniq mask' });
});

test('the text to type can have several spaces in a row', () => {
  assert.equal(onlyItem("  _  {⍵,'  '}  Pad").text, "{⍵,'  '}");
  assert.equal(onlyItem("  a  '   '   'x  y'  b").text, "'   '   'x  y'");
});

test('# in the first column starts a comment, and is an item elsewhere', () => {
  assert.deepEqual(parsed('# One', 'Mine', '#  a  +  b', '  _  #  Root', '  _  ##  Parent').map((g) => [g.name, texts(g.items)]), [
    ['Mine', ['#', '##']],
  ]);
});

test('empty lines are skipped', () => {
  assert.deepEqual(texts(parsed('', 'Mine', '', '  a  +  b', '   ', '  c  -  d', '')[0].items), ['+', '-']);
});

// validate(description): null, or { msg, from, to } with the offsets of the line at fault

test('a description that follows the syntax is valid', () => {
  assert.equal(core().validate(description()), null);
  assert.equal(core().validate('Mine\n  _  +  _'), null);
});

['  _  ┌', '  ┌', '  _ ┌ Corner', '  Corner  ┌ _'].forEach((line) => {
  test(`an item without three parts, "${line}", is reported with its line`, () => {
    const before = '# Mine\n\nMine\n  a  +  b\n';
    const { msg, from, to } = core().validate(`${before}${line}\n  c  -  d`);
    assert.match(msg, /^Line 5\b.*two or more spaces/s);
    assert.deepEqual([from, to], [before.length, before.length + line.length]);
  });
});

test('a line in the first column with more than a name and an icon is reported with its line', () => {
  const { msg, from, to } = core().validate('Mine  +\n  a  +  b\nc  -  d\n  e  ×  f');
  assert.match(msg, /^Line 3\b.*icon/s);
  assert.deepEqual([from, to], [18, 25]);
});

test('an item before the first group is reported with its line', () => {
  const { msg, from, to } = core().validate('# Mine\n  a  +  b\nMine\n  c  -  d');
  assert.match(msg, /^Line 2\b.*group/s);
  assert.deepEqual([from, to], [7, 16]);
});

test('the first of several lines at fault is the one reported', () => {
  assert.match(core().validate('Mine\n  a  +  b\n  c\n  d').msg, /^Line 3\b/);
});

test('a description without items is not valid', () => {
  ['', '# Mine', 'Mine\nYours'].forEach((text) => {
    assert.match(core().validate(text).msg, /item/, JSON.stringify(text));
  });
});

// arrange(group, rows): what the ribbon shows of a group at its different widths

const mine = (rows, ...items) => core()
  .arrange(parsed('Mine', ...items.map((x) => `  _  ${x}  _`))[0], rows);

test('the primary items of a group are its first, as many as the ribbon has rows', () => {
  const split = (rows) => {
    const g = mine(rows, 'a', 'b', 'c', 'd', 'e', 'f');
    return [texts(g.primary).join(''), texts(g.secondary).join('')];
  };
  assert.deepEqual(split(4), ['abcd', 'ef']);
  assert.deepEqual(split(1), ['a', 'bcdef']);
  assert.deepEqual(split(10), ['abcdef', '']);
  assert.deepEqual(split(0), ['', 'abcdef']);
});

test('the icon of a group is the one it names, as it is', () => {
  const icon = (line) => core().arrange(parsed(line, '  _  (+⌿÷≢)  _')[0], ROWS).icon;
  assert.equal(icon('Mine  ⌀'), '⌀');
  assert.equal(icon('Mine  +.×'), '+.×');
});

test('a group that names no icon has its first item for one, cut to two characters', () => {
  assert.equal(mine(ROWS, '⍺', '⍵').icon, '⍺');
  assert.equal(mine(ROWS, '{}', '⍵').icon, '{}');
  assert.equal(mine(ROWS, '{(+⌿⍵)÷≢⍵}').icon, '{(');
  assert.equal(mine(ROWS, '😀😀😀').icon, '😀😀');
});

// isRows(number)

test('the number of rows is a whole number from 0 to 9', () => {
  [0, 1, 4, 9].forEach((x) => assert.equal(core().isRows(x), true, String(x)));
  [-1, 2.5, 10, NaN, Infinity].forEach((x) => assert.equal(core().isRows(x), false, String(x)));
});

test('the ribbon has four rows by default', () => {
  assert.equal(commands().D.prf.ribbonRows(), ROWS);
});

test('every glyph of the language bar is in the ribbon', () => {
  const inRibbon = new Set(groups().flatMap((g) => g.items).flatMap((x) => [...x.text]));
  assert.deepEqual([...order].filter((c) => /\S/.test(c) && !inRibbon.has(c)), []);
});

test('every item has a tooltip that explains it, its own or that of its language bar glyph', () => {
  groups().flatMap((g) => g.items).forEach((x) => {
    const [title, text] = core().tip(x, tips);
    assert.ok(title.includes(x.text), `the title for ${x.text} names it`);
    assert.ok(text.length > 0, `${x.text} is explained`);
  });
});

test('the tooltip of the symmetric difference has an example', () => {
  const [title, text] = core().tip({ text: '(∪~∩)' }, tips);
  assert.match(title, /^Symmetric difference/);
  assert.ok(text.includes('1 2 3 (∪~∩) 3 4 5\n1 2 4 5'), text);
});

test('an item that Ride does not know has no tooltip', () => {
  ['{(+⌿⍵)÷≢⍵}', '┌', 'foo', '“”'].forEach((text) => {
    assert.equal(core().tip({ left: '', text, right: 'Mine' }, tips), null, text);
  });
});

test('an item named like a method of an object has no tooltip either', () => {
  ['constructor', 'toString', '__proto__'].forEach((text) => {
    assert.equal(core().tip({ left: '', text, right: 'Mine' }, tips), null, text);
  });
});

test('brackets, parentheses and colons each have one tooltip for all their uses', () => {
  const tip = (text) => core().tip({ text }, tips);
  ['[;]', '[⋄]'].forEach((text) => assert.deepEqual(tip(text), tip('[]')));
  ['(⋄)', '(:)'].forEach((text) => assert.deepEqual(tip(text), tip('()')));
  ['Label', 'Guard'].forEach((use) => assert.ok(tip(':')[1].includes(use), use));
});

test('the tooltips of brackets and parentheses explain array notation from Dyalog 20.0', () => {
  ['20.0.52753', '21.0.55109', undefined].forEach((version) => {
    const [brackets, parentheses] = ['[]', '()'].map((text) => core().tip({ text }, tips, version));
    assert.equal(brackets[0], 'Brackets ([;] [⋄] [])');
    assert.match(brackets[1], /^Indexing:.*^Axis:.*^Matrix or other high-rank array:/ms);
    assert.equal(parentheses[0], 'Parentheses ((⋄) (:) ())');
    assert.match(parentheses[1], /^Precedence:.*^Vector:.*^Namespace:/ms);
  });
});

test('the tooltips of brackets and parentheses leave out array notation before Dyalog 20.0', () => {
  const [brackets, parentheses] = ['[]', '()'].map((text) => core().tip({ text }, tips, '19.0.50027'));
  assert.equal(brackets[0], 'Brackets ([;] [])');
  assert.match(brackets[1], /^Indexing:.*^Axis:/ms);
  assert.equal(parentheses[0], 'Parentheses (())');
  assert.match(parentheses[1], /^Precedence:/);
  assert.doesNotMatch(brackets[1] + parentheses[1], /⋄|array|Vector|Namespace/);
});

test('a language bar glyph has the interpreter\'s own tooltip', () => {
  const live = { '⍴': ['Rho (⍴)', 'from the interpreter'] };
  assert.deepEqual(core().tip(group('Structure').items[0], live), ['Rho (⍴)', 'from the interpreter']);
});

// available(groups, bundledOrder, interpreterOrder, interpreterVersion)

const itemsOf = (all) => all.flatMap((g) => g.items);

test('every item is available when the interpreter knows every glyph', () => {
  assert.deepEqual(core().available(groups(), order, order), groups());
});

test('items with a glyph that the interpreter lacks are left out', () => {
  const before20 = core().available(groups(), order, order.replace('⍛', ''));
  const of = (name) => texts(before20.find((g) => g.name === name).items);
  assert.deepEqual(of('Combinators'), ['⍥', '⍤', '∘']);
  assert.deepEqual(of('Search & Order'), ['⍳', '∊', '⍸', '⍷', '⍋', '⍒']);
  assert.equal(itemsOf(before20).length, itemsOf(groups()).length - 3);
});

test('the item after one that is left out takes its place, and its icon', () => {
  const [g] = core().available(parsed('Mine', '  _  ⍛  _', '  _  a  _', '  _  b  _', '  _  c  _', '  _  d  _'), order, order.replace('⍛', ''));
  const { icon, primary } = core().arrange(g, ROWS);
  assert.deepEqual([icon, texts(primary)], ['a', ['a', 'b', 'c', 'd']]);
});

// Whether an interpreter without ⍛ is offered an item.
const without = (text) => core()
  .available(parsed('Mine', `  _  ${text}  _`), order, order.replace('⍛', '')).length > 0;

test('a phrase with a glyph that the interpreter lacks is left out', () => {
  ['⍛', '+⍛×', "'a'⍛,'b'", "'⍝' ⍛", "'⍛'⍛"].forEach((x) => assert.equal(without(x), false, x));
});

test('a glyph that the interpreter lacks can be in a string or a comment', () => {
  ["'⍛'", "'it''s ⍛'", "foo '⍛' ⍝ bar", '⍝ ⍛', "⍝ don't use ⍛"].forEach((x) => assert.equal(without(x), true, x));
});

test('characters that no language bar lists are always available', () => {
  const all = ['┌', '┬', '“”', '#', '##', ':', '()', 'foo', '😀'];
  const none = core().available(parsed('Mine', ...all.map((x) => `  _  ${x}  _`)), order, '');
  assert.deepEqual(texts(itemsOf(none)), all);
});

test('array notation is available from Dyalog 20.0, and while the version is unknown', () => {
  ['20.0.52753', '21.0.55109', undefined].forEach((version) => {
    assert.deepEqual(core().available(groups(), order, order, version), groups());
  });
});

test('array notation is left out before Dyalog 20.0', () => {
  const before20 = itemsOf(core().available(groups(), order, order, '19.0.50027'));
  const gone = itemsOf(groups()).filter((x) => !texts(before20).includes(x.text));
  assert.deepEqual(texts(gone), ['[⋄]', '(⋄)', '(:)']);
});

test('array notation is left out before Dyalog 20.0 whichever group it is in', () => {
  const all = parsed('Mine', '  a  +  b', '  a  (⋄)  b', '  a  [⋄]  b', '  a  (:)  b');
  assert.deepEqual(texts(itemsOf(core().available(all, order, order, '19.0.50027'))), ['+']);
});

test('a group without available items is left out', () => {
  const all = parsed('One', '  _  ⍛  _', 'Two', '  _  +  _', 'Three');
  const names = core().available(all, order, order.replace('⍛', '')).map((g) => g.name);
  assert.deepEqual(names, ['Two']);
});

// fit(widths, room): one { full, labelled, compact } per group, and the room for all of them

const three = [
  { full: 300, labelled: 100, compact: 20 },
  { full: 200, labelled: 120, compact: 30 },
  { full: 400, labelled: 150, compact: 40 },
];

test('all groups are full when there is room', () => {
  assert.deepEqual(core().fit(three, 900), ['full', 'full', 'full']);
});

test('groups lose their secondary items from the right', () => {
  assert.deepEqual(core().fit(three, 899), ['full', 'full', 'labelled']);
  assert.deepEqual(core().fit(three, 649), ['full', 'labelled', 'labelled']);
  assert.deepEqual(core().fit(three, 569), ['labelled', 'labelled', 'labelled']);
});

test('groups lose their labels from the right once none has secondary items', () => {
  assert.deepEqual(core().fit(three, 370), ['labelled', 'labelled', 'labelled']);
  assert.deepEqual(core().fit(three, 369), ['labelled', 'labelled', 'compact']);
  assert.deepEqual(core().fit(three, 259), ['labelled', 'compact', 'compact']);
  assert.deepEqual(core().fit(three, 169), ['compact', 'compact', 'compact']);
});

test('all groups are compact when even that is too wide', () => {
  assert.deepEqual(core().fit(three, 10), ['compact', 'compact', 'compact']);
  assert.deepEqual(core().fit([], 10), []);
});

// layout(sizes, most, room, widths): the number of rows, and the level of each group. sizes are the
// numbers of items in the groups, and most is the greatest number of rows.

// A column is 100 px wide, and a group without labels 30 px.
const layout = (sizes, most, room) => {
  const widths = (rows, level) => sizes.map((n) => ({
    full: 100 * Math.ceil(n / rows), labelled: 100, compact: 30,
  }[level]));
  const { rows, levels } = core().layout(sizes, most, room, widths);
  return `${rows} ${[...new Set(levels)].join('+')}`;
};

test('a ribbon has no more rows than its largest group has items', () => {
  assert.equal(layout([3, 2], 9, 200), '3 full');
  assert.equal(layout([12, 2], 9, 299), '9 labelled');
});

test('groups that are all shown in full get further columns where there is room, the highest first', () => {
  assert.equal(layout([8, 4, 3], 9, 300), '8 full');
  assert.equal(layout([8, 4, 3], 9, 399), '8 full');
  assert.equal(layout([8, 4, 3], 9, 400), '4 full');
  assert.equal(layout([8, 4, 3], 9, 600), '3 full');
  assert.equal(layout([8, 4, 3], 9, 800), '2 full');
  assert.equal(layout([8, 4, 3], 9, 1500), '1 full');
});

test('further columns never make a ribbon higher than it may be', () => {
  assert.equal(layout([8, 4, 3], 4, 400), '4 full');
  assert.equal(layout([8, 4, 3], 4, 600), '3 full');
});

test('groups without labels take at most four rows', () => {
  [[9, 4], [5, 4], [4, 4], [3, 3], [1, 1]].forEach(([most, rows]) => {
    assert.equal(layout([10, 10, 10], most, 95), `${rows} compact`, `at most ${most}`);
  });
  assert.equal(layout([2, 2, 2], 9, 95), '2 compact');
});

test('next to groups without labels, a ribbon is as high as its highest group', () => {
  assert.equal(layout([12, 12, 12], 9, 160), '9 labelled+compact');
  assert.equal(layout([6, 12, 12], 9, 160), '6 labelled+compact');
  assert.equal(layout([2, 12, 12], 9, 160), '4 labelled+compact');
  assert.equal(layout([2, 12, 12], 3, 160), '3 labelled+compact');
});

test('a ribbon without rows has none, however much room there is', () => {
  const widths = (rows, level) => [{ full: 50, labelled: 50, compact: 30 }[level]];
  assert.deepEqual(core().layout([5], 0, 1000, widths), { rows: 0, levels: ['full'] });
  assert.deepEqual(core().layout([], 4, 1000, () => []), { rows: 0, levels: [] });
});

// foldOut(group, level)

test('a full group has nothing in its fold-out', () => {
  assert.deepEqual(core().foldOut(arranged('Algebra'), 'full'), []);
});

test('a labelled group has its secondary items in its fold-out', () => {
  assert.deepEqual(core().foldOut(arranged('Algebra'), 'labelled'), group('Algebra').items.slice(4));
  assert.deepEqual(core().foldOut(arranged('Combinators'), 'labelled'), []);
});

test('a compact group has all its items in its fold-out', () => {
  assert.deepEqual(core().foldOut(arranged('Algebra'), 'compact'), group('Algebra').items);
  assert.deepEqual(core().foldOut(arranged('Combinators'), 'compact'), group('Combinators').items);
});

test('without rows, every item of a group is in its fold-out', () => {
  const g = core().arrange(group('Combinators'), 0);
  ['full', 'labelled', 'compact'].forEach((level) => {
    assert.deepEqual(core().foldOut(g, level), group('Combinators').items, level);
  });
});

// scrolled(widths, room, button, at, step): where a scroll button takes a ribbon of compact groups.
// The button at an end covers part of the ribbon, unless that end has been reached.

const five = [100, 100, 100, 100, 100];

test('scrolling right makes the last group in view the first, clear of the button there', () => {
  assert.equal(core().scrolled(five, 320, 20, 0, 1), 180);
  assert.equal(core().scrolled(five, 300, 20, 0, 1), 180);
});

test('scrolling left makes the first group in view the last, clear of the button there', () => {
  assert.equal(core().scrolled(five, 220, 20, 280, -1), 200);
  assert.equal(core().scrolled(five, 220, 20, 200, -1), 100);
});

test('scrolling stops at the ends', () => {
  assert.equal(core().scrolled(five, 320, 20, 100, 1), 180);
  assert.equal(core().scrolled(five, 320, 20, 180, 1), 180);
  assert.equal(core().scrolled(five, 320, 20, 100, -1), 0);
  assert.equal(core().scrolled(five, 320, 20, 0, -1), 0);
});

test('scrolling moves on by a group when only one is in view', () => {
  assert.equal(core().scrolled(five, 110, 20, 0, 1), 80);
  assert.equal(core().scrolled(five, 110, 20, 80, 1), 180);
  assert.equal(core().scrolled(five, 110, 20, 390, -1), 310);
  assert.equal(core().scrolled(five, 110, 20, 310, -1), 210);
});

// ends(widths, room, at): the ends that the ribbon can be scrolled towards

test('a ribbon that fits cannot be scrolled', () => {
  assert.deepEqual(core().ends(five, 500, 0), { left: false, right: false });
});

test('a ribbon can be scrolled towards the groups out of view', () => {
  assert.deepEqual(core().ends(five, 300, 0), { left: false, right: true });
  assert.deepEqual(core().ends(five, 300, 100), { left: true, right: true });
  assert.deepEqual(core().ends(five, 300, 200), { left: true, right: false });
});

test('a fraction of a pixel out of view is not worth scrolling to', () => {
  assert.deepEqual(core().ends([100.4, 100.4], 200, 0), { left: false, right: false });
  assert.deepEqual(core().ends(five, 300, 199.5), { left: true, right: false });
});

// beside(box, width, room): where a tooltip goes that must not cover the box of the fold-out

const box = {
  left: 200, right: 400, top: 100, bottom: 300,
};

test('a tooltip goes to the right of the fold-out when there is room', () => {
  assert.deepEqual(core().beside(box, 300, 700), { left: 400, top: 100 });
});

test('a tooltip goes to the left of the fold-out when there is room only there', () => {
  assert.deepEqual(core().beside(box, 200, 599), { left: 0, top: 100 });
});

test('a tooltip goes below the fold-out when neither side has room', () => {
  assert.deepEqual(core().beside(box, 201, 600), { left: 200, top: 300 });
});

// typed(text, selection): what a click types over the selection, and the offsets in it between
// which the text is selected afterwards. Here ‹› stand around what is selected, or | at the caret.

const typing = (item, selection) => {
  const { text, from, to } = core().typed(item, selection);
  const selected = from === to ? '|' : `‹${text.slice(from, to)}›`;
  return text.slice(0, from) + selected + text.slice(to);
};

test('an item that is not an enclosure replaces the selection', () => {
  ['⍴', '⍺⍺', '##', ':', '::', '∘.', '()foo', '(a)', '{(+⌿⍵)÷≢⍵}', '┌┐'].forEach((item) => {
    assert.equal(typing(item, ''), `${item}|`);
    assert.equal(typing(item, 'abc'), `${item}|`);
  });
});

// The last line has the pairs that ⎕FMT takes around text.
const PAIRS = `
  () [] {} '' ""
  “” ‘’ „” ‚’ „“ «» ‹› ”” ’’ »« 『』 「」 ‚‘ ›‹ »» ‟”
  ”„ ’‚ „» «” 《》 〈〉 ’‘ ⹂⹂ 〝〞 ‛’ ❛❜ ❝❞ ❮❯
  ⟪⟫ ⟨⟩ ⌜⌝ ⌞⌟ ⁅⁆ ｟｠ ⎸⎹ ⟅⟆ ⟓⟔ ⟦⟧ ⟬⟭ ⦉⦊ ⦓⦔ ⦕⦖ ⦗⦘ ⧘⧙
  ⧚⧛ 〚〛 ⸢⸣ ⸤⸥ ﹙﹚ ﹛﹜ ﹝﹞ ❲❳ ⸜⸝ ᚛᚜ ༺༻ ༼༽ ⸂⸃ ⸄⸅ ⸉⸊ ⸌⸍
  ⸦⸧ ⹕⹖ ⹗⹘ ⹢⹣ 〔〕 〖〗 〘〙 ｢｣ 【】 ⁽⁾ ₍₎ ⌈⌉ ⌊⌋ ❨❩ ❪❫ ❬❭
  ❰❱ ❴❵ ⟮⟯ ⦃⦄ ⦅⦆ ⦇⦈ ⦋⦌ ⦍⦎ ⦏⦐ ⦑⦒ ⧼⧽ ⸠⸡ ⸨⸩ ⹙⹚ ⹛⹜ （）
  ［］ ｛｝
  ⍞⍞ <> ⊂⊃ ⎕⎕ ¨¨`.trim().split(/\s+/);

test('an item that is a pair of quotation marks or brackets takes the caret inside', () => {
  PAIRS.forEach((pair) => assert.equal(typing(pair, ''), `${pair[0]}|${pair[1]}`));
});

test('an item that is a pair encloses a selection, and leaves it selected', () => {
  PAIRS.forEach((pair) => assert.equal(typing(pair, 'a+"b"'), `${pair[0]}‹a+"b"›${pair[1]}`));
});

test("only '' doubles quotes in a selection", () => {
  PAIRS.filter((pair) => pair !== "''").forEach((pair) => {
    assert.equal(typing(pair, "can't “”"), `${pair[0]}‹can't “”›${pair[1]}`);
  });
});

test("'' encloses a selection, doubles the quotes in it, and leaves it selected", () => {
  assert.equal(typing("''", 'abc'), "'‹abc›'");
  assert.equal(typing("''", "can't"), "'‹can''t›'");
  assert.equal(typing("''", "'a' 'b'"), "'‹''a'' ''b''›'");
});

['[;]', '[⋄]', '(⋄)', '(:)'].forEach((item) => {
  const [open, middle, close] = item;
  test(`${item} has its middle selected`, () => {
    assert.equal(typing(item, ''), `${open}‹${middle}›${close}`);
  });
  test(`${item} takes a selection before its middle, and leaves both selected`, () => {
    assert.equal(typing(item, "a+'b'"), `${open}‹a+'b'${middle}›${close}`);
  });
});

// Choosing the ribbon

test('the language bar shows by default, not the ribbon', () => {
  const { D } = commands();
  assert.equal(D.prf.lbar(), 1);
  assert.equal(D.prf.ribbon(), 0);
});

test('View > Use Ribbon follows Show Language Bar, is checked while the ribbon is chosen, and toggles it', () => {
  const { D, dom } = commands();
  D.ide = { focusedWin: {} };
  // As in src/ide.js, the menu is rebuilt when the preference changes.
  const install = () => D.installMenu(D.parseMenuDSL(D.prf.menu.getDefault()));
  D.prf.ribbon(install);
  install();
  const view = () => dom.doc('.menu > .m-sub').toArray()
    .find((el) => dom.doc(el).find('> .m-opener').text() === 'View');
  const label = (el) => dom.doc(el).children('span').first().text();
  const items = () => dom.doc(view()).find('> .m-box > a').toArray();
  const item = () => items().find((el) => label(el) === 'Use Ribbon');
  const choose = () => {
    dom.click(dom.doc(view()).find('> .m-opener')[0]);
    dom.click(item());
  };
  assert.deepEqual(items().slice(0, 2).map(label), ['Show Language Bar', 'Use Ribbon']);
  assert.equal(dom.doc(item()).hasClass('m-checked'), false);
  choose();
  assert.equal(D.prf.ribbon(), 1);
  assert.equal(dom.doc(item()).hasClass('m-checked'), true);
  choose();
  assert.equal(D.prf.ribbon(), 0);
  assert.equal(dom.doc(item()).hasClass('m-checked'), false);
});

test('a shortcut can be given to the command that switches to the ribbon', () => {
  const { D } = commands();
  const [code, name, keys] = D.cmds.find(([c]) => c === 'RBN');
  assert.deepEqual([code, name, keys.length], ['RBN', 'Toggle ribbon', 0]);
});

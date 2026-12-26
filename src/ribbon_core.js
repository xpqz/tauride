// The ribbon without the DOM: the syntax of its description, which items an interpreter supports,
// how much of each group fits, and what a click types.
// Loads as a plain script (D.ribbonCore) and as a node module. src/ribbon.js shows it.
(function ribbonCoreModule(root) {
  // The syntax of a description, which the default one explains (ribbonItems in src/prf.js).
  // An item has three parts with a gap of at least two spaces between them. The labels have no
  // gaps in them, so the text between them can.
  const ITEM = /^(\S+(?: \S+)*) {2,}(\S.*?) {2,}(\S+(?: \S+)*)$/;
  const NO_LABEL = '_';

  // A group has a name and, after such a gap, an icon.
  const GROUP = /^(\S+(?: \S+)*)(?: {2,}(\S+(?: \S+)*))?$/;

  // The groups that a description lists, as { name, short, icon, items }. short stands for the
  // name where there is little room, and icon is empty if the description has none. An item is
  // { left, text, right }: the text to type and its labels.
  // Throws an error for a line that does not follow the syntax, with the offsets of that line in
  // the description as from and to.
  const parse = (description) => {
    const groups = [];
    let from = 0;
    description.split('\n').forEach((line, i) => {
      const fail = (why) => {
        throw Object.assign(new Error(`Line ${i + 1} of the ribbon ${why}`), { from, to: from + line.length });
      };
      const content = line.trim();
      if (content && /^\S/.test(line) && line[0] !== '#') {
        const parts = GROUP.exec(content);
        if (!parts) {
          fail('starts a group, which has only a name and, after two or more spaces, an icon. '
            + 'An item must be indented.');
        }
        const name = parts[1].replace(/\[([^[\]]*)\]/g, '$1');
        const short = parts[1].replace(/\[[^[\]]*\]/g, '').trim();
        const icon = parts[2] || '';
        groups.push({ name, short, icon, items: [] }); // eslint-disable-line object-curly-newline
      } else if (content && line[0] !== '#') {
        if (!groups.length) fail('is an item, but there is no group above it.');
        const parts = ITEM.exec(content);
        if (!parts) {
          fail('must have three parts, with two or more spaces between them: a label, the text to '
            + `type, and a label. Use ${NO_LABEL} for a missing label.`);
        }
        const [left, right] = [parts[1], parts[3]].map((x) => (x === NO_LABEL ? '' : x));
        groups[groups.length - 1].items.push({ left, text: parts[2], right });
      }
      from += line.length + 1;
    });
    return groups;
  };

  // null for a description that the ribbon can use, else { msg, from, to }. from and to are the
  // offsets of the line at fault, if it is a line.
  const validate = (description) => {
    try {
      const groups = parse(description);
      return groups.some((g) => g.items.length) ? null : { msg: 'The ribbon must have at least one item.' };
    } catch (e) {
      return { msg: e.message, from: e.from, to: e.to };
    }
  };

  // Whether the interpreter, of the version it gives, is at least of another. A version that is
  // not known yet counts as current.
  const isFrom = (first, version) => !(parseFloat(version) < first);
  const ARRAY_NOTATION = 20;
  const ARRAYS = ['[⋄]', '(⋄)', '(:)'];

  // One tooltip for all the uses of a pair of brackets, and one for those of parentheses.
  // arrays: whether the interpreter has array notation.
  const brackets = (arrays) => [
    `Brackets (${arrays ? '[;] [⋄] []' : '[;] []'})`,
    `Indexing:\n\n      10 20 30[2]\n20\n\n      mat[2;]\n\nAxis:\n\n      +/[1] mat${
      arrays ? '\n\nMatrix or other high-rank array:\n\n      [1 2 ⋄ 3 4]\n1 2\n3 4' : ''}`,
  ];
  const parentheses = (arrays) => [
    `Parentheses (${arrays ? '(⋄) (:) ()' : '()'})`,
    `Precedence:\n\n      (2+3)×4\n20${
      arrays ? "\n\nVector:\n\n      ('Hi' ⋄ 42)\n\nNamespace:\n\n      n ← (x:1 ⋄ y:2)\n      n.y\n2" : ''}`,
  ];

  // Tooltips of the items that are not a single glyph of the language bar: a title and a text,
  // in the form of D.lb.tips, or a function that gives them.
  const TIPS = {
    '*∘÷⍨': ['Root (*∘÷⍨)', 'Dyadic function:   Root\n\n      2 *∘÷⍨ 16 49\n4 7\n\nThe same as 16 49*÷2'],
    '+.×': ['Matrix multiplication (+.×)', 'Dyadic function:   Matrix Product\n\n      1 2 3 +.× 4 5 6\n32\n\n      mat\n1 2\n3 4\n      mat +.× mat\n 7 10\n15 22\n\nAn inner product: see also the operator f.g'],
    '∘.': ['Outer product (∘.)', 'Monadic operator: Outer Product\n\nUsed as ∘.g\n\n      1 2 3 ∘.× 1 2 3 4\n1 2 3  4\n2 4 6  8\n3 6 9 12'],
    '⊂⍤⍋⍛⌷': ['Sort up (⊂⍤⍋⍛⌷)', "Monadic function:  Sort ascending\n\n      ⊂⍤⍋⍛⌷ 3 1 4 1 5\n1 1 3 4 5\n\nDyadic function:   Sort the right argument by the left\n\n      3 1 2 ⊂⍤⍋⍛⌷ 'abc'\nbca"],
    '⊂⍤⍒⍛⌷': ['Sort down (⊂⍤⍒⍛⌷)', "Monadic function:  Sort descending\n\n      ⊂⍤⍒⍛⌷ 3 1 4 1 5\n5 4 3 1 1\n\nDyadic function:   Sort the right argument by the left\n\n      3 1 2 ⊂⍤⍒⍛⌷ 'abc'\nacb"],
    '(∪~∩)': ['Symmetric difference (∪~∩)', 'Dyadic function:   Symmetric Difference\n\nThe items that are in only one of the arguments:\n\n      1 2 3 (∪~∩) 3 4 5\n1 2 4 5\n\nThe union without the intersection. The parentheses are needed.'],
    '#': ['Root namespace (#)', 'Niladic:  Root namespace\n\nThe top level of the workspace:\n\n      #.x ← 3'],
    '##': ['Parent namespace (##)', 'Niladic:  Parent namespace\n\nThe space that contains the current one:\n\n      ##.x\n\nThe space that contains ns:\n\n      ns.##'],
    '{}': ['Braces ({})', 'Dfn (function):\n\n      {⍵÷2} 10\n5\n\n      3 {⍺+⍵} 4\n7\n\nDop (operator), if ⍺⍺ or ⍵⍵ appears:\n\n      twice ← {⍺⍺ ⍺⍺ ⍵}\n\nIn the header of a tradfn:\n    {r} ← Foo y      the result is shy\n    r ← {x} Foo y    the left argument is optional'],
    '⍺⍺': ['Double Alpha (⍺⍺)', 'Alpha Alpha Syntax:     Left operand of a dop\n\n      twice ← {⍺⍺ ⍺⍺ ⍵}\n      +∘1 twice 5\n7'],
    '⍵⍵': ['Double Omega (⍵⍵)', 'Omega Omega Syntax:     Right operand of a dop\n\n      atop ← {⍺⍺ ⍵⍵ ⍵}\n      -atop÷ 4\n¯0.25'],
    '∇∇': ['Double Del (∇∇)', 'Del Del Syntax:         dop self-reference (recursion)\n\n      pow ← {⍵=0:⍺ ⋄ (⍺⍺ ⍺)(⍺⍺ ∇∇)⍵-1}\n      3 (2∘×pow) 4\n48'],
    "''": ["Quotes ('')", "Character vector, or scalar if there is one character:\n\n      ⍴ 'APL'\n3\n\nA quote inside is doubled:\n\n      'it''s'\nit's"],
    ':': ['Colon (:)', "Label in a tradfn or tradop:\n\n    next: n ← n-1\n    → (n>0)/next\n\nGuard in a dfn or dop:\n\n      sign ← {⍵<0:'negative' ⋄ 'positive'}\n      sign ¯3\nnegative"],
    '::': ['Double Colon (::)', "Error guard in a dfn or dop:\n\n      recip ← {11::'none' ⋄ ÷⍵}\n      recip 4\n0.25\n      recip 0\nnone\n\nThe error numbers to catch are on the left.\n0 stands for any error."],
    '[;]': brackets,
    '[⋄]': brackets,
    '[]': brackets,
    '(⋄)': parentheses,
    '(:)': parentheses,
    '()': parentheses,
  };

  // Whether n can be the greatest number of rows of the ribbon.
  const isRows = (n) => Number.isInteger(n) && n >= 0 && n <= 9;

  // A group as a ribbon with some number of rows shows it. Its primary items, one for each row,
  // stay visible longest. The icon and the short name stand for a group that has no room for its
  // labels.
  const arrange = (group, rows) => ({
    ...group,
    icon: group.icon || [...group.items[0].text].slice(0, 2).join(''),
    primary: group.items.slice(0, rows),
    secondary: group.items.slice(rows),
  });

  // The tooltip of an item, as [title, text], or null for an item without one, such as a phrase
  // of the user's. tips: D.lb.tips, which hold the interpreter's own texts once it has sent them;
  // version: the interpreter's, if it is known.
  const tip = (item, tips, version) => {
    const of = (list) => Object.prototype.hasOwnProperty.call(list, item.text) && list[item.text];
    const own = of(TIPS);
    if (typeof own === 'function') return own(isFrom(ARRAY_NOTATION, version));
    return own || of(tips) || null;
  };

  // The groups without the items that need a glyph or a version the interpreter lacks, and
  // without the groups that have no items then. bundled: the glyphs of Ride's own language bar;
  // supported: those of the interpreter's; version: the interpreter's, if it is known. Only a
  // bundled glyph can be missing, as no language bar lists the others. Strings and comments can
  // have any character.
  const available = (groups, bundled, supported, version) => {
    const has = ({ text }) => isFrom(ARRAYS.includes(text) ? ARRAY_NOTATION : 0, version)
      && [...text.replace(/'[^']*'/g, '').replace(/⍝.*/, '')]
        .every((c) => supported.includes(c) || !bundled.includes(c));
    return groups.map((g) => ({ ...g, items: g.items.filter(has) })).filter((g) => g.items.length);
  };

  // How much of a group is shown, from most to least:
  //   full      every item with its labels
  //   labelled  the primary items with their labels
  //   compact   its icon and short name
  const LEVELS = ['full', 'labelled', 'compact'];

  // The level of each group such that all fit in room, or 'compact' for all if they cannot.
  // widths: per group, its width at each level.
  const fit = (widths, room) => {
    const levels = widths.map(() => LEVELS[0]);
    let total = widths.reduce((sum, w) => sum + w[LEVELS[0]], 0);
    LEVELS.slice(1).forEach((level, k) => {
      for (let i = widths.length - 1; i >= 0 && total > room; i -= 1) {
        total += widths[i][level] - widths[i][LEVELS[k]];
        levels[i] = level;
      }
    });
    return levels;
  };

  // The most rows that compact groups take: enough for a large icon and the short name.
  const COMPACT_ROWS = 4;

  // How a ribbon shows its groups in room: { rows, levels }. sizes: the number of items in each
  // group; most: the greatest number of rows; widths(rows, level): the width of each group at
  // that level.
  // If every item can be shown, the groups get as many columns as there is room for, the highest
  // group first, so that the ribbon has as few rows as possible. Else the ribbon has as many rows
  // as it may, but no more than its groups use.
  const layout = (sizes, most, room, widths) => {
    const [full, , compact] = LEVELS;
    const isFull = (n) => n > 0 && widths(n, full).reduce((sum, w) => sum + w, 0) <= room;
    const levelsFor = (n) => {
      const byGroup = sizes.map(() => ({}));
      LEVELS.forEach((level) => {
        widths(n, level).forEach((w, i) => { byGroup[i][level] = w; });
      });
      return fit(byGroup, room);
    };
    let rows = Math.min(most, Math.max(0, ...sizes));
    if (isFull(rows)) {
      while (isFull(rows - 1)) rows -= 1;
      return { rows, levels: sizes.map(() => full) };
    }
    let levels = levelsFor(rows);
    if (rows > COMPACT_ROWS && levels.every((x) => x === compact)) {
      rows = COMPACT_ROWS;
      levels = levelsFor(rows);
    }
    const used = sizes.map((n, i) => Math.min(rows, levels[i] === compact ? COMPACT_ROWS : n));
    return { rows: Math.max(0, ...used), levels };
  };

  // A ribbon whose compact groups do not fit scrolls. In what follows, widths are those of its
  // groups, room is the width they are seen through and at is how far it is scrolled.
  const PIXEL = 1; // widths have fractions, scroll positions need not
  const furthest = (widths, room) => Math.max(0, widths.reduce((sum, w) => sum + w, 0) - room);

  // The ends that the ribbon can be scrolled towards.
  const ends = (widths, room, at) => ({
    left: at >= PIXEL, right: at <= furthest(widths, room) - PIXEL,
  });

  // How far the ribbon is scrolled after a click on the button at its right (step 1) or left
  // (step -1) end. The last group in view at that end, even if only in part, becomes the first at
  // the other end. button: the width of a button, which covers the ribbon while its end can be
  // scrolled towards.
  const scrolled = (widths, room, button, at, step) => {
    const lefts = widths.map((_, i) => widths.slice(0, i).reduce((sum, w) => sum + w, 0));
    const rights = widths.map((w, i) => lefts[i] + w);
    const max = furthest(widths, room);
    const covered = ends(widths, room, at);
    if (step > 0) {
      const edge = at + room - (covered.right ? button : 0);
      const target = (i) => (i < widths.length ? lefts[i] - button : max);
      const last = lefts.filter((x) => x < edge - PIXEL).length - 1;
      return Math.min(max, target(target(last) < at + PIXEL ? last + 1 : last));
    }
    const edge = at + (covered.left ? button : 0);
    const target = (i) => (i >= 0 ? rights[i] - room + button : 0);
    const first = rights.filter((x) => x <= edge + PIXEL).length;
    return Math.max(0, target(target(first) > at - PIXEL ? first - 1 : first));
  };

  // Where a tooltip of some width goes so that it does not cover a box: to its right, else to its
  // left, else below it. room: the width of the page.
  const beside = (box, width, room) => {
    if (box.right + width <= room) return { left: box.right, top: box.top };
    if (box.left >= width) return { left: box.left - width, top: box.top };
    return { left: box.left, top: box.bottom };
  };

  // The items of an arranged group that the ribbon does not show. Without rows it shows none.
  const foldOut = (group, level) => {
    if (level === 'compact' || !group.primary.length) return group.items;
    return level === 'labelled' ? group.secondary : [];
  };

  // Pairs of quotation marks and brackets that stand beside the text they enclose. The last line
  // has those that ⎕FMT takes.
  const QUOTES = "''";
  const PAIRS = new Set(`
    () [] {} '' ""
    “” ‘’ „” ‚’ „“ «» ‹› ”” ’’ »« 『』 「」 ‚‘ ›‹ »» ‟”
    ”„ ’‚ „» «” 《》 〈〉 ’‘ ⹂⹂ 〝〞 ‛’ ❛❜ ❝❞ ❮❯
    ⟪⟫ ⟨⟩ ⌜⌝ ⌞⌟ ⁅⁆ ｟｠ ⎸⎹ ⟅⟆ ⟓⟔ ⟦⟧ ⟬⟭ ⦉⦊ ⦓⦔ ⦕⦖ ⦗⦘ ⧘⧙
    ⧚⧛ 〚〛 ⸢⸣ ⸤⸥ ﹙﹚ ﹛﹜ ﹝﹞ ❲❳ ⸜⸝ ᚛᚜ ༺༻ ༼༽ ⸂⸃ ⸄⸅ ⸉⸊ ⸌⸍
    ⸦⸧ ⹕⹖ ⹗⹘ ⹢⹣ 〔〕 〖〗 〘〙 ｢｣ 【】 ⁽⁾ ₍₎ ⌈⌉ ⌊⌋ ❨❩ ❪❫ ❬❭
    ❰❱ ❴❵ ⟮⟯ ⦃⦄ ⦅⦆ ⦇⦈ ⦋⦌ ⦍⦎ ⦏⦐ ⦑⦒ ⧼⧽ ⸠⸡ ⸨⸩ ⹙⹚ ⹛⹜ （）
    ［］ ｛｝
    ⍞⍞ <> ⊂⊃ ⎕⎕ ¨¨`.trim().split(/\s+/));
  // Whether an item goes around the selected text: a pair, or a pair with a separator inside.
  const encloses = (text) => PAIRS.has(text) || ['[;]', ...ARRAYS].includes(text);

  // What typing an item over the selected text gives. from and to are the offsets in it between
  // which the text is then selected; they are equal for a caret.
  const typed = (item, selection) => {
    if (!encloses(item)) return { text: item, from: item.length, to: item.length };
    const quoted = item === QUOTES ? selection.replaceAll("'", QUOTES) : selection;
    const inside = quoted + item.slice(1, -1);
    return { text: item[0] + inside + item.slice(-1), from: 1, to: 1 + inside.length };
  };

  const api = {
    LEVELS,
    parse,
    validate,
    isRows,
    arrange,
    tip,
    available,
    fit,
    layout,
    ends,
    scrolled,
    beside,
    foldOut,
    encloses,
    typed,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.D.ribbonCore = api;
}(typeof window !== 'undefined' ? window : {}));

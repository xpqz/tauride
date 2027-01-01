// The APLcart palette without the DOM: the table, the search, what an entry gives to the Session,
// the editors and the clipboard, and the place of the palette in the window. Loads as a plain
// script (D.aplcartCore) and as a node module. src/aplcart.js shows it.
/* global DecompressionStream */
(function aplcartCoreModule(root) {
  const SOURCE = 'https://raw.githubusercontent.com/abrudz/aplcart/master/table.tsv';
  const COLUMNS = ['SYNTAX', 'DESCRIPTION', 'CLASS', 'TYPE', 'GROUP', 'CATEGORY', 'KEYWORDS', 'TIO', 'DOCS'];
  const secure = (url) => (/^https:\/\//.test(url) ? url : '');

  // The entries of a table, or null if the text is not a table with these columns. The table can
  // come from the network.
  const parse = (tsv) => {
    const [header, ...rows] = tsv.replace(/^\ufeff/, '').split(/\r?\n/).filter(Boolean)
      .map((line) => line.split('\t'));
    if (!rows.length || header.join() !== COLUMNS.join()
      || rows.some((cells) => cells.length !== COLUMNS.length)) return null;
    return rows.map((cells) => {
      const [expression, description] = cells;
      const [example, help] = cells.slice(-2).map(secure);
      // The marks stand for the links, as the icons do on aplcart.info.
      const text = [...cells.slice(0, -2), example && '(>)', help && '(?)'].join('\t').toLowerCase();
      return {
        expression, description, example, help, text,
      };
    });
  };

  // A function that tells whether an entry has all terms of a search, or null if one of them is a
  // regular expression that is not valid.
  const matcher = (query) => {
    try {
      const tests = query.split(' ').filter(Boolean).map((term) => {
        if (/^\/.*\/$/.test(term)) {
          const pattern = new RegExp(term.slice(1, -1), 'iu');
          return (text) => pattern.test(text);
        }
        const lower = term.toLowerCase();
        return (text) => text.includes(lower);
      });
      return ({ text }) => tests.every((has) => has(text));
    } catch (e) {
      return null;
    }
  };

  // An expression without the names that stand for its arrays, such as X, Yv and Nm. System names
  // and character literals are matched so that their letters are not taken for such names.
  const bare = (expression) => expression
    .replace(/'(?:[^']|'')*'|⎕\w+|\b[XYZMNIJABCD][svm]?\b/g, (x) => (/^['⎕]/.test(x) ? x : ''))
    .trim();

  // Lines that only make sense on tio.run: buttons of its page, and what a Session has already.
  const TIO_ONLY = [
    '⍝ Click ⃝⏵ to generate new numbers',
    '⍝ Click ⃝⏵ to refresh',
    "⎕TRAP/⍨←0  ⍝ clear TIO's error trapping",
    "⎕CY'salt' ⋄ enableSALT",
  ];
  const TIO = /^https:\/\/tio\.run\/##(.+)$/;
  const isExample = (url) => TIO.test(url);

  // The lines of a TIO link, for the Session. The link holds the language and the fields of the
  // page, compressed. They are UTF-8 with the byte 255 between them, which is no part of UTF-8 and
  // is decoded as U+FFFD.
  const example = async (url) => {
    const data = TIO.exec(url)[1].replace(/[@-]/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const [language, ...fields] = (await new Response(stream).text()).split('\ufffd');
    if (language !== 'apl-dyalog') throw new Error(`An example in ${language}`);
    const [header, code, footer, input] = fields;
    return [header, code, footer, input].join('\n').split('\n')
      .filter((line) => /\S/.test(line) && !TIO_ONLY.includes(line));
  };

  const action = (name) => (name === 'copy' ? name : 'insert');

  // A place is [left, top, width, height], and a room is the [width, height] of the window. All of
  // the palette stays in the window, with at least the size `least` if the window has that.
  const within = (x, low, high) => Math.max(low, Math.min(x, high));
  const fit = ([left, top, width, height], room, least) => {
    const w = Math.min(Math.max(width, least[0]), room[0]);
    const h = Math.min(Math.max(height, least[1]), room[1]);
    return [within(left, 0, room[0] - w), within(top, 0, room[1] - h), w, h];
  };
  // The place after a drag by [dx, dy] of an edge ('n', 'e', 's', 'w') or a corner, such as 'se',
  // while the opposite edge stays where it is. Without an edge, the palette moves.
  const dragged = (place, edge, [dx, dy], room, least) => {
    if (!edge) return fit([place[0] + dx, place[1] + dy, place[2], place[3]], room, least);
    const along = (start, size, d, low, high, full, min) => {
      const end = start + size;
      if (low) {
        const to = within(start + d, 0, Math.max(0, end - min));
        return [to, end - to];
      }
      return [start, high ? within(size + d, Math.min(min, full - start), full - start) : size];
    };
    const has = (x) => edge.includes(x);
    const [left, width] = along(place[0], place[2], dx, has('w'), has('e'), room[0], least[0]);
    const [top, height] = along(place[1], place[3], dy, has('n'), has('s'), room[1], least[1]);
    return [left, top, width, height];
  };

  const api = {
    SOURCE, action, bare, dragged, example, fit, isExample, matcher, parse,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.D.aplcartCore = api;
}(typeof window !== 'undefined' ? window : {}));

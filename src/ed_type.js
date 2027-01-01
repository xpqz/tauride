// What the title of an editor says about its item. An item is what the interpreter sends with
// OpenWindow or UpdateWindow: {name,text,entityType,readOnly,special_window}.
D.edType = (() => {
  // The type in words, and the glyph with which ⎕ED and )ED create an item of the type. They cannot
  // create a source with several functions, which has a plus. Items of a type without a glyph
  // cannot be edited.
  const TYPES = {
    1: ['function or operator', '∇'],
    2: ['character matrix', '-'],
    4: ['numeric array'],
    8: ['mixed array'],
    16: ['vector of character vectors', '∊'],
    32: ['object representation'],
    64: ['native file'],
    128: ['character vector', '→'],
    256: ['namespace', '⍟'],
    512: ['class', '○'],
    1024: ['interface', '∘'],
    4096: ['external function'],
    16384: ['several functions or operators', '+'],
    262144: ['array notation', '⋄'],
  };
  // The text of a new item.
  const script = (kind) => (name) => `:${kind} ${name}\n:End${kind}`;
  const NEW = {
    1: (name) => name,
    2: () => '',
    16: () => '',
    128: () => '',
    256: script('Namespace'),
    512: script('Class'),
    1024: script('Interface'),
    262144: () => '',
  };
  // A file has its path for a name, and is a function for the interpreter. A special window shows
  // the value of a part of an expression.
  const isFile = ({ name }) => /[\\/]/.test(name);
  const isItem = (x) => !x.special_window && !isFile(x);
  // Ride cannot edit text with line breaks in it, although the interpreter says that it can be.
  const isReadOnly = ({ readOnly, text }) => !!readOnly || text.some((line) => /[\n\r]/.test(line));
  const words = (x) => {
    // A read-only array can have any shape and, with type 16, any items.
    if (x.entityType === 16 && x.readOnly) return 'nested array';
    if (x.entityType === 2 && x.readOnly) return 'character array';
    return (TYPES[x.entityType] || ['item'])[0];
  };
  return {
    // The glyph shows that the item can be edited, and as what.
    glyph: (x) => (isItem(x) && !isReadOnly(x) && (TYPES[x.entityType] || [])[1]) || '',
    // The title is the name in the text of the editor, which can differ from that of the item.
    describe: (x, { title, isNew, isModified } = {}) => {
      const name = (!isFile(x) && title) || x.name;
      const what = isItem(x) ? `${name}: ${isNew ? 'new ' : ''}${words(x)}` : name;
      return `${what}${isModified ? ', modified' : ''}${isItem(x) && isReadOnly(x) ? ', read-only' : ''}`;
    },
    // An empty item that exists can look new too.
    looksNew: (x) => isItem(x) && !x.readOnly && !!NEW[x.entityType]
      && x.text.map((line) => line.trim()).join('\n') === NEW[x.entityType](x.name),
  };
})();

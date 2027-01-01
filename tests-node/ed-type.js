// npm run test:unit
// What the title of an editor says about its item (src/ed_type.js): the glyph of its type, and
// whether the text is that of a new item. test/editor-type.js covers the tabs and the windows.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontend } = require('./support/frontend');

const { D } = loadFrontend({ files: ['src/ed_type.js'] });
const item = (entityType, name, text, others = {}) => ({
  entityType, name, text, special_window: 0, ...others,
});

test('each type that ⎕ED can create has the glyph that ⎕ED takes', () => {
  const glyphs = {
    1: '∇', 128: '→', 16: '∊', 2: '-', 262144: '⋄', 256: '⍟', 512: '○', 1024: '∘',
  };
  Object.keys(glyphs).forEach((type) => {
    assert.equal(D.edType.glyph(item(+type, 'x', [''])), glyphs[type], type);
  });
});

test('a source with several functions has a plus', () => {
  assert.equal(D.edType.glyph(item(16384, 'foo', ['∇foo', '∇', 'goo←{⍵}'])), '+');
});

test('an item that cannot be edited has no glyph', () => {
  // As the interpreter sends ⍳2 2, 'a', +/, a namespace without a script, and an external function.
  [
    [16, [' 1 1  1 2', ' 2 1  2 2']], [2, ['a']], [1, [' p←+/']], [256, ['#.[Namespace]']], [4096, ['getpid']],
  ].forEach(([type, text]) => assert.equal(D.edType.glyph(item(type, 'x', text, { readOnly: 1 })), '', `${type}`));
  // Ride cannot edit text with line breaks in it, although the interpreter says that it can be.
  assert.equal(D.edType.glyph(item(16, 'x', ['ab\ncd', 'ef'], { readOnly: 0 })), '');
});

test('numeric and mixed arrays, object representations and files have no glyph', () => {
  [4, 8, 32, 64].forEach((type) => assert.equal(D.edType.glyph(item(type, 'x', ['1 2'])), '', `${type}`));
  assert.equal(D.edType.glyph(item(1, '/tmp/readme.txt', ['Hello'])), '');
  assert.equal(D.edType.glyph(item(1, 'C:\\tmp\\readme.txt', ['Hello'])), '');
});

test('a window that shows a part of an expression has no glyph', () => {
  assert.equal(D.edType.glyph(item(128, 'Left', ['abc'], { special_window: 16 })), '');
});

test('the text of a new item is its name, empty, or an empty script', () => {
  [
    [1, ['foo']], [128, ['']], [16, ['']], [2, ['']], [262144, ['']],
    [256, [':Namespace foo', ':EndNamespace']],
    [512, [':Class foo', ':EndClass']],
    [1024, [':Interface foo', ':EndInterface']],
  ].forEach(([type, text]) => assert.equal(D.edType.looksNew(item(type, 'foo', text)), true, `${type}`));
});

test('an item with any other text does not look new', () => {
  [
    [1, [' r←foo', ' r←1']], [1, ['goo']], [128, ['foo']], [16, ['', '']], [4, ['']],
    [256, [':Namespace foo', 'a←1', ':EndNamespace']],
    [512, [':Class goo', ':EndClass']],
  ].forEach(([type, text]) => assert.equal(D.edType.looksNew(item(type, 'foo', text)), false, `${type} ${text}`));
  assert.equal(D.edType.looksNew(item(128, 'Left', [''], { special_window: 16 })), false);
  assert.equal(D.edType.looksNew(item(1, '/tmp/foo', ['/tmp/foo'])), false);
  assert.equal(D.edType.looksNew(item(16, 'foo', [''], { readOnly: 1 })), false); // ⊂''
});

test('the description names the type in words, and says whether the item is new, modified or read-only', () => {
  const describe = (type, text, others, state) => D.edType.describe(item(type, 'x', text, others), state);
  assert.equal(describe(1, ['x', '1']), 'x: function or operator');
  assert.equal(describe(1, ['x'], {}, { isNew: true }), 'x: new function or operator');
  assert.equal(describe(128, ['ab'], {}, { isNew: true, isModified: true }), 'x: new character vector, modified');
  assert.equal(describe(16, ['ab', 'cd'], {}, { isModified: true }), 'x: vector of character vectors, modified');
  assert.equal(describe(16, [' 1 1  1 2'], { readOnly: 1 }), 'x: nested array, read-only');
  assert.equal(describe(4, ['1 2 3'], { readOnly: 1 }), 'x: numeric array, read-only');
  // A scalar, or an array with three or more axes: the interpreter does not say which.
  assert.equal(describe(2, ['a'], { readOnly: 1 }), 'x: character array, read-only');
  assert.equal(describe(2, ['a\nb', 'cde']), 'x: character matrix, read-only');
  assert.equal(describe(16384, ['∇x', '∇', '∇y', '∇']), 'x: several functions or operators');
});

test('the description has the name from the text of the editor', () => {
  assert.equal(D.edType.describe(item(1, 'foo', ['foo']), { title: 'goo', isModified: true }), 'goo: function or operator, modified');
});

test('the description of a file is its path', () => {
  assert.equal(D.edType.describe(item(1, '/tmp/readme.txt', ['Hello'])), '/tmp/readme.txt');
  assert.equal(D.edType.describe(item(1, '/tmp/readme.txt', ['Hello']), { isModified: true }), '/tmp/readme.txt, modified');
});

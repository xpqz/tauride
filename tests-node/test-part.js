const test = require('node:test');
const assert = require('node:assert');
const { testPart, takePart } = require('../tools/test-part');

const files = Array.from({ length: 20 }, (_, i) => `test/${String.fromCharCode(97 + i)}.js`);

test('the parts of the UI suite hold each file once', () => {
  const parts = [1, 2, 3, 4, 5, 6].map((n) => testPart(files, `${n}/6`));
  assert.deepStrictEqual(parts.flat().sort(), files);
  assert.ok(parts.every((p) => p.length === 3 || p.length === 4));
});

test('a part does not depend on the order in which the files are listed', () => {
  assert.deepStrictEqual(testPart([...files].reverse(), '2/6'), testPart(files, '2/6'));
});

test('a part that does not exist is refused', () => {
  ['0/6', '7/6', '2', '', 'a/b'].forEach((spec) => {
    assert.throws(() => testPart(files, spec), /Not a part of the suite/);
  });
});

test('--part= is replaced by its files, and the other arguments are kept', () => {
  const { files: chosen, rest } = takePart(['--match=x', '--part=2/3']);
  assert.deepStrictEqual(rest, ['--match=x']);
  assert.ok(chosen.length > 0);
  assert.ok(chosen.every((f) => /^test\/[^_].*\.js$/.test(f)));
});

test('without --part= no files are chosen', () => {
  assert.deepStrictEqual(takePart(['test/ed.js']), { files: [], rest: ['test/ed.js'] });
});

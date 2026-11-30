// npm run test:unit
// The pure part of the notebook pane (src/nb_core.js): parsing an .ipynb
// document into cells and outputs, and recognising a Dyalog notebook.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nb = require('../src/nb_core');

const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures/nb', f), 'utf8');
const doc = (meta, cells = []) => JSON.stringify({
  nbformat: 4, nbformat_minor: 5, metadata: meta, cells,
});

test('dyalog kernels are runnable', () => {
  assert.equal(nb.parseNotebook(doc({ kernelspec: { name: 'dyalog_apl' } })).runnable, true);
  assert.equal(nb.parseNotebook(doc({ kernelspec: { name: 'dyalog-kernel' } })).runnable, true);
  assert.equal(nb.parseNotebook(doc({ language_info: { name: 'APL' } })).runnable, true);
  const py = nb.parseNotebook(doc({ kernelspec: { name: 'python3' }, language_info: { name: 'python' } }));
  assert.equal(py.runnable, false);
  assert.equal(py.kernel, 'python3');
});

test('rejects non-notebooks', () => {
  assert.throws(() => nb.parseNotebook('{'), /^Error: not a notebook:/);
  assert.throws(() => nb.parseNotebook(JSON.stringify({ nbformat: 3, cells: [] })), /not a notebook:/);
  assert.throws(() => nb.parseNotebook(JSON.stringify({ nbformat: 4 })), /not a notebook:/);
});

test('joins sources and maps outputs', () => {
  const { cells } = nb.parseNotebook(fixture('minimal.ipynb'));
  assert.deepEqual(cells.map((c) => c.type), ['markdown', 'code', 'code']);
  assert.equal(cells[0].source, '# Title\ntext');
  assert.equal(cells[1].outputs[0].kind, 'html');
  assert.equal(cells[1].outputs[0].value, '<pre>1 2 3</pre>');
  assert.equal(cells[2].outputs[0].kind, 'error');
});

test('maps each output type', () => {
  const out = (o) => nb.parseNotebook(doc({}, [{ cell_type: 'code', source: '', outputs: [o] }])).cells[0].outputs;
  assert.deepEqual(out({ output_type: 'stream', name: 'stdout', text: ['a', 'b'] }), [{ kind: 'text', value: 'ab' }]);
  assert.deepEqual(out({ output_type: 'error', traceback: ['x', 'y'] }), [{ kind: 'error', value: 'x\ny' }]);
  assert.deepEqual(out({ output_type: 'display_data', data: { 'image/png': 'QUJD\n', 'text/plain': 'p' } }), [{ kind: 'png', value: 'QUJD' }]);
  assert.deepEqual(out({ output_type: 'execute_result', data: { 'text/plain': ['1 ', '2'] } }), [{ kind: 'text', value: '1 2' }]);
});

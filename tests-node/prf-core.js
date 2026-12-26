// npm run test:unit
// Preference coercion, persistence and notification, and the file-backed
// store (src/prf_core.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/prf_core');

const memoryDb = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, v),
    removeItem: (k) => m.delete(k),
    raw: m,
  };
};
const make = (defs, { ipc } = {}) => {
  const db = memoryDb();
  const prf = core.definePrefs({}, defs, { db: () => db, ipc: () => ipc });
  return { db, prf };
};

test('a preference reads as its default until set', () => {
  const { prf } = make([['n', 5], ['s', 'x'], ['o', { a: 1 }]]);
  assert.equal(prf.n(), 5);
  assert.equal(prf.s(), 'x');
  assert.deepEqual(prf.o(), { a: 1 });
  assert.equal(prf.n.getDefault(), 5);
});

test('modifying a value read at its default leaves the default intact', () => {
  const { prf } = make([['o', { a: 1, n: { b: 2 } }], ['l', [1, 2]]]);
  const o = prf.o();
  o.a = 9; o.n.b = 9;
  prf.l().push(3);
  assert.deepEqual(prf.o(), { a: 1, n: { b: 2 } });
  assert.deepEqual(prf.o.getDefault(), { a: 1, n: { b: 2 } });
  assert.deepEqual(prf.l(), [1, 2]);
  const g = prf.o.getDefault();
  g.a = 5;
  assert.deepEqual(prf.o.getDefault(), { a: 1, n: { b: 2 } });
});

test('saving a modified copy of the default stores it and keeps the default', () => {
  const { prf, db } = make([['o', { w: 800, x: 200 }]]);
  prf.o(Object.assign(prf.o(), { w: 700, x: 300 }));
  assert.deepEqual(prf.o(), { w: 700, x: 300 });
  assert.deepEqual(prf.o.getDefault(), { w: 800, x: 200 });
  prf.o(prf.o.getDefault());
  assert.equal(db.raw.has('o'), false);
  assert.deepEqual(prf.o(), { w: 800, x: 200 });
});

test('a stored object is returned as a fresh copy', () => {
  const { prf } = make([['o', { a: 1 }]]);
  prf.o({ a: 2 });
  prf.o().a = 3;
  assert.deepEqual(prf.o(), { a: 2 });
});

test('numbers are coerced from strings and booleans', () => {
  const { prf, db } = make([['n', 5]]);
  assert.equal(prf.n('7'), 7);
  assert.equal(prf.n(), 7);
  assert.equal(db.raw.get('n'), '7');
  prf.n(true);
  assert.equal(prf.n(), 1);
  prf.n('abc');
  assert.ok(Number.isNaN(prf.n()));
});

test('strings are coerced from anything', () => {
  const { prf } = make([['s', 'x']]);
  assert.equal(prf.s(12), '12');
  assert.equal(prf.s(), '12');
});

test('objects are stored as JSON and accept JSON text', () => {
  const { prf, db } = make([['o', { a: 1 }]]);
  prf.o({ b: [1, 2] });
  assert.equal(db.raw.get('o'), '{"b":[1,2]}');
  assert.deepEqual(prf.o(), { b: [1, 2] });
  prf.o('{"c":3}');
  assert.deepEqual(prf.o(), { c: 3 });
  assert.throws(() => prf.o('{'), SyntaxError);
});

test('setting the default value removes the stored entry', () => {
  const { prf, db } = make([['n', 5], ['o', { a: 1 }], ['b', 0]]);
  prf.n(9);
  assert.ok(db.raw.has('n'));
  prf.n(5);
  assert.equal(db.raw.has('n'), false);
  prf.o({ a: 2 });
  prf.o({ a: 1 });
  assert.equal(db.raw.has('o'), false);
  prf.b(0);
  assert.equal(db.raw.has('b'), false);
});

test('listeners get the new and old values, and only on a real change', () => {
  const { prf } = make([['n', 5]]);
  const seen = [];
  assert.equal(prf.n((nx, y) => seen.push([nx, y])), null);
  prf.n(6);
  prf.n(6);
  prf.n('6');
  prf.n(5);
  assert.deepEqual(seen, [[6, 5], [5, 6]]);
});

test('toggle flips a 0/1 preference', () => {
  const { prf } = make([['b', 1]]);
  assert.equal(prf.b.toggle(), 0);
  assert.equal(prf.b.toggle(), 1);
  assert.equal(prf.b(), 1);
});

test('a listener added while notifying is called in the same round', () => {
  const { prf } = make([['n', 0]]);
  const seen = [];
  prf.n(() => { prf.n(() => seen.push('late')); });
  prf.n(1);
  assert.deepEqual(seen, ['late']);
});

test('a change is broadcast to helper windows, and to the master unless silent', () => {
  const sent = [];
  const ipc = {
    server: { broadcast: (...a) => sent.push(['broadcast', ...a]) },
    of: { ride_master: { emit: (...a) => sent.push(['emit', ...a]) } },
  };
  const { prf } = make([['n', 0]], { ipc });
  prf.n(1);
  prf.n(2, true);
  assert.deepEqual(sent, [
    ['broadcast', 'prf', ['n', 1]], ['emit', 'prf', ['n', 1]],
    ['broadcast', 'prf', ['n', 2]],
  ]);
});

test('an ipc with neither server nor master is tolerated', () => {
  const { prf } = make([['n', 0]], { ipc: { of: {} } });
  assert.equal(prf.n(3), 3);
});

const memoryFs = (files = {}) => {
  const writes = [];
  return {
    files,
    writes,
    existsSync: (f) => f in files,
    readFileSync: (f) => files[f],
    writeFileSync: (f, s) => { files[f] = s; writes.push(s); },
  };
};

test('the file store starts empty without a file and writes on every change', () => {
  const fs = memoryFs();
  const db = core.createFileStore({ fs, file: '/p.json' });
  assert.equal(db.length, 0);
  assert.equal(db.getItem('a'), null);
  assert.equal(fs.writes.length, 0);
  db.setItem('b', '2');
  db.setItem('a', '1');
  assert.equal(fs.files['/p.json'], '{\n  "a":"1",\n  "b":"2"\n}\n');
  db.setItem('a', '9');
  assert.equal(db.getItem('a'), '9');
  assert.equal(db.length, 2);
  db.removeItem('b');
  assert.equal(fs.files['/p.json'], '{\n  "a":"9"\n}\n');
  const n = fs.writes.length;
  db.removeItem('absent');
  assert.equal(fs.writes.length, n);
});

test('the file store loads an existing file and round-trips', () => {
  const fs = memoryFs({ '/p.json': '{\n  "x":"1",\n  "y":"{\\"a\\":2}"\n}\n' });
  const db = core.createFileStore({ fs, file: '/p.json' });
  assert.equal(db.getItem('x'), '1');
  assert.deepEqual(db._getAll(), { x: '1', y: '{"a":2}' });
  assert.equal(db.key(1), 'y');
  db.setItem('z', '3');
  const again = core.createFileStore({ fs, file: '/p.json' });
  assert.deepEqual(again._getAll(), { x: '1', y: '{"a":2}', z: '3' });
});

test('the file store reports an unreadable file and carries on empty', () => {
  const errors = [];
  const fs = memoryFs({ '/p.json': '{not json' });
  const db = core.createFileStore({ fs, file: '/p.json', log: (e) => errors.push(e) });
  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof SyntaxError);
  assert.equal(db.length, 0);
});

test('preferences persist through the file store across a restart', () => {
  const fs = memoryFs();
  const defs = [['n', 5], ['o', { a: 1 }]];
  const run = () => {
    const db = core.createFileStore({ fs, file: '/p.json' });
    return core.definePrefs({}, defs, { db: () => db, ipc: () => undefined });
  };
  const first = run();
  first.n(8);
  first.o({ a: 2 });
  const second = run();
  assert.equal(second.n(), 8);
  assert.deepEqual(second.o(), { a: 2 });
  second.n(5);
  assert.equal(run().n(), 5);
  assert.equal(JSON.parse(fs.files['/p.json']).n, undefined);
});

test('a store without an ipc accessor still sets and notifies', () => {
  const db = memoryDb();
  const prf = core.definePrefs({}, [['n', 0]], { db: () => db });
  const seen = [];
  prf.n((x) => seen.push(x));
  assert.equal(prf.n(4), 4);
  assert.deepEqual(seen, [4]);
});

test('a check for a whole number accepts those from its minimum up that fit in 32 bits', () => {
  const check = core.whole(1, 'no');
  ['1', ' 12 ', '2147483647'].forEach((x) => assert.equal(check(x), '', x));
  ['', ' ', '0', '-1', '1.5', 'x', '12px', '2147483648', 'Infinity']
    .forEach((x) => assert.equal(check(x), 'no', x));
  assert.equal(core.whole(0, 'no')('0'), '');
});

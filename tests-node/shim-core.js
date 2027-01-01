// npm run test:unit
// The shim's pure built-ins (tauri/shim_core.js): path, querystring,
// EventEmitter, the sync bridge's error translation and the naming helpers.
const test = require('node:test');
const assert = require('node:assert/strict');
const nodePath = require('node:path');
const nodeQs = require('node:querystring');
const core = require('../tauri/shim_core');

const path = core.createPath(() => '/work/dir');

test('path.normalize agrees with Node for POSIX paths', () => {
  [
    '/', '.', '', 'a', 'a/b/../c', '/a/./b//c/', '../a', '../../a/b', '/..', '/../a', 'a/..', 'a/../..',
    './a', '/a/b/../../..', 'a//b',
  ].forEach((p) => {
    const expected = nodePath.posix.normalize(p);
    // Node keeps a trailing slash; the shim never does
    assert.equal(path.normalize(p), expected.length > 1 ? expected.replace(/\/$/, '') : expected, p);
  });
});

test('path.join skips empty segments and normalizes', () => {
  assert.equal(path.join('a', '', 'b'), 'a/b');
  assert.equal(path.join('/a', '../b', 'c'), '/b/c');
  assert.equal(path.join(), '.');
  assert.equal(path.join('a', '..'), '.');
});

test('path.resolve anchors a relative path at the working directory', () => {
  assert.equal(path.resolve('a/b'), '/work/dir/a/b');
  assert.equal(path.resolve('/x', 'y'), '/x/y');
  assert.equal(path.resolve('/x', '/y', 'z'), '/y/z');
  assert.equal(path.resolve('../up'), '/work/up');
  assert.equal(path.resolve('/x/y', '..', 'z'), '/x/z');
});

test('path.resolve reads the working directory at call time', () => {
  let cwd = '/one';
  const p = core.createPath(() => cwd);
  assert.equal(p.resolve('f'), '/one/f');
  cwd = '/two';
  assert.equal(p.resolve('f'), '/two/f');
});

test('path.dirname, basename and extname follow Node for common inputs', () => {
  ['/a/b/c.txt', '/a/b/', '/a', '/', 'a', 'a/b', '/a/b.c.d', '/a/.hidden', 'x.'].forEach((p) => {
    assert.equal(path.dirname(p), nodePath.posix.dirname(p), `dirname ${p}`);
    assert.equal(path.basename(p), nodePath.posix.basename(p), `basename ${p}`);
    assert.equal(path.extname(p), nodePath.posix.extname(p), `extname ${p}`);
  });
  assert.equal(path.basename('/a/b.txt', '.txt'), 'b');
  assert.equal(path.basename('/a/b.txt', '.md'), 'b.txt');
});

test('path.relative between absolute and relative paths', () => {
  assert.equal(path.relative('/a/b', '/a/c/d'), '../c/d');
  assert.equal(path.relative('/a/b', '/a/b'), '');
  assert.equal(path.relative('/a', '/a/b/c'), 'b/c');
  assert.equal(path.relative('x', 'x/y'), 'y'); // both resolved against the working directory
});

test('path is POSIX only: separator, delimiter, isAbsolute and the posix alias', () => {
  assert.equal(path.sep, '/');
  assert.equal(path.delimiter, ':');
  assert.equal(path.posix, path);
  assert.equal(path.isAbsolute('/a'), true);
  assert.equal(path.isAbsolute('a'), false);
});

test('querystring.parse decodes, treats + as space and gathers repeated keys', () => {
  assert.deepEqual(core.querystring.parse('a=1&b=x%20y&c=p+q'), { a: '1', b: 'x y', c: 'p q' });
  assert.deepEqual(core.querystring.parse('k=1&k=2&k=3'), { k: ['1', '2', '3'] });
  assert.deepEqual(core.querystring.parse('flag&x='), { flag: '', x: '' });
  assert.deepEqual(core.querystring.parse(''), {});
  assert.deepEqual(core.querystring.parse(undefined), {});
  assert.deepEqual(core.querystring.parse('&&a=1&&'), { a: '1' });
  assert.deepEqual(core.querystring.parse('a=b=c'), { a: 'b=c' });
});

test('querystring.parse agrees with Node on typical page queries', () => {
  ['RIDE_SPAWN=%2Fusr%2Fbin%2Fdyalog&type=editor', 'a=1&a=2&b=%E2%8D%B4', 'x=%20'].forEach((q) => {
    assert.deepEqual({ ...core.querystring.parse(q) }, { ...nodeQs.parse(q) }, q);
  });
});

test('querystring.stringify encodes keys and values', () => {
  assert.equal(core.querystring.stringify({ a: '1', 'b c': 'x&y' }), 'a=1&b%20c=x%26y');
  assert.equal(core.querystring.stringify({}), '');
  const o = { type: 'prf', n: 5 };
  assert.deepEqual(core.querystring.parse(core.querystring.stringify(o)), { type: 'prf', n: '5' });
});

test('EventEmitter on/emit/off/once/listeners', () => {
  const e = new core.EventEmitter();
  const seen = [];
  const f = (x) => seen.push(['f', x]);
  assert.equal(e.on('a', f), e);
  e.once('a', (x) => seen.push(['once', x]));
  assert.equal(e.emit('a', 1), true);
  assert.equal(e.emit('a', 2), true);
  assert.deepEqual(seen, [['f', 1], ['once', 1], ['f', 2]]);
  assert.equal(e.listenerCount('a'), 1);
  e.off('a', f);
  assert.equal(e.emit('a', 3), false);
  assert.deepEqual(e.listeners('a'), []);
});

test('EventEmitter once can be removed by the original listener', () => {
  const e = new core.EventEmitter();
  const f = () => { throw new Error('should not run'); };
  e.once('x', f);
  e.removeListener('x', f);
  assert.equal(e.emit('x'), false);
});

test('EventEmitter emit survives a listener that removes itself', () => {
  const e = new core.EventEmitter();
  const order = [];
  const a = () => { order.push('a'); e.off('x', a); };
  e.on('x', a);
  e.on('x', () => order.push('b'));
  e.emit('x');
  e.emit('x');
  assert.deepEqual(order, ['a', 'b', 'b']);
});

test('EventEmitter throws an unhandled error event and ignores other unhandled events', () => {
  const e = new core.EventEmitter();
  const boom = new Error('boom');
  assert.throws(() => e.emit('error', boom), boom);
  assert.equal(e.emit('nothing'), false);
  e.on('error', () => {});
  assert.equal(e.emit('error', boom), true);
});

test('EventEmitter removeAllListeners clears one event or all', () => {
  const e = new core.EventEmitter();
  e.on('a', () => {}).on('b', () => {});
  e.removeAllListeners('a');
  assert.equal(e.listenerCount('a'), 0);
  assert.equal(e.listenerCount('b'), 1);
  e.removeAllListeners();
  assert.equal(e.listenerCount('b'), 0);
});

test('syncError carries the bridge message and errno code', () => {
  const { error, expected } = core.syncError('fs/readFile', { message: 'no such file', code: 'EACCES' });
  assert.ok(error instanceof Error);
  assert.equal(error.message, 'no such file');
  assert.equal(error.code, 'EACCES');
  assert.equal(expected, false);
});

test('syncError marks a missing file as expected only for probes and reads', () => {
  const enoent = { message: 'x', code: 'ENOENT' };
  ['fs/exists', 'fs/stat', 'fs/readFile'].forEach((op) => {
    assert.equal(core.syncError(op, enoent).expected, true, op);
  });
  ['fs/writeFile', 'fs/readdir', 'fs/unlink', 'dialog/open', 'fs/readFileX'].forEach((op) => {
    assert.equal(core.syncError(op, enoent).expected, false, op);
  });
  assert.equal(core.syncError('fs/stat', { message: 'x', code: 'EPERM' }).expected, false);
});

test('syncError keeps an absent code absent', () => {
  assert.equal(core.syncError('fs/stat', { message: 'x' }).error.code, undefined);
});

test('nodeErr wraps Errors, plain objects and strings, keeping a code', () => {
  const a = core.nodeErr({ message: 'refused', code: 'ECONNREFUSED' });
  assert.ok(a instanceof Error);
  assert.equal(a.message, 'refused');
  assert.equal(a.code, 'ECONNREFUSED');
  assert.equal(core.nodeErr('plain').message, 'plain');
  assert.equal(core.nodeErr('plain').code, undefined);
  assert.equal(core.nodeErr(new Error('e')).message, 'e');
  assert.equal(core.nodeErr(undefined).message, 'undefined');
});

test('schemeUrl uses the WebView2 host form on Windows only', () => {
  assert.equal(core.schemeUrl('windows', 'ridesync'), 'http://ridesync.localhost');
  assert.equal(core.schemeUrl('macos', 'ridesync'), 'ridesync://localhost');
  assert.equal(core.schemeUrl('linux', 'ridefile'), 'ridefile://localhost');
});

test('nodePlatform maps Rust OS names to Node platform names', () => {
  assert.equal(core.nodePlatform('windows'), 'win32');
  assert.equal(core.nodePlatform('macos'), 'darwin');
  assert.equal(core.nodePlatform('linux'), 'linux');
});

test('localeId turns a POSIX locale into a BCP 47 tag', () => {
  assert.equal(core.localeId('en_GB.UTF-8'), 'en-GB');
  assert.equal(core.localeId('de_DE'), 'de-DE');
  assert.equal(core.localeId('C'), 'C');
});

test('window labels map to ids and sessions', () => {
  assert.equal(core.labelId('main'), 1);
  assert.equal(core.labelId('w1000001'), 1000001);
  assert.equal(core.idLabel(1), 'main');
  assert.equal(core.idLabel(42), 'w42');
  assert.equal(core.sessionLabelOf('main'), 'main');
  assert.equal(core.sessionLabelOf('w1000001'), 'w1000001');
  assert.equal(core.sessionLabelOf('w1000057'), 'w1000001');
  assert.equal(core.sessionLabelOf('w57'), 'main');
  assert.equal(core.sessionLabelOf('w2000123'), 'w2000001');
});

test('toText and encOf', () => {
  assert.equal(core.toText('a'), 'a');
  assert.equal(core.toText(12), '12');
  assert.equal(core.encOf('utf8'), 'utf8');
  assert.equal(core.encOf({ encoding: 'utf8' }), 'utf8');
  assert.equal(core.encOf({}), undefined);
  assert.equal(core.encOf(undefined), undefined);
});

test('fmt renders errors with their stack, strings as is and others as JSON', () => {
  const e = new Error('bad');
  assert.ok(core.fmt(e).startsWith('Error: bad\n'));
  assert.equal(core.fmt('s'), 's');
  assert.equal(core.fmt({ a: 1 }), '{"a":1}');
  const circular = {};
  circular.self = circular;
  assert.equal(core.fmt(circular), '[object Object]');
});

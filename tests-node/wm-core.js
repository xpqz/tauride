// npm run test:unit
// Window ids, page URL translation and saved-rectangle placement (src/wm_core.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/wm_core');

const mac = core.fileSchemeFor('macos');
const win = core.fileSchemeFor('windows');

test('labels and ids are inverse; the first session main window is "main"', () => {
  assert.equal(core.labelOf(1), 'main');
  assert.equal(core.labelOf(1000001), 'w1000001');
  assert.equal(core.labelOf(7), 'w7');
  [1, 7, 2000001, 123456].forEach((id) => assert.equal(core.idOf(core.labelOf(id)), id));
});

test('file scheme is WebView2s virtual host on Windows only', () => {
  assert.equal(core.fileSchemeFor('windows'), 'http://ridefile.localhost');
  assert.equal(core.fileSchemeFor('macos'), 'ridefile://localhost');
  assert.equal(core.fileSchemeFor('linux'), 'ridefile://localhost');
});

test('a file:// URL outside the app goes through the ridefile scheme, encoded', () => {
  assert.equal(core.appUrl('file:///tmp/a b/x.html', mac), 'ridefile://localhost/tmp/a%20b/x.html');
  assert.equal(core.appUrl('file:///tmp/x.html', win), 'http://ridefile.localhost/tmp/x.html');
  assert.equal(core.appUrl('file://C:/Users/me/x.html', win), 'http://ridefile.localhost/C:/Users/me/x.html');
  // The whole of it is the file's path: ? and # do not start a query or a fragment.
  assert.equal(core.appUrl('file:///tmp/a#b/x?.html', mac), 'ridefile://localhost/tmp/a%23b/x%3F.html');
});

test('a file:// URL naming one of the app pages is an app-relative URL', () => {
  ['index', 'dialog', 'status', 'about', 'log', 'empty'].forEach((p) => {
    assert.equal(core.appUrl(`file:///${p}.html`, mac), `${p}.html`);
  });
  assert.equal(core.appUrl('file:///dialog.html?id=3#x', mac), 'dialog.html?id=3#x');
  assert.equal(core.appUrl('file:///other.html', mac), 'ridefile://localhost/other.html');
  assert.equal(core.appUrl('file:///a/index.html', mac), 'ridefile://localhost/a/index.html');
});

test('an app URL loses its scheme and host but keeps path, query and fragment', () => {
  assert.equal(core.appUrl('tauri://localhost/dialog.html?x=1', mac), 'dialog.html?x=1');
  assert.equal(core.appUrl('http://tauri.localhost/status.html#top', win), 'status.html#top');
  assert.equal(core.appUrl('/about.html', mac), 'about.html');
  assert.equal(core.appUrl('log.html', mac), 'log.html');
});

test('the main window location, with no path, is index.html', () => {
  assert.equal(core.appUrl('tauri://localhost', mac), 'index.html');
  assert.equal(core.appUrl('tauri://localhost/', mac), 'index.html');
  assert.equal(core.appUrl('tauri://localhost?RIDE_SPAWN=x', mac), 'index.html?RIDE_SPAWN=x');
  assert.equal(core.appUrl('tauri://localhost#frag', mac), '#frag');
  assert.equal(core.appUrl('?a=1', mac), 'index.html?a=1');
  assert.equal(core.appUrl('', mac), 'index.html');
});

test('appUrl accepts non-strings', () => {
  assert.equal(core.appUrl(new URL('tauri://localhost/dialog.html'), mac), 'dialog.html');
});

const prf = {
  x: 100, y: 50, width: 400, height: 300, ox: 20, oy: 30,
};

test('cascade offsets each window after the first by its index', () => {
  assert.deepEqual(core.cascade(1, prf), {
    x: 100, y: 50, width: 400, height: 300,
  });
  assert.deepEqual(core.cascade(3, prf), {
    x: 140, y: 110, width: 400, height: 300,
  });
});

const display = {
  x: 0, y: 0, width: 1920, height: 1080,
};

test('a rectangle on the display is kept', () => {
  const r = core.cascade(1, prf);
  assert.deepEqual(core.fitToDisplay(r, display), r);
});

test('a rectangle at least half visible is kept even when it overhangs an edge', () => {
  const r = {
    x: 1920 - 250, y: 100, width: 400, height: 300,
  }; // 250 of 400 wide visible
  assert.deepEqual(core.fitToDisplay(r, display), r);
});

test('a rectangle mostly off the display loses its position', () => {
  const r = {
    x: 1920 - 100, y: 100, width: 400, height: 300,
  }; // 100 of 400 visible
  assert.deepEqual(core.fitToDisplay(r, display), {
    x: null, y: null, width: 400, height: 300,
  });
});

test('a rectangle entirely on another display loses its position', () => {
  const r = {
    x: 3000, y: 0, width: 400, height: 300,
  };
  assert.deepEqual(core.fitToDisplay(r, display), {
    x: null, y: null, width: 400, height: 300,
  });
});

test('a dropped position also limits the size to the display', () => {
  const r = {
    x: -5000, y: -5000, width: 4000, height: 3000,
  };
  assert.deepEqual(core.fitToDisplay(r, display), {
    x: null, y: null, width: 1920, height: 1080,
  });
});

test('visibility is measured against a display that does not start at the origin', () => {
  const right = {
    x: 1920, y: 0, width: 1280, height: 1024,
  };
  const r = {
    x: 1900, y: 10, width: 400, height: 300,
  }; // 380 of 400 visible
  assert.deepEqual(core.fitToDisplay(r, right), r);
  const far = {
    x: 100, y: 10, width: 400, height: 300,
  };
  assert.equal(core.fitToDisplay(far, right).x, null);
});

test('exactly half visible is kept; just under is not', () => {
  const half = {
    x: 1720, y: 0, width: 400, height: 200,
  }; // 200x200 visible of 400x200
  assert.equal(core.fitToDisplay(half, display).x, 1720);
  const under = {
    x: 1721, y: 0, width: 400, height: 200,
  };
  assert.equal(core.fitToDisplay(under, display).x, null);
});

test('a window placed by the window system (null position) is kept as is', () => {
  // visible-area arithmetic on null coordinates treats them as 0
  const r = {
    x: null, y: null, width: 400, height: 300,
  };
  assert.deepEqual(core.fitToDisplay(r, display), r);
});

test('a window for a page outside the app has an x label with the same id', () => {
  assert.equal(core.labelOf(7, true), 'x7');
  assert.equal(core.labelOf(1, true), 'x1');
  assert.equal(core.idOf('x7'), 7);
});

test('only a file:// URL that is not an app page names an outside file', () => {
  assert.equal(core.outsideFile('file:///tmp/a b/ib3500.html'), '/tmp/a b/ib3500.html');
  assert.equal(core.outsideFile('file://C:\\Users\\me\\ib3500.html'), 'C:\\Users\\me\\ib3500.html');
  assert.equal(core.outsideFile('file:///tmp/a#b/x?.html'), '/tmp/a#b/x?.html');
  assert.equal(core.outsideFile('file:///index.html?type=editor'), null);
  assert.equal(core.outsideFile('file://dialog.html'), null);
  assert.equal(core.outsideFile('index.html'), null);
  assert.equal(core.outsideFile('https://example.com/x.html'), null);
});

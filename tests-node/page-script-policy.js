// Markup built from interpreter text must not be able to run script, so every
// page forbids inline script and therefore carries none of its own.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html'));
const read = (page) => fs.readFileSync(path.join(root, page), 'utf8').replace(/<!--[\s\S]*?-->/g, '');

test('every page is checked', () => {
  assert.deepEqual(pages.sort(), ['about.html', 'dialog.html', 'empty.html', 'index.html', 'log.html', 'status.html']);
});

pages.forEach((page) => {
  test(`${page} allows scripts from its own origin only`, () => {
    const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(read(page));
    assert.ok(policy, 'the page states a policy');
    assert.equal(policy[1], "script-src 'self'");
  });

  test(`${page} has no inline script`, () => {
    const html = read(page);
    const inline = (html.match(/<script\b[^>]*>/g) || []).filter((tag) => !/\ssrc=/.test(tag));
    assert.deepEqual(inline, []);
    assert.deepEqual(html.match(/<[^>]*\son[a-z]+\s*=[^>]*>/g) || [], []);
    assert.doesNotMatch(html, /javascript:/i);
  });
});

test('frontend sources build no markup that needs inline script', () => {
  const dir = path.join(root, 'src');
  fs.readdirSync(dir).filter((f) => f.endsWith('.js')).forEach((f) => {
    const source = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(source, /javascript:/i, f);
    assert.doesNotMatch(source, /<[a-z][^>]*\son[a-z]+=/i, f);
  });
});

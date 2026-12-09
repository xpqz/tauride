// npm run test:unit
// Monaco carries its own copy of DOMPurify; the bundle (tools/build-monaco.js)
// takes the dompurify package instead, which package.json keeps patched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// eslint-disable-next-line import/no-extraneous-dependencies -- a build-time tool, not shipped
const esbuild = require('esbuild');
const buildMonaco = require('../tools/build-monaco');

const root = path.resolve(__dirname, '..');
const installed = () => JSON.parse(fs.readFileSync(path.join(root, 'node_modules/dompurify/package.json'), 'utf8')).version;
const newer = (a, b) => a.localeCompare(b, undefined, { numeric: true }) > 0;

test('the dompurify package is past the releases with advisories', () => {
  const version = installed();
  assert.ok(newer(version, '3.4.18'), version);
});

test('Monaco\'s sanitiser is bundled with the dompurify package, not its own copy', async () => {
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ['node_modules/monaco-editor/esm/vs/base/browser/domSanitize.js'],
    bundle: true,
    write: false,
    format: 'iife',
    logLevel: 'silent',
    plugins: buildMonaco.plugins,
  });
  const { text } = result.outputFiles[0];
  const versions = [...text.matchAll(/DOMPurify\.version = ['"]([\d.]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(versions, [installed()]);
});

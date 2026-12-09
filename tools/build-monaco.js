const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
// eslint-disable-next-line import/no-extraneous-dependencies -- a build-time tool, not shipped
const esbuild = require('esbuild');

// Monaco imports the copy of DOMPurify it carries in its own tree, which stays
// at the version Monaco was released with. The bundle takes the dompurify
// package instead, so package.json decides the version shipped.
const packagedDompurify = {
  name: 'packaged-dompurify',
  setup(build) {
    build.onResolve({ filter: /(^|\/)dompurify\/dompurify\.js$/ }, (args) => (
      /[\\/]monaco-editor[\\/]/.test(args.importer)
        ? build.resolve('dompurify', { kind: 'import-statement', resolveDir: __dirname })
        : null
    ));
  },
};
const plugins = [packagedDompurify];

// esbuild runs plugins only in its asynchronous API.
function bundle() {
  const root = path.resolve(__dirname, '..');
  const outdir = path.join(root, '_', 'monaco');
  fs.rmSync(outdir, { recursive: true, force: true });
  return esbuild.build({
    absWorkingDir: root,
    plugins,
    entryPoints: {
      monaco: 'src/monaco.js',
      'editor.worker': 'node_modules/monaco-editor/esm/vs/editor/editor.worker.js',
      'json.worker': 'node_modules/monaco-editor/esm/vs/language/json/json.worker.js',
      'css.worker': 'node_modules/monaco-editor/esm/vs/language/css/css.worker.js',
      'html.worker': 'node_modules/monaco-editor/esm/vs/language/html/html.worker.js',
      'typescript.worker': 'node_modules/monaco-editor/esm/vs/language/typescript/ts.worker.js',
    },
    outdir,
    bundle: true,
    format: 'iife',
    loader: { '.ttf': 'file' },
    assetNames: 'assets/[name]-[hash]',
    entryNames: '[name]',
    minify: true,
    logLevel: 'warning',
  });
}

// Callers build synchronously (mk), so the bundle is made in a child process.
module.exports = function buildMonaco() {
  execFileSync(process.execPath, [__filename], { stdio: 'inherit' });
};
module.exports.plugins = plugins;

if (require.main === module) {
  bundle().catch((e) => {
    // esbuild has already printed its own build errors.
    if (!e || !e.errors) process.stderr.write(`${(e && e.stack) || e}\n`);
    process.exitCode = 1;
  });
}

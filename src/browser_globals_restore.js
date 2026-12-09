// index.html loads this after the browser libraries: puts back what
// browser_globals_save.js set aside.
if (typeof nodeRequire !== 'undefined') { window.require = nodeRequire; }
if (typeof window.mod !== 'undefined') { window.module = window.mod; delete window.mod; }
if (typeof window.exp !== 'undefined') { window.exports = window.exp; delete window.exp; }

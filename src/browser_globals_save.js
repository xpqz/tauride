// index.html loads this ahead of the browser libraries. They pick their browser
// build only where there is no CommonJS, so require, module and exports are
// set aside until browser_globals_restore.js. nodeRequire stays for Ride's own
// sources, and is defined, possibly undefined, in the browser too.
window.nodeRequire = typeof require !== 'undefined' ? require : window.nodeRequire;
delete window.require;
if (typeof module !== 'undefined') { window.mod = module; delete window.module; }
if (typeof exports !== 'undefined') { window.exp = exports; delete window.exports; }

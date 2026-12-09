// The part of window management that needs neither Tauri nor the DOM: window
// ids and labels, the translation of a page URL into the one the webview
// loads, and where a saved window rectangle lands on the current display.
// Loads as a plain script (D.wmCore) and as a node module. src/wm.js and
// src/ipc.js use it.
(function wmCoreModule(root) {
  // A session's main window has id 1 within its range; the first session's
  // window label is "main", every other is "w<id>".
  // A window showing a page that is not Ride's own has the label "x<id>";
  // no capability names it and the Rust side refuses it the native bridges.
  const labelOf = (id, outside) => {
    if (outside) return `x${id}`;
    return id === 1 ? 'main' : `w${id}`;
  };
  const idOf = (label) => (label === 'main' ? 1 : +label.slice(1));

  // Ride's own pages load from the app; any other file:// URL (3500⌶ writes
  // its HTML to a file in the config directory) goes through the ridefile://
  // scheme, which WebView2 serves as http://ridefile.localhost. All of such a
  // URL after file:// is the file's path.
  const fileSchemeFor = (platform) => (platform === 'windows' ? 'http://ridefile.localhost' : 'ridefile://localhost');
  const appPage = /^\/?(index|dialog|status|about|log|empty)\.html([?#].*)?$/;
  // The path of a file:// URL that is not one of Ride's own pages, else null.
  const outsideFile = (u) => {
    const str = String(u);
    if (!/^file:\/\//.test(str)) return null;
    const p = str.replace(/^file:\/\//, '');
    return appPage.test(p) ? null : p;
  };
  const appUrl = (u, fileScheme) => {
    const str = String(u);
    if (/^file:\/\//.test(str)) {
      const p = str.replace(/^file:\/\//, '');
      if (!appPage.test(p)) return `${fileScheme}${encodeURI(p.startsWith('/') ? p : `/${p}`).replace(/[?#]/g, encodeURIComponent)}`;
    }
    // The main window's location is "tauri://localhost" with no path, so
    // the host match stops at ? and # as well as /.
    const s = str.replace(/^file:\/\//, '').replace(/^[a-z]+:\/\/[^/?#]*/i, '').replace(/^\/+/, '');
    return s === '' || s.startsWith('?') ? `index.html${s}` : s;
  };

  // The saved rectangle of the id'th window of a kind (prf: x, y, width,
  // height and the per-window offsets ox, oy that cascade them).
  const cascade = (id, prf) => ({
    x: prf.x + prf.ox * (id - 1),
    y: prf.y + prf.oy * (id - 1),
    width: prf.width,
    height: prf.height,
  });

  // r placed on the display whose bounds are b. When less than half of r is
  // visible there the position is dropped, so the window system places it,
  // and the size is limited to the display's.
  const fitToDisplay = (r, b) => {
    let {
      x, y, width, height,
    } = r;
    const vw = Math.max(0, Math.min(x + width, b.x + b.width) - Math.max(x, b.x));
    const vh = Math.max(0, Math.min(y + height, b.y + b.height) - Math.max(y, b.y));
    if (width * height > 2 * vw * vh) {
      x = null;
      y = null;
      width = Math.min(width, b.width);
      height = Math.min(height, b.height);
    }
    return {
      x, y, width, height,
    };
  };

  const api = {
    labelOf, idOf, fileSchemeFor, outsideFile, appUrl, cascade, fitToDisplay,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.wmCore = api;
    if (root.D) root.D.wmCore = api;
  }
}(typeof window !== 'undefined' ? window : {}));

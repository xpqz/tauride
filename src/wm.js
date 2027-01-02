// Window management: create, find and drive Ride's windows.
// Tauri windows are addressed by label and queries are asynchronous.
// Browser Ride keeps its in-page UI without a desktop window adapter.
// D.wm.create takes window options and a URL, or a function
// from the new window's id to its URL; a window handle has
// show, hide, focus, close, destroy, setTitle, setContentBounds, setContentSize, setContentWidth,
// setMinSize, navigate, print, toggleDevTools, onClosed(f), and the promises
// contentBounds(), isFocused(), exists(), settled() and eval(js). handle.native identifies
// the parent window for desktop dialogs. Positions and sizes (create's x, y,
// width and height, setContentBounds, contentBounds) are those of the window's
// content, not its frame, in logical pixels.
// D.wm.main() is this session's window. D.wm.newSession(env) opens another
// session window in this process with the supplied environment overrides.
{
  const opt = (o, ks) => {
    const r = {};
    ks.forEach((k) => { if (o[k] != null) r[k] = o[k]; });
    return r;
  };

  if (window.__RIDE__) {
    const T = window.__TAURI__;
    const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const report = (what) => (e) => window.__rideLog && window.__rideLog('warn', `window ${what}:`, e);
    const WebviewWindow = () => T.webviewWindow.WebviewWindow;
    const { LogicalSize, LogicalPosition } = T.dpi;
    const { labelOf, idOf } = D.wmCore;
    const currentLabel = () => window.__TAURI_INTERNALS__.metadata.currentWindow.label;

    const fileScheme = D.wmCore.fileSchemeFor(window.__RIDE__.platform);
    const appUrl = (u) => D.wmCore.appUrl(u, fileScheme);
    // ridefile:// serves only the files a window has been pointed at.
    const serveFile = (path) => window.__rideSync('ridefile/allow', { path });

    // A script meant for a new window waits for its page to load.
    const pageLoads = new Map();
    const pageLoad = (label) => {
      if (!pageLoads.has(label)) {
        let resolve;
        const p = new Promise((r) => { resolve = r; });
        pageLoads.set(label, { p, resolve });
      }
      return pageLoads.get(label);
    };
    T.event.listen('ride-page-load', ({ payload: { label } }) => pageLoad(label).resolve());

    // Calls on a window wait until Tauri has created it; D.wm.create returns at once.
    const creating = new Map();

    // A Wayland compositor sets the size of a window it shows and ignores
    // the window's own resize requests, but keeps a window within its size
    // limits. So a shown window is resized by pinning it (minimum = maximum
    // = the new size) and then freeing it again. This works only while the
    // window is shown, so a size set while it is hidden waits for the next
    // show; hiding frees the window first, so that it is never shown pinned.
    // GTK ignores a move of a hidden window and shows it where it was, so on
    // Linux a position set while it is hidden also waits for the next show.
    // Per label: { min, pending, pendingPosition, positioned, queue, restore, widthOnRestore };
    // the queue keeps one window's position and size changes and visibility in
    // order, and positioned is set once setContentBounds has been given x and y.
    // widthOnRestore is { width, stop }: the width that a maximised or fullscreen
    // window gets once it is restored, and what ends the wait for that.
    const sizing = new Map();
    const sizingOf = (label) => {
      if (!sizing.has(label)) {
        sizing.set(label, {
          min: null,
          pending: null,
          pendingPosition: null,
          positioned: false,
          queue: Promise.resolve(),
          restore: null,
          widthOnRestore: null,
        });
      }
      return sizing.get(label);
    };
    const settle = () => new Promise((r) => { setTimeout(r, 300); });
    const framingWait = 500;
    // On Windows, setting a window's minimum or maximum size also sets its size
    // again, which restores a maximised window. There size limits set while the
    // window is maximised or fullscreen wait until the window is restored.
    const limitsRestore = window.__RIDE__.platform === 'windows';

    class Win {
      constructor(id, ww, label) {
        this.id = id;
        this.label = label || labelOf(id);
        this.ww = ww || new (WebviewWindow())(this.label, { skip: true });
        this.native = { id, rideWindow: true };
        this.ready = creating.get(this.label) || Promise.resolve();
        this.loaded = ww ? pageLoad(this.label).p : Promise.resolve();
        this.titled = Promise.resolve();
      }

      do(what, f) { return this.ready.then(f).catch(report(what)); }

      queued(what, f) {
        const sz = sizingOf(this.label);
        sz.queue = sz.queue.then(() => this.do(what, () => f(sz)));
        return sz.queue;
      }

      async spread() {
        return await this.ww.isFullscreen() || this.ww.isMaximized();
      }

      // Applies the recorded minimum size and, with `unpin`, removes the maximum.
      // On Windows, while the window is maximised or fullscreen, both wait until
      // it is restored. `sz.restore` is the unlisten function of the resize
      // listener that applies them; a deferral always includes removing the maximum.
      async limit(sz, unpin) {
        if (limitsRestore && await this.spread()) {
          if (!sz.restore) {
            sz.restore = await this.ww.onResized(() => this.queued('restore size limits', async (s) => {
              if (!s.restore || await this.spread()) return;
              s.restore();
              s.restore = null;
              await this.ww.setMaxSize(null);
              await this.ww.setMinSize(s.min);
            }));
          }
          return;
        }
        const deferred = sz.restore;
        if (deferred) {
          sz.restore = null;
          deferred();
        }
        if (unpin || deferred) await this.ww.setMaxSize(null);
        await this.ww.setMinSize(sz.min);
      }

      async resizeShown(sz, size) {
        if (await this.spread()) return;
        await this.ww.setMinSize(size);
        await this.ww.setMaxSize(size);
        await this.ww.setSize(size);
        await settle();
        await this.limit(sz, true);
      }

      // Resolves once the window is shown and has taken the OS focus, which is before a pending
      // resize has finished. A focus request made after this wins over the window's.
      show() {
        let focused;
        const taken = new Promise((resolve) => { focused = resolve; });
        const done = this.queued('show', async (sz) => {
          await this.ww.show();
          const position = sz.pendingPosition;
          sz.pendingPosition = null;
          if (position) await this.ww.setPosition(await this.outerFor(position));
          await this.ww.setFocus();
          focused();
          if (position && !D.mac && !D.win) await this.placeOnceFramed(position);
          if (!sz.pending) return;
          const size = sz.pending;
          sz.pending = null;
          await settle();
          await this.resizeShown(sz, size);
        });
        return Promise.race([taken, done]);
      }

      hide() {
        this.queued('hide', async (sz) => {
          await this.limit(sz, true);
          await this.ww.hide();
        });
      }

      // Resolves once the queued position, size and visibility changes are
      // done; until then a shown window may still be pinned to one size.
      settled() { return sizingOf(this.label).queue; }

      focus() { this.do('focus', () => this.ww.setFocus()); }

      // The page handles beforeunload before native close (src-tauri/src/win.rs).
      // Rust passes the close of Tauride's own pages to the page, whose
      // listener exists only once the page has loaded; an earlier request
      // would be lost. Other pages (an x label) close natively at once.
      close() {
        const page = this.label.startsWith('x') ? Promise.resolve() : this.loaded;
        page.then(() => this.do('close', () => this.ww.close()));
      }

      destroy() {
        this.ww.destroy().catch(() => this.ready.then(() => this.ww.destroy()).catch(report('destroy')));
      }

      // Tauri runs its window commands side by side, so each title waits for the one before.
      setTitle(t) {
        this.titled = this.titled.then(() => this.do('setTitle', () => this.ww.setTitle(t)));
      }

      // The outer position that puts this window's content at `content`, as
      // contentBounds reports it. Tauri positions a window by its frame, whose
      // offset from the content depends on the platform, the decorations and
      // the scale factor, so it is measured; where it cannot be, the frame is
      // placed there instead.
      async outerFor(content) {
        try {
          const [inner, outer, f] = await Promise.all([
            this.ww.innerPosition(), this.ww.outerPosition(), this.ww.scaleFactor(),
          ]);
          return new LogicalPosition(
            content.x - (inner.x - outer.x) / f,
            content.y - (inner.y - outer.y) / f,
          );
        } catch {
          return content;
        }
      }

      // An X11 window manager frames a window only once it is mapped, so when
      // a window is shown its frame offset reads as zero and outerFor places
      // the frame where the content belongs. This waits for the frame and
      // moves the content to `content`; with no window manager there is no
      // frame and it gives up after framingWait.
      async placeOnceFramed(content, waited = 0) {
        let framed;
        try {
          const [inner, outer, f] = await Promise.all([
            this.ww.innerPosition(), this.ww.outerPosition(), this.ww.scaleFactor(),
          ]);
          framed = inner.x !== outer.x || inner.y !== outer.y;
          const at = inner.toLogical(f);
          if (framed && (Math.abs(at.x - content.x) > 0.5 || Math.abs(at.y - content.y) > 0.5)) {
            await this.ww.setPosition(await this.outerFor(content));
          }
        } catch {
          return; // the platform reports no positions
        }
        if (framed || waited >= framingWait) return;
        await new Promise((r) => { setTimeout(r, 50); });
        await this.placeOnceFramed(content, waited + 50);
      }

      setContentBounds({
        x, y, width, height,
      }) {
        if (x != null && y != null) {
          const position = new LogicalPosition(x, y);
          sizingOf(this.label).positioned = true;
          this.queued('setPosition', async (sz) => {
            if (D.mac || D.win || await this.ww.isVisible()) {
              await this.ww.setPosition(await this.outerFor(position));
            } else sz.pendingPosition = position;
          });
        }
        if (width && height) this.setContentSize(width, height);
      }

      setContentSize(w, h) {
        const size = new LogicalSize(w, h);
        this.queued('setSize', async (sz) => {
          if (await this.ww.isVisible()) await this.resizeShown(sz, size);
          else sz.pending = size;
        });
      }

      // Keeps the height. A maximised or fullscreen window gets the width when it is restored.
      setContentWidth(w) {
        this.queued('setSize', async (sz) => {
          if (!await this.ww.isVisible()) {
            sz.pending = await this.withWidth(w);
          } else if (!await this.spread()) {
            this.forgetWidth();
            await this.resizeShown(sz, await this.withWidth(w));
          } else if (sz.widthOnRestore) {
            sz.widthOnRestore.width = w;
          } else {
            const wait = { width: w };
            sz.widthOnRestore = wait;
            wait.stop = await this.ww.onResized(() => this.queued('restore the width', async () => {
              if (sz.widthOnRestore !== wait || await this.spread()) return;
              this.forgetWidth();
              await this.resizeShown(sz, await this.withWidth(wait.width));
            }));
            if (sz.widthOnRestore !== wait) wait.stop();
          }
        });
      }

      async withWidth(w) {
        const [size, scale] = await Promise.all([this.ww.innerSize(), this.ww.scaleFactor()]);
        return new LogicalSize(w, size.toLogical(scale).height);
      }

      // The window no longer gets the width that was set while it was maximised or fullscreen.
      forgetWidth() {
        const sz = sizingOf(this.label);
        const wait = sz.widthOnRestore;
        sz.widthOnRestore = null;
        wait && wait.stop && wait.stop();
      }

      // While a width waits for the window to be restored, the minimum waits with it: a larger
      // minimum alone would give the restored window a width that is neither the old nor the new.
      setMinSize(w, h) {
        this.queued('setMinSize', (sz) => {
          sz.min = new LogicalSize(w, h);
          return sz.widthOnRestore ? undefined : this.limit(sz, false);
        });
      }

      contentBounds() {
        return this.ready
          .then(
            () => Promise.all([
              this.ww.innerPosition(),
              this.ww.innerSize(),
              this.ww.scaleFactor(),
            ]),
          )
          .then(([p, s, f]) => {
            const lp = p.toLogical(f);
            const ls = s.toLogical(f);
            return {
              x: lp.x, y: lp.y, width: ls.width, height: ls.height,
            };
          });
      }

      isFocused() { return this.ready.then(() => this.ww.isFocused()); }

      exists() { return WebviewWindow().getByLabel(this.label).then((w) => !!w); }

      onClosed(f) { this.ww.once('tauri://destroyed', () => f()); }

      eval(js) {
        return this.loaded.then(() => invoke('win_op', { label: this.label, op: 'eval', arg: js }));
      }

      navigate(url) {
        const file = D.wmCore.outsideFile(url);
        if (file != null) {
          // Only a window created for such a page may show one.
          if (!this.label.startsWith('x')) { report('navigate')(`${this.label} cannot show ${file}`); return; }
          serveFile(file);
        }
        pageLoads.delete(this.label);
        this.loaded = pageLoad(this.label).p;
        this.do('navigate', () => invoke('win_op', { label: this.label, op: 'navigate', arg: appUrl(url) }));
      }

      print() { this.do('print', () => invoke('win_op', { label: this.label, op: 'print' })); }

      toggleDevTools() { this.do('devtools', () => invoke('win_op', { label: this.label, op: 'toggleDevTools' })); }
    }

    // A session's windows have ids in its range (src-tauri/src/win.rs):
    // session k's window is k * 1e6 + 1. Floating windows are cascaded by id;
    // the start differs per page load so ids stay unique after a reload.
    const SESSION_SPAN = 1e6;
    const sessionBase = Math.floor(idOf(currentLabel()) / SESSION_SPAN) * SESSION_SPAN;
    let nextId = sessionBase + 2 + (Date.now() % 9000) * 100;
    let main;
    D.wm = {
      main: () => { main = main || new Win(sessionBase + 1); return main; },
      // expanded: whether the launch page shows its details; reported before the resize for it.
      saveLaunchState(onLaunch, expanded) {
        if (!onLaunch) D.wm.main().forgetWidth(); // it is the launch page's
        return invoke('save_win', { onLaunch: !!onLaunch, expanded });
      },
      newSession: (env) => invoke('session_new', { env: env || {} }).catch(report('new session')),
      current: () => new Win(idOf(currentLabel())),
      get: (id) => new Win(id),
      create(o, url) {
        const id = nextId;
        nextId += 1;
        const target = typeof url === 'function' ? url(id) : url;
        const file = D.wmCore.outsideFile(target);
        const label = labelOf(id, file != null);
        if (file != null) serveFile(file);
        const show = o.show !== false;
        sizingOf(label).min = o.minWidth && o.minHeight
          ? new LogicalSize(o.minWidth, o.minHeight)
          : null;
        pageLoad(label);
        const ww = new (WebviewWindow())(label, {
          url: appUrl(target),
          title: o.title || 'Tauride',
          visible: show,
          focus: show,
          // Every window is resizable, so that it can be resized at all (see
          // sizing above); Ride's one fixed-size window, the dialog, pins
          // its own size.
          resizable: true,
          parent: o.parent ? o.parent.label : undefined,
          // Shown until the page paints; theme.rs gives session windows the
          // same. macOS would paint it behind the title bar too.
          ...(D.mac ? {} : { backgroundColor: D.theme === 'dark' ? '#1f2434' : '#f2f1f0' }),
          ...opt(o, ['width', 'height', 'x', 'y', 'minWidth', 'minHeight']),
        });
        creating.set(label, new Promise((resolve) => {
          ww.once('tauri://created', () => { creating.delete(label); resolve(); });
          ww.once('tauri://error', ({ payload }) => {
            report(`${label} create`)(payload);
            o.onError && o.onError(payload);
            creating.delete(label);
            resolve();
          });
        }));
        // macOS orders a child window in front when it is attached to its
        // parent, even if it was created invisible.
        if (!show && D.mac) ww.once('tauri://created', () => ww.hide().catch(report('hide')));
        const win = new Win(id, ww, label);
        // x and y place the content, as in setContentBounds; Tauri placed the
        // frame there. The window moves once its page has loaded: on Windows,
        // moving it while WebView2 loads leaves its first editor without focus.
        // A position set before then (by the editor's own bounds) stands.
        if (o.x != null && o.y != null) {
          win.loaded.then(() => {
            if (!sizingOf(label).positioned) win.setContentBounds({ x: o.x, y: o.y });
          });
        }
        return win;
      },
      // The bounds (logical pixels) of the display that holds most of r.
      displayBounds(r) {
        const W = T.window;
        return W.monitorFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          .then((m) => m || W.currentMonitor())
          .then((m) => {
            if (!m) {
              return {
                x: 0, y: 0, width: window.screen.availWidth, height: window.screen.availHeight,
              };
            }
            const f = m.scaleFactor;
            return {
              x: m.position.x / f,
              y: m.position.y / f,
              width: m.size.width / f,
              height: m.size.height / f,
            };
          });
      },
    };
  }
}

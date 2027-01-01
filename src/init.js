const Console = console;

{
  const init = () => {
    I.apl_font.hidden = true;

    if (D.el) {
      document.onmousewheel = (e) => {
        const d = e.wheelDelta;
        if (d && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) D.commands[d > 0 ? 'ZMI' : 'ZMO']();
      };
      document.body.className += ` zoom${D.prf.zoom()}`;
    }

    D.createContextMenu = (el, win) => {
      if (!D.el) return;
      el.oncontextmenu = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        let cmitems;
        if (e.target.classList.contains('breakpointarea')) {
          if (!win.lineClicked) return;
          const l = win.lineClicked - 1;
          cmitems = [
            {
              label: 'Trace',
              click: () => { win.toggleTrace(l); },
              type: 'checkbox',
              checked: win.trace.has(l),
            },
            {
              label: 'Stop',
              click: () => { win.toggleStop(l); },
              type: 'checkbox',
              checked: win.stop.has(l),
            },
            {
              label: 'Monitor',
              click: () => { win.toggleMonitor(l); },
              type: 'checkbox',
              checked: win.monitor.has(l),
            },
          ];
          delete win.lineClicked;
        } else {
          const hasSelection = win
            ? !win.me.getSelection().isEmpty()
            : el.getSelection().type === 'Range';
          const isReadOnly = !!win && win.isReadOnly;
          const tc = !!win && !!win.tc;
          cmitems = [
            { label: 'Cut', role: 'cut', enabled: hasSelection && !isReadOnly },
            { label: 'Copy', role: 'copy', enabled: hasSelection },
            { label: 'Paste', role: 'paste', enabled: !isReadOnly },
            { type: 'separator' },
            {
              label: 'Redo',
              ...win && { click: () => { D.commands.RDO(win.me); } },
              ...!win && { role: 'redo' },
              enabled: !tc,
            },
            {
              label: 'Undo',
              ...win && { click: () => { D.commands.UND(win.me); } },
              ...!win && { role: 'undo' },
              enabled: !tc,
            },
          ];
          if (win && !win.session.get()) {
            const { me } = win;
            if (tc) {
              cmitems.unshift(...[
                {
                  label: 'Skip to line',
                  click: () => { win.STL(me); },
                  visible: tc,
                },
                { label: 'Inline Tracing', submenu: D.inlineTracingMenuItems(me) },
                { type: 'separator' },
              ]);
            }
          }
        }
        const cmenu = D.el.Menu.buildFromTemplate(cmitems);
        cmenu.popup();
      };
    };
    D.createContextMenu(window);

    D.open = D.open || ((url, o) => {
      const {
        height, width, x, y,
      } = o;
      let spec = 'resizable=1';

      if (width != null && height != null) spec += `,width=${width},height=${height}`;
      if (x != null && y != null) spec += `,left=${x},top=${y},screenX=${x},screenY=${y}`;
      return !!window.open(url, '_blank', spec);
    });

    D.openExternal = D.el ? D.el.shell.openExternal : (x) => { window.open(x, '_blank'); };
    if (window.__RIDE__ && D.helpLocal) {
      const os = window.require('os');
      D.help = D.helpLocal({
        env: process.env, platform: os.platform(), home: os.homedir(), exists: window.require('fs').existsSync,
      });
      const { openExternal } = D;
      D.openExternal = (url) => openExternal(D.help.target(url));
    }
    if (D.el) {
      window.electronOpen = window.open;
      window.open = (url) => {
        !!url && D.openExternal(url);
        return { location: { set href(u) { D.openExternal(u); } } };
      };
    }

    const loc = window.location;
    if (D.el) {
      const qp = nodeRequire('querystring').parse(loc.search.slice(1));
      if (qp.type === 'editor') {
        D.ipc.config.appspace = qp.appid;
        document.body.className += ' floating-window';
        D.IPC_Client(+qp.winId);
      } else {
        const helper = (options, url, fail) => {
          const win = D.wm.create({
            show: false,
            parent: D.wm.main(),
            alwaysOnTop: false,
            fullscreen: false,
            fullscreenable: false,
            onError: fail,
            webPreferences: {
              contextIsolation: false,
              enableRemoteModule: true,
              nodeIntegration: true,
              enableDeprecatedPaste: true,
            },
            ...options,
          }, url);
          return { id: win.id, win };
        };
        Promise.resolve(D.IPC_Server({
          dialog: (fail) => helper(
            {
              modal: true,
              width: 400,
              height: 350,
              resizable: false,
              minimizable: false,
              maximizable: false,
            },
            `file://${__dirname}/dialog.html?appid=${D.ipc.config.appspace}`,
            fail,
          ),
          status: (fail) => helper(
            {
              modal: false,
              width: 600,
              height: 400,
              resizable: true,
              minimizable: true,
              maximizable: true,
            },
            `file://${__dirname}/status.html?appid=${D.ipc.config.appspace}`,
            fail,
          ),
        })).then(() => {
          window.fontSize.serve(D.ipc.server);
          return nodeRequire(`${__dirname}/src/cn`)();
        })
          .catch((error) => $.err(error.message, 'Connection'));
      }
    } else {
      let ws;
      const q = [];
      // q:send queue
      const send = (x) => { D.messageLog.add(`send ${x}`); ws.send(x); };
      const flush = () => { while (ws && ws.readyState === 1 && q.length) send(q.shift()); };
      D.send = (x, y) => { q.push(JSON.stringify([x, y])); flush(); };
      const ide = new D.IDE();
      D.ide2 = ide;
      const connect = () => {
        ws = new WebSocket((loc.protocol === 'https:' ? 'wss://' : 'ws://') + loc.host);
        ws.onopen = () => {
          send('SupportedProtocols=2');
          send('UsingProtocol=2');
          send('["Identify",{"apiVersion":1,"identity":1}]');
          send('["Connect",{"remoteId":2}]');
          send('["GetWindowLayout",{}]');
        };
        ws.onmessage = (x) => {
          D.messageLog.add(`recv ${x.data}`);
          if (x.data[0] === '[') { const [c, h] = JSON.parse(x.data); D.recv(c, h); }
        };
        ws.onerror = (x) => { Console.info('ws error:', x); };
        ws.onclose = () => { D.messageLog.add('interpreter disconnected'); ide.die(); };
      };
      // Dyalog stops serving files once the WebSocket opens, so fetch now the
      // fonts and images the stylesheets would otherwise load on first use.
      D.preloaded = [];
      const loads = [...document.fonts].map((f) => f.load());
      loads.push(D.loadHtmlFrame());
      [...document.styleSheets].forEach((ss) => {
        let rules;
        try { rules = ss.cssRules; } catch (e) { return; }
        [...rules].forEach((r) => {
          if (r.type !== CSSRule.STYLE_RULE) return;
          [...r.cssText.matchAll(/url\("?([^")]+)"?\)/g)].forEach(([, u]) => {
            if (u.startsWith('data:')) return;
            const img = new Image();
            loads.push(new Promise((done) => { img.onload = done; img.onerror = done; }));
            img.src = new URL(u, ss.href || loc.href).href;
            D.preloaded.push(img);
          });
        });
      });
      const timeout = new Promise((done) => { setTimeout(done, 5000); });
      Promise.race([Promise.allSettled(loads), timeout]).then(connect);
    }
    // Tauri on macOS: Cmd-Q quits every session, not just this window's, and
    // asks once rather than once per session.
    if (!D.quit && window.__RIDE__ && D.mac) {
      let quitPending = false;
      D.quit = () => {
        if (quitPending) return;
        if (D.prf.sqp() && D.ide && D.ide.connected) {
          quitPending = true;
          $.confirm('Quit Tauride and all its sessions. Are you sure?', document.title, (x) => {
            quitPending = false;
            if (x) D.el.app.quit();
          // eslint-disable-next-line no-console -- reported in the webview log
          }).catch((error) => { quitPending = false; console.error(error); });
        } else {
          D.el.app.quit();
        }
      };
    }
    if (!D.quit) D.quit = window.close;
    window.onbeforeunload = (e) => {
      if (D.ide && D.ide.connected && !D.ide.closing) {
        e.returnValue = false;
        const { ide } = D;
        if (ide.closePromptPending) return;
        ide.closePromptPending = true;
        setTimeout(() => {
          const finish = (answer) => {
            delete ide.closePromptPending;
            if (!answer || D.ide !== ide || !ide.connected || ide.dead) return;
            ide.closing = true;
            D.closeHtmlWindows();
            if (D.spawned) {
              D.send('Exit', { code: 0 });
            } else {
              D.send('Disconnect', { message: 'User shutdown request' });
              ide.connected = 0;
              window.close();
            }
          };
          if (D.prf.sqp() && !window.__rideQuitting && !(D.el && process.env.NODE_ENV === 'test')) {
            const msg = D.spawned ? 'Quit Dyalog APL.' : 'Disconnect from interpreter.';
            const confirmation = $.confirm(`${msg} Are you sure?`, document.title, finish);
            if (confirmation && typeof confirmation.catch === 'function') {
              confirmation.catch((error) => {
                delete ide.closePromptPending;
                // eslint-disable-next-line no-console -- reported in the webview log
                console.error(error);
              });
            }
          } else finish(true);
        }, 10);
        return;
      }
      try {
        D.ipc && D.ipc.server.stop();
        D.el && D.ide && D.closeHtmlWindows();
        D.ide && D.prf.connectOnQuit() && D.commands.CNC();
        if (D.ide && !D.ide.connected && D.el) D.wins[0].histWrite();
      } finally {
        window.onbeforeunload = null;
      }
    };

    let platform = '';
    if (D.mac) platform = ' platform-mac';
    else if (D.win) platform = ' platform-windows';

    if (D.el) document.body.className += platform;

    window.focused = true;
    window.onblur = (x) => { window.focused = x.type === 'focus'; };
    window.onfocus = window.onblur;
    // Implement access keys (Alt-X) using <u></u>.
    // HTML's accesskey=X doesn't handle duplicates well -
    // - it doesn't always favour a visible input over a hidden one.
    // Also, browsers like Firefox and Opera use different shortcuts -
    // - (such as Alt-Shift-X or Ctrl-X) for accesskey-s.
    if (!D.mac) {
      $(document).on('keydown', (e) => { // Alt-A...Alt-Z or Alt-Shift-A...Alt-Shift-Z
        if (!e.altKey || e.ctrlKey || e.metaKey || e.which < 65 || e.which > 90) return undefined;
        const c = String.fromCharCode(e.which).toLowerCase();
        const C = c.toUpperCase();
        const $ctx = $('.ui-widget-overlay').length
          ? $('.ui-dialog:visible').last()
          : $('body'); // modal dialogs take priority

        const targets = ($u) => $u.map((i, n) => {
          const h = n.innerHTML;
          if (h !== c && h !== C) return undefined;
          let $i = $(n).closest(':input,label,a').eq(0);
          if ($i.is('label')) {
            const $inputs = $(`#${$i.attr('for')}`).add($i.find(':input'))
              .add($(`[aria-labelledby="${$i.attr('id')}"] :radio`)).not(':disabled');
            // The label of a group of radio buttons leads to the chosen one.
            const $chosen = $inputs.filter(':radio:checked');
            $i = ($chosen.length ? $chosen : $inputs).eq(0);
          }
          return $i[0];
        });
        // Preferences can be open next to other things, some with the same letters. Its letters
        // count only while it has the focus, and then before those of the menu. As a page, it
        // covers the connection screen.
        const page = !I.prf_page.hidden;
        let $a = $();
        if (page || I.prf.contains(document.activeElement)) $a = targets($('#prf u:visible', $ctx));
        if (!$a.length) $a = targets($('u:visible', $ctx).not(page ? '#prf u,#cn u' : '#prf u'));
        if ($a.length > 1) {
          $a.eq(($a.index(':focus') + 1) % $a.length).focus();
        } else if ($a.is(':checkbox')) {
          $a.focus().prop('checked', !$a.prop('checked')).change();
        } else if ($a.is(':text,:password,:radio,textarea,select')) {
          $a.focus();
        } else { $a.click(); }
        return !$a.length;
      });
    }
    if (D.el) {
      // drag and drop
      window.ondrop = (e) => { e.preventDefault(); return !1; };
      window.ondragover = window.ondrop;
      window.ondrop = (e) => {
        const { files } = e.dataTransfer;
        const { path } = (files[0] || {});
        if (!D.ide || !path) {
          // no session or no file dragged
        } else if (!/\.dws$/i.test(path)) {
          toastr.error('Ride supports drag and drop only for .dws files.');
        } else if (files.length !== 1) {
          toastr.error('Ride does not support dropping of multiple files.');
        } else {
          if (!D.isLocalInterpreter) {
            toastr.warning(
              'Drag and drop of workspaces works only for locally started interpreters.',
              'Load may fail',
            );
          }
          $.confirm(
            `Are you sure you want to )load ${path.replace(/^.*[\\/]/, '')}?`,
            'Load workspace',
            (x) => { if (x) D.ide.exec([`      )load ${path}\n`], 0); },
          );
        }
        e.preventDefault();
        return !1;
      };

      // extra css and js
      const path = nodeRequire('path');
      const { env } = process;
      if (env.RIDE_JS) {
        env.RIDE_JS
          .split(path.delimiter)
          .forEach((x) => {
            if (!x) return;
            const f = path.resolve(process.cwd(), x);
            // Tauri pages cannot load file:// scripts; run the file's text in
            // this window instead.
            if (window.__RIDE__) {
              D.wm.current().eval(nodeRequire('fs').readFileSync(f, 'utf8'));
            } else $.getScript(`file://${f}`);
          });
      }
      if (env.RIDE_CSS) {
        $('<style>')
          .text(env.RIDE_CSS.split(path.delimiter).map((x) => `@import url("${x}");`))
          .appendTo('head');
      }
    }
  };

  D.mop.then(() => init());
}

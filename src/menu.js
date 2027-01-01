// two menu implementations -- one native and one in html
// (Tauri builds, which set window.__RIDE__, use the html one except on macOS)
D.refreshInlineTracingMenu = () => {
  D.refreshMenuItems && D.refreshMenuItems();
  if (D.el && D.mac && window.__RIDE__ && D.el.Menu.updateInlineTracingState) {
    const enabled = !!(D.ide && D.ide.canInspectInline && D.ide.canInspectInline());
    D.el.Menu.updateInlineTracingState(enabled);
  }
};
D.refreshOutputCommandMenu = () => {
  D.refreshMenuItems && D.refreshMenuItems();
  if (D.el && D.mac && window.__RIDE__ && D.el.Menu.updateOutputCommandState) {
    const enabled = !!(D.ide && D.ide.canRunOutputCommand && D.ide.canRunOutputCommand());
    D.el.Menu.updateOutputCommandState(enabled);
  }
};
D.installMenu = function Menu(mx, noKeys) {
  const updates = [];
  D.refreshMenuItems = () => { updates.forEach((update) => { update(); }); };
  if (D.el && D.mac) {
    // macOS gives a keystroke to the menu before the page, so a page that records one takes the
    // shortcuts out of the menu meanwhile.
    D.suspendMenuKeys = (x) => { Menu(mx, x); };
    const pk = D.effectiveKeys();
    const k = {}; // k:a map of all keyboard shortcuts
    for (let i = 0; i < D.cmds.length; i++) {
      const [c,, d] = D.cmds[i];
      [k[c]] = pk[c] || d;
    } // c:code, d:defaults
    const render = (x) => {
      let mi;
      if (x[''] === '-') return new D.el.MenuItem({ type: 'separator' });
      const h = {
        label: x[''],
        click: D.mac && D.focusedShortcutCommands.includes(x.cmd)
          ? () => D.runFocusedCommand(x.cmd) : x.action,
        rideCommand: x.silex ? 'SILEX' : x.cmd,
        accelerator: !noKeys && x.cmd && k[x.cmd] ? k[x.cmd].replace(/-(.)/g, '+$1') : null,
        enabled: !x.isEnabled || x.isEnabled(),
      };
      if (x.group) {
        h.type = 'radio';
        h.checked = !!x.checked;
      } else if (x.checkBoxPref) {
        h.type = 'checkbox';
        h.checked = !!x.checkBoxPref();
        if (x.action) h.click = () => { x.action(mi.checked); };
        x.checkBoxPref((v) => { mi.checked = !!v; });
      }
      const roles = {
        cut: 0,
        copy: 0,
        paste: 0,
        togglefullscreen: 0,
        window: 0,
        help: 0,
        hide: 0,
        hideothers: 0,
        showall: 'unhide',
      };
      const r = x.cmd
        ? { CT: 'cut', CP: 'copy', PT: 'paste' }[x.cmd]
        : !x.silex && x[''].replace(/[& ]/g, '').toLowerCase();
      if (r in roles) h.role = roles[r] || r;
      if (x.items) {
        h.submenu = new D.el.Menu();
        x.items.forEach((y) => { h.submenu.append(render(y)); });
      }
      mi = new D.el.MenuItem(h);
      if (x.isEnabled) updates.push(() => { mi.enabled = !!x.isEnabled(); });
      return mi;
    };
    const m = new D.el.Menu();
    mx.forEach((y) => { m.append(render(y)); });
    D.el.Menu.setApplicationMenu(m);
  } else {
    const arg = mx;
    // DOM structure:
    // ┌.menu───────────────────────────────────────────┐
    // │┌div.m-sub────────────────────────────────┐     │
    // ││            ┌div.m-box──────────────────┐│     │
    // ││┌a.m-opener┐│┌a─────┐┌a─────┐┌div.m-sub┐││     │
    // │││┌span┐    │││┌span┐││┌span┐││         │││     │
    // ││││File│    ││││Open││││Save│││   ...   │││ ... │
    // │││└────┘    │││└────┘││└────┘││         │││     │
    // ││└──────────┘│└──────┘└──────┘└─────────┘││     │
    // ││            └───────────────────────────┘│     │
    // │└─────────────────────────────────────────┘     │
    // └────────────────────────────────────────────────┘
    // Top-level ".m-opener"-s also have class ".m-top"
    let $o; // original focused element
    let $m;
    const mFocus = (anchor) => {
      $m.find('.m-open').removeClass('m-open');
      if (!anchor) { $o && $o.focus(); $o = null; return; }
      $o || ($o = $(':focus'));
      const $a = $(anchor);
      $a.parentsUntil('.menu').addClass('m-open');
      $a.is('.m-top') ? $a.closest('.m-sub').find('a').eq(1).focus() : $a.focus();
    };
    const render = (x) => {
      if (!x) return null;
      if (x[''] === '-') return $('<hr>');
      let acc;
      const name = x[''].replace(/&(.)/g, (_, k) => {
        const r = acc || k === '&' ? k : `<u>${acc = k}</u>`;
        return r;
      }); // acc:access key
      const $a = $(`<a href=#><span>${name}</span></a>`);
      if (x.isEnabled) {
        const update = () => {
          const enabled = !!x.isEnabled();
          $a.attr('aria-disabled', String(!enabled)).css('opacity', enabled ? '' : 0.5);
        };
        updates.push(update);
        update();
      }
      x.cmd && $a.append(`<span class=m-shc data-cmd=${x.cmd}>`);
      if (x.group) {
        $a.addClass(`m-group-${x.group}`)
          .toggleClass('m-checked', !!x.checked)
          .on('mousedown mouseup click', (e) => {
            const $e = $(e.currentTarget);
            $e.closest('.menu').find(`.m-group-${x.group}`).removeClass('m-checked');
            $e.addClass('m-checked');
            mFocus(null);
            x.action && x.action();
            return !1;
          });
      } else if (x.checkBoxPref) {
        x.checkBoxPref((v) => { $a.toggleClass('m-checked', !!v); });
        $a.toggleClass('m-checked', !!x.checkBoxPref())
          .on('mousedown mouseup click', (e) => {
            mFocus(null);
            x.action && x.action($(e.currentTarget).hasClass('m-checked'));
            return !1;
          });
      } else {
        x.action && $a.on('mousedown mouseup click', () => { mFocus(null); x.action(); return !1; });
      }
      if (!x.items) return $a;
      const $b = $('<div class=m-box>');
      return $('<div class=m-sub>')
        .append($a.addClass('m-opener'), $b.append(...x.items.map(render)));
    };
    const leftRight = (d, $e) => { // d: +1 or -1, $e: target element
      if (d > 0 && $e.is('.m-opener')) {
        mFocus($e.next('.m-box').find('a').first());
      } else if (d < 0 && !$e.is('.m-opener') && $e.parents('.m-sub').length > 1) {
        mFocus($e.closest('.m-sub').find('.m-opener').first());
      } else {
        const $t = $m.children();
        const n = $t.length;
        const i = $e.parentsUntil('.menu').last().index();
        mFocus($t.eq((i + d + n) % n).find('a').eq(1));
      }
      return !1;
    };
    const upDown = (d, $e) => { // d: +1 or -1, $e: target element
      if ($e.is('.m-top')) {
        mFocus($e.parent().find(':not(hr)').eq(1));
      } else {
        const $s = $e.closest('.m-box').children(':not(hr)');
        const i = $s.index($e);
        const n = $s.length;
        const $f = $s.eq((i + d + n) % n);
        mFocus($f.is('a') ? $f : $f.find('a').first());
      }
      return !1;
    };
    $m = $('div[class=menu]');
    $m.length || ($m = $('<div class=menu>').prependTo('body'));
    // The element stays when the menu is built again. Handlers of an earlier menu would open an
    // item before those of this one, which would then give the focus back to the menu.
    $m.off().empty()
      .addClass('menu')
      .append(arg.map(render));
    $m.find('>.m-sub>.m-opener').addClass('m-top');
    $m.on('mouseover', 'a', (e) => {
      const t = e.currentTarget;
      $(t).closest('.menu').children().is('.m-open') && mFocus(t);
    });
    $m.on('mousedown click', 'a', (e) => {
      const t = e.currentTarget;
      mFocus($(t).parentsUntil('.menu').last().is('.m-open') && e.type === 'mousedown' ? null : t);
      return !1;
    });
    $m.keydown((e) => {
      switch (e.key) {
        case 'ArrowLeft': leftRight(-1, $(e.target)); break;
        case 'ArrowRight': leftRight(1, $(e.target)); break;
        case 'ArrowUp': upDown(-1, $(e.target)); break;
        case 'ArrowDown': upDown(1, $(e.target)); break;
        case 'Escape': case 'F10': mFocus(null); return !1;
        default:
      }
      return !0;
    });
    $(document).off('.htmlmenu').on('mousedown.htmlmenu', (e) => {
      $(e.target).closest('.menu').length || mFocus(null);
    });
    const updShcs = (h) => {
      const keys = D.effectiveKeys(h);
      const k = {};
      for (let i = 0; i < D.cmds.length; i++) {
        const [c,, d] = D.cmds[i];
        [k[c]] = keys[c] || d;
      } // c:code, d:defaults
      $('.m-shc').each((_, element) => {
        const $e = $(element);
        $e.text(k[$e.data('cmd')] || '');
      });
    };
    updShcs(D.prf.keys()); D.prf.keys(updShcs);
  }
  D.refreshInlineTracingMenu();
};

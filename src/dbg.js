{
  const encodeHTML = (i) => $('<div/>').text(i).html();

  const NOT_READY = 'The interpreter is busy or waits for input. Interrupt it first.';

  // Each button of a pane's toolbar runs the method of the pane that its class tb_XXX names.
  const toolbar = (u) => {
    u.tb = $(u.dom).find('a');
    u.tb.mousedown((x) => {
      if (x.currentTarget.matches('.tb_btn')) {
        x.currentTarget.className += ' armed';
        x.preventDefault();
      }
    });
    u.tb.on('mouseout mouseup', (x) => {
      if (x.currentTarget.matches('.tb_btn')) {
        x.currentTarget.classList.remove('armed');
        x.preventDefault();
      }
    });
    u.tb.click((x) => {
      const t = x.currentTarget;
      if (t.matches('.tb_btn')) {
        const c = t.className.replace(/^.*\btb_([A-Z]{2,3})\b.*$/, '$1');
        u[c] && u[c]();
        return !1;
      }
      return !0;
    });
  };

  // The threads pane.
  D.Threads = function Threads() {
    const u = this;
    u.dom = I.threads_pane;
    u.dom.hidden = 0;
    u.list = new D.ListView('threads', {
      item_class: 'threaditem',
      click_handler(e) { D.send('SetThread', { tid: e.tid }); },
      sortFn(p, n) { return p.tid - n.tid; },
      renderItem(item) {
        return `<td class=thread_desc>${encodeHTML(item.description)}</td>`
             + `<td class=thread_state>${encodeHTML(item.state)}</td>`
             + `<td class=thread_tid>${encodeHTML(item.tid)}</td>`
             + `<td class=thread_flags>${encodeHTML(item.flags)}</td>`;
      },
      no_item_message: '&lt;no threads&gt;',
    });
    toolbar(u);
  };
  D.Threads.prototype = {
    TFR() { D.ide.refreshStats(); },
    RM() { D.send('Continue', { win: this.list.selected.tid }); },
    MA() { D.send('RestartThreads', {}); },
  };

  // The SI stack pane.
  D.SIStack = function SIStack() {
    const u = this;
    u.dom = I.sistack_pane;
    u.dom.hidden = 0;
    u.list = new D.ListView('sistack', {
      item_class: 'stackitem',
      click_handler(e) { D.send('SetSIStack', { stack: e.description }); },
      no_item_message: '&lt;no stack&gt;',
      renderItem(item) {
        return `<td class=stack_desc> ${encodeHTML(item.description)}</td>`;
      },
    });
    toolbar(u);
  };
  D.SIStack.prototype = {
    // Clears the stack of all threads. The interpreter closes the tracers. What runs or waits for
    // input is ended first, except ⎕ input: that ignores an interrupt, but takes a system command.
    SIC() {
      const { ide } = D;
      const { promptType } = ide;
      if (!ide.connected || ide.dead) return;
      if (promptType === 1 && !this.list.items.length) return;
      if (!D.silexCore.supports(D.remoteIdentification)) {
        if (promptType === 1 || promptType === 2) ide.exec(['      )SIC\n'], 0);
        else toastr.warning(NOT_READY, 'Clear stack');
        return;
      }
      if (promptType === 3) D.commands.WI(); // multi-line input ignores a strong interrupt
      else if (promptType !== 1 && promptType !== 2 && D.commands.SI() === false) return;
      if (this.clearing) return;
      this.clearing = true;
      D.silex(')SIC', { raw: true, atQuad: true })
        .catch((e) => toastr.error(e.message, 'Clear stack'))
        .finally(() => { this.clearing = false; });
    },
    // Which tracers are open, and whether the interpreter is ready, is known once the messages
    // received are handled. Another click until then changes nothing.
    QT() {
      if (this.quitting) return;
      this.quitting = true;
      D.ide.whenQuiescent(() => { this.quitting = false; this.quit(); });
    },
    // The interpreter quits a function when its tracer is closed. Each thread has a tracer of its
    // own, and the pane shows the stack of the current thread. The number of that thread can be out
    // of date just after its last function was quit.
    quit() {
      if (!this.list.items.length) return;
      const { ide } = D;
      const tracers = Object.values(ide.wins).filter((w) => w.tc);
      const w = tracers.find((x) => x.tid === ide.threadId) || ide.getMRUWin(true);
      if (w) {
        w.focus();
        D.send('CloseWindow', { win: w.id });
      } else if (!ide.canRunOutputCommand()) {
        toastr.warning(NOT_READY, 'Quit top function');
      } else ide.openTracerToQuit();
    },
    WI() { D.commands.WI(); },
    SI() { D.commands.SI(); },
  };

  // A number as APL writes it with ⎕PP←17, which is enough for all digits.
  const aplNumber = (x) => {
    const digits = Number.isInteger(x) ? x.toFixed() : `${x}`;
    return (Math.abs(x) < 1e17 ? digits : x.toExponential()).replace(/-/g, '¯').replace(/e\+?/, 'E');
  };

  // The token pool pane: how many tokens there are of each type.
  D.Tokens = function Tokens() {
    const u = this;
    u.dom = I.tokens_pane;
    u.dom.hidden = 0;
    u.list = new D.ListView('tokens', {
      item_class: 'tokenitem',
      renderItem([type, count]) {
        const text = encodeHTML(aplNumber(type));
        const one = count === 1;
        return `<td class=token_type>${type < 0 ? '' : ' '}${text}</td>`
          + `<td class="token_count${one ? ' one' : ''}">${encodeHTML(count)}`
          + `<span class=word> token${one ? '' : 's'}</span><span class=letter>T</span></td>`;
      },
      // ⎕TGET 2 takes a token of type 2, or else uses one of type ¯2.
      sortFn: ([x], [y]) => Math.abs(x) - Math.abs(y) || y - x,
      no_item_message: '&lt;no tokens&gt;',
    });
    I.tokens.onclick = null; // a token type cannot be chosen
    toolbar(u);
    // The zoom level changes the height of the toolbar. The list itself is not observed, because
    // its size changes when fit gives it a scrollbar or takes it away.
    const sizes = new ResizeObserver(u.fit);
    [u.dom, u.tb[0]].forEach((x) => sizes.observe(x));
  };
  D.Tokens.prototype = {
    TFR() { this.refresh(true); },
    // Abbreviates the word in all rows while one of them is too long for the pane.
    fit() {
      const { classList } = I.tokens;
      classList.remove('narrow');
      classList.toggle('narrow', I.tokens.scrollWidth > I.tokens.clientWidth);
    },
    show(pool) {
      this.list.render(pool);
      this.fit();
    },
    // The protocol has no message for the pool, so this runs an expression, which it can only do
    // at the ready prompt. Nothing but a click on the button (asked) says when it cannot.
    refresh(asked) {
      const { list } = this;
      const say = (kind, text) => { asked && toastr[kind](text, 'Token Pool'); };
      if (!D.remoteIdentification) return; // the first prompt comes after it
      if (!D.silexCore.supports(D.remoteIdentification)) {
        list.no_item_message = 'The token pool needs Dyalog 18.0 or later Unicode.';
        this.show([]);
      } else if (!D.ide.canRunOutputCommand()) say('warning', 'The Session is not at its prompt.');
      else {
        // The types come as text, as ⎕JSON can round the greatest number up to infinity.
        const number = (type) => Number(type.replace(/¯/g, '-'));
        D.silex('{⎕PP←17 ⋄ (⍕¨⍺),≢⍵}⌸,⎕TPOOL', { background: true }).then(
          (pool) => this.show(pool.map(([type, count]) => [number(type), count])),
          (e) => say('error', e.message),
        );
      }
    },
  };
}

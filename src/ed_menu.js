// The menu of an editor or tracer, which the button at the right end of its toolbar and the
// command MNU open. It is not part of the window's menu bar, because floating editors have none
// on Windows and Linux.
{
  const always = () => true;
  const isCode = (ed) => ed.kind === 'code';
  const hasCode = (ed) => ed.kind !== 'data'; // code or array notation
  const editsText = (ed) => hasCode(ed) && !ed.isReadOnly;
  const hasOutlines = (ed) => hasCode(ed) && !!D.prf.fold();
  // label, command, when it is enabled, the preference that a check mark shows
  const ITEMS = [
    ['Previous Location', 'JBK', (ed) => ed.jumps.length > 0],
    ['Go to Line...', 'GL', always],
    null,
    ['Reformat', 'RD', editsText],
    ['Toggle Local Name', 'TL', (ed) => isCode(ed) && editsText(ed)],
    ['Comment', 'AO', editsText],
    ['Uncomment', 'DO', editsText],
    ['Align Comments', 'AC', editsText],
    ['Clear Trace/Stop/Monitor for This Object', 'CBP', isCode],
    null,
    ['Stop/Trace/Monitor Column', 'TVB', isCode, D.prf.breakPts],
    ['Line Numbers', 'LN', always, D.prf.lineNums],
    ['Function Line Numbers', 'TVF', (ed) => isCode(ed) && ed.isScript, D.prf.fnLineNums],
    ['Outlining', 'TVO', hasCode, D.prf.fold],
    null,
    ['Expand All Outlines', 'OXA', hasOutlines],
    ['Collapse All Outlines', 'OCA', hasOutlines],
    ['Expand All Outlines Below Here', 'OXB', hasOutlines],
  ];
  let menu = null; // the open one: its element, its editor and what closes it

  const close = (refocus) => {
    if (!menu) return;
    const { element, ed, off } = menu;
    menu = null;
    off();
    element.remove();
    ed.dom.querySelector('.tb_MNU').setAttribute('aria-expanded', 'false');
    if (refocus && ed.me.getModel()) ed.me.focus();
  };

  const itemOf = (ed, keys) => (item) => {
    if (!item) return document.createElement('hr');
    const [label, command, isEnabled, checked] = item;
    const enabled = isEnabled(ed);
    const a = document.createElement('a');
    a.href = '#';
    a.dataset.cmd = command;
    a.setAttribute('role', checked ? 'menuitemcheckbox' : 'menuitem');
    a.setAttribute('aria-disabled', !enabled);
    a.style.opacity = enabled ? '' : 0.5;
    if (checked) {
      a.setAttribute('aria-checked', !!checked());
      a.classList.toggle('m-checked', !!checked());
    }
    const [text, shortcut] = [document.createElement('span'), document.createElement('span')];
    text.textContent = label;
    shortcut.className = 'm-shc';
    shortcut.textContent = (keys[command] || [])[0] || '';
    a.append(text, shortcut);
    a.onmousemove = () => { if (enabled) a.focus(); };
    a.onclick = () => {
      if (enabled) {
        close(true);
        if (ed.me.getModel()) ed.execCommand(command);
      }
      return false;
    };
    return a;
  };

  // Opens the menu of the editor, or closes it if it is open.
  D.edMenu = (ed) => {
    const wasOpen = menu && menu.ed === ed;
    close(true);
    if (wasOpen) return;
    const element = document.createElement('div');
    element.className = 'menu ed_menu';
    const box = document.createElement('div');
    box.className = 'm-box';
    box.setAttribute('role', 'menu');
    box.append(...ITEMS.map(itemOf(ed, D.effectiveKeys())));
    element.append(box);
    document.body.append(element);

    // Below the button, or in the corner of the text while the toolbar is hidden.
    const button = ed.dom.querySelector('.tb_MNU');
    const beside = button.offsetWidth ? button.getBoundingClientRect() : null;
    const text = ed.dom.querySelector('.ride_win_me').getBoundingClientRect();
    const right = beside ? beside.right : text.right;
    const top = beside ? beside.bottom : text.top;
    const place = (x, size, room) => Math.max(0, Math.min(x, room - size - 2));
    element.style.left = `${place(right - box.offsetWidth, box.offsetWidth, window.innerWidth)}px`;
    element.style.top = `${place(top, box.offsetHeight, window.innerHeight)}px`;

    const choices = [...box.querySelectorAll('a[aria-disabled=false]')];
    const go = (i) => choices[(i + choices.length) % choices.length].focus();
    element.onkeydown = (event) => {
      const i = choices.indexOf(document.activeElement);
      const action = {
        ArrowDown: () => go(i + 1),
        ArrowUp: () => go(i < 0 ? -1 : i - 1),
        Home: () => go(0),
        End: () => go(-1),
        Enter: () => { if (i >= 0) choices[i].click(); },
        Escape: () => close(true),
        Tab: () => close(true),
      }[event.key];
      if (action) action();
      event.stopPropagation();
      return !action;
    };
    const outside = (event) => {
      if (!element.contains(event.target) && !button.contains(event.target)) close(false);
    };
    const gone = () => close(false);
    document.addEventListener('mousedown', outside, true);
    window.addEventListener('blur', gone);
    window.addEventListener('resize', gone);
    menu = {
      element,
      ed,
      off() {
        document.removeEventListener('mousedown', outside, true);
        window.removeEventListener('blur', gone);
        window.removeEventListener('resize', gone);
      },
    };
    button.setAttribute('aria-expanded', 'true');
    go(0);
  };
}

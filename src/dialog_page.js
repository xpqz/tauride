// dialog.html: the task and string dialogs of a session, driven over node-ipc.
const ESC = {
  '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
};
const esc = (s) => s.replace(/[<>&'"]/g, (x) => ESC[x]);

const qp = require('querystring').parse(window.location.search.slice(1));
// eslint-disable-next-line import/no-unresolved
const nodeIpc = require('node-ipc').default;
// This window's content size; Tauride sets it through Tauri's window API.
const T = window.__RIDE__ && window.__TAURI__;
// eslint-disable-next-line import/no-unresolved
const bw = T ? null : require('@electron/remote').getCurrentWindow();
// Tauri: the hidden page is laid out at the window's width, the window
// takes the content's height and then shows itself; the main window does
// not show it, which would draw it at its old size first. The size limits
// pin it, as the compositor keeps a window within them (see src/wm.js on
// sizing). A hidden WebKitGTK view has no size (innerWidth is 1), so the
// width comes from the window, not from the page.
// The dialog's own height: the body may be sized to the window.
const gd = document.getElementById('gd');
const contentHeight = () => Math.ceil(gd.getBoundingClientRect().height);
// The content height the window was last sized to.
let sized = 0;
// The height of the title bar where the inner size counts it, as on macOS. It is measured once,
// before the first resize: while the window changes size, the page's height lags behind it.
let bar = null;
// The bounds (logical, content) of the window to centre the next shown dialog over.
let centreOn = null;
// Places the content of size `size` at the centre of `owner`; Tauri positions the frame.
const centre = async (cw, owner, size) => {
  try {
    const [inner, outer, f] = await Promise.all([
      cw.innerPosition(), cw.outerPosition(), cw.scaleFactor(),
    ]);
    await cw.setPosition(new T.dpi.LogicalPosition(
      Math.round(owner.x + (owner.width - size.width) / 2 - (inner.x - outer.x) / f),
      Math.round(owner.y + (owner.height - size.height) / 2 - (inner.y - outer.y) / f),
    ));
  } catch {
    // No positions: the compositor places the window. Wayland does not
    // reach here: GTK reports (0, 0) there and ignores the move.
  }
};
// An X11 window manager frames a window only once it is mapped, and until
// then the frame offset reads as zero. Resolves true once the window has
// a frame, false if it has none after half a second.
const framing = async (cw, waited = 0) => {
  try {
    const [inner, outer] = await Promise.all([cw.innerPosition(), cw.outerPosition()]);
    if (inner.x !== outer.x || inner.y !== outer.y) return true;
  } catch {
    return false;
  }
  if (waited >= 500) return false;
  await new Promise((r) => { setTimeout(r, 50); });
  return framing(cw, waited + 50);
};
const setContentSize = async () => {
  if (!T) { bw.setContentSize(bw.getContentSize()[0], contentHeight()); return; }
  const cw = T.window.getCurrentWindow();
  const inner = (await cw.innerSize()).toLogical(await cw.scaleFactor());
  gd.style.width = `${inner.width}px`;
  if (bar === null) {
    bar = process.platform === 'darwin' ? Math.max(0, Math.round(inner.height - window.innerHeight)) : 0;
  }
  sized = contentHeight();
  const size = new T.dpi.LogicalSize(inner.width, sized + bar);
  await cw.setMinSize(size);
  await cw.setMaxSize(size);
  await cw.setSize(size);
  const owner = centreOn;
  centreOn = null;
  // GTK ignores a move of a hidden window, so on Linux the dialog moves once shown.
  const linux = process.platform === 'linux';
  if (owner && !linux) await centre(cw, owner, size);
  await cw.show();
  if (owner && linux) await centre(cw, owner, size);
  await cw.setFocus();
  if (owner && linux && await framing(cw)) await centre(cw, owner, size);
};
// The content can grow after the window is sized, as when Font Awesome
// swaps in the task buttons' icons, so the window follows it.
if (T) {
  new ResizeObserver(() => {
    if (sized && contentHeight() !== sized) setContentSize();
  }).observe(gd);
}
const gdContent = document.getElementById('gd_content');
const gdBtns = document.getElementById('gd_btns');
const gdFooter = document.getElementById('gd_footer');
const gdFooterBtns = document.getElementById('gd_footer_btns');
const gdFooterQn = document.getElementById('gd_footer_qn');
const gdFooterQnLbl = document.getElementById('gd_footer_qn_lbl');

let rm;
let value;
let task;
let token;

function show(x) {
  token = x.token;
  centreOn = x.owner || null;
  document.title = x.title || 'Dyalog';
  task = !!x.buttonText;
  value = x.defaultValue || null;
  gdFooter.hidden = !task;
  if (task) {
    gdContent.innerHTML = esc(x.text || '') + (x.subtext ? `<div class=task_subtext>${esc(x.subtext)}</div>` : '');
    const btns = (x.buttonText || []).map((y) => {
      const [caption, ...details] = esc(y).split('\n');
      return '<button class=task><div class="btn_icon"><span class="fas fa-chevron-circle-right"></span></div>'
        + `${caption}<br><div class="task_detail">${details.join('<br>')}</div></button>`;
    }).join('');
    gdBtns.innerHTML = btns;
    gdFooterBtns.innerHTML = x.options.map((y) => `<button>${esc(y)}</button>`).join('');
    // The remember-this-answer box only for a request that has a key to remember.
    gdFooterQn.hidden = !x.questionkey;
    gdFooterQnLbl.hidden = !x.questionkey;
    gdFooterQnLbl.textContent = x.questionlabel || '';
    gdFooterQn.checked = false;
    const ret = (index, questionkey) => {
      [...gdBtns.getElementsByTagName('button')].forEach((b) => { b.onclick = null; });
      gdFooterBtns.onclick = null;
      rm.emit('dialogClose', [token, { index, questionkey }]);
    };
    const clickCb = (e) => {
      let t = e.currentTarget === gdFooterBtns ? e.target : e.currentTarget;
      let i = e.currentTarget === gdFooterBtns ? -1 : 99;
      while (t) { t = t.previousSibling; i += 1; }
      ret(i, gdFooterQn.checked && x.questionkey);
    };
    [...gdBtns.getElementsByTagName('button')].forEach((b) => { b.onclick = clickCb; });
    gdFooterBtns.onclick = clickCb;

    gdBtns.querySelector('button').focus();
  } else {
    gdContent.innerText = x.text || '';
    gdContent.insertAdjacentHTML('beforeend', `<br><input ${x.pass ? 'type=password' : ''}>`);
    const inp = gdContent.querySelector('input');
    inp.value = x.initialValue || '';
    gdBtns.innerHTML = '<button>OK</button><button>Cancel</button>';
    const ret = (index) => {
      gdBtns.onclick = null;
      rm.emit('dialogClose', [token, { index }]);
    };
    gdBtns.onclick = (e) => {
      if (e.target.nodeName === 'BUTTON') {
        ret(e.target.previousSibling ? value : inp.value);
      }
    };
    inp.onkeydown = (e) => {
      if (e.which === 13) {
        e.preventDefault();
        ret(inp.value);
      } else if (e.which === 27) {
        e.preventDefault();
        ret(value);
      }
    };
    setTimeout(() => { inp.focus(); }, 1);
  }
  setContentSize();
}

nodeIpc.config.id = 'dialog';
nodeIpc.config.appspace = qp.appid;
nodeIpc.config.retry = 1500;
nodeIpc.config.silent = true;
nodeIpc.connectTo('ride_master', () => {
  rm = nodeIpc.of.ride_master;
  rm.on('connect', () => {
    window.onbeforeunload = (e) => {
      e.returnValue = false;
      rm.emit('dialogClose', [token, { index: task ? -1 : value }]);
    };
    rm.emit('dialogCreated');
  });
  rm.on('disconnect', () => {
    nodeIpc.log('disconnected from ride_master'.notice);
    window.onbeforeunload = null;
    window.close();
  });
  rm.on('show', show);
  rm.on('setTheme', window.setPageTheme);
});

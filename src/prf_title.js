// Preferences > Title
D.prf_tabs.title = {
  name: 'Title',
  fields: { inp: { pref: 'title', live: true } },
  init(el, changed) {
    I.title_subs.onclick = (x) => {
      if (x.target.nodeName === 'A') {
        D.util.insert(I.title_inp, x.target.textContent);
        changed(I.title_inp);
      }
      I.title_inp.focus();
      return !1;
    };
    I.title_subs.querySelectorAll('a').forEach((a) => { a.href = '#'; a.title = 'Click to insert'; });
  },
  activate() { I.title_inp.focus(); },
};

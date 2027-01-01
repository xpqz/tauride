// Preferences > Ribbon
D.prf_tabs.pribbon = {
  name: 'Ribbon',
  fields: {
    ta: {
      pref: 'ribbonItems',
      live: true,
      check(x) {
        const r = D.ribbonCore.validate(x);
        if (!r) return '';
        return {
          msg: r.msg,
          show: r.to && (() => {
            const ta = I.pribbon_ta;
            ta.focus();
            ta.setSelectionRange(r.from, r.to);
            // The browser does not scroll to a selection. All lines have the same height.
            const line = x.slice(0, r.from).split('\n').length - 0.5;
            const height = ta.scrollHeight / x.split('\n').length;
            ta.scrollTop = line * height - ta.clientHeight / 2;
          }),
        };
      },
    },
    rows: {
      pref: 'ribbonRows',
      check: (x) => (x && D.ribbonCore.isRows(+x) ? ''
        : 'The maximum number of rows must be a whole number from 0 to 9.'),
    },
  },
  load() { I.pribbon_ta.setSelectionRange(0, 0); I.pribbon_ta.scrollTop = 0; },
  activate() { I.pribbon_ta.focus(); },
};

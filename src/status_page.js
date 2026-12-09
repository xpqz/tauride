// status.html: the status output window, driven over node-ipc.
const qp = require('querystring').parse(window.location.search.slice(1));
// eslint-disable-next-line import/no-unresolved
const nodeIpc = require('node-ipc').default;

function add(x) {
  const b = document.body;
  const s = document.getElementById('status');
  const e = document.createElement('div');
  e.className = `m t${x.flags}`;
  e.textContent = x.text;
  s.appendChild(e);
  b.scrollTop = b.scrollHeight;
}

nodeIpc.config.id = 'statusWin';
nodeIpc.config.appspace = qp.appid;
nodeIpc.config.retry = 1500;
nodeIpc.config.silent = true;
let rm;
nodeIpc.connectTo('ride_master', () => {
  rm = nodeIpc.of.ride_master;
  rm.on('connect', () => {
    window.onbeforeunload = (e) => {
      e.returnValue = false;
      rm.emit('statClose');
    };
    rm.emit('statCreated');
  });
  rm.on('disconnect', () => {
    nodeIpc.log('disconnected from ride_master'.notice);
    window.onbeforeunload = null;
    window.close();
  });
  rm.on('add', add);
  rm.on('setTheme', window.setPageTheme);
  rm.on('caption', (caption) => {
    document.title = `Status Output - ${caption}`;
  });
});

window.onkeydown = (x) => {
  if (x.which === 27 && rm) rm.emit('statClose');
};

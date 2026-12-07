// Which application the UI suite drives: the Tauri desktop app, or
// zero-footprint Ride in Chrome (RIDE_TEST_TARGET=zf).
const target = process.env.RIDE_TEST_TARGET === 'zf' ? 'zf' : 'tauri';

// For a test that zero-footprint Ride cannot run: it needs OS-level input (the
// native pointer commands, window manager shortcuts, frame-relative clicks and
// drags), native windows, menus, dialogs, processes, the OS clipboard, window
// focus or geometry, or Tauri commands. The reason names the main one, such as
// 'native menu' or 'floating windows'.
const tauriOnly = (test, reason) => {
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new Error('tauriOnly(test, reason) needs the reason the test cannot run under zero-footprint Ride');
  }
  return target === 'zf' ? test.skip : test;
};

// For a test that fails under zero-footprint Ride because of the filed issue
// numbered issue.
const zfFailing = (test, issue) => {
  if (!Number.isInteger(issue) || issue <= 0) {
    throw new Error('zfFailing(test, issue) needs the number of the issue that makes the test fail');
  }
  return target === 'zf' ? test.failing : test;
};

module.exports = { target, tauriOnly, zfFailing };

// Which application the UI suite drives: the Tauri desktop app, or
// zero-footprint Ride in Chrome (RIDE_TEST_TARGET=zf).
const target = process.env.RIDE_TEST_TARGET === 'zf' ? 'zf' : 'tauri';

// For a test that needs OS-level input (the native pointer commands, window
// manager shortcuts, frame-relative clicks and drags), native windows, menus,
// dialogs, processes, the OS clipboard, window focus or geometry, or Tauri
// commands, which zero-footprint Ride does not have.
const tauriOnly = (test) => (target === 'zf' ? test.skip : test);

// For a test that fails under zero-footprint Ride because of a filed bug,
// which the call site names in a comment.
const zfFailing = (test) => (target === 'zf' ? test.failing : test);

module.exports = { target, tauriOnly, zfFailing };

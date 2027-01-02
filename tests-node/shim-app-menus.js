const test = require('node:test');
const assert = require('node:assert/strict');
const { createAppMenus } = require('../tauri/shim_core');

const added = (menus, n) => {
  const click = () => n;
  menus.add(n).set(`app:main:${n}:SA`, click);
  return click;
};

test('a click in the menu on screen is handled while its successor is made', () => {
  const menus = createAppMenus();
  const first = added(menus, 1);
  menus.settled(1, true);
  const second = added(menus, 2);
  assert.equal(menus.get('app:main:1:SA'), first);
  assert.equal(menus.get('app:main:2:SA'), second);
  menus.settled(2, true);
  assert.equal(menus.get('app:main:1:SA'), first, 'the click can arrive after the replacement');
  added(menus, 3);
  menus.settled(3, true);
  assert.equal(menus.get('app:main:1:SA'), undefined, 'older menus are let go');
  assert.equal(menus.get('app:main:2:SA'), second);
});

test('a menu that did not come on screen leaves the handlers of the one that is there', () => {
  const menus = createAppMenus();
  const first = added(menus, 1);
  menus.settled(1, true);
  for (let n = 2; n < 6; n += 1) {
    added(menus, n);
    menus.settled(n, false);
    assert.equal(menus.get(`app:main:${n}:SA`), undefined);
  }
  assert.equal(menus.get('app:main:1:SA'), first);
});

test('a menu that is still on its way keeps its handlers when a later one is on screen', () => {
  const menus = createAppMenus();
  added(menus, 1);
  const second = added(menus, 2);
  menus.settled(2, true);
  menus.settled(1, true);
  added(menus, 3);
  menus.settled(3, true);
  assert.equal(menus.get('app:main:1:SA'), undefined);
  assert.equal(menus.get('app:main:2:SA'), second);
});

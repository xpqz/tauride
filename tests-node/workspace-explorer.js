// npm run test:unit
// The Workspace Explorer (src/wse.js) over the real tree (src/bonsai.js): TreeList
// requests and replies, one request per node in flight, expansion and refresh keeping
// expanded nodes, stale replies, and value tips. The page's DOM is replaced by a small
// element that records innerHTML and handlers; nothing here needs a display.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadFrontend } = require('./support/frontend');

function setup() {
  const sent = [];
  const tipRequests = [];
  const timers = [];
  const dom = {
    hidden: true,
    innerHTML: '',
    getElementsByClassName: () => [],
    getElementsByTagName: () => [],
    getBoundingClientRect: () => ({ top: 0, bottom: 100 }),
  };
  const jq = Object.assign(
    () => ({ find: () => [] }),
    { debounce: (ms, f) => f, extend: Object.assign },
  );
  const { D, context } = loadFrontend({
    files: ['src/bonsai.js', 'src/wse.js'],
    extra: {
      I: { wse: dom },
      $: jq,
      setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
      clearTimeout: () => {},
      setInterval: () => 1,
      clearInterval() {},
    },
  });
  D.send = (name, args) => sent.push([name, JSON.parse(JSON.stringify(args))]);
  D.ide = { getValueTip: (...a) => tipRequests.push(JSON.parse(JSON.stringify(a))) };
  D.util = { esc: (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;') };
  const wse = new D.WSE();
  return {
    D, context, wse, dom, sent, tipRequests, timers,
  };
}

const click = (dom, target) => dom.onclick({ target });

const reply = (nodeId, nodes) => ({
  nodeId,
  nodeIds: nodes.map((n) => n[0]),
  names: nodes.map((n) => n[1]),
  classes: nodes.map((n) => n[2]),
});

// What a click on a node's +/- button hands to the tree's click handler.
const expandButton = (id, expanded = false) => ({
  textContent: '',
  nextSibling: { classList: { contains: () => false } },
  matches: (selector) => selector === '.bt_node_expand',
  parentNode: { parentNode: { dataset: { id: String(id) }, className: '' } },
  expanded,
});

test('opening the explorer requests the root node once', () => {
  const { sent, dom } = setup();
  assert.equal(dom.hidden, 0);
  assert.deepEqual(sent, [['TreeList', { nodeId: 0 }]]);
});

test('a root reply becomes rows with icons from name classes and ids for leaves', () => {
  const { wse, dom, sent } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9], [0, 'vec', 2], [7, 'fn', -1]]));
  assert.equal(sent.length, 1, 'no further requests');
  const { innerHTML: html } = dom;
  assert.match(html, /data-id=5[^>]*class="bt_icon_9 bt_text/);
  assert.match(html, /data-id=leaf_0_1[^>]*class="bt_icon_2 bt_text/);
  assert.match(html, /data-id=7[^>]*class="bt_icon_9_1 bt_text/, 'a negative class shows the generic icon');
  assert.match(html, /<a class=bt_node_expand>\+<\/a><span[^>]*data-id=5/);
  assert.match(html, /<a class=bt_node_indent><\/a><span[^>]*data-id=leaf_0_1/);
  assert.equal((html.match(/<tr /g) || []).length, 3);
});

test('child nodes get dotted paths and one more level of indentation', () => {
  const { wse, dom, sent } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9]]));
  click(dom, expandButton(5));
  assert.deepEqual(sent.at(-1), ['TreeList', { nodeId: 5 }]);
  wse.replyTreeList(reply(5, [[0, 'x', 2], [8, 'sub', 9]]));
  assert.match(dom.innerHTML, /data-path="ns\.x" /);
  assert.match(dom.innerHTML, /data-path="ns\.sub" /);
  assert.match(dom.innerHTML, /padding-left:1em;[^]*data-id=leaf_5_0/);
});

test('expanding a node asks for its children and a reply shows them', () => {
  const { wse, dom, sent } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9]]));
  const button = expandButton(5);
  click(dom, button);
  assert.equal(button.textContent, '-');
  assert.equal(button.parentNode.parentNode.className, '');
  assert.deepEqual(sent.map((x) => x[1].nodeId), [0, 5]);
  wse.replyTreeList(reply(5, [[0, 'x', 2]]));
  assert.match(dom.innerHTML, /<a class=bt_node_expand>-<\/a>/);
  assert.equal((dom.innerHTML.match(/<tr /g) || []).length, 2);
});

test('collapsing hides children without a request and re-expanding asks again', () => {
  const { wse, dom, sent } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9]]));
  click(dom, expandButton(5));
  wse.replyTreeList(reply(5, [[0, 'x', 2]]));
  const before = sent.length;
  const collapse = expandButton(5);
  click(dom, collapse);
  assert.equal(collapse.textContent, '+');
  assert.equal(collapse.parentNode.parentNode.className, 'bt_collapsed');
  assert.equal(sent.length, before);
  assert.equal((dom.innerHTML.match(/<tr /g) || []).length, 1);
  click(dom, expandButton(5));
  assert.equal(sent.length, before + 1);
});

test('a leaf cannot be expanded', () => {
  const { wse, dom, sent } = setup();
  wse.replyTreeList(reply(0, [[0, 'vec', 2]]));
  const before = sent.length;
  click(dom, expandButton('leaf_0_0'));
  assert.equal(sent.length, before);
});

test('one TreeList request per node is in flight; the rest are sent as replies arrive', () => {
  const { wse, sent } = setup();
  const results = [];
  wse.pending[9] = undefined;
  const ask = (tag) => wse.bt.childrenCb(9, (children) => {
    results.push([tag, children.map((c) => c.text)]);
  });
  ask('first');
  ask('second');
  ask('third');
  assert.deepEqual(sent.filter((x) => x[1].nodeId === 9).length, 1);
  wse.replyTreeList(reply(9, [[0, 'a', 2]]));
  assert.equal(sent.filter((x) => x[1].nodeId === 9).length, 2);
  wse.replyTreeList(reply(9, [[0, 'b', 2]]));
  assert.equal(sent.filter((x) => x[1].nodeId === 9).length, 3);
  wse.replyTreeList(reply(9, [[0, 'c', 2]]));
  assert.equal(sent.filter((x) => x[1].nodeId === 9).length, 3, 'nothing left to ask');
  assert.deepEqual(results, [['first', ['a']], ['second', ['b']], ['third', ['c']]]);
  assert.deepEqual(wse.pending[9], undefined);
});

test('a reply for a node nobody asked about is ignored', () => {
  const { wse, sent, dom } = setup();
  const html = dom.innerHTML;
  wse.replyTreeList(reply(42, [[0, 'x', 2]]));
  assert.equal(sent.length, 1);
  assert.equal(dom.innerHTML, html);
});

test('a reply with no nodes shows an empty tree', () => {
  const { wse, dom } = setup();
  wse.replyTreeList({ nodeId: 0, names: [], classes: [] });
  assert.equal(dom.innerHTML, '<table><tbody></tbody></table>');
});

test('refresh asks again for the root and for each node left expanded', () => {
  const { wse, sent } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9], [6, 'other', 9]]));
  const button = expandButton(5);
  click(wse.bt.dom, button);
  wse.replyTreeList(reply(5, [[0, 'x', 2]]));
  sent.length = 0;
  wse.refresh();
  assert.deepEqual(sent, [['TreeList', { nodeId: 0 }]]);
  wse.replyTreeList(reply(0, [[5, 'ns', 9], [6, 'other', 9]]));
  assert.deepEqual(sent.map((x) => x[1].nodeId), [0, 5], 'only the expanded node is asked for');
  wse.replyTreeList(reply(5, [[0, 'x', 2], [0, 'y', 2]]));
  assert.equal((wse.bt.dom.innerHTML.match(/<tr /g) || []).length, 4, 'expanded state and new child shown');
});

test('a node whose name changed is collapsed by a refresh', () => {
  const { wse, sent } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9]]));
  click(wse.bt.dom, expandButton(5));
  wse.replyTreeList(reply(5, [[0, 'x', 2]]));
  sent.length = 0;
  wse.refresh();
  wse.replyTreeList(reply(0, [[5, 'renamed', 9]]));
  assert.deepEqual(sent.map((x) => x[1].nodeId), [0], 'the renamed node is not re-listed');
  assert.equal((wse.bt.dom.innerHTML.match(/<tr /g) || []).length, 1);
});

test('refresh while one is running does nothing', () => {
  const { wse, sent } = setup();
  sent.length = 0;
  wse.refresh();
  wse.refresh();
  assert.equal(sent.length, 0, 'the first refresh is the opening request still pending');
});

test('clicking a name opens it in an editor after the double-click delay', () => {
  const { wse, sent, timers } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9]]));
  const focused = [];
  const name = {
    matches: (selector) => selector === '.bt_text',
    classList: { add() {}, remove() {} },
    focus: () => focused.push(1),
    dataset: { path: 'ns' },
  };
  click(wse.bt.dom, name);
  assert.equal(timers.at(-1).ms, 500);
  timers.at(-1).f();
  assert.deepEqual(sent.at(-1), ['Edit', { win: 0, pos: 0, text: 'ns' }]);
  assert.equal(focused.length, 1);
});

test('value tips are escaped, limited to 30 lines of 100 columns, and unknown tokens ignored', () => {
  const { wse, tipRequests } = setup();
  wse.replyTreeList(reply(0, [[5, 'ns', 9], [6, 'v', 2]]));
  // The tree asks for the visible rows' values once the rows are in the DOM.
  const node = wse.bt.nodes[6];
  wse.bt.nodes[6].value = undefined;
  wse.bt.valueTipCb(node, () => {});
  assert.equal(tipRequests.length, 1);
  assert.deepEqual(tipRequests[0].slice(0, 2), ['wse', 0]);
  assert.deepEqual(tipRequests[0][2], {
    win: 0, line: 'v', pos: 0, maxWidth: 100, maxHeight: 30,
  });

  let got;
  wse.pendingValueTip[7] = { handler: (x) => { got = x; } };
  const long = 'x'.repeat(150);
  const tip = Array.from({ length: 30 }, (_, i) => (i === 0 ? '<b>&' : long));
  wse.valueTip(7, { tip });
  assert.equal(got.tip.length, 30);
  assert.equal(got.tip[0], '&lt;b>&amp;');
  assert.equal(got.tip[1], `${'x'.repeat(97)}...`);
  assert.equal(got.tip[29], '...', 'a full 30 lines is cut and marked');
  assert.equal(wse.pendingValueTip[7], undefined);
  assert.doesNotThrow(() => wse.valueTip(99, { tip: [] }));
});

test('a value tip request that is never answered resolves empty after a second', () => {
  const { wse, timers } = setup();
  wse.replyTreeList(reply(0, [[6, 'v', 2]]));
  let got;
  const node = wse.bt.nodes[6];
  wse.bt.valueTipCb(node, (x) => { got = x; });
  const t = timers.at(-1);
  assert.equal(t.ms, 1000);
  t.f();
  assert.deepEqual(JSON.parse(JSON.stringify(got.tip)), ['']);
});

test('autoRefresh starts one timer and stops it', () => {
  const { wse } = setup();
  wse.autoRefresh(1000);
  const timer = wse.refreshTimer;
  assert.ok(timer);
  wse.autoRefresh(500);
  assert.equal(wse.refreshTimer, timer, 'a second call does not start another');
  wse.autoRefresh(0);
  assert.equal(wse.refreshTimer, undefined);
  wse.autoRefresh(0);
});

test('names from the interpreter are rendered as text and kept whole as paths', () => {
  const { wse, dom } = setup();
  wse.replyTreeList(reply(0, [[0, '<img src=x onerror=1>', 2]]));
  assert.doesNotMatch(dom.innerHTML, /<img/);
  assert.match(dom.innerHTML, /data-path="&lt;img src=x onerror=1>"/);
  assert.match(dom.innerHTML, />&lt;img src=x onerror=1><\/span>/);
});

test('node ids and classes that are not numbers do not reach the markup', () => {
  const { wse, dom } = setup();
  wse.replyTreeList(reply(0, [['1 onmouseover=x', 'a', 2], [0, 'b', '2 onmouseover=y']]));
  assert.doesNotMatch(dom.innerHTML, /onmouseover/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { speechChunks, createReadAloud, sourceRecord } from '../source-record.mjs';

function speechFixture() {
  const spoken = [];
  let cancelled = 0, paused = 0, resumed = 0;
  const player = createReadAloud({
    synthesis: { speak: value => spoken.push(value), cancel: () => cancelled++,
      get paused() { return paused > resumed; },
      pause: () => paused++, resume: () => resumed++ },
    Utterance: class { constructor(text) { this.text = text; } }
  });
  return { player, spoken, counts: () => ({ cancelled, paused, resumed }) };
}

test('read-aloud chunks long text without dropping content and advances until finished', () => {
  const text = 'A readable discussion about transit and safer roads. '.repeat(50).trim();
  const chunks = speechChunks(text);
  assert.equal(chunks.join(' '), text);
  assert.ok(chunks.every(chunk => chunk.length <= 220));
  const f = speechFixture(), states = [];
  f.player.play(text, state => states.push(state));
  f.player.pause();
  f.player.resume();
  for (let index = 0; index < chunks.length; index++) f.spoken[index].onend();
  assert.deepEqual(f.spoken.map(value => value.text), chunks);
  assert.deepEqual(states, ['playing', 'paused', 'playing', 'finished']);
  assert.equal(f.counts().paused, 1);
  assert.equal(f.counts().resumed, 1);
});

test('stop and replacement ignore late speech callbacks; speech failures are visible', () => {
  const f = speechFixture(), first = [], second = [];
  f.player.play('A first post '.repeat(50), value => first.push(value));
  const old = f.spoken[0];
  f.player.play('Second post', value => second.push(value));
  old.onend();
  old.onerror({ error: 'interrupted' });
  assert.equal(f.spoken.length, 2);
  assert.deepEqual(first, ['playing', 'stopped']);
  f.spoken[1].onerror({ error: 'network' });
  assert.match(second.at(-1), /Read-aloud failed \(network\)/);
  f.player.stop();
  assert.deepEqual(speechChunks(''), []);
  assert.throws(() => createReadAloud({ synthesis: null, Utterance: null }).play('text', () => {}),
    /not supported/);
});

test('starting another post while paused resumes the browser speech queue', () => {
  const f = speechFixture();
  f.player.play('First post', () => {});
  f.player.pause();
  f.player.play('Second post', () => {});
  assert.equal(f.counts().resumed, 1);
  assert.equal(f.spoken.at(-1).text, 'Second post');
});

class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.events = {}; }
  append(...children) { this.children.push(...children); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this.events[name] = callback; }
}
const descendants = node => [node, ...node.children.flatMap(descendants)];
const saved = {
  status: 'captured', title: '<Unsafe source title>', text: '<script>literal text</script>',
  summary: 'Main points from the source.', captured_at: '2026-12-16T00:00:00.000Z',
  source_url: 'https://source.example', html: '<!doctype html><p>Frozen page</p>'
};
function readerFixture(archive = saved, overrides = {}) {
  let calls = 0;
  const speech = speechFixture().player;
  const panel = sourceRecord({
    postId: '123', document: { createElement: tag => new Node(tag) }, speech,
    load: async () => { calls++; return { archive, compressed_bytes: 512 }; },
    isCurrent: () => true, ...overrides
  });
  return { panel, calls: () => calls };
}

test('reader loads lazily only once; displays text safely and uses a sandboxed snapshot', async () => {
  const f = readerFixture();
  assert.equal(f.calls(), 0);
  f.panel.open = true;
  await f.panel.events.toggle();
  await f.panel.events.toggle();
  assert.equal(f.calls(), 1);
  const nodes = descendants(f.panel);
  assert.equal(nodes.find(node => node.tag === 'h3').textContent, saved.title);
  assert.equal(nodes.find(node => node.tag === 'pre').textContent, saved.text);
  const frame = nodes.find(node => node.tag === 'iframe');
  assert.equal(frame.attributes.sandbox, '');
  assert.equal(frame.attributes.referrerpolicy, 'no-referrer');
  assert.equal(frame.srcdoc, saved.html);
  assert.equal(frame.src, undefined, 'viewer never uses the live source');
  assert.ok(nodes.some(node => node.textContent === 'Download text file'));
});

test('failed captures retain a reader but never claim to provide an original-page snapshot', async () => {
  const f = readerFixture({ ...saved, status: 'unavailable', error: 'Page removed' });
  f.panel.open = true;
  await f.panel.events.toggle();
  const nodes = descendants(f.panel);
  assert.ok(nodes.some(node => node.textContent?.includes('Original page not captured: Page removed')));
  assert.ok(nodes.some(node => node.tag === 'pre'));
  assert.ok(!nodes.some(node => node.tag === 'iframe'));
});

test('older-post errors are explicit and retryable; stale session responses are ignored', async () => {
  let calls = 0;
  const f = readerFixture(saved, { load: async () => {
    calls++;
    throw new Error('No source archive was captured for this older post');
  } });
  f.panel.open = true;
  await f.panel.events.toggle();
  assert.match(descendants(f.panel).find(node => node.attributes.role === 'status').textContent, /older post/);
  await f.panel.events.toggle();
  assert.equal(calls, 2);
  const stale = readerFixture(saved, { isCurrent: () => false });
  stale.panel.open = true;
  await stale.panel.events.toggle();
  assert.ok(!descendants(stale.panel).some(node => node.tag === 'pre'));
});

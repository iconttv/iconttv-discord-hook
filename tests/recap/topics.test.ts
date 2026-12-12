import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_EXCERPT_LENGTH, MAX_TOPIC_EXCERPTS, RecapTopics, sanitizeTopicExcerpt,
  type TopicExcerpt } from '../../src/scripts/recap/topics';

const row = (messageId = 'message') => ({
  senderId: 'sender',
  channelId: 'channel',
  messageId,
  createdAt: new Date('2025-01-01T00:00:00Z'),
});
const excerpt = (text: string): TopicExcerpt => ({ text, before: [], after: [] });
const sorted = (excerpts: TopicExcerpt[]) => [...excerpts].sort((a, b) => a.text < b.text ? -1 : a.text > b.text ? 1 : 0);

// Independent reference ordering also checks that the sampler keeps the lowest
// ranks, rather than merely agreeing with itself for two arrival orders.
function rank(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

test('separates semantic directions and never combines models or dimensions', () => {
  const topics = new RecapTopics();
  topics.add('model-a', [1, 0], 'programming typescript', row());
  topics.add('model-a', [4, 0.1], 'coding javascript', row());
  topics.add('model-a', [0, 1], 'cooking recipe', row());
  topics.add('model-a', [0.1, 4], 'baking recipes', row());
  topics.add('model-b', [1, 0], 'programming', row());
  topics.add('model-b', [2, 0], 'coding', row());
  topics.add('model-a', [1, 0, 0], 'music guitar', row());
  topics.add('model-a', [2, 0, 0], 'music piano', row());

  assert.deepEqual(topics.finish().map(({ count, model, dimension, excerpts }) => ({ count, model, dimension, excerpts: sorted(excerpts) })), [
    { count: 2, excerpts: ['coding javascript', 'programming typescript'].map(excerpt), model: 'model-a', dimension: 2 },
    { count: 2, excerpts: ['baking recipes', 'cooking recipe'].map(excerpt), model: 'model-a', dimension: 2 },
    { count: 2, excerpts: ['music guitar', 'music piano'].map(excerpt), model: 'model-a', dimension: 3 },
    { count: 2, excerpts: ['coding', 'programming'].map(excerpt), model: 'model-b', dimension: 2 },
  ]);
});

test('rejects invalid vectors and models without diluting the valid denominator', () => {
  const topics = new RecapTopics();
  for (const vector of [[], [0, 0], [NaN, 1], [Infinity, 1], [-Infinity],
    Array(8193).fill(1), [1, '2'] as unknown as number[], new Array<number>(2)]) {
    topics.add('model', vector, 'gaming', row());
  }
  topics.add('', [1], 'gaming', row());
  topics.add('  ', [1], 'gaming', row());
  topics.add('model', [Number.MAX_VALUE, Number.MAX_VALUE], 'gaming', row());
  topics.add('model', [Number.MIN_VALUE, Number.MIN_VALUE], 'games', row());
  const [cluster] = topics.finish();
  assert.deepEqual({ ...cluster, excerpts: sorted(cluster.excerpts) },
    { count: 2, channelId: 'channel', messageId: 'message', excerpts: ['games', 'gaming'].map(excerpt), model: 'model', dimension: 2 });
  assert.equal([...topics.anchors()].length, 2);
});

test('retains open-ended subject evidence while stripping identifiers and structure-only text', () => {
  const topics = new RecapTopics();
  topics.add('model', [1, 0], '# ATTACHMENT\n### FILE\n요변 유약을 시험 가마에서 구웠다 <@123456789012345678>', row('first'));
  topics.add('model', [1, 0], '요변 유약을 시험 가마에서 구웠다 https://private.invalid', row('duplicate'));
  topics.add('model', [0, 1], '# TEXT\nperson@example.org 123456789012345678', row('redacted'));
  assert.deepEqual(topics.finish(), [
    { count: 2, channelId: 'channel', messageId: 'first', excerpts: [excerpt('요변 유약을 시험 가마에서 구웠다')], model: 'model', dimension: 2 },
    { count: 1, channelId: 'channel', messageId: 'redacted', excerpts: [], model: 'model', dimension: 2 },
  ]);
  assert.deepEqual([...topics.anchors()].map(anchor => anchor.messageId), ['first']);
  assert.equal(sanitizeTopicExcerpt('### TITLE\npottery https://private.invalid www.private.invalid <@!123> <#456> <:custom:789> person@example.org @someone 123456789012345678'), 'pottery');
  assert.equal(sanitizeTopicExcerpt('# TEXT\n  clay\n  glaze  '), 'clay glaze');
  assert.equal(sanitizeTopicExcerpt('가'.repeat(400)), '가'.repeat(MAX_EXCERPT_LENGTH));
});

test('sampling keeps twelve distinct bottom-ranked excerpts and only their anchors regardless of arrival order', () => {
  const samples = Array.from({length: 40}, (_, i) => `${i}: ${'장작가마 '.repeat(150)}`);
  const forward = new RecapTopics();
  const reverse = new RecapTopics();
  for (const text of samples) forward.add('m', [1], text, row(text.slice(0, text.indexOf(':'))));
  for (const text of [...samples].reverse()) reverse.add('m', [1], text, row(text.slice(0, text.indexOf(':'))));
  // Distinct source strings with identical sanitized text do not consume slots.
  forward.add('m', [1], samples[0] + ' https://private.invalid', row('duplicate'));
  forward.add('m', [1], samples[1], row('duplicate'));
  const [cluster] = forward.finish();
  const expected = samples.map(sanitizeTopicExcerpt).sort((a, b) => rank(a) - rank(b)
    || (a < b ? -1 : a > b ? 1 : 0)).slice(0, 12);
  assert.deepEqual(cluster.excerpts, expected.map(excerpt));
  assert.deepEqual(reverse.finish()[0].excerpts, cluster.excerpts);
  assert.deepEqual([...forward.anchors()], [...reverse.anchors()]);
  assert.equal(cluster.count, 42);
  assert.equal(reverse.finish()[0].count, 40);
  assert.equal(MAX_TOPIC_EXCERPTS, 12);
  assert.ok(cluster.excerpts.every(sample => sample.text.length === MAX_EXCERPT_LENGTH));
  assert.deepEqual([...forward.anchors()].map(anchor => anchor.messageId),
    expected.map(text => text.slice(0, text.indexOf(':'))));
});

test('same text in different clusters keeps independent author context without counting it', () => {
  const topics = new RecapTopics();
  topics.add('model', [1, 0], 'shared text', row('first'));
  topics.add('model', [0, 1], 'shared text', { ...row('second'), senderId: 'other-sender' });
  topics.add('other-model', [1, 0], 'shared text', row('third'));
  topics.add('model', [1, 0, 0], 'shared text', row('fourth'));
  const anchors = [...topics.anchors()];
  assert.equal(anchors.length, 4);
  const first = anchors.find(anchor => anchor.messageId === 'first')!;
  first.before.push(sanitizeTopicExcerpt('earlier clay <@123456789012345678>'));
  first.after.push(sanitizeTopicExcerpt('later glaze https://private.invalid'));
  assert.strictEqual([...topics.anchors()].find(anchor => anchor.messageId === 'first'), first);
  const result = topics.finish();
  assert.deepEqual(result.map(cluster => cluster.count), [1, 1, 1, 1]);
  assert.deepEqual(result[0].excerpts, [{ text: 'shared text', before: ['earlier clay'], after: ['later glaze'] }]);
  assert.ok(result.slice(1).every(cluster => JSON.stringify(cluster.excerpts) === JSON.stringify([excerpt('shared text')])));
  for (const cluster of result) {
    assert.deepEqual(Object.keys(cluster).sort(), ['channelId', 'count', 'dimension', 'excerpts', 'messageId', 'model']);
    for (const sample of cluster.excerpts) assert.deepEqual(Object.keys(sample).sort(), ['after', 'before', 'text']);
  }
});

test('bounded centers conserve counts after more distinct directions than capacity', () => {
  const topics = new RecapTopics();
  for (let i = 0; i < 40; i++) {
    const vector = Array(40).fill(0);
    vector[i] = 1;
    topics.add('model', vector, '', row());
  }
  const result = topics.finish();
  assert.equal(result.length, 8);
  assert.equal(result.reduce((sum, cluster) => sum + cluster.count, 0), 40);
  assert.ok(result.every(cluster => cluster.excerpts.length === 0));
  assert.deepEqual([...topics.anchors()], []);
});

test('copies minimal row metadata and isolates vectors and finished context from caller mutations', () => {
  const topics = new RecapTopics();
  const vector = [1, 0];
  const source = row('original');
  // Copying a full source row would read this unrelated field.
  Object.defineProperty(source, 'embedding', { enumerable: true, get() { throw new Error('must not copy source row'); } });
  topics.add('model', vector, 'gaming', source);
  source.senderId = 'mutated';
  source.channelId = 'mutated';
  source.messageId = 'mutated';
  source.createdAt.setTime(0);
  vector[0] = 0;
  vector[1] = 1;
  topics.add('model', [1, 0], 'games', row('second'));
  const anchor = [...topics.anchors()].find(sample => sample.text === 'gaming')!;
  assert.deepEqual(anchor, {
    ...excerpt('gaming'), senderId: 'sender', channelId: 'channel', messageId: 'original',
    at: Date.parse('2025-01-01T00:00:00Z'),
  });
  anchor.before.push('before');
  anchor.after.push('after');
  const result = topics.finish();
  const finished = result[0].excerpts.find(sample => sample.text === 'gaming')!;
  finished.text = 'changed';
  finished.before.push('private');
  finished.after[0] = 'private';
  result[0].excerpts.push(excerpt('private'));
  result[0].count = 0;
  assert.deepEqual(sorted(topics.finish()[0].excerpts), [excerpt('games'), { text: 'gaming', before: ['before'], after: ['after'] }]);
  assert.equal(topics.finish()[0].count, 2);
  const snapshot = topics.finish();
  anchor.before.push('later context');
  assert.deepEqual(snapshot[0].excerpts.find(sample => sample.text === 'gaming')!.before, ['before']);
});

test('fixed input order produces deterministic partition and excerpt results', () => {
  const first = new RecapTopics();
  const second = new RecapTopics();
  for (const topics of [first, second]) {
    topics.add('b', [1, 0], 'cooking gaming', row());
    topics.add('a', [0, 1], 'gaming cooking', row());
    topics.add('b', [1, 0], 'gaming cooking', row());
    topics.add('a', [0, 1], 'cooking gaming', row());
  }
  assert.deepEqual(first.finish(), second.finish());
  assert.deepEqual(first.finish().map(cluster => cluster.model), ['a', 'b']);
  assert.deepEqual(sorted(first.finish()[0].excerpts), ['cooking gaming', 'gaming cooking'].map(excerpt));
});

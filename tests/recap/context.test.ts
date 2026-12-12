import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import MessageModel from '../../src/database/model/MessageModel';
import { loadTopicContext } from '../../src/scripts/recap/context';
import { RecapTopics } from '../../src/scripts/recap/topics';

// Set only for an isolated test Mongo. Every invocation owns its database.
const uri = process.env.RECAP_TEST_MONGO_URI;
test('overlapping author windows include both endpoints, not other authors/channels or the anchor itself', { skip: !uri }, async () => {
  await mongoose.connect(uri!, { dbName: `recap_test_${randomUUID()}`, autoIndex: false, autoCreate: false });
  try {
    const start = Date.parse('2024-12-31T15:00:00Z');
    const make = (offset: number, message: string, messageId: string) => ({
      guildId: 'guild', senderId: 'author', channelId: 'channel', messageId,
      createdAt: new Date(start + offset), message,
    });
    const a = make(0, 'anchor A', '10');
    const b = make(120000, 'anchor B', '20');
    await MessageModel.insertMany([
      make(-120001, 'outside A', '01'), make(-120000, 'start A', '02'), a, b,
      make(120001, 'only B', '21'), make(240000, 'end B', '22'), make(240001, 'outside B', '23'),
      { ...make(100, 'wrong member', '30'), senderId: 'other' },
      { ...make(100, 'wrong channel', '31'), channelId: 'other' },
      { ...make(100, 'wrong server', '32'), guildId: 'other' },
      { ...make(100, 'deleted', '33'), isDeleted: true },
    ]);
    const topics = new RecapTopics();
    topics.add('m', [1], 'sample A', a);
    topics.add('m', [1], 'sample B', b);
    await loadTopicContext('guild', topics);
    const [cluster] = topics.finish();
    assert.equal(cluster.count, 2);
    assert.deepEqual(cluster.excerpts.sort((x, y) => x.text.localeCompare(y.text)), [
      { text: 'sample A', before: ['start A'], after: ['anchor B'] },
      { text: 'sample B', before: ['anchor A'], after: ['only B', 'end B'] },
    ]);
  } finally {
    try { await mongoose.connection.dropDatabase(); }
    finally { await mongoose.disconnect(); }
  }
});

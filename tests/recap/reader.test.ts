import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { readMemberRecap, readPrivateMemberRecap } from '../../src/recap/memberReader';

const uri = process.env.RECAP_TEST_MONGO_URI;

test('returns only the caller in this guild, choosing latest or exactly the requested year', { skip: !uri }, async () => {
  const dbName = `recap_test_${randomUUID()}`;
  await mongoose.connect(uri!, { dbName });
  try {
    const collection = mongoose.connection.collection('discordRecapMember');
    await collection.insertMany([
      { guildId: 'guild', memberId: 'caller', yyyy: 2024, memberName: '지난해의 나', messages: { total: 5 } },
      { guildId: 'guild', memberId: 'caller', yyyy: 2025, memberName: '올해의 나', messages: { total: 12 } },
      { guildId: 'other-guild', memberId: 'caller', yyyy: 2026, memberName: '다른 서버', messages: { total: 900 } },
      { guildId: 'guild', memberId: 'other-member', yyyy: 2026, memberName: '다른 사람', messages: { total: 999 } },
    ]);
    const latest = await readMemberRecap('guild', 'caller');
    assert.equal(latest?.year, 2025);
    assert.equal(latest?.memberName, '올해의 나');
    assert.equal(latest?.messageCount, 12);
    const older = await readMemberRecap('guild', 'caller', 2024);
    assert.equal(older?.year, 2024);
    assert.equal(older?.messageCount, 5);
    assert.equal(await readMemberRecap('guild', 'caller', 2023), null);
    assert.equal(await readMemberRecap('guild', 'missing'), null);
    const privateLatest = await readPrivateMemberRecap('guild', 'caller');
    assert.equal(privateLatest?.details.yyyy, 2025);
    assert.equal(privateLatest?.details.memberId, 'caller');
    assert.equal(privateLatest?.details.guildId, 'guild');
    assert.equal(privateLatest?.details.messages?.total, 12);
    const privateOlder = await readPrivateMemberRecap('guild', 'caller', 2024);
    assert.equal(privateOlder?.details.messages?.total, 5);
    assert.equal(await readPrivateMemberRecap('guild', 'caller', 2023), null);
    assert.equal(await readPrivateMemberRecap('guild', 'missing'), null);
  } finally {
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  }
});

test('maps persisted statistics, Korean labels and stored analysis without recomputing rankings', async t => {
  const webp = Buffer.from('archived binary');
  const fixture = {
    yyyy: 2025,
    guildName: '우리의 공간',
    memberName: '홍길동',
    messages: {
      total: 100, activeDays: 30, longestStreakDays: 4,
      longestStreakStartDate: '2025-02-01', longestStreakEndDate: '2025-02-04',
      monthlyCounts: [20, 80, ...Array(10).fill(0)],
      topChannels: [{ channelName: '예전 채널' }],
    },
    messageRank: { rank: 2, population: 20 },
    broadcastDurationMs: 15000,
    broadcastDurationRank: { rank: 1, population: 3 },
    voice: { streaming: { durationMs: 2000 }, selfVideo: { durationMs: 3000 } },
    favoriteChannel: { channelName: '마음의 방' },
    analysis: {
      persona: { description: '기록을 모으는 탐험가예요.' },
      comment: '대화를 많이 나눴어요.',
      topics: [{ label: '게임 이야기', messageId: 'private-message-id' }, { label: '' }],
    },
    distinctiveWords: [{ word: '모험' }, { word: '풍경' }],
    personaImage: { mimeType: 'image/webp', data: new mongoose.mongo.Binary(webp) },
  };
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async (_filter: unknown, options: { projection: Record<string, number> }) => {
    assert.equal(options.projection['personaImage.data'], undefined);
    return fixture;
  } }));
  assert.deepEqual(await readMemberRecap('guild', 'caller'), {
    year: 2025, guildName: '우리의 공간', memberName: '홍길동',
    messageCount: 100, activeDays: 30, streakDays: 4,
    streakStart: '2025-02-01', streakEnd: '2025-02-04',
    messageRank: { rank: 2, population: 20 },
    broadcastMs: 15000, broadcastRank: { rank: 1, population: 3 },
    monthlyCounts: [20, 80, ...Array(10).fill(0)],
    favoriteChannel: '마음의 방', topics: ['게임 이야기'], words: ['모험', '풍경'],
    description: '기록을 모으는 탐험가예요.',
  });
});

test('preserves older voice-only records', async t => {
  const fixture: Record<string, unknown> = {
    yyyy: 2024,
    voice: { streaming: { durationMs: 4000 }, selfVideo: { durationMs: 6000 } },
  };
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async () => fixture }));
  const expected = {
    year: 2024, guildName: '우리 서버', memberName: '나',
    messageCount: 0, activeDays: 0, streakDays: 0, streakStart: null, streakEnd: null,
    messageRank: null, broadcastMs: 10000, broadcastRank: null,
    monthlyCounts: Array(12).fill(0), favoriteChannel: null, topics: [], words: [],
    description: null,
  };
  assert.deepEqual(await readMemberRecap('guild', 'caller'), expected);
});

test('private details forward every stored schema field without unknown fields or image bytes in one scoped read', async t => {
  const webp = Buffer.from('archived binary');
  const expected = {
    yyyy: 2025, guildId: 'guild', memberId: 'caller', guildName: '서버', memberName: '나',
    generatedAt: '2026-01-02T03:04:05.000Z',
    messages: {
      total: 100, activeDays: 20, longestStreakDays: 3,
      longestStreakStartDate: '2025-04-01', longestStreakEndDate: '2025-04-03',
      monthlyCounts: [10, 90, ...Array(10).fill(0)], weekdayHourCounts: Array(168).fill(0),
      peakDay: { date: '2025-04-01', count: 12 },
      peak60Minutes: { startAt: '2025-04-01T01:23:45.000Z', count: 8 },
      attachments: 10, messagesWithAttachments: 8, externalLinkMessages: 7,
      fileUploadMessages: 6, photoUploadMessages: 5, reactionsReceived: 4,
      messageKinds: { text: 70, linkOrFile: 10, media: 5 },
      topReactedMessage: { channelId: 'reacted-channel', channelName: null, messageId: 'reacted-message', count: 4 },
      topChannels: [{ channelId: 'channel', channelName: '대화', count: 60 }],
      topEmoji: [{ emoji: 'emoji:1234567890', count: 3 }],
    },
    voice: {
      streaming: { sessions: 2, durationMs: 15000, longestMs: 12000 },
      selfVideo: { sessions: 0, durationMs: 0, longestMs: 0 },
    },
    messageRank: { rank: 2, population: 17 }, streamingDurationRank: { rank: 1, population: 9 },
    broadcastDurationRank: { rank: 3, population: 12 }, broadcastDurationMs: 15000,
    messageShare: 0.12875, nightMessages: 8, nightMessageShare: 0.08,
    favoriteChannel: { channelId: 'channel', channelName: '대화', count: 60, share: 0.6 },
    distinctiveWords: [{ word: '탐험', memberCount: 2, otherCount: 3, memberMessages: 100, otherMessages: 678, score: -1.23875 }],
    analysis: {
      type: 'conversation_chronicle', model: 'provider/text-exact-model', comment: '모인 기록',
      persona: { description: '탐험가' },
      topics: [{ label: '게임', count: 21, share: 37.125, model: 'provider/embed-exact-model',
        dimension: 1536, channelId: 'evidence-channel', messageId: 'evidence-message' }],
    },
    titles: [{ id: 'channel_regular', label: '단골', evidence: [{ metric: 'favoriteChannel.share', value: 0.6, threshold: 0.5 }] }],
  };
  const fixture = {
    ...expected, _id: new mongoose.Types.ObjectId(), __v: 7, unknown: 'secret-root',
    generatedAt: new Date(expected.generatedAt),
    messages: { ...expected.messages, unknown: 'secret-messages',
      peak60Minutes: { ...expected.messages.peak60Minutes, startAt: new Date(expected.messages.peak60Minutes.startAt), __v: 9 },
      topReactedMessage: { ...expected.messages.topReactedMessage, unknown: 'secret-reference' },
      topChannels: [{ ...expected.messages.topChannels[0], _id: 'secret-channel-id' }],
      topEmoji: [{ ...expected.messages.topEmoji[0], unknown: 'secret-emoji' }],
    },
    voice: { ...expected.voice, unknown: 'secret-voice', streaming: { ...expected.voice.streaming, __v: 1 } },
    analysis: { ...expected.analysis, unknown: 'secret-analysis',
      persona: { ...expected.analysis.persona, visualPrompt: 'legacy private image prompt', unknown: 'secret-persona' },
      topics: [{ ...expected.analysis.topics[0], _id: 'secret-topic-id' }],
    },
    messageRank: { ...expected.messageRank, unknown: 'secret-rank' },
    favoriteChannel: { ...expected.favoriteChannel, unknown: 'secret-favorite' },
    distinctiveWords: [{ ...expected.distinctiveWords[0], unknown: 'secret-word' }],
    titles: [{ ...expected.titles[0], unknown: 'secret-title',
      evidence: [{ ...expected.titles[0].evidence[0], unknown: 'secret-evidence' }] }],
    personaImage: { model: 'legacy-image-model', mimeType: 'image/webp', data: new mongoose.mongo.Binary(webp) },
  };
  let reads = 0;
  t.mock.method(mongoose.connection, 'collection', (name: string) => {
    assert.equal(name, 'discordRecapMember');
    return { findOne: async (filter: unknown, options: { projection: Record<string, number>; sort: unknown }) => {
      reads++;
      assert.deepEqual(filter, { guildId: 'guild', memberId: 'caller', yyyy: 2025 });
      assert.deepEqual(options.sort, { yyyy: -1 });
      assert.equal(options.projection._id, 0);
      assert.equal(options.projection['analysis.persona.description'], 1);
      assert.equal(options.projection['analysis.persona.visualPrompt'], undefined);
      assert.equal(options.projection['personaImage.model'], undefined);
      assert.equal(options.projection['analysis.topics.messageId'], 1);
      assert.equal(options.projection['personaImage.data'], undefined);
      assert.equal(options.projection.unknown, undefined);
      assert.equal(options.projection.__v, undefined);
      return fixture;
    } };
  });
  const result = await readPrivateMemberRecap('guild', 'caller', 2025);
  assert.equal(reads, 1);
  assert.deepEqual(result?.details, expected);
  assert.deepEqual(result?.card.topics, ['게임']);
  assert.equal(result?.card.broadcastMs, 15000);
  assert.deepEqual(JSON.parse(JSON.stringify(result?.details)), expected);
});

test('private legacy details preserve missing references, explicit nulls and zeros without summary fallbacks', async t => {
  let fixture: Record<string, unknown> | null = {
    yyyy: 2024, guildId: 'guild', memberId: 'caller', guildName: null,
    generatedAt: new Date('2025-01-01T00:00:00Z'),
    messages: { total: 0, topReactedMessage: null,
      topChannels: [{ channelId: 'deleted-channel', channelName: null, count: 0 }],
      peakDay: null, peak60Minutes: null },
    voice: { streaming: { sessions: 0, durationMs: 0, longestMs: 0 } },
    analysis: { comment: '옛 기록', topics: [{ label: '주제', count: 2, share: 50 }] },
    messageRank: null, messageShare: null,
    broadcastDurationMs: 0, nightMessages: 0, nightMessageShare: 0,
  };
  const expected = { ...fixture, generatedAt: '2025-01-01T00:00:00.000Z' };
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async (filter: unknown) => {
    assert.deepEqual(filter, { guildId: 'guild', memberId: 'caller' });
    return fixture;
  } }));
  const result = await readPrivateMemberRecap('guild', 'caller');
  assert.deepEqual(result?.details, expected);
  assert.equal(result?.card.guildName, '우리 서버');
  assert.equal(result?.card.favoriteChannel, '이름 없는 채널');
  assert.equal(result?.details.memberName, undefined);
  assert.equal(result?.details.analysis?.topics?.[0].messageId, undefined);
  assert.equal(result?.details.voice?.selfVideo, undefined);
  fixture = null;
  assert.equal(await readPrivateMemberRecap('guild', 'caller'), null);
});

test('private message kinds omit unknown historical overlap and incomplete or invalid blocks', async t => {
  const fixture: { yyyy: number; messages: Record<string, unknown> } = {
    yyyy: 2025,
    messages: { total: 10, externalLinkMessages: 5, fileUploadMessages: 3, photoUploadMessages: 2 },
  };
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async () => fixture }));
  assert.equal((await readPrivateMemberRecap('guild', 'caller'))?.details.messages?.messageKinds, undefined);
  for (const kinds of [null, {}, { text: 3, media: 2 }, { text: -1, linkOrFile: 2, media: 1 },
    { text: 0.5, linkOrFile: 2, media: 1 }, { text: 8, linkOrFile: 2, media: 1 },
    { text: Infinity, linkOrFile: 0, media: 0 }]) {
    fixture.messages.messageKinds = kinds;
    assert.equal((await readPrivateMemberRecap('guild', 'caller'))?.details.messages?.messageKinds, undefined);
  }
  for (const kinds of [{ text: 0, linkOrFile: 0, media: 0 }, { text: 5, linkOrFile: 3, media: 2 }]) {
    fixture.messages.messageKinds = kinds;
    assert.deepEqual((await readPrivateMemberRecap('guild', 'caller'))?.details.messages?.messageKinds, kinds);
  }
});

test('falls back to historical channel names and comments without inventing combined broadcast ranks', async t => {
  const fixture = {
    yyyy: 2024,
    messages: { total: 3, topChannels: [{ channelName: null }], monthlyCounts: [3] },
    streamingDurationRank: { rank: 1, population: 2 },
    analysis: { comment: '차분하게 함께한 한 해예요.' },
    broadcastDurationMs: 0,
    voice: { streaming: { durationMs: 1000 }, selfVideo: { durationMs: 2000 } },
  };
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async () => fixture }));
  const card = await readMemberRecap('guild', 'caller');
  assert.equal(card?.favoriteChannel, '이름 없는 채널');
  assert.equal(card?.description, '차분하게 함께한 한 해예요.');
  assert.equal(card?.broadcastRank, null);
  assert.equal(card?.broadcastMs, 0);
  assert.deepEqual(card?.monthlyCounts, [3, ...Array(11).fill(0)]);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { findGuildRecapYear, normalizeGuildRecapEmoji, readGuildRecap } from '../../../src/recap/guildReader';

const guildId = '123456789012345678';
const channelId = '234567890123456789';
const messageId = '345678901234567890';
const emojiId = '456789012345678901';

test('normalizes real archived Discord emoji formats without accepting user resource URLs', () => {
  for (const value of [`<:party:${emojiId}>`, `party:${emojiId}`, encodeURIComponent(`party:${emojiId}`)]) {
    assert.deepEqual(normalizeGuildRecapEmoji(value), { emoji: 'party', label: 'party', imageUrl: `https://cdn.discordapp.com/emojis/${emojiId}.webp` });
  }
  assert.equal(normalizeGuildRecapEmoji('<:pepe:1234567890>')?.imageUrl, 'https://cdn.discordapp.com/emojis/1234567890.webp');
  for (const value of [`<a:party:${emojiId}>`, `a:party:${emojiId}`, { identifier: `party:${emojiId}`, animated: true, name: 'party', id: emojiId, reaction: `<a:party:${emojiId}>` }]) {
    assert.equal(normalizeGuildRecapEmoji(value)?.imageUrl, `https://cdn.discordapp.com/emojis/${emojiId}.gif`);
  }
  for (const emoji of ['🥳', '👩🏽‍💻', '🇰🇷', '1️⃣']) {
    assert.deepEqual(normalizeGuildRecapEmoji(encodeURIComponent(emoji)), { emoji, label: emoji, imageUrl: null });
  }
  for (const extension of ['webp', 'gif']) {
    const url = `https://cdn.discordapp.com/emojis/${emojiId}.${extension}`;
    assert.equal(normalizeGuildRecapEmoji(url)?.imageUrl, url);
  }
  for (const invalid of [
    'https://example.com/picture.webp', `http://cdn.discordapp.com/emojis/${emojiId}.webp`,
    `https://cdn.discordapp.com.evil.test/emojis/${emojiId}.webp`,
    `https://cdn.discordapp.com/emojis/${emojiId}.webp?size=96`,
    `https://cdn.discordapp.com/emojis/${emojiId}.png`,
    `<:party:0>`, `<:ICONTTV:${emojiId}>`, '%broken', 'hello', '<script>', '123', '\u200d',
  ]) assert.equal(normalizeGuildRecapEmoji(invalid), null, String(invalid));
});

test('reads only projected persisted aggregates scoped to guild and requested year', async t => {
  const fixture = {
    _id: 'hidden', guildId, yyyy: 2025, guildName: 'ICONTTV 우리 서버', generatedAt: new Date(),
    analysis: {
      type: 'conversation_chronicle', comment: 'ICONTTV 대화의 기록', model: 'private-model',
      persona: { description: 'not a title' },
      topics: [{ label: 'ICONTTV 게임', count: 7, share: 70, model: 'hidden', dimension: 3, channelId, messageId }],
    },
    messages: {
      total: 30, activeDays: 4, longestStreakDays: 2, longestStreakStartDate: '2025-03-01', longestStreakEndDate: '2025-03-02',
      monthlyCounts: [0, 0, 30], weekdayHourCounts: [4], peakDay: { date: '2025-03-01', count: 20 },
      peak60Minutes: { startAt: new Date('2025-03-01T12:00:00Z'), count: 10 },
      attachments: 3, messagesWithAttachments: 2, externalLinkMessages: 4, fileUploadMessages: 1, photoUploadMessages: 2,
      messageKinds: { text: 20, linkOrFile: 5, media: 5 }, reactionsReceived: 9,
      topReactedMessage: { channelId, channelName: 'ICONTTV 대화', messageId, count: 8 },
      topChannels: [{ channelId, channelName: 'ICONTTV 대화', count: 30 }],
      topEmoji: [{ emoji: `party:${emojiId}`, count: 6 }, { emoji: 'https://evil.test/pic.webp', count: 9 }],
    },
    voice: { streaming: { sessions: 2, durationMs: 3000, longestMs: 2000 }, selfVideo: { sessions: 1, durationMs: 1000, longestMs: 1000 } },
    activeAuthors: 5, monthlyActiveAuthors: [0, 0, 5], peakAuthorsDay: { date: '2025-03-02', count: 4 },
    topChannelsByMessages: [{ channelId, channelName: '대화', count: 30 }], topChannelsByAuthors: [{ channelId, channelName: '대화', count: 5 }],
    broadcasters: { streaming: 2, selfVideo: 1 }, topStreamingChannel: { channelId, channelName: '상영관', durationMs: 3000 },
    peakConcurrentStreaming: { startAt: new Date('2025-03-02T12:00:00Z'), count: 2 },
    personaImage: { data: Buffer.from('hidden portrait') }, unknownField: 'hidden',
  };
  t.mock.method(mongoose.connection, 'collection', (name: string) => {
    assert.equal(name, 'discordRecapGuild');
    return { findOne: async (filter: unknown, options: { projection: Record<string, number>; sort: unknown }) => {
      assert.deepEqual(filter, { guildId, yyyy: 2025 });
      assert.deepEqual(options.sort, { yyyy: -1 });
      assert.equal(options.projection._id, 0);
      assert.equal(options.projection['analysis.topics.label'], 1);
      for (const excluded of ['guildId', 'generatedAt', 'analysis', 'analysis.model', 'analysis.persona', 'personaImage', 'messages']) assert.equal(options.projection[excluded], undefined);
      return fixture;
    } };
  });
  const result = await readGuildRecap(guildId, 2025);
  assert.ok(result);
  assert.equal(result.yyyy, 2025);
  assert.equal(result.guildName, '우리 서버');
  assert.deepEqual(result.analysis, {
    type: 'conversation_chronicle', typeLabel: '대화로 채운 한 해의 기록', comment: '대화의 기록',
    topics: [{ label: '게임', count: 7, share: 70, url: `https://discord.com/channels/${guildId}/${channelId}/${messageId}` }],
  });
  assert.deepEqual(result.messages.topReactedMessage, { channelName: '대화', count: 8, url: `https://discord.com/channels/${guildId}/${channelId}/${messageId}` });
  assert.deepEqual(result.messages.topEmoji, [{ emoji: 'party', label: 'party', imageUrl: `https://cdn.discordapp.com/emojis/${emojiId}.webp`, count: 6 }]);
  assert.deepEqual(result.messages.messageKinds, { text: 20, linkOrFile: 5, media: 5 });
  assert.deepEqual(result.messages.peakDay, { date: '2025-03-01', count: 20 });
  assert.deepEqual(result.messages.peak60Minutes, { startAt: '2025-03-01T12:00:00.000Z', count: 10 });
  assert.deepEqual(result.voice, fixture.voice);
  assert.deepEqual(result.topStreamingChannel, { channelName: '상영관', durationMs: 3000, url: `https://discord.com/channels/${guildId}/${channelId}` });
  const serialized = JSON.stringify(result);
  for (const hidden of ['ICONTTV', 'hidden', 'private-model', 'persona', 'channelId', 'messageId', 'generatedAt', 'dimension', 'guildId']) assert.equal(serialized.includes(hidden), false, hidden);
});

test('selects latest or exact archive year without database writes and returns null for missing records', async t => {
  const filters: unknown[] = [];
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async (filter: unknown, options: { projection: unknown; sort: unknown }) => {
    filters.push(filter);
    assert.deepEqual(options.sort, { yyyy: -1 });
    assert.deepEqual(options.projection, { _id: 0, yyyy: 1 });
    return filters.length === 1 ? { yyyy: 2025 } : null;
  } }));
  assert.equal(await findGuildRecapYear(guildId), 2025);
  assert.equal(await findGuildRecapYear(guildId, 2024), null);
  assert.deepEqual(filters, [{ guildId }, { guildId, yyyy: 2024 }]);
});

test('keeps historical voice-only archives useful while hiding invalid peaks, references and analysis types', async t => {
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async () => ({
    yyyy: 2024, guildName: 'ICONTTV', analysis: { type: 'night_owl', comment: 'member-only category' },
    messages: { total: 5, messageKinds: { text: 5, linkOrFile: 5, media: 0 }, peakDay: { date: '2024-02-31', count: 5 }, topChannels: [{ channelId: 'bad', channelName: '방', count: 5 }], topReactedMessage: { channelId, messageId: 'bad', count: 2 } },
    voice: { streaming: { durationMs: 4000 } }, peakAuthorsDay: { date: '2024-01-01', count: 0 },
  }) }));
  const result = await readGuildRecap(guildId);
  assert.ok(result);
  assert.equal(result.guildName, '');
  assert.equal(result.analysis, null);
  assert.equal(result.messages.messageKinds, null);
  assert.equal(result.messages.peakDay, null);
  assert.equal(result.peakAuthorsDay, null);
  assert.deepEqual(result.messages.topChannels, [{ channelName: '방', count: 5, url: null }]);
  assert.equal(result.messages.topReactedMessage?.url, null);
  assert.deepEqual(result.voice.streaming, { sessions: 0, durationMs: 4000, longestMs: 0 });
  assert.deepEqual(result.messages.monthlyCounts, Array(12).fill(0));
});

test('returns null when no guild archive exists', async t => {
  t.mock.method(mongoose.connection, 'collection', () => ({ findOne: async () => null }));
  assert.equal(await readGuildRecap(guildId), null);
});

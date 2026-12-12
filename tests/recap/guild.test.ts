import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PerGuildInput } from '../../src/scripts/recap/runner';
import type { MessageRow, VoiceRow } from '../../src/scripts/recap/stats';
import { buildGuildRecap } from '../../src/scripts/recap/guild';

async function* rows<T>(values: T[]): AsyncGenerator<T> {
  yield* values;
}

const generatedAt = new Date('2026-01-02T00:00:00.000Z');

function message(
  senderId: string,
  channelId: string,
  createdAt: string,
  messageId: string
): MessageRow {
  return {
    guildId: 'guild',
    senderId,
    channelId,
    messageId,
    createdAt: new Date(createdAt),
    attachmentCount: 0,
    reactions: [],
  };
}

function voice(
  memberId: string,
  start: number,
  end: number,
  channelId = 'voice',
  streamType: VoiceRow['streamType'] = 'streaming',
  startedThisYear = true
): VoiceRow {
  const epoch = Date.parse('2025-01-01T00:00:00.000Z');
  return {
    guildId: 'guild',
    memberId,
    channelId,
    streamType,
    start: epoch + start,
    end: epoch + end,
    startedThisYear,
  };
}

async function build(messages: MessageRow[], voices: VoiceRow[] = []) {
  const input: PerGuildInput = {
    guildId: 'guild',
    yyyy: 2025,
    generatedAt,
    messages: rows(messages),
    voices: rows(voices),
  };
  const results = [];
  for await (const result of buildGuildRecap(input)) results.push(result);
  assert.equal(results.length, 1);
  return results[0];
}

test('guild authors are distinct across KST dates, months, and channels', async () => {
  const input = [
    message('a', 'a', '2025-01-31T14:59:00.000Z', '1'),
    message('a', 'a', '2025-01-31T14:59:01.000Z', '2'),
    message('b', 'b', '2025-01-31T14:59:02.000Z', '3'),
    message('a', 'b', '2025-01-31T15:00:00.000Z', '4'),
    message('c', 'b', '2025-01-31T15:01:00.000Z', '5'),
    message('c', 'a', '2025-01-31T15:02:00.000Z', '6'),
    message('c', 'c', '2025-02-01T15:00:00.000Z', '7'),
    message('d', 'd', '2025-02-01T15:01:00.000Z', '8'),
  ];
  input[0].attachmentCount = 2;
  input[0].channelName = '일반';
  input[0].reactions = [{ emoji: 'wave', count: 3 }];
  const result = await build(input);
  assert.equal(result.activeAuthors, 4);
  assert.deepEqual(result.monthlyActiveAuthors, [2, 3, ...Array(10).fill(0)]);
  assert.deepEqual(result.peakAuthorsDay, { date: '2025-01-31', count: 2 });
  assert.deepEqual(result.topChannelsByAuthors, [
    { channelId: 'b', channelName: null, count: 3 },
    { channelId: 'a', channelName: '일반', count: 2 },
    { channelId: 'c', channelName: null, count: 1 },
    { channelId: 'd', channelName: null, count: 1 },
  ]);
  assert.deepEqual(result.topChannelsByMessages, [
    { channelId: 'a', channelName: '일반', count: 3 },
    { channelId: 'b', channelName: null, count: 3 },
    { channelId: 'c', channelName: null, count: 1 },
    { channelId: 'd', channelName: null, count: 1 },
  ]);
  assert.equal(result.messages.total, 8);
  assert.equal(result.messages.activeDays, 3);
  assert.equal(result.messages.longestStreakStartDate, '2025-01-31');
  assert.equal(result.messages.longestStreakEndDate, '2025-02-02');
  assert.equal(result.messages.topReactedMessage?.channelName, '일반');
  assert.equal(result.messages.attachments, 2);
  assert.equal(result.messages.reactionsReceived, 3);
  assert.equal(result.messages.monthlyCounts[0], 3);
  assert.equal(result.messages.monthlyCounts[1], 5);
  assert.equal(result.topStreamingChannel, null);
  assert.equal(result.peakConcurrentStreaming, null);
});

test('includes the seventh channel but excludes the eighth at a tied cutoff', async () => {
  const input = [...'hgfedcba'].map(channelId =>
    message('author', channelId, '2025-02-01T00:00:00Z', channelId)
  );
  const result = await build(input);
  assert.deepEqual(result.topChannelsByAuthors.map(channel => channel.channelId), [...'abcdefg']);
  assert.deepEqual(result.topChannelsByMessages.map(channel => channel.channelId), [...'abcdefg']);
});

test('voice-only guild retains totals, broadcasters, and duration leaderboard', async () => {
  const result = await build([], [
    voice('a', 0, 100, 'z', 'streaming', false),
    voice('a', 0, 40, 'camera', 'selfVideo'),
    { ...voice('b', 10, 60, 'a'), channelName: '음성', guildName: '방송 서버' },
    voice('b', 100, 150, 'a'),
  ]);
  assert.equal(result.guildId, 'guild');
  assert.equal(result.yyyy, 2025);
  assert.equal(result.generatedAt, generatedAt);
  assert.equal(result.messages.total, 0);
  assert.equal(result.guildName, '방송 서버');
  assert.equal(result.messages.longestStreakStartDate, null);
  assert.equal(result.messages.longestStreakEndDate, null);
  assert.equal(result.activeAuthors, 0);
  assert.deepEqual(result.monthlyActiveAuthors, Array(12).fill(0));
  assert.equal(result.peakAuthorsDay, null);
  assert.deepEqual(result.topChannelsByAuthors, []);
  assert.deepEqual(result.broadcasters, { streaming: 2, selfVideo: 1 });
  assert.deepEqual(result.voice.streaming, {
    sessions: 2,
    durationMs: 200,
    longestMs: 100,
  });
  assert.deepEqual(result.voice.selfVideo, {
    sessions: 1,
    durationMs: 40,
    longestMs: 40,
  });
  assert.deepEqual(result.topStreamingChannel, {
    channelId: 'a',
    channelName: '음성',
    durationMs: 100,
  });
  assert.deepEqual(result.peakConcurrentStreaming, {
    startAt: new Date('2025-01-01T00:00:00.010Z'),
    count: 2,
  });
});

test('stream concurrency unions member overlaps and expires all end ties first', async () => {
  const result = await build([], [
    voice('a', 0, 10),
    voice('b', 1, 20),
    voice('a', 2, 100),
    voice('a', 3, 4),
    voice('c', 20, 30),
    voice('d', 30, 40),
    voice('e', 100, 110),
    voice('f', 100, 120),
    voice('g', 110, 130),
    voice('h', 115, 140),
  ]);
  assert.deepEqual(result.peakConcurrentStreaming, {
    startAt: new Date('2025-01-01T00:00:00.115Z'),
    count: 3,
  });
  assert.equal(result.broadcasters.streaming, 8);
});

test('streaming ties retain the earliest actual peak without counting cameras', async () => {
  const result = await build([], [
    voice('camera', 0, 100, 'video', 'selfVideo'),
    voice('a', 1, 10),
    voice('a', 1, 20),
    voice('b', 1, 10),
    voice('c', 10, 20),
  ]);
  assert.deepEqual(result.peakConcurrentStreaming, {
    startAt: new Date('2025-01-01T00:00:00.001Z'),
    count: 2,
  });
});

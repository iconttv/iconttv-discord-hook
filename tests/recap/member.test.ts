import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PerGuildInput } from '../../src/scripts/recap/runner';
import type { MessageRow, VoiceRow } from '../../src/scripts/recap/stats';
import type { MemberRecap } from '../../src/recap/model';
import { buildMemberRecaps } from '../../src/scripts/recap/member';

const generatedAt = new Date('2026-12-01T00:00:00.000Z');

async function* rows<T>(values: T[]): AsyncGenerator<T> {
  yield* values;
}

function message(
  senderId: string,
  messageId: string,
  createdAt = '2025-01-01T03:00:00.000Z',
  channelId = 'channel-a'
): MessageRow {
  return {
    guildId: 'guild',
    channelId,
    messageId,
    senderId,
    createdAt: new Date(createdAt),
    attachmentCount: 0,
    reactions: [],
  };
}

function voice(
  memberId: string,
  durationMs: number,
  streamType: VoiceRow['streamType'] = 'streaming',
  startedThisYear = true
): VoiceRow {
  const start = Date.parse('2025-01-01T00:00:00.000Z');
  return {
    guildId: 'guild',
    memberId,
    channelId: 'voice-channel',
    streamType,
    start,
    end: start + durationMs,
    startedThisYear,
  };
}

async function collect(
  messages: MessageRow[] = [],
  voices: VoiceRow[] = []
): Promise<MemberRecap[]> {
  const input: PerGuildInput = {
    yyyy: 2025,
    guildId: 'guild',
    generatedAt,
    messages: rows(messages),
    voices: rows(voices),
  };
  const records: MemberRecap[] = [];
  for await (const record of buildMemberRecaps(input)) records.push(record);
  return records;
}

test('ranks tied authors competitively without including voice-only members', async () => {
  const records = await collect(
    [
      message('b', '1'),
      message('a', '2'),
      message('b', '3'),
      message('c', '4'),
      message('a', '5'),
    ],
    [voice('voice-only', 1000)]
  );
  assert.deepEqual(records.map(record => record.memberId), [
    'a', 'b', 'c', 'voice-only',
  ]);
  assert.deepEqual(records.map(record => record.messageRank), [
    { rank: 1, population: 3 },
    { rank: 1, population: 3 },
    { rank: 3, population: 3 },
    null,
  ]);
  assert.deepEqual(records.map(record => record.messageShare), [
    2 / 5, 2 / 5, 1 / 5, 0,
  ]);
  assert.equal(records[3].messages.total, 0);
  assert.equal(records[3].favoriteChannel, null);
  assert.equal(records[3].nightMessageShare, null);
  assert.equal(records[3].guildId, 'guild');
  assert.equal(records[3].yyyy, 2025);
  assert.equal(records[3].generatedAt, generatedAt);
});

test('ranks only positive streaming durations and preserves camera-only members', async () => {
  const records = await collect([], [
    voice('a', 2000),
    voice('b', 2000),
    voice('c', 1000),
    voice('camera-only', 3000, 'selfVideo'),
  ]);
  assert.deepEqual(records.map(record => record.streamingDurationRank), [
    { rank: 1, population: 3 },
    { rank: 1, population: 3 },
    { rank: 3, population: 3 },
    null,
  ]);
  assert.equal(records[3].voice.selfVideo.durationMs, 3000);
  assert.equal(records[3].voice.streaming.durationMs, 0);
  for (const record of records) {
    assert.equal(record.messageShare, null);
    assert.equal(record.messageRank, null);
    assert.deepEqual(record.titles, []);
  }
});

test('ranks combined camera and screen time including simultaneous use, excluding zero totals', async () => {
  const records = await collect([message('d', '1')], [
    voice('a', 1000), voice('a', 2000, 'selfVideo'), voice('b', 3000, 'selfVideo'), voice('c', 2000),
  ]);
  assert.deepEqual(records.map(r => [r.memberId, r.broadcastDurationMs, r.broadcastDurationRank]), [
    ['a', 3000, { rank: 1, population: 3 }], ['b', 3000, { rank: 1, population: 3 }],
    ['c', 2000, { rank: 3, population: 3 }], ['d', 0, null],
  ]);
});

test('uses KST midnight-inclusive and 06:00-exclusive night hours', async () => {
  const records = await collect([
    message('member', '1', '2025-01-01T14:59:59.999Z', 'channel-b'),
    message('member', '2', '2025-01-01T15:00:00.000Z', 'channel-a'),
    message('member', '3', '2025-01-01T20:59:59.999Z', 'channel-a'),
    message('member', '4', '2025-01-01T21:00:00.000Z', 'channel-b'),
  ]);
  assert.equal(records[0].nightMessages, 2);
  assert.equal(records[0].nightMessageShare, 0.5);
  assert.deepEqual(records[0].favoriteChannel, {
    channelId: 'channel-a', channelName: null, count: 2, share: 0.5,
  });
  assert.equal(records[0].messages.activeDays, 2);
  assert.equal(records[0].messages.longestStreakDays, 2);
  assert.equal(records[0].messages.longestStreakStartDate, '2025-01-01');
  assert.equal(records[0].messages.longestStreakEndDate, '2025-01-02');
  assert.deepEqual(records[0].titles, []);
});

test('retains received reactions, attachment counts, and carry-in voice duration', async () => {
  const row = message('member', 'reacted');
  row.attachmentCount = 2;
  row.reactions = [{ emoji: '👍', count: 3 }, { emoji: '🎉', count: 2 }];
  const [record] = await collect([row], [voice('member', 2500, 'streaming', false)]);
  assert.equal(record.messages.attachments, 2);
  assert.equal(record.messages.messagesWithAttachments, 1);
  assert.equal(record.messages.reactionsReceived, 5);
  assert.deepEqual(record.messages.topReactedMessage, {
    channelId: 'channel-a', channelName: null, messageId: 'reacted', count: 5,
  });
  assert.equal(record.voice.streaming.durationMs, 2500);
  assert.equal(record.voice.streaming.sessions, 0);
  assert.equal(record.voice.streaming.longestMs, 2500);
  assert.deepEqual(record.streamingDurationRank, { rank: 1, population: 1 });
});

test('assigns deterministic evidence-backed titles only after sample thresholds', async () => {
  const messages = Array.from({ length: 100 }, (_, index) =>
    message('member', String(index), '2025-01-01T15:00:00.000Z')
  );
  const [record] = await collect(messages, [voice('member', 60 * 60 * 1000)]);
  assert.deepEqual(record.titles.map(title => title.id), [
    'prolific_writer', 'night_owl', 'channel_regular', 'broadcaster',
  ]);
  assert.deepEqual(record.titles[1].evidence, [
    { metric: 'messages.total', value: 100, threshold: 20 },
    { metric: 'nightMessageShare', value: 1, threshold: 0.5 },
  ]);
  assert.deepEqual(record.titles[3].evidence, [
    { metric: 'voice.streaming.durationMs', value: 3600000, threshold: 3600000 },
    { metric: 'streamingDurationRank.rank', value: 1, threshold: 1 },
  ]);
  const [small] = await collect([messages[0]], [voice('member', 1000)]);
  assert.deepEqual(small.titles, []);
});

test('message kinds use media then link/file then authored text without changing independent totals', async () => {
  const input: Partial<MessageRow>[] = [
    { text: 'plain text' },
    { text: 'caption https://outside.example/page', attachmentCount: 2, imageCount: 1 },
    { text: 'caption https://outside.example/page', attachmentCount: 1 },
    { text: 'video caption', attachmentCount: 1, mediaCount: 1 },
    { text: 'https://cdn.discordapp.com/attachments/photo.PNG?width=100' },
    { text: 'https://tenor.com/view/a-gif' },
    { text: 'https://discord.com/channels/guild/channel/message' },
    { text: 'https://notdiscord.com/page' },
    { text: 'https://discord.com.evil.example/page' },
    { text: 'https://example.com/file.png.txt' },
    { text: 'reply', messageType: 19 },
    { text: 'bot-authored normal content', messageType: 0 },
    { text: '', mediaCount: 1 },
    { text: 'system notification', messageType: 7 },
    { text: '  \n\t' },
    { text: null },
    {},
  ];
  const [record] = await collect(input.map((fields, i) => ({ ...message('member', String(i)), ...fields })));
  assert.deepEqual(record.messages.messageKinds, { text: 4, linkOrFile: 4, media: 5 });
  assert.equal(record.messages.total, 17);
  assert.equal(record.messages.externalLinkMessages, 6);
  assert.equal(record.messages.photoUploadMessages, 1);
  assert.equal(record.messages.fileUploadMessages, 3);
  assert.equal(record.messages.messagesWithAttachments, 3);
});

test('unclassified events do not create plain-text counts and empty distributions retain exact zeros', async () => {
  const [record] = await collect([
    message('member', 'embed-only'),
    { ...message('member', 'system'), text: 'joined the server', messageType: 7 },
    { ...message('member', 'whitespace'), text: '   ' },
  ]);
  assert.deepEqual(record.messages.messageKinds, { text: 0, linkOrFile: 0, media: 0 });
  assert.equal(record.messages.total, 3);
});

test('unidentified archive rows neither produce member recaps nor affect other members’ shares and ranks', async () => {
  const invalidIds = [undefined, null, '', ' \t', 17];
  // Historical archive reads can violate the current required string schema.
  const messages = invalidIds.map((id, i) => message(id as string, String(i)));
  const voices = invalidIds.map(id => voice(id as string, 5000));
  assert.deepEqual(await collect(messages, voices), []);
  const records = await collect([...messages, message('author', 'valid')], [...voices, voice('voice-only', 1000)]);
  assert.deepEqual(records.map(r => r.memberId), ['author', 'voice-only']);
  assert.equal(records[0].messageShare, 1);
  assert.deepEqual(records[0].messageRank, { rank: 1, population: 1 });
  assert.deepEqual(records[1].broadcastDurationRank, { rank: 1, population: 1 });
});

test('emits no member records for an empty guild', async () => {
  assert.deepEqual(await collect(), []);
});

test('latest nonblank guild/member/channel snapshots apply across members and voice', async () => {
  const first = { ...message('a', '1'), senderName: '첫 이름', channelName: '옛 채널', guildName: '서버' };
  const last = { ...message('b', '2', '2025-02-01T00:00:00Z'), senderName: '나중 작성자', channelName: '새 채널', guildName: ' ' };
  const broadcast = { ...voice('a', 100), memberName: '방송 닉네임', start: Date.parse('2025-03-01'), end: Date.parse('2025-03-02') };
  const [a] = await collect([first, last], [broadcast]);
  assert.equal(a.guildName, '서버');
  assert.equal(a.memberName, '방송 닉네임');
  assert.equal(a.favoriteChannel?.channelName, '새 채널');
  assert.equal(a.messages.topChannels[0].channelName, '새 채널');
});

test('a tied later streak does not replace the first inclusive KST range', async () => {
  const dates = ['2024-02-27T15:00Z', '2024-02-28T15:00Z', '2024-03-02T15:00Z', '2024-03-03T15:00Z'];
  const [member] = await collect(dates.map((at, i) => message('a', String(i), at)));
  assert.equal(member.messages.longestStreakDays, 2);
  assert.equal(member.messages.longestStreakStartDate, '2024-02-28');
  assert.equal(member.messages.longestStreakEndDate, '2024-02-29');
});

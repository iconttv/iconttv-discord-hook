import mongoose from 'mongoose';
import type { MemberRecap } from './model';

interface RecapRank {
  rank: number;
  population: number;
}

export interface RecapCardData {
  year: number;
  guildName: string;
  memberName: string;
  messageCount: number;
  activeDays: number;
  streakDays: number;
  streakStart: string | null;
  streakEnd: string | null;
  messageRank: RecapRank | null;
  broadcastMs: number;
  broadcastRank: RecapRank | null;
  monthlyCounts: number[];
  favoriteChannel: string | null;
  topics: string[];
  words: string[];
  description: string | null;
}

type StoredRecap = Partial<MemberRecap>;

// Historical records may omit any field; retain stored nulls and zeros without
// applying the display card's fallbacks to the private source details.
type StoredJson<T> = T extends Date ? string :
  T extends readonly (infer Item)[] ? StoredJson<Item>[] :
  T extends object ? { [Key in keyof T]?: StoredJson<T[Key]> } : T;
export type MemberRecapDetails = StoredJson<MemberRecap>;

export interface PrivateMemberRecap {
  card: RecapCardData;
  details: MemberRecapDetails;
}

type DetailShape = 'string' | 'number' | 'date' |
  { readonly [key: string]: DetailShape } | readonly [DetailShape];
const rankShape = { rank: 'number', population: 'number' } as const;
const voiceShape = { sessions: 'number', durationMs: 'number', longestMs: 'number' } as const;
// Keep this allowlist aligned with MemberRecap and its embedded schemas. It is
// also used for Mongo projection, but the output is sanitized independently.
const detailShape = {
  yyyy: 'number', guildId: 'string', memberId: 'string',
  guildName: 'string', memberName: 'string', generatedAt: 'date',
  distinctiveWords: [{ word: 'string', memberCount: 'number', otherCount: 'number',
    memberMessages: 'number', otherMessages: 'number', score: 'number' }],
  analysis: {
    type: 'string', comment: 'string', model: 'string',
    persona: { description: 'string' },
    topics: [{ label: 'string', count: 'number', share: 'number', model: 'string',
      dimension: 'number', channelId: 'string', messageId: 'string' }],
  },
  messages: {
    total: 'number', activeDays: 'number', longestStreakDays: 'number',
    longestStreakStartDate: 'string', longestStreakEndDate: 'string',
    monthlyCounts: ['number'], weekdayHourCounts: ['number'],
    peakDay: { date: 'string', count: 'number' },
    peak60Minutes: { startAt: 'date', count: 'number' },
    attachments: 'number', messagesWithAttachments: 'number', externalLinkMessages: 'number',
    fileUploadMessages: 'number', photoUploadMessages: 'number', reactionsReceived: 'number',
    messageKinds: { text: 'number', linkOrFile: 'number', media: 'number' },
    topReactedMessage: { channelId: 'string', channelName: 'string', messageId: 'string', count: 'number' },
    topChannels: [{ channelId: 'string', channelName: 'string', count: 'number' }],
    topEmoji: [{ emoji: 'string', count: 'number' }],
  },
  voice: { streaming: voiceShape, selfVideo: voiceShape },
  messageRank: rankShape, streamingDurationRank: rankShape,
  broadcastDurationMs: 'number', broadcastDurationRank: rankShape, messageShare: 'number',
  favoriteChannel: { channelId: 'string', channelName: 'string', count: 'number', share: 'number' },
  nightMessages: 'number', nightMessageShare: 'number',
  titles: [{ id: 'string', label: 'string',
    evidence: [{ metric: 'string', value: 'number', threshold: 'number' }] }],
} as const satisfies DetailShape;

function projectDetails(value: unknown, shape: DetailShape): unknown {
  if (value === null || value === undefined) return value;
  if (shape === 'date') {
    const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
    return date && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
  }
  if (typeof shape === 'string') {
    return typeof value === shape && (typeof value !== 'number' || Number.isFinite(value)) ? value : undefined;
  }
  if (Array.isArray(shape)) {
    return Array.isArray(value) ? value.map(item => projectDetails(item, shape[0])) : undefined;
  }
  if (typeof value !== 'object' || Array.isArray(value) || Buffer.isBuffer(value)) return undefined;
  const result: Record<string, unknown> = {};
  for (const [key, childShape] of Object.entries(shape)) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const child = projectDetails((value as Record<string, unknown>)[key], childShape);
    if (child !== undefined) result[key] = child;
  }
  return result;
}

function detailProjection(shape: DetailShape, prefix = '', result: Record<string, 0 | 1> = { _id: 0 }): Record<string, 0 | 1> {
  if (typeof shape === 'string') result[prefix] = 1;
  else if (Array.isArray(shape)) detailProjection(shape[0], prefix, result);
  else for (const [key, child] of Object.entries(shape)) {
    detailProjection(child, prefix ? `${prefix}.${key}` : key, result);
  }
  return result;
}
const privateProjection = detailProjection(detailShape);

// Only display fields are read: no source message IDs, prompts, or topic evidence.
const projection = {
  _id: 0,
  yyyy: 1,
  guildName: 1,
  memberName: 1,
  'messages.total': 1,
  'messages.activeDays': 1,
  'messages.longestStreakDays': 1,
  'messages.longestStreakStartDate': 1,
  'messages.longestStreakEndDate': 1,
  'messages.monthlyCounts': 1,
  'messages.topChannels.channelName': 1,
  messageRank: 1,
  broadcastDurationMs: 1,
  broadcastDurationRank: 1,
  'voice.streaming.durationMs': 1,
  'voice.selfVideo.durationMs': 1,
  'favoriteChannel.channelName': 1,
  'analysis.topics.label': 1,
  'analysis.persona.description': 1,
  'analysis.comment': 1,
  'distinctiveWords.word': 1,
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function rank(value: RecapRank | null | undefined): RecapRank | null {
  if (!value || !Number.isInteger(value.rank) || value.rank <= 0 ||
    !Number.isInteger(value.population) || value.population < value.rank) return null;
  return { rank: value.rank, population: value.population };
}

export async function findMemberRecapYear(guildId: string, memberId: string, year?: number): Promise<number | null> {
  const filter = year === undefined ? { guildId, memberId } : { guildId, memberId, yyyy: year };
  const row = await mongoose.connection.collection<StoredRecap>('discordRecapMember')
    .findOne(filter, { projection: { _id: 0, yyyy: 1 }, sort: { yyyy: -1 } });
  return row?.yyyy ?? null;
}

export async function readMemberRecap(
  guildId: string,
  memberId: string,
  year?: number
): Promise<RecapCardData | null> {
  const filter = year === undefined ? { guildId, memberId } : { guildId, memberId, yyyy: year };
  const record = await mongoose.connection.collection<StoredRecap>('discordRecapMember')
    .findOne(filter, { projection, sort: { yyyy: -1 } });
  return record ? recapCard(record) : null;
}

export async function readPrivateMemberRecap(
  guildId: string,
  memberId: string,
  year?: number
): Promise<PrivateMemberRecap | null> {
  const filter = year === undefined ? { guildId, memberId } : { guildId, memberId, yyyy: year };
  const record = await mongoose.connection.collection<StoredRecap>('discordRecapMember')
    .findOne(filter, { projection: privateProjection, sort: { yyyy: -1 } });
  if (!record) return null;
  const details = projectDetails(record, detailShape) as MemberRecapDetails;
  const kinds = details.messages?.messageKinds;
  if (kinds !== undefined) {
    const counts = kinds && [kinds.text, kinds.linkOrFile, kinds.media];
    const total = details.messages?.total;
    if (!counts || !counts.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) ||
      (typeof total === 'number' && counts.reduce<number>((sum, n) => sum + (n ?? 0), 0) > total)) {
      delete details.messages!.messageKinds;
    }
  }
  // Independent historical upload/link counters cannot establish overlap or
  // distinguish unclassified events. Regenerate instead of scanning raw archives
  // on each private view or inventing a plain-text remainder.
  return { card: recapCard(record), details };
}

function recapCard(record: StoredRecap): RecapCardData {
  const messages = record.messages;
  const analysis = record.analysis;
  const favorite = record.favoriteChannel ?? messages?.topChannels?.[0];
  return {
    year: record.yyyy!,
    guildName: text(record.guildName) ?? '우리 서버',
    memberName: text(record.memberName) ?? '나',
    messageCount: count(messages?.total),
    activeDays: count(messages?.activeDays),
    streakDays: count(messages?.longestStreakDays),
    streakStart: text(messages?.longestStreakStartDate),
    streakEnd: text(messages?.longestStreakEndDate),
    messageRank: rank(record.messageRank),
    broadcastMs: record.broadcastDurationMs == null
      ? count(record.voice?.streaming?.durationMs) + count(record.voice?.selfVideo?.durationMs)
      : count(record.broadcastDurationMs),
    broadcastRank: rank(record.broadcastDurationRank),
    monthlyCounts: Array.from({ length: 12 }, (_, month) => count(messages?.monthlyCounts?.[month])),
    favoriteChannel: favorite ? text(favorite.channelName) ?? '이름 없는 채널' : null,
    topics: (analysis?.topics ?? []).flatMap(topic => {
      const label = text(topic.label);
      return label ? [label] : [];
    }),
    words: (record.distinctiveWords ?? []).flatMap(word => {
      const label = text(word.word);
      return label ? [label] : [];
    }),
    description: text(analysis?.persona?.description) ?? text(analysis?.comment),
  };
}

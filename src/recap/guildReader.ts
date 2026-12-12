import mongoose from 'mongoose';
import type { guildActivityTypes } from './model';
import { cleanRecapLabel } from './label';

type Row = Record<string, unknown>;
type ChannelCount = { channelName: string | null; count: number; url: string | null };
type DayPeak = { date: string; count: number };
type TimePeak = { startAt: string; count: number };
type VoiceTotals = { sessions: number; durationMs: number; longestMs: number };
export interface GuildRecapEmoji { emoji: string; label: string; count: number; imageUrl: string | null }
export interface GuildRecapView {
  yyyy: number;
  guildName: string;
  analysis: {
    type: keyof typeof guildActivityTypes;
    typeLabel: string;
    comment: string | null;
    topics: { label: string; count: number; share: number; url: string | null }[];
  } | null;
  messages: {
    total: number; activeDays: number; longestStreakDays: number;
    longestStreakStartDate: string | null; longestStreakEndDate: string | null;
    monthlyCounts: number[]; weekdayHourCounts: number[];
    peakDay: DayPeak | null; peak60Minutes: TimePeak | null;
    attachments: number; messagesWithAttachments: number;
    externalLinkMessages: number; fileUploadMessages: number; photoUploadMessages: number;
    messageKinds: { text: number; linkOrFile: number; media: number } | null;
    reactionsReceived: number;
    topReactedMessage: ChannelCount | null;
    topChannels: ChannelCount[];
    topEmoji: GuildRecapEmoji[];
  };
  voice: { streaming: VoiceTotals; selfVideo: VoiceTotals };
  activeAuthors: number;
  monthlyActiveAuthors: number[];
  peakAuthorsDay: DayPeak | null;
  topChannelsByMessages: ChannelCount[];
  topChannelsByAuthors: ChannelCount[];
  broadcasters: { streaming: number; selfVideo: number };
  topStreamingChannel: { channelName: string | null; durationMs: number; url: string | null } | null;
  peakConcurrentStreaming: TimePeak | null;
}

// These are the existing guild taxonomy labels, not generated persona titles.
const guildLabels = {
  sparse: '뚜렷한 패턴을 말하기엔 기록이 부족한 한 해',
  live_chronicle: '화면과 카메라로 이어진 한 해의 기록',
  conversation_chronicle: '대화로 채운 한 해의 기록',
  daily_chronicle: '꾸준히 쌓인 대화의 달력',
  gathering_day: '유독 많은 작성자가 모였던 날',
  late_night_lounge: '밤에 모이는 사랑방',
  resource_library: '링크와 자료가 모이는 서가',
  photo_album: '올해의 사진첩',
  varied_year: '한 가지 색으로 묶기 어려운 한 해',
} satisfies Record<keyof typeof guildActivityTypes, string>;

const row = (value: unknown): Row => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
const label = (value: unknown): string | null => typeof value === 'string' ? cleanRecapLabel(value) || null : null;
const snowflake = (value: unknown): value is string => typeof value === 'string' && /^\d{16,22}$/.test(value);
function numbers(value: unknown, length: number): number[] {
  const values = list(value);
  return Array.from({ length }, (_, index) => count(values[index]));
}
function date(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}
function instant(value: unknown): string | null {
  if (!(value instanceof Date) && typeof value !== 'string') return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}
function dayPeak(value: unknown): DayPeak | null {
  const source = row(value), day = date(source.date), amount = count(source.count);
  return day && amount > 0 ? { date: day, count: amount } : null;
}
function timePeak(value: unknown): TimePeak | null {
  const source = row(value), startAt = instant(source.startAt), amount = count(source.count);
  return startAt && amount > 0 ? { startAt, count: amount } : null;
}
function discordLink(guildId: string, channelId: unknown, messageId?: unknown): string | null {
  if (!snowflake(guildId) || !snowflake(channelId) || (messageId !== undefined && !snowflake(messageId))) return null;
  return `https://discord.com/channels/${guildId}/${channelId}${messageId === undefined ? '' : `/${messageId}`}`;
}

/** Accept archived Discord identifiers, never arbitrary image/resource URLs. */
export function normalizeGuildRecapEmoji(value: unknown, animated = false): Omit<GuildRecapEmoji, 'count'> | null {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const source = value as Row;
    animated = source.animated === true;
    value = source.identifier ?? source.reaction ?? (typeof source.id === 'string' && typeof source.name === 'string' ? `${source.name}:${source.id}` : source.name);
  }
  if (typeof value !== 'string') return null;
  try { value = decodeURIComponent(value); } catch { return null; }
  const text = (value as string).trim();
  const cdn = /^https:\/\/cdn\.discordapp\.com\/emojis\/([1-9]\d{0,19})\.(gif|webp)$/.exec(text);
  if (cdn) return { emoji: '이모지', label: '이모지', imageUrl: `https://cdn.discordapp.com/emojis/${cdn[1]}.${cdn[2]}` };
  const custom = /^(?:<(a?):([A-Za-z0-9_]{1,32}):([1-9]\d{0,19})>|(?:(a):)?([A-Za-z0-9_]{1,32}):([1-9]\d{0,19}))$/.exec(text);
  if (custom) {
    const name = label(custom[2] ?? custom[5]);
    if (!name) return null;
    return { emoji: name, label: name, imageUrl: `https://cdn.discordapp.com/emojis/${custom[3] ?? custom[6]}.${custom[1] || custom[4] || animated ? 'gif' : 'webp'}` };
  }
  // Emoji sequences only: no text, markup, lone joiners or URL-like strings.
  if (!/^(?:(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*(?:[\u{E0020}-\u{E007E}]+\u{E007F})?|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)$/u.test(text)) return null;
  return { emoji: text, label: text, imageUrl: null };
}

// Explicit leaf projection excludes generated images, AI model/evidence fields,
// message content and future archive additions. Output is independently mapped.
const projection: Record<string, 0 | 1> = { _id: 0, yyyy: 1, guildName: 1 };
for (const field of [
  'analysis.type', 'analysis.comment', 'analysis.topics.label', 'analysis.topics.count', 'analysis.topics.share', 'analysis.topics.channelId', 'analysis.topics.messageId',
  ...['total', 'activeDays', 'longestStreakDays', 'longestStreakStartDate', 'longestStreakEndDate', 'monthlyCounts', 'weekdayHourCounts', 'attachments', 'messagesWithAttachments', 'externalLinkMessages', 'fileUploadMessages', 'photoUploadMessages', 'reactionsReceived'].map(key => `messages.${key}`),
  ...['text', 'linkOrFile', 'media'].map(key => `messages.messageKinds.${key}`),
  ...['peakDay.date', 'peakDay.count', 'peak60Minutes.startAt', 'peak60Minutes.count', 'topReactedMessage.channelId', 'topReactedMessage.channelName', 'topReactedMessage.messageId', 'topReactedMessage.count', 'topChannels.channelId', 'topChannels.channelName', 'topChannels.count', 'topEmoji.emoji', 'topEmoji.count', 'topEmoji.animated'].map(key => `messages.${key}`),
  ...['streaming', 'selfVideo'].flatMap(kind => ['sessions', 'durationMs', 'longestMs'].map(key => `voice.${kind}.${key}`)),
  'activeAuthors', 'monthlyActiveAuthors', 'peakAuthorsDay.date', 'peakAuthorsDay.count',
  ...['topChannelsByMessages', 'topChannelsByAuthors'].flatMap(key => ['channelId', 'channelName', 'count'].map(field => `${key}.${field}`)),
  'broadcasters.streaming', 'broadcasters.selfVideo', 'topStreamingChannel.channelId', 'topStreamingChannel.channelName', 'topStreamingChannel.durationMs', 'peakConcurrentStreaming.startAt', 'peakConcurrentStreaming.count',
]) projection[field] = 1;

export async function findGuildRecapYear(guildId: string, year?: number): Promise<number | null> {
  const filter = year === undefined ? { guildId } : { guildId, yyyy: year };
  const record = await mongoose.connection.collection('discordRecapGuild').findOne(filter, { projection: { _id: 0, yyyy: 1 }, sort: { yyyy: -1 } });
  return record && Number.isInteger(record.yyyy) ? record.yyyy as number : null;
}

export async function readGuildRecap(guildId: string, year?: number): Promise<GuildRecapView | null> {
  const filter = year === undefined ? { guildId } : { guildId, yyyy: year };
  const record = await mongoose.connection.collection('discordRecapGuild').findOne(filter, { projection, sort: { yyyy: -1 } });
  if (!record || !Number.isInteger(record.yyyy)) return null;
  const messages = row(record.messages), voice = row(record.voice), analysis = row(record.analysis);
  const channels = (value: unknown): ChannelCount[] => list(value).flatMap(value => {
    const item = row(value), amount = count(item.count);
    return amount > 0 ? [{ channelName: label(item.channelName), count: amount, url: discordLink(guildId, item.channelId) }] : [];
  });
  const voiceTotals = (value: unknown): VoiceTotals => {
    const item = row(value);
    return { sessions: count(item.sessions), durationMs: count(item.durationMs), longestMs: count(item.longestMs) };
  };
  const type = typeof analysis.type === 'string' && Object.prototype.hasOwnProperty.call(guildLabels, analysis.type) ? analysis.type as keyof typeof guildLabels : null;
  const reacted = row(messages.topReactedMessage), streaming = row(record.topStreamingChannel), broadcasters = row(record.broadcasters);
  const kinds = row(messages.messageKinds);
  const validKinds = ['text', 'linkOrFile', 'media'].every(key => typeof kinds[key] === 'number' && Number.isSafeInteger(kinds[key]) && (kinds[key] as number) >= 0)
    && (kinds.text as number) + (kinds.linkOrFile as number) + (kinds.media as number) <= count(messages.total);
  return {
    yyyy: record.yyyy as number,
    guildName: label(record.guildName) ?? '',
    analysis: type ? { type, typeLabel: guildLabels[type], comment: label(analysis.comment), topics: list(analysis.topics).flatMap(value => {
      const topic = row(value), name = label(topic.label), amount = count(topic.count);
      return name && amount > 0 ? [{ label: name, count: amount, share: Math.min(100, count(topic.share)), url: discordLink(guildId, topic.channelId, topic.messageId ?? null) }] : [];
    }) } : null,
    messages: {
      total: count(messages.total), activeDays: count(messages.activeDays), longestStreakDays: count(messages.longestStreakDays),
      longestStreakStartDate: date(messages.longestStreakStartDate), longestStreakEndDate: date(messages.longestStreakEndDate),
      monthlyCounts: numbers(messages.monthlyCounts, 12), weekdayHourCounts: numbers(messages.weekdayHourCounts, 168),
      peakDay: dayPeak(messages.peakDay), peak60Minutes: timePeak(messages.peak60Minutes),
      attachments: count(messages.attachments), messagesWithAttachments: count(messages.messagesWithAttachments),
      externalLinkMessages: count(messages.externalLinkMessages), fileUploadMessages: count(messages.fileUploadMessages), photoUploadMessages: count(messages.photoUploadMessages),
      messageKinds: validKinds ? { text: kinds.text as number, linkOrFile: kinds.linkOrFile as number, media: kinds.media as number } : null,
      reactionsReceived: count(messages.reactionsReceived),
      topReactedMessage: count(reacted.count) > 0 ? { channelName: label(reacted.channelName), count: count(reacted.count), url: discordLink(guildId, reacted.channelId, reacted.messageId ?? null) } : null,
      topChannels: channels(messages.topChannels),
      topEmoji: list(messages.topEmoji).flatMap(value => {
        const item = row(value), emoji = normalizeGuildRecapEmoji(item.emoji, item.animated === true), amount = count(item.count);
        return emoji && amount > 0 ? [{ ...emoji, count: amount }] : [];
      }),
    },
    voice: { streaming: voiceTotals(voice.streaming), selfVideo: voiceTotals(voice.selfVideo) },
    activeAuthors: count(record.activeAuthors), monthlyActiveAuthors: numbers(record.monthlyActiveAuthors, 12),
    peakAuthorsDay: dayPeak(record.peakAuthorsDay),
    topChannelsByMessages: channels(record.topChannelsByMessages), topChannelsByAuthors: channels(record.topChannelsByAuthors),
    broadcasters: { streaming: count(broadcasters.streaming), selfVideo: count(broadcasters.selfVideo) },
    topStreamingChannel: count(streaming.durationMs) > 0 ? { channelName: label(streaming.channelName), durationMs: count(streaming.durationMs), url: discordLink(guildId, streaming.channelId) } : null,
    peakConcurrentStreaming: timePeak(record.peakConcurrentStreaming),
  };
}

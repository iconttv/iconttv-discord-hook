import { Schema } from 'mongoose';
import type { VoiceStreamType } from '../../database/model/VoiceStateModel';
import type { RecapNames } from './names';
import type { MessageSummary, VoiceSummary } from '../../recap/model';

export interface MessageRow {
  guildId: string;
  senderId: string;
  channelId: string;
  messageId: string;
  createdAt: Date;
  guildName?: string | null;
  channelName?: string | null;
  senderName?: string | null;
  text?: string | null;
  embeddingModel?: string | null;
  topicText?: string | null;
  embedding?: number[] | null;
  attachmentCount: number;
  imageCount?: number;
  mediaCount?: number;
  messageType?: number;
  reactions: { emoji: string; count: number }[];
}

export interface VoiceRow {
  guildId: string;
  channelId: string;
  memberId: string;
  guildName?: string | null;
  channelName?: string | null;
  memberName?: string | null;
  streamType: VoiceStreamType;
  start: number;
  end: number;
  startedThisYear: boolean;
}

const HOUR = 3600000;
const DAY = 24 * HOUR;
const KST = 9 * HOUR;
const localDay = (time: number) => Math.floor((time + KST) / DAY);
const formatDay = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
export const dayKey = (date: Date) => formatDay(localDay(date.getTime()));

export function kstYearRange(yyyy: number) {
  return {
    start: new Date(Date.UTC(yyyy, 0, 1) - KST),
    end: new Date(Date.UTC(yyyy + 1, 0, 1) - KST),
  };
}

const discordHost = /(?:^|\.)(?:discord\.com|discord\.gg|discordapp\.com|discordapp\.net)$/i;
function containsExternalLink(text: string) {
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"`]+/gi)) {
    try {
      const host = new URL(match[0].replace(/[.,!?:;)\]]+$/, '')).hostname.replace(/\.$/, '');
      if (host && !discordHost.test(host)) return true;
    } catch { /* Malformed link in a message. */ }
  }
  return false;
}

const mediaExtension = /\.(?:png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|svg|mp4|webm|mov|m4v|mkv|avi|mp3|m4a|wav|ogg|opus|flac|aac)$/i;
function containsMediaLink(text: string) {
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"`]+/gi)) {
    try {
      const url = new URL(match[0].replace(/[.,!?:;)\]]+$/, ''));
      if (mediaExtension.test(url.pathname) || /(?:^|\.)(?:tenor\.com|giphy\.com)$/i.test(url.hostname)) return true;
    } catch { /* Malformed link in a message. */ }
  }
  return false;
}

const increment = (counts: Map<string, number>, key: string, n: number) =>
  counts.set(key, (counts.get(key) ?? 0) + n);

function topCounts(counts: Map<string, number>, limit: number) {
  return [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0)).slice(0, limit);
}

// Input order is chronological. Only the rolling hour, not the year's messages, is retained.
export class MessageStats {
  private total = 0;
  private activeDays = 0;
  private longestStreakDays = 0;
  private longestStreakEnd = 0;
  private streak = 0;
  private lastDay = -Infinity;
  private dayCount = 0;
  private peakDay: { date: string; count: number } | null = null;
  private peak60Minutes: { startAt: Date; count: number } | null = null;
  private window: number[] = [];
  private head = 0;
  private channels = new Map<string, number>();
  private emoji = new Map<string, number>();
  private monthlyCounts: number[] = Array(12).fill(0);
  private weekdayHourCounts: number[] = Array(168).fill(0);
  private attachments = 0;
  private messagesWithAttachments = 0;
  private reactionsReceived = 0;
  private topReactedMessage: { channelId: string; messageId: string; count: number } | null = null;

  private externalLinkMessages = 0;
  private fileUploadMessages = 0;
  private photoUploadMessages = 0;
  private messageKinds = { text: 0, linkOrFile: 0, media: 0 };

  add(row: MessageRow) {
    this.total++;
    const time = row.createdAt.getTime();
    const day = localDay(time);
    const local = new Date(time + KST);
    this.monthlyCounts[local.getUTCMonth()]++;
    this.weekdayHourCounts[local.getUTCDay() * 24 + local.getUTCHours()]++;
    const hasExternalLink = !!row.text && containsExternalLink(row.text);
    if (hasExternalLink) this.externalLinkMessages++;
    const images = row.imageCount ?? 0;
    if (images > 0) this.photoUploadMessages++;
    if (row.attachmentCount > images) this.fileUploadMessages++;
    // Only actual message content can establish plain text. Empty component,
    // sticker, embed and system events must not become text by subtraction.
    if ((row.mediaCount ?? 0) > 0 || images > 0 || (row.text && containsMediaLink(row.text))) {
      this.messageKinds.media++;
    } else if (hasExternalLink || row.attachmentCount > 0) {
      this.messageKinds.linkOrFile++;
    } else if (row.text?.trim() && (row.messageType === undefined || row.messageType === 0 ||
      row.messageType === 19 || row.messageType === 20 || row.messageType === 23)) {
      this.messageKinds.text++;
    }
    if (this.lastDay !== day) {
      this.activeDays++;
      this.dayCount = 0;
      this.streak = day === this.lastDay + 1 ? this.streak + 1 : 1;
      if (this.streak > this.longestStreakDays) {
        this.longestStreakDays = this.streak;
        this.longestStreakEnd = day;
      }
      this.lastDay = day;
    }
    if (++this.dayCount > (this.peakDay?.count ?? 0)) {
      this.peakDay = { date: formatDay(day), count: this.dayCount };
    }
    while (this.head < this.window.length && this.window[this.head] <= time - HOUR) this.head++;
    if (this.head > 0 && this.head * 2 >= this.window.length) {
      this.window = this.window.slice(this.head);
      this.head = 0;
    }
    this.window.push(time);
    const count = this.window.length - this.head;
    if (count > (this.peak60Minutes?.count ?? 0)) {
      this.peak60Minutes = { startAt: new Date(this.window[this.head]), count };
    }
    increment(this.channels, row.channelId, 1);
    this.attachments += row.attachmentCount;
    if (row.attachmentCount) this.messagesWithAttachments++;
    let received = 0;
    for (const { emoji, count } of row.reactions) {
      if (count > 0) {
        received += count;
        increment(this.emoji, emoji, count);
      }
    }
    this.reactionsReceived += received;
    if (received > (this.topReactedMessage?.count ?? 0)) {
      this.topReactedMessage = { channelId: row.channelId, messageId: row.messageId, count: received };
    }
  }

  finish(names: RecapNames, channelLimit = 3): MessageSummary {
    return {
      total: this.total, activeDays: this.activeDays, longestStreakDays: this.longestStreakDays,
      longestStreakStartDate: this.longestStreakDays ? formatDay(this.longestStreakEnd - this.longestStreakDays + 1) : null,
      longestStreakEndDate: this.longestStreakDays ? formatDay(this.longestStreakEnd) : null,
      monthlyCounts: this.monthlyCounts, weekdayHourCounts: this.weekdayHourCounts,
      peakDay: this.peakDay, peak60Minutes: this.peak60Minutes,
      attachments: this.attachments, messagesWithAttachments: this.messagesWithAttachments,
      externalLinkMessages: this.externalLinkMessages,
      fileUploadMessages: this.fileUploadMessages,
      photoUploadMessages: this.photoUploadMessages,
      messageKinds: { ...this.messageKinds },
      reactionsReceived: this.reactionsReceived,
      topReactedMessage: this.topReactedMessage && { ...this.topReactedMessage, channelName: names.channel(this.topReactedMessage.channelId) },
      topChannels: topCounts(this.channels, channelLimit).map(([channelId, count]) => ({ channelId, channelName: names.channel(channelId), count })),
      topEmoji: topCounts(this.emoji, 3).map(([emoji, count]) => ({ emoji, count })),
    };
  }
}

const totals = () => ({ sessions: 0, durationMs: 0, longestMs: 0 });
export class VoiceStats {
  private stats = { streaming: totals(), selfVideo: totals() };
  add(row: VoiceRow) {
    const stats = this.stats[row.streamType];
    const duration = row.end - row.start;
    if (row.startedThisYear) stats.sessions++;
    stats.durationMs += duration;
    stats.longestMs = Math.max(stats.longestMs, duration);
  }
  finish(): VoiceSummary { return this.stats; }
}

const embedded = { _id: false } as const;
export const messageStatsSchema = new Schema({
  total: Number, activeDays: Number, longestStreakDays: Number,
  longestStreakStartDate: String, longestStreakEndDate: String,
  monthlyCounts: [Number], weekdayHourCounts: [Number],
  peakDay: new Schema({ date: String, count: Number }, embedded),
  peak60Minutes: new Schema({ startAt: Date, count: Number }, embedded),
  attachments: Number, messagesWithAttachments: Number, reactionsReceived: Number,
  externalLinkMessages: Number, fileUploadMessages: Number, photoUploadMessages: Number,
  messageKinds: new Schema({ text: Number, linkOrFile: Number, media: Number }, embedded),
  topReactedMessage: new Schema({ channelId: String, channelName: String, messageId: String, count: Number }, embedded),
  topChannels: [new Schema({ channelId: String, channelName: String, count: Number }, embedded)],
  topEmoji: [new Schema({ emoji: String, count: Number }, embedded)],
}, embedded);
const voiceTotalsSchema = new Schema({ sessions: Number, durationMs: Number, longestMs: Number }, embedded);
export const voiceStatsSchema = new Schema({ streaming: voiceTotalsSchema, selfVideo: voiceTotalsSchema }, embedded);

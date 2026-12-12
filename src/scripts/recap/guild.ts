import mongoose from 'mongoose';
import { generateGuildAnalysis, recapAnalysisSchema } from './ai';
import { RecapTopics } from './topics';
import { loadTopicContext } from './context';
import { RecapNames } from './names';
import { activityMetrics, nightMessageCount } from './evidence';
import {
  dayKey,
  MessageStats,
  messageStatsSchema,
  VoiceStats,
  voiceStatsSchema,
} from './stats';
import { runRecap, type PerGuildInput } from './runner';
import type { GuildRecap, RecapAnalysis } from '../../recap/model';

const countByChannelSchema = new mongoose.Schema(
  { channelId: { type: String, required: true }, channelName: String, count: Number },
  { _id: false }
);
const guildRecapSchema = new mongoose.Schema<GuildRecap>({
  yyyy: { type: Number, required: true },
  guildId: { type: String, required: true },
  guildName: String,
  analysis: { type: recapAnalysisSchema, default: null },
  generatedAt: { type: Date, required: true },
  messages: { type: messageStatsSchema, required: true },
  voice: { type: voiceStatsSchema, required: true },
  activeAuthors: Number,
  monthlyActiveAuthors: [Number],
  peakAuthorsDay: {
    type: new mongoose.Schema(
      { date: String, count: Number },
      { _id: false }
    ),
    default: null,
  },
  topChannelsByMessages: [countByChannelSchema],
  topChannelsByAuthors: [countByChannelSchema],
  broadcasters: {
    streaming: Number,
    selfVideo: Number,
  },
  topStreamingChannel: {
    type: new mongoose.Schema(
      { channelId: String, channelName: String, durationMs: Number },
      { _id: false }
    ),
    default: null,
  },
  peakConcurrentStreaming: {
    type: new mongoose.Schema(
      { startAt: Date, count: Number },
      { _id: false }
    ),
    default: null,
  },
});
guildRecapSchema.index({ yyyy: 1, guildId: 1 }, { unique: true });

const GuildRecapModel = mongoose.model<GuildRecap>(
  'RecapGuild',
  guildRecapSchema,
  'discordRecapGuild'
);
export default GuildRecapModel;

// One heap entry per currently streaming member unions overlapping sessions
// without retaining completed sessions or duplicate entries for long overlaps.
class StreamingMembers {
  private readonly heap: { memberId: string; end: number }[] = [];
  private readonly positions = new Map<string, number>();

  private swap(a: number, b: number): void {
    const entry = this.heap[a];
    this.heap[a] = this.heap[b];
    this.heap[b] = entry;
    this.positions.set(this.heap[a].memberId, a);
    this.positions.set(this.heap[b].memberId, b);
  }

  private sink(index: number): void {
    while (index * 2 + 1 < this.heap.length) {
      let child = index * 2 + 1;
      if (
        child + 1 < this.heap.length &&
        this.heap[child + 1].end < this.heap[child].end
      ) {
        child++;
      }
      if (this.heap[index].end <= this.heap[child].end) break;
      this.swap(index, child);
      index = child;
    }
  }

  add(memberId: string, start: number, end: number): number {
    // End-exclusive intervals: all endings at this start precede additions.
    while (this.heap.length && this.heap[0].end <= start) {
      this.positions.delete(this.heap[0].memberId);
      const last = this.heap.pop()!;
      if (this.heap.length) {
        this.heap[0] = last;
        this.positions.set(last.memberId, 0);
        this.sink(0);
      }
    }
    const existing = this.positions.get(memberId);
    if (existing !== undefined) {
      if (end > this.heap[existing].end) {
        this.heap[existing].end = end;
        this.sink(existing);
      }
    } else {
      let index = this.heap.length;
      this.heap.push({ memberId, end });
      this.positions.set(memberId, index);
      while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (this.heap[parent].end <= this.heap[index].end) break;
        this.swap(parent, index);
        index = parent;
      }
    }
    return this.heap.length;
  }
}

export async function* buildGuildRecap(
  input: PerGuildInput
): AsyncGenerator<GuildRecap> {
  const messages = new MessageStats();
  const voice = new VoiceStats();
  const names = new RecapNames();
  const topics = input.mode === 'ai' ? new RecapTopics() : null;
  const authors = new Set<string>();
  const monthlyAuthors = new Set<string>();
  const dailyAuthors = new Set<string>();
  const channelAuthors = new Map<string, Set<string>>();
  const monthlyActiveAuthors = Array<number>(12).fill(0);
  let month = '';
  let date = '';
  let peakAuthorsDay: GuildRecap['peakAuthorsDay'] = null;

  for await (const row of input.messages) {
    names.add(row);
    if (topics && row.embeddingModel && row.embedding) {
      topics.add(row.embeddingModel, row.embedding, row.topicText ?? '', row);
    }
    messages.add(row);
    authors.add(row.senderId);
    const nextDate = dayKey(row.createdAt);
    const nextMonth = nextDate.slice(0, 7);
    if (month !== nextMonth) {
      monthlyAuthors.clear();
      month = nextMonth;
    }
    monthlyAuthors.add(row.senderId);
    monthlyActiveAuthors[Number(nextDate.slice(5, 7)) - 1] =
      monthlyAuthors.size;
    if (date !== nextDate) {
      dailyAuthors.clear();
      date = nextDate;
    }
    dailyAuthors.add(row.senderId);
    if (!peakAuthorsDay || dailyAuthors.size > peakAuthorsDay.count) {
      peakAuthorsDay = { date, count: dailyAuthors.size };
    }
    let inChannel = channelAuthors.get(row.channelId);
    if (!inChannel) {
      inChannel = new Set<string>();
      channelAuthors.set(row.channelId, inChannel);
    }
    inChannel.add(row.senderId);
  }

  const broadcasters = {
    streaming: new Set<string>(),
    selfVideo: new Set<string>(),
  };
  const channelDurations = new Map<string, number>();
  const streamingMembers = new StreamingMembers();
  let peakConcurrentStreaming: GuildRecap['peakConcurrentStreaming'] = null;
  for await (const row of input.voices) {
    names.add(row);
    voice.add(row);
    broadcasters[row.streamType].add(row.memberId);
    if (row.streamType !== 'streaming') continue;
    channelDurations.set(
      row.channelId,
      (channelDurations.get(row.channelId) ?? 0) + row.end - row.start
    );
    const count = streamingMembers.add(row.memberId, row.start, row.end);
    if (!peakConcurrentStreaming || count > peakConcurrentStreaming.count) {
      peakConcurrentStreaming = { startAt: new Date(row.start), count };
    }
  }

  let topStreamingChannel: GuildRecap['topStreamingChannel'] = null;
  for (const [channelId, durationMs] of channelDurations) {
    if (
      !topStreamingChannel ||
      durationMs > topStreamingChannel.durationMs ||
      (durationMs === topStreamingChannel.durationMs &&
        channelId < topStreamingChannel.channelId)
    ) {
      topStreamingChannel = { channelId, channelName: names.channel(channelId), durationMs };
    }
  }
  const topChannelsByAuthors = Array.from(
    channelAuthors,
    ([channelId, members]) => ({ channelId, channelName: names.channel(channelId), count: members.size })
  )
    .sort((a, b) => b.count - a.count || (a.channelId < b.channelId ? -1 : 1))
    .slice(0, 7);

  const messageSummary = messages.finish(names, 7);
  const voiceSummary = voice.finish();
  let analysis: RecapAnalysis | null = null;
  if (topics) {
    input.progress?.('길드 주제 표본 작성자의 앞뒤 2분 메시지 조회 중');
    await loadTopicContext(input.guildId, topics);
    input.progress?.('길드 LLM 활동 유형·주제·페르소나 생성 중');
    analysis = await generateGuildAnalysis({
      ...activityMetrics(messageSummary, voiceSummary, nightMessageCount(messageSummary)),
      activeAuthors: authors.size,
      peakDayAuthors: peakAuthorsDay?.count ?? 0,
      peakDayMessages: messageSummary.peakDay?.count ?? 0,
      peakConcurrentStreams: peakConcurrentStreaming?.count ?? 0,
    }, topics.finish(), input.textModel);
  }
  yield {
    yyyy: input.yyyy,
    guildId: input.guildId,
    guildName: names.guild(input.guildId),
    analysis,
    generatedAt: input.generatedAt,
    messages: messageSummary,
    voice: voiceSummary,
    activeAuthors: authors.size,
    monthlyActiveAuthors,
    peakAuthorsDay,
    topChannelsByMessages: messageSummary.topChannels,
    topChannelsByAuthors,
    broadcasters: {
      streaming: broadcasters.streaming.size,
      selfVideo: broadcasters.selfVideo.size,
    },
    topStreamingChannel,
    peakConcurrentStreaming,
  };
}

if (require.main === module) {
  void runRecap('guild', GuildRecapModel, buildGuildRecap);
}

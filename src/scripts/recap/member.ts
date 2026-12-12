import mongoose, { Schema } from 'mongoose';
import { generateMemberAnalysis, recapAnalysisSchema } from './ai';
import { distinctiveWordSchema, GuildVocabulary } from './words';
import { RecapTopics } from './topics';
import { loadTopicContext } from './context';
import { RecapNames } from './names';
import { activityMetrics, nightMessageCount } from './evidence';
import {
  MessageStats,
  messageStatsSchema,
  VoiceStats,
  voiceStatsSchema,
} from './stats';
import { runRecap, type PerGuildInput } from './runner';
import type {
  ActivityRank,
  ActivityTitle,
  MemberRecap,
  MessageSummary,
  VoiceSummary,
} from '../../recap/model';

const rankSchema = new Schema<ActivityRank>(
  {
    rank: { type: Number, required: true },
    population: { type: Number, required: true },
  },
  { _id: false }
);
const titleSchema = new Schema<ActivityTitle>(
  {
    id: {
      type: String,
      enum: ['prolific_writer', 'night_owl', 'channel_regular', 'broadcaster'],
      required: true,
    },
    label: { type: String, required: true },
    evidence: {
      type: [
        new Schema(
          {
            metric: { type: String, required: true },
            value: { type: Number, required: true },
            threshold: { type: Number, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
  },
  { _id: false }
);

export const memberRecapSchema = new Schema<MemberRecap>({
  yyyy: { type: Number, required: true },
  guildId: { type: String, required: true },
  memberId: { type: String, required: true },
  guildName: String,
  memberName: String,
  distinctiveWords: { type: [distinctiveWordSchema], default: [] },
  analysis: { type: recapAnalysisSchema, default: null },
  generatedAt: { type: Date, required: true },
  messages: { type: messageStatsSchema, required: true },
  voice: { type: voiceStatsSchema, required: true },
  messageRank: { type: rankSchema, default: null },
  streamingDurationRank: { type: rankSchema, default: null },
  broadcastDurationMs: { type: Number, required: true },
  broadcastDurationRank: { type: rankSchema, default: null },
  messageShare: { type: Number, default: null },
  favoriteChannel: {
    type: new Schema(
      {
        channelId: { type: String, required: true },
        channelName: String,
        count: { type: Number, required: true },
        share: { type: Number, required: true },
      },
      { _id: false }
    ),
    default: null,
  },
  nightMessages: { type: Number, required: true },
  nightMessageShare: { type: Number, default: null },
  titles: { type: [titleSchema], default: [] },
});
memberRecapSchema.index(
  { yyyy: 1, guildId: 1, memberId: 1 },
  { unique: true }
);

// Latest available recap for a Discord caller, without scanning other members or years.
memberRecapSchema.index({ guildId: 1, memberId: 1, yyyy: -1 });
export const MemberRecapModel = mongoose.model<MemberRecap>(
  'RecapMember',
  memberRecapSchema,
  'discordRecapMember'
);

// Equal positive values share a competition rank (1, 1, 3); zero is unranked.
function competitionRanks(values: number[]): Map<number, ActivityRank> {
  values.sort((a, b) => b - a);
  const ranks = new Map<number, ActivityRank>();
  for (let index = 0; index < values.length; index++) {
    if (!ranks.has(values[index])) {
      ranks.set(values[index], { rank: index + 1, population: values.length });
    }
  }
  return ranks;
}

function activityTitles(record: MemberRecap): ActivityTitle[] {
  const titles: ActivityTitle[] = [];
  // Minimum samples avoid awarding a yearly activity title for a single event.
  if (record.messages.total >= 100 && record.messageRank?.rank === 1) {
    titles.push({
      id: 'prolific_writer',
      label: '대화의 중심',
      evidence: [
        { metric: 'messages.total', value: record.messages.total, threshold: 100 },
        { metric: 'messageRank.rank', value: 1, threshold: 1 },
      ],
    });
  }
  if (record.messages.total >= 20 && record.nightMessageShare! >= 0.5) {
    titles.push({
      id: 'night_owl',
      label: '새벽의 이야기꾼',
      evidence: [
        { metric: 'messages.total', value: record.messages.total, threshold: 20 },
        {
          metric: 'nightMessageShare',
          value: record.nightMessageShare!,
          threshold: 0.5,
        },
      ],
    });
  }
  if (record.messages.total >= 20 && record.favoriteChannel!.share >= 0.75) {
    titles.push({
      id: 'channel_regular',
      label: '채널 단골',
      evidence: [
        { metric: 'messages.total', value: record.messages.total, threshold: 20 },
        {
          metric: 'favoriteChannel.share',
          value: record.favoriteChannel!.share,
          threshold: 0.75,
        },
      ],
    });
  }
  if (
    record.voice.streaming.durationMs >= 60 * 60 * 1000 &&
    record.streamingDurationRank?.rank === 1
  ) {
    titles.push({
      id: 'broadcaster',
      label: '화면 공유의 주인공',
      evidence: [
        {
          metric: 'voice.streaming.durationMs',
          value: record.voice.streaming.durationMs,
          threshold: 60 * 60 * 1000,
        },
        { metric: 'streamingDurationRank.rank', value: 1, threshold: 1 },
      ],
    });
  }
  return titles;
}

export async function* buildMemberRecaps(
  input: PerGuildInput
): AsyncGenerator<MemberRecap> {
  const ai = input.mode === 'ai';
  const names = new RecapNames();
  const vocabulary = new GuildVocabulary();
  const topics = new Map<string, RecapTopics>();
  const members = new Map<
    string,
    { messages: MessageStats; voice: VoiceStats }
  >();
  const getMember = (memberId: string) => {
    let member = members.get(memberId);
    if (!member) {
      member = { messages: new MessageStats(), voice: new VoiceStats() };
      members.set(memberId, member);
    }
    return member;
  };

  let totalMessages = 0;
  for await (const row of input.messages) {
    if (typeof row.senderId !== 'string' || !row.senderId.trim()) continue;
    names.add(row);
    if (row.text) vocabulary.add(row.senderId, row.text);
    if (ai && row.embeddingModel && row.embedding) {
      let clusters = topics.get(row.senderId);
      if (!clusters) topics.set(row.senderId, clusters = new RecapTopics());
      clusters.add(row.embeddingModel, row.embedding, row.topicText ?? '', row);
    }
    getMember(row.senderId).messages.add(row);
    totalMessages++;
  }
  for await (const row of input.voices) {
    if (typeof row.memberId !== 'string' || !row.memberId.trim()) continue;
    names.add(row);
    getMember(row.memberId).voice.add(row);
  }

  const summaries = new Map<
    string,
    { messages: MessageSummary; voice: VoiceSummary; broadcastDurationMs: number }
  >();
  const messageCounts: number[] = [];
  const streamingDurations: number[] = [];
  const broadcastDurations: number[] = [];
  for (const [memberId, member] of members) {
    const messages = member.messages.finish(names);
    const voice = member.voice.finish();
    const broadcastDurationMs = voice.streaming.durationMs + voice.selfVideo.durationMs;
    summaries.set(memberId, { messages, voice, broadcastDurationMs });
    if (broadcastDurationMs > 0) broadcastDurations.push(broadcastDurationMs);
    if (messages.total > 0) messageCounts.push(messages.total);
    if (voice.streaming.durationMs > 0) {
      streamingDurations.push(voice.streaming.durationMs);
    }
  }
  members.clear();
  const messageRanks = competitionRanks(messageCounts);
  const streamingRanks = competitionRanks(streamingDurations);
  const broadcastRanks = competitionRanks(broadcastDurations);

  const population = summaries.size;
  input.progress?.(`멤버 ${population}명의 순위·특징 단어 정리 중`);
  for (const memberId of [...summaries.keys()].sort()) {
    const { messages, voice, broadcastDurationMs } = summaries.get(memberId)!;
    const nightMessages = nightMessageCount(messages);
    const favorite = messages.topChannels[0];
    const record: MemberRecap = {
      yyyy: input.yyyy,
      guildId: input.guildId,
      memberId,
      memberName: names.member(memberId),
      guildName: names.guild(input.guildId),
      distinctiveWords: vocabulary.finish(memberId),
      analysis: null,
      generatedAt: input.generatedAt,
      messages,
      voice,
      messageRank: messageRanks.get(messages.total) ?? null,
      streamingDurationRank:
        streamingRanks.get(voice.streaming.durationMs) ?? null,
      broadcastDurationMs,
      broadcastDurationRank: broadcastRanks.get(broadcastDurationMs) ?? null,
      messageShare: totalMessages ? messages.total / totalMessages : null,
      favoriteChannel: favorite
        ? { ...favorite, share: favorite.count / messages.total }
        : null,
      nightMessages,
      nightMessageShare: messages.total ? nightMessages / messages.total : null,
      titles: [],
    };
    record.titles = activityTitles(record);
    if (ai) {
      const position = `${population - summaries.size + 1}/${population}`;
      const memberTopics = topics.get(memberId);
      if (memberTopics) {
        input.progress?.(`주제 표본 작성자의 앞뒤 2분 메시지 조회 중 (${position})`);
        await loadTopicContext(input.guildId, memberTopics);
      }
      input.progress?.(`멤버 LLM 활동 유형·주제·페르소나 생성 중 (${position})`);
      record.analysis = await generateMemberAnalysis(
        activityMetrics(messages, voice, nightMessages), memberTopics?.finish() ?? [],
        record.distinctiveWords.map(({ word }) => word), input.textModel
      );
      topics.delete(memberId);
    }
    summaries.delete(memberId);
    yield record;
  }
}

if (require.main === module) {
  void runRecap('member', MemberRecapModel, buildMemberRecaps);
}

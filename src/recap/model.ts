import type { VoiceStreamType } from '../database/model/VoiceStateModel';

export const memberActivityTypes = {
  sparse: '활동 기록이 적은 조용한 참여자 (메시지와 방송이 거의 없음)',
  live_presence: '화면과 카메라로 남긴 참여 기록 (화면 공유·카메라를 한 참여 방식으로 해석하되 시간 합산·시청자·동시 참여 추측 금지)',
  conversationalist: '메시지를 통한 대화 중심 참여자',
  regular: '꾸준히 방문하고 대화하는 참여자',
  night_owl: '야간 메시지 비중이 높은 참여자',
  resource_curator: '링크와 자료를 나누는 서가 지기 (외부 링크와 사진 이외 파일 공유 근거)',
  photo_diary: '올해의 사진 일기 (사진 업로드 횟수 근거, 사진 내용 추측 금지)',
  community_connector: '반응을 많이 받는 대화 참여자',
  channel_regular: '특정 채널 중심으로 활동하는 참여자',
  balanced: '여러 방식으로 고르게 참여',
} as const;

export const guildActivityTypes = {
  sparse: '뚜렷한 패턴을 말하기엔 기록이 부족한 한 해',
  live_chronicle: '화면과 카메라로 이어진 한 해의 기록 (한 실시간 참여 방식으로 해석하되 시간 합산·시청자·동시 참여 추측 금지)',
  conversation_chronicle: '대화로 채운 한 해의 기록 (메시지가 주된 활동인 경우, 대화 내용 추측 금지)',
  daily_chronicle: '꾸준히 쌓인 대화의 달력 (활동 일수와 연속 활동 근거, 안부 내용 추측 금지)',
  gathering_day: '유독 많은 작성자가 모였던 날 (최다 고유 작성일의 작성자 수를 연간 작성자 수와 비교. 최다 메시지 날짜와 동일하다고 가정하거나 실제 행사를 추측하지 마세요)',
  late_night_lounge: '밤에 모이는 사랑방 (야간 메시지 비중 근거)',
  resource_library: '링크와 자료가 모이는 서가 (외부 링크와 사진 이외 파일 공유 근거)',
  photo_album: '올해의 사진첩 (사진 업로드 횟수 근거, 사진 내용 추측 금지)',
  varied_year: '한 가지 색으로 묶기 어려운 한 해 (뚜렷한 패턴이 없는 경우의 중립적 분류)',
} as const;

export type ActivityType = keyof typeof memberActivityTypes | keyof typeof guildActivityTypes;
/** A grounded textual persona, not a claim about a Discord user's identity. */
export interface RecapPersona {
  description: string;
}

export interface RecapAnalysis {
  type: ActivityType;
  comment: string;
  model: string;
  persona: RecapPersona;
  topics: { label: string; count: number; share: number; model: string; dimension: number; channelId: string; messageId: string }[];
}

export interface GuildRecap {
  yyyy: number;
  guildId: string;
  guildName: string | null;
  analysis: RecapAnalysis | null;
  generatedAt: Date;
  messages: MessageSummary;
  voice: VoiceSummary;
  activeAuthors: number;
  monthlyActiveAuthors: number[];
  peakAuthorsDay: { date: string; count: number } | null;
  topChannelsByMessages: MessageSummary['topChannels'];
  topChannelsByAuthors: { channelId: string; channelName: string | null; count: number }[];
  broadcasters: { streaming: number; selfVideo: number };
  topStreamingChannel: { channelId: string; channelName: string | null; durationMs: number } | null;
  peakConcurrentStreaming: { startAt: Date; count: number } | null;
}

export interface ActivityRank {
  rank: number;
  population: number;
}

export interface ActivityTitle {
  id: 'prolific_writer' | 'night_owl' | 'channel_regular' | 'broadcaster';
  label: string;
  evidence: { metric: string; value: number; threshold: number }[];
}

export interface MemberRecap {
  yyyy: number;
  guildId: string;
  memberId: string;
  guildName: string | null;
  memberName: string | null;
  distinctiveWords: DistinctiveWord[];
  analysis: RecapAnalysis | null;
  generatedAt: Date;
  messages: MessageSummary;
  voice: VoiceSummary;
  messageRank: ActivityRank | null;
  streamingDurationRank: ActivityRank | null;
  broadcastDurationMs: number;
  broadcastDurationRank: ActivityRank | null;
  messageShare: number | null;
  favoriteChannel: { channelId: string; channelName: string | null; count: number; share: number } | null;
  nightMessages: number;
  nightMessageShare: number | null;
  titles: ActivityTitle[];
}

export interface MessageSummary {
  total: number;
  activeDays: number;
  longestStreakDays: number;
  longestStreakStartDate: string | null;
  longestStreakEndDate: string | null;
  monthlyCounts: number[];
  weekdayHourCounts: number[];
  peakDay: { date: string; count: number } | null;
  peak60Minutes: { startAt: Date; count: number } | null;
  attachments: number;
  messagesWithAttachments: number;
  externalLinkMessages: number;
  fileUploadMessages: number;
  photoUploadMessages: number;
  // Mutually exclusive; the sum is the classified-message denominator, not total.
  messageKinds?: { text: number; linkOrFile: number; media: number };
  reactionsReceived: number;
  topReactedMessage: { channelId: string; channelName: string | null; messageId: string; count: number } | null;
  topChannels: { channelId: string; channelName: string | null; count: number }[];
  topEmoji: { emoji: string; count: number }[];
}

export type VoiceSummary = Record<VoiceStreamType, {
  sessions: number;
  durationMs: number;
  longestMs: number;
}>;

/** Message document frequencies, not raw token counts. */
export interface DistinctiveWord {
  word: string;
  memberCount: number;
  otherCount: number;
  memberMessages: number;
  otherMessages: number;
  score: number;
}

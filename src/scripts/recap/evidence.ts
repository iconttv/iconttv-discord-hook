import type { ActivityMetrics } from './ai';
import type { MessageSummary, VoiceSummary } from '../../recap/model';

export function nightMessageCount(messages: MessageSummary) {
  let count = 0;
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 6; hour++) count += messages.weekdayHourCounts[day * 24 + hour];
  }
  return count;
}

// Explicitly allowlist the numeric fields: never pass a recap document to the provider.
export function activityMetrics(messages: MessageSummary, voice: VoiceSummary, nightMessages: number): ActivityMetrics {
  return {
    messageCount: messages.total,
    activeDays: messages.activeDays,
    longestStreakDays: messages.longestStreakDays,
    attachmentCount: messages.attachments,
    externalLinkMessages: messages.externalLinkMessages,
    fileUploadMessages: messages.fileUploadMessages,
    photoUploadMessages: messages.photoUploadMessages,
    reactionsReceived: messages.reactionsReceived,
    screenShareSessions: voice.streaming.sessions,
    screenShareDurationMs: voice.streaming.durationMs,
    cameraSessions: voice.selfVideo.sessions,
    cameraDurationMs: voice.selfVideo.durationMs,
    nightMessageShare: messages.total ? nightMessages / messages.total : null,
    favoriteChannelShare: messages.total ? messages.topChannels[0].count / messages.total : null,
  };
}

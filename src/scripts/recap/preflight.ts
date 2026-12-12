import { chooseRecapTextModel, generateGuildAnalysis, generateMemberAnalysis, type ActivityMetrics } from './ai';

// Synthetic input exercises the production structured-output contract, without reading the archive.
const probe: ActivityMetrics = {
  messageCount: 1, activeDays: 1, longestStreakDays: 1,
  attachmentCount: 0, reactionsReceived: 0, externalLinkMessages: 0,
  fileUploadMessages: 0, photoUploadMessages: 0, screenShareSessions: 0,
  screenShareDurationMs: 0, cameraSessions: 0, cameraDurationMs: 0,
  nightMessageShare: 0, favoriteChannelShare: 1,
};

export async function preflightRecap(scope: 'guild' | 'member', progress: (message: string) => void): Promise<string> {
  const text = chooseRecapTextModel();
  const stage = `LLM (${text})`;
  try {
    progress(`사전 점검: ${stage} 구조화 응답 요청 중`);
    await (scope === 'member'
      ? generateMemberAnalysis(probe, [], [], text)
      : generateGuildAnalysis({ ...probe, activeAuthors: 1, peakConcurrentStreams: 0, peakDayAuthors: 1, peakDayMessages: 1 }, [], text));
    progress(`사전 점검 통과: ${stage}`);
    return text;
  } catch (error) {
    throw new Error(`사전 점검 실패: ${stage} — ${error instanceof Error ? error.message : String(error)}`);
  }
}

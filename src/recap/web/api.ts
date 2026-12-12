import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PrivateMemberRecap, RecapCardData } from '../memberReader';
import { verifyRecapToken } from '../token';
import type { RecapServices, RequestContext } from './index';

// The reader allowlists details; the summary still selects display fields explicitly.
const privateData = ({ card: recap, details }: PrivateMemberRecap): RecapCardData & Pick<PrivateMemberRecap, 'details'> => ({
  details,
  year: recap.year,
  guildName: recap.guildName,
  memberName: recap.memberName,
  messageCount: recap.messageCount,
  activeDays: recap.activeDays,
  streakDays: recap.streakDays,
  streakStart: recap.streakStart,
  streakEnd: recap.streakEnd,
  messageRank: recap.messageRank && {
    rank: recap.messageRank.rank,
    population: recap.messageRank.population,
  },
  broadcastMs: recap.broadcastMs,
  broadcastRank: recap.broadcastRank && {
    rank: recap.broadcastRank.rank,
    population: recap.broadcastRank.population,
  },
  monthlyCounts: recap.monthlyCounts,
  favoriteChannel: recap.favoriteChannel,
  topics: recap.topics,
  words: recap.words,
  description: recap.description,
});

export const serveRecapApi = async (
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  { origin, onError }: RequestContext,
  secret: string,
  services: RecapServices
): Promise<void> => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(body));
  };
  const guild = url.pathname.startsWith('/api/guild-recap');
  const method = url.pathname === (guild ? '/api/guild-recap' : '/api/recap/me') ? 'GET'
    : url.pathname === (guild ? '/api/guild-recap/share' : '/api/recap/share') ? 'POST' : null;
  if (!method) {
    send(404, { error: '요청한 기능을 찾을 수 없습니다.' });
    return;
  }
  if (request.method !== method) {
    response.setHeader('Allow', method);
    send(405, { error: '허용되지 않은 요청 방식입니다.' });
    return;
  }
  if (
    (request.headers.origin !== undefined && request.headers.origin !== origin) ||
    (method === 'POST' && request.headers.origin !== origin) ||
    (request.headers['sec-fetch-site'] !== undefined &&
      !['same-origin', 'none'].includes(String(request.headers['sec-fetch-site'])))
  ) {
    send(403, { error: '허용되지 않은 요청입니다.' });
    return;
  }
  // Identity comes exclusively from the signed bearer, never request parameters.
  if (url.search || request.headers['transfer-encoding'] ||
    (request.headers['content-length'] && request.headers['content-length'] !== '0')) {
    send(400, { error: '요청 형식을 확인해 주세요.' });
    return;
  }
  const authorization = request.headers.authorization ?? '';
  const match = authorization.length <= 4096 ? /^Bearer ([^\s]+)$/i.exec(authorization) : null;
  try {
    const identity = match && verifyRecapToken(match[1], secret, Date.now(), guild ? 'guild-recap' : 'recap');
    if (!identity) {
      send(401, { error: '링크가 만료되었거나 유효하지 않습니다. 디스코드에서 새 링크를 받아 주세요.' });
      return;
    }
    if (guild) {
      const recap = await services.readGuildRecap(identity);
      if (!recap) { send(404, { error: '리캡 기록을 찾을 수 없습니다.' }); return; }
      if (method === 'GET') { send(200, recap); return; }
      const { id, expiresAt } = await services.publishGuildRecap(identity.guildId, recap);
      send(200, { url: new URL(`/recap/g/${id}`, origin).href, expiresAt });
      return;
    }
    const recap = await services.readPrivateMemberRecap(identity);
    if (!recap) {
      send(404, { error: '리캡 기록을 찾을 수 없습니다.' });
      return;
    }
    if (method === 'GET') {
      send(200, privateData(recap));
      return;
    }
    const id = await services.publishRecapCard(recap.card);
    send(200, { url: new URL(`/recap/s/${id}`, origin).href });
  } catch {
    // Private service errors can contain signed URLs, IDs or source text.
    onError(new Error('Private recap request failed.'));
    send(503, { error: '서비스에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.' });
  }
};

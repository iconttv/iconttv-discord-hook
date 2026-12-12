import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RecapServices, RequestContext } from './index';
import { renderGuildPage, renderMemberPage } from './pages';

const notFound = '리캡 공유 링크가 만료되었거나 유효하지 않습니다.';

export async function serveRecapShare(
  request: IncomingMessage,
  response: ServerResponse,
  path: string,
  { origin, onError }: RequestContext,
  services: RecapServices
) {
  const guild = path.startsWith('/recap/g');
  const head = request.method === 'HEAD';
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', guild
    ? "default-src 'none'; img-src 'self'; style-src 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src https://cdn.jsdelivr.net https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
    : "default-src 'none'; script-src 'self'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  );
  const sendText = (status: number, message: string) => {
    response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(head ? undefined : message);
  };
  if (request.method !== 'GET' && !head) {
    response.setHeader('Allow', 'GET, HEAD');
    return sendText(405, '허용되지 않은 요청 방식입니다.');
  }
  const match = /^\/recap\/[gs]\/([a-f0-9]{32})(?:\/(card|og)\.png)?$/.exec(path);
  if (!match) return sendText(404, notFound);
  const [, id, kind] = match;
  try {
    if (kind === 'card' || kind === 'og') {
      const getImage = guild ? services.getGuildRecapShareImage : services.getRecapShareImage;
      const png = await getImage(id, kind);
      if (!png) return sendText(404, notFound);
      response.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': png.length,
        'Content-Disposition': `inline; filename="${guild ? 'guild-' : ''}recap-${kind}.png"`,
      });
      response.end(head ? undefined : png);
      return;
    }
    const canonical = new URL(path, origin);
    if (!['https:', 'http:'].includes(canonical.protocol) || canonical.username || canonical.password)
      throw new Error('Invalid public origin');
    let html: string;
    if (guild) {
      const meta = await services.getGuildRecapShareMeta(id);
      if (!meta) return sendText(404, notFound);
      html = renderGuildPage(meta, canonical.href);
    } else {
      const meta = await services.getRecapShareMeta(id);
      if (!meta) return sendText(404, notFound);
      html = renderMemberPage(meta, canonical.href);
    }
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': Buffer.byteLength(html),
    });
    response.end(head ? undefined : html);
  } catch {
    // Lookup errors may contain private database details or the bearer URL.
    onError(new Error(guild ? 'Public guild recap snapshot lookup failed.' : 'Public recap snapshot lookup failed.'));
    sendText(503, '리캡을 불러올 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
}

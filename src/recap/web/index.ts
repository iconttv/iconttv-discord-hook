import type { IncomingMessage, ServerResponse } from 'node:http';
import { readGuildRecap } from '../guildReader';
import { getGuildRecapShareImage, getGuildRecapShareMeta, publishGuildRecap } from '../guildShare';
import { readPrivateMemberRecap } from '../memberReader';
import { getRecapShareImage, getRecapShareMeta, publishRecapCard } from '../memberShare';
import { serveRecapApi } from './api';
import { serveRecapShare } from './share';

type Identity = { guildId: string; memberId: string; year: number };

const services = {
  readGuildRecap: ({ guildId, year }: Identity) => readGuildRecap(guildId, year),
  readPrivateMemberRecap: ({ guildId, memberId, year }: Identity) => readPrivateMemberRecap(guildId, memberId, year),
  publishGuildRecap, getGuildRecapShareImage, getGuildRecapShareMeta,
  publishRecapCard, getRecapShareImage, getRecapShareMeta,
};

export type RecapServices = typeof services;
export interface RequestContext {
  origin: string;
  onError(error: unknown): void;
}

const files = [
  'recap.html', 'recap.js', 'recap.css', 'recap-share.js',
  'guild-recap.html', 'guild-recap.js', 'guild-recap.css',
].map(file => `recap/${file}`);

export interface RecapWeb {
  files: string[];
  handle(request: IncomingMessage, response: ServerResponse, url: URL, context: RequestContext): Promise<void> | undefined;
}

export function createRecapWeb(secret: string, store: RecapServices = services): RecapWeb {
  return {
    files,
    handle(request: IncomingMessage, response: ServerResponse, url: URL, context: RequestContext) {
      const path = url.pathname;
      if (/^\/api\/(?:guild-)?recap(?:\/|$)/.test(path))
        return serveRecapApi(request, response, url, context, secret, store);
      if (/^\/recap\/[gs](?:\/|$)/.test(path))
        return serveRecapShare(request, response, path, context, store);

      const page = /^\/(recap|guild-recap)(?:\/|\.html)?$/.exec(path);
      if (!page) return;
      const images = page[1] === 'guild-recap' ? ' https://cdn.discordapp.com' : '';
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      response.setHeader(
        'Content-Security-Policy',
        `default-src 'self'; script-src 'self'; style-src 'self' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src 'self' https://cdn.jsdelivr.net https://fonts.gstatic.com; img-src 'self'${images}; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
      );
      // Let the common static handler serve the versioned page and HEAD requests.
      url.pathname = `/${page[1]}.html`;
    },
  };
}

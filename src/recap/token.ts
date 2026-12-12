import { createHmac, timingSafeEqual } from 'node:crypto';

// Member and guild cards share the wire format, never the HMAC signing domain.
export function signRecapToken(guildId: string, memberId: string, year: number, expiresAt: number, secret: string, scope: 'recap' | 'guild-recap' = 'recap'): string {
  const body = `${guildId}.${memberId}.${year}.${Math.floor(expiresAt / 1000)}`;
  return `${body}.${createHmac('sha256', secret).update(`${scope}:${body}`).digest('base64url')}`;
}

export function verifyRecapToken(token: string, secret: string, now = Date.now(), scope: 'recap' | 'guild-recap' = 'recap') {
  if (token.length > 120) return null;
  const match = /^(\d{1,20})\.(\d{1,20})\.([1-9]\d{3})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || Number(match[4]) * 1000 <= now) return null;
  const expected = signRecapToken(match[1], match[2], Number(match[3]), Number(match[4]) * 1000, secret, scope);
  if (expected.length !== token.length || !timingSafeEqual(Buffer.from(expected), Buffer.from(token))) return null;
  return { guildId: match[1], memberId: match[2], year: Number(match[3]) };
}

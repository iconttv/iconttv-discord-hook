import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signRecapToken, verifyRecapToken } from '../../../src/recap/token';
import { signSessionToken, verifySessionToken } from '../../../src/web/sessionToken';

test('a personal link cannot change guild, author or year, grant a search session, or survive expiry', () => {
  const secret = 'isolated-test-secret-at-least-32-bytes';
  const token = signRecapToken('11', '22', 2025, 15000, secret);
  assert.deepEqual(verifyRecapToken(token, secret, 14999), { guildId: '11', memberId: '22', year: 2025 });
  for (const tampered of [token.replace(/^11/, '33'), token.replace('.22.', '.44.'), token.replace('2025', '2026'), `${token}.`]) {
    assert.equal(verifyRecapToken(tampered, secret, 14999), null);
  }
  assert.equal(verifyRecapToken(token, secret, 15000), null);
  assert.equal(verifySessionToken(token, secret, 14000), null);
  assert.equal(verifyRecapToken(signSessionToken('12345678-1111-2222-3333-123456789abc', new Date(15000), secret), secret, 14000), null);
});

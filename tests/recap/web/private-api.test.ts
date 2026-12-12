import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createWebServer } from '../../../src/web/app';
import { createRecapWeb, type RecapServices } from '../../../src/recap/web';
import { noStorage } from './services';
import type { MemberRecapDetails, RecapCardData } from '../../../src/recap/memberReader';
import { signRecapToken } from '../../../src/recap/token';

const origin = 'https://recap.example';
const secret = 'recap-api-isolated-test-secret-32-bytes';
const identity = { guildId: '111', memberId: '222', year: 2025 };
const shareId = '0123456789abcdef0123456789abcdef';
const tokenFor = (guildId = '111', memberId = '222', year = 2025, expiry = Date.now() + 60000) =>
  signRecapToken(guildId, memberId, year, expiry, secret);
const authorization = (token = tokenFor()) => ({ Authorization: `Bearer ${token}` });
const fixture = (): RecapCardData => ({
  year: 2025, guildName: '서버', memberName: '나', messageCount: 42,
  activeDays: 3, streakDays: 2, streakStart: '2025-01-01', streakEnd: '2025-01-02',
  messageRank: { rank: 2, population: 10 }, broadcastMs: 3600000,
  broadcastRank: null, monthlyCounts: [42, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  favoriteChannel: '비공개 채널', topics: ['비공개 주제'], words: ['비공개 단어'],
  description: '비공개 설명',
});

const details = (): MemberRecapDetails => ({
  yyyy: 2025, guildId: '111', memberId: '222', guildName: '서버', memberName: '나',
  generatedAt: '2026-01-01T00:00:00.000Z', messageShare: 0.125,
  analysis: { model: 'provider/exact-model', persona: { description: '개인 페르소나' },
    topics: [{ label: '비공개 주제', share: 37.125, model: 'embed/model', dimension: 1536,
      channelId: 'channel-123', messageId: 'message-456', count: 12 }] },
  distinctiveWords: [{ word: '단어', score: -0.425, memberCount: 1, otherCount: 2,
    memberMessages: 42, otherMessages: 100 }],
});

const start = async (t: TestContext, overrides: Partial<RecapServices> = {}) => {
  const reads: unknown[] = [];
  const publications: RecapCardData[] = [];
  const errors: unknown[] = [];
  const server = createWebServer({
    origin, assets: resolve('web'),
    findSession: async () => assert.fail('Recap must not use a web session.'),
    search: async () => assert.fail('Recap must not search messages.'),
    getSettings: async () => assert.fail('Recap must not load settings.'),
    saveSettings: async () => assert.fail('Recap must not save settings.'),
    recap: createRecapWeb(secret, {
      ...noStorage,
      readPrivateMemberRecap: async value => { reads.push(value); return { card: fixture(), details: details() }; },
      publishRecapCard: async recap => { publications.push(recap); return shareId; },
      getRecapShareMeta: async id => id === shareId ? { year: 2025 } : null,
      getRecapShareImage: async () => Buffer.from('public PNG snapshot'),
      ...overrides,
    }),
    onError: error => { errors.push(error); },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    const closed = once(server, 'close');
    server.closeAllConnections();
    server.close();
    await closed;
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { base: `http://127.0.0.1:${address.port}`, reads, publications, errors };
};

const assertPrivate = (response: Response) => {
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('set-cookie'), null);
};

test('private GET resolves only signed identity, serializes display data and never publishes', async t => {
  const recap = { card: { ...fixture(), guildId: 'never-expose', memberId: 'never-expose', prompt: 'never-expose' }, details: details() };
  const app = await start(t, {
    readPrivateMemberRecap: async value => { assert.deepEqual(value, identity); return recap; },
    publishRecapCard: async () => assert.fail('Reading is not consent to publish.'),
  });
  const response = await fetch(`${app.base}/api/recap/me`, {
    headers: { ...authorization(), Cookie: 'itv_session=unrelated-session' },
  });
  assert.equal(response.status, 200);
  assertPrivate(response);
  const data = await response.json();
  assert.deepEqual(data, { ...fixture(), details: details() });
  assert.deepEqual(data.details, details());
  assert.equal(data.guildId, undefined);
  assert.equal(data.memberId, undefined);
  assert.equal(data.prompt, undefined);
  assert.equal(app.errors.length, 0);
});

test('missing, malformed, expired and tampered bearers cannot use cookies or read recap data', async t => {
  const app = await start(t);
  const valid = tokenFor();
  for (const token of ['', 'web-session-token', tokenFor('111', '222', 2025, Date.now() - 1000), `${valid.slice(0, -1)}!`]) {
    const response = await fetch(`${app.base}/api/recap/me`, {
      headers: { ...(token ? authorization(token) : {}), Cookie: 'itv_session=valid-session' },
    });
    assert.equal(response.status, 401);
    assertPrivate(response);
    assert.doesNotMatch(await response.text(), /111|222|valid-session/);
  }
  assert.deepEqual(app.reads, []);
  assert.deepEqual(app.publications, []);
});

test('signed guild, member and year scopes remain isolated and cannot be overridden', async t => {
  const app = await start(t);
  for (const value of [identity, { guildId: '333', memberId: '444', year: 2024 }]) {
    const response = await fetch(`${app.base}/api/recap/me`, {
      headers: authorization(tokenFor(value.guildId, value.memberId, value.year)),
    });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  assert.deepEqual(app.reads, [identity, { guildId: '333', memberId: '444', year: 2024 }]);
  for (const query of ['guildId=333', 'memberId=444', 'year=2024', 'token=secret']) {
    const response = await fetch(`${app.base}/api/recap/me?${query}`, { headers: authorization() });
    assert.equal(response.status, 400);
  }
  assert.equal(app.reads.length, 2);
});

test('explicit same-origin publication returns only a public URL and preserves public redaction', async t => {
  const app = await start(t);
  const read = await fetch(`${app.base}/api/recap/me`, { headers: authorization() });
  assert.equal(read.status, 200);
  await read.arrayBuffer();
  assert.deepEqual(app.publications, []);
  const response = await fetch(`${app.base}/api/recap/share`, {
    method: 'POST', headers: { ...authorization(), Origin: origin },
  });
  assert.equal(response.status, 200);
  assertPrivate(response);
  assert.deepEqual(await response.json(), { url: `${origin}/recap/s/${shareId}` });
  assert.deepEqual(app.publications, [fixture()]);
  const page = await fetch(`${app.base}/recap/s/${shareId}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, new RegExp(`/recap/s/${shareId}/card\\.png`));
  for (const privateText of ['비공개 채널', '비공개 주제', '비공개 단어', '비공개 설명', 'guildId', 'memberId', 'prompt', 'data:image', '"details":', 'provider/exact-model', 'channel-123', 'message-456', '개인 페르소나']) {
    assert.ok(!html.includes(privateText));
  }
  assert.equal(app.reads.length, 2, 'Public pages must not reread member data.');
});

test('publication rejects CSRF, identity bodies and method abuse before resolving data', async t => {
  const app = await start(t);
  for (const headers of [authorization(), { ...authorization(), Origin: 'https://evil.example' }, { ...authorization(), Origin: origin, 'Sec-Fetch-Site': 'cross-site' }]) {
    const response = await fetch(`${app.base}/api/recap/share`, { method: 'POST', headers });
    assert.equal(response.status, 403);
    assertPrivate(response);
  }
  const body = await fetch(`${app.base}/api/recap/share`, {
    method: 'POST', headers: { ...authorization(), Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId: '333', memberId: '444', year: 2024 }),
  });
  assert.equal(body.status, 400);
  for (const [path, method] of [['me', 'POST'], ['me', 'HEAD'], ['share', 'GET'], ['share', 'PUT'], ['share', 'OPTIONS']]) {
    const response = await fetch(`${app.base}/api/recap/${path}`, { method, headers: { ...authorization(), Origin: origin } });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), path === 'me' ? 'GET' : 'POST');
    assertPrivate(response);
  }
  const crossSiteRead = await fetch(`${app.base}/api/recap/me`, { headers: { ...authorization(), Origin: 'https://evil.example' } });
  assert.equal(crossSiteRead.status, 403);
  assert.deepEqual(app.reads, []);
  assert.deepEqual(app.publications, []);
});

test('missing recaps and unavailable services remain private without leaking failures to logs', async t => {
  const app = await start(t, {
    readPrivateMemberRecap: async value => {
      if (value.memberId === '222') return null;
      throw new Error(`private ${value.memberId} ${tokenFor()} database prompt`);
    },
    publishRecapCard: async () => assert.fail('Cannot publish missing recap.'),
  });
  for (const path of ['me', 'share']) {
    const response = await fetch(`${app.base}/api/recap/${path}`, {
      method: path === 'me' ? 'GET' : 'POST', headers: { ...authorization(), Origin: origin },
    });
    assert.equal(response.status, 404);
    assertPrivate(response);
  }
  const failed = await fetch(`${app.base}/api/recap/me`, { headers: authorization(tokenFor('111', '999')) });
  assert.equal(failed.status, 503);
  assertPrivate(failed);
  assert.doesNotMatch(await failed.text(), /999|database|prompt/);
  assert.deepEqual(app.errors.map(String), ['Error: Private recap request failed.']);
});

test('private recap permits its font CDNs without allowing external scripts or inline portraits', async t => {
  const app = await start(t);
  for (const path of ['/recap', '/recap/']) {
    const response = await fetch(`${app.base}${path}`);
    assert.equal(response.status, 200);
    assertPrivate(response);
    const policy = response.headers.get('content-security-policy') ?? '';
    assert.match(policy, /font-src 'self' https:\/\/cdn\.jsdelivr\.net https:\/\/fonts\.gstatic\.com;/);
    assert.match(policy, /script-src 'self';/);
    assert.doesNotMatch(policy, /data:|unsafe-inline/);
    await response.arrayBuffer();
  }
  const root = await fetch(app.base);
  assert.equal(root.status, 200);
  assert.doesNotMatch(root.headers.get('content-security-policy') ?? '', /data:/);
  await root.arrayBuffer();
});

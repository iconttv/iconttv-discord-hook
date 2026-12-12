import assert from 'node:assert/strict';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { test, TestContext } from 'node:test';
import { createWebServer } from '../../../src/web/app';
import { createRecapWeb, type RecapServices, type RequestContext } from '../../../src/recap/web';
import { noStorage } from './services';

const id = '0123456789abcdef0123456789abcdef';
const publicOrigin = 'https://recap.example';
const canonical = `${publicOrigin}/recap/s/${id}`;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1sAAAAASUVORK5CYII=',
  'base64'
);

const start = async (
  t: TestContext,
  { origin = publicOrigin, onError = error => { throw error; }, ...overrides }: Partial<RecapServices & RequestContext> = {}
) => {
  const server = createWebServer({
    origin, onError,
    assets: resolve('web'),
    findSession: async () => {
      assert.fail('Public shares must not read a web session.');
    },
    search: async () => {
      assert.fail('Public shares must not search private messages.');
    },
    getSettings: async () => assert.fail('Public shares must not load private settings.'),
    saveSettings: async () => assert.fail('Public shares must not save settings.'),
    recap: createRecapWeb('isolated-share-test-secret', {
      ...noStorage,
      getRecapShareMeta: async value => value === id
        ? { year: 2025, memberName: '아이콘', messageCount: 12345, activeDays: 234, streakDays: 56 }
        : null,
      getRecapShareImage: async value => value === id ? png : null,
      ...overrides,
    }),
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
  return `http://127.0.0.1:${address.port}`;
};

const assertPrivateHeaders = (response: Response) => {
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
};

test('public recap unfurls without a session using trusted absolute image and canonical URLs', async t => {
  const base = await start(t);
  const response = await fetch(`${base}/recap/s/${id}?token=private-token`, {
    headers: {
      Host: 'untrusted.example',
      'X-Forwarded-Host': 'also-untrusted.example',
      'X-Forwarded-Proto': 'http',
      Cookie: 'itv_session=private-cookie',
      'User-Agent': 'Discordbot/2.0',
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assertPrivateHeaders(response);
  const html = await response.text();
  assert.match(html, /<html lang="ko">/);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes('<title>아이콘님의 2025 리캡</title>'));
  assert.ok(head.includes('<meta property="og:title" content="아이콘님의 2025 리캡">'));
  assert.ok(head.includes('<meta name="twitter:title" content="아이콘님의 2025 리캡">'));
  assert.ok(head.includes('<meta property="og:image:alt" content="아이콘님의 2025 리캡">'));
  assert.ok(head.includes('<meta name="twitter:image:alt" content="아이콘님의 2025 리캡">'));
  assert.ok(html.includes(`src="${canonical}/card.png" alt="아이콘님의 2025 리캡"`));
  assert.doesNotMatch(html, /iconttv/iu);
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    assert.ok(head.includes(`<meta ${attribute} content="메시지 12,345개 · 활동일수 234일 · 최장 연속 활동 56일">`));
  }
  assert.match(head, /name="theme-color" content="#5865F2"/);
  assert.match(head, /property="og:image:width" content="1200"/);
  assert.match(head, /property="og:image:height" content="630"/);
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  assert.ok(html.includes(`<meta property="og:url" content="${canonical}">`));
  assert.ok(head.includes(`<meta property="og:image" content="${canonical}/og.png">`));
  assert.ok(head.includes(`<meta name="twitter:image" content="${canonical}/og.png">`));
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /property="og:image:type" content="image\/png"/);
  assert.ok(html.includes(`<img src="${canonical}/card.png"`));
  assert.match(html, /width="1080" height="1180"/);
  assert.ok(html.includes(`href="${canonical}/card.png" download="recap-2025.png"`));
  assert.match(html, /width=device-width/);
  assert.match(html, /원본 대화 내용은 포함되지 않아요\./);
  assert.match(html, /<h1 id="recap-title">2025 요약<\/h1>/);
  assert.doesNotMatch(html, /PUBLIC SNAPSHOT|한 해의 대화|링크를 가진 누구나|30일|원본 카드|1080 × 1180/);
  assert.ok(html.includes(`value="${canonical}" readonly`));
  assert.match(html, /<script src="\/recap-share\.js" defer><\/script>/);
  assert.doesNotMatch(html, /private-token|private-cookie|untrusted|itv_session|onclick=/);
  const csp = response.headers.get('content-security-policy') ?? '';
  assert.match(csp, /(?:^|; )script-src 'self';/);
  assert.doesNotMatch(csp, /script-src[^;]*(?:unsafe-inline|unsafe-eval|https:|\*)/);
  const image = await fetch(`${base}/recap/s/${id}/card.png`);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(image.headers.get('content-length'), String(png.length));
  assertPrivateHeaders(image);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
});

test('HEAD shares return matching HTML and PNG headers without response bodies', async t => {
  const base = await start(t);
  for (const suffix of ['', '/card.png', '/og.png']) {
    const get = await fetch(`${base}/recap/s/${id}${suffix}`);
    const head = await fetch(`${base}/recap/s/${id}${suffix}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assertPrivateHeaders(head);
    assert.equal(head.headers.get('content-type'), get.headers.get('content-type'));
    assert.equal(head.headers.get('content-length'), get.headers.get('content-length'));
    assert.equal(await head.text(), '');
    await get.arrayBuffer();
  }
});

test('malformed, missing and expired shares return uncacheable 404s without lookup for invalid IDs', async t => {
  const lookedUp: string[] = [];
  const base = await start(t, {
    getRecapShareMeta: async value => { lookedUp.push(value); return null; },
    getRecapShareImage: async value => { lookedUp.push(value); return null; },
  });
  for (const path of [
    '/recap/s',
    '/recap/s/',
    `/recap/s/${id.toUpperCase()}`,
    `/recap/s/${id.slice(1)}`,
    `/recap/s/${id}0/card.png`,
    `/recap/s/${id}0/og.png`,
    `/recap/s/${id}/og.png/`,
    '/recap/s/%3Cscript%3E',
    '/recap/s/123456789012345678',
    `/recap/s/${id}/other.png`,
    `/recap/s/${id}/`,
  ]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 404, path);
    assertPrivateHeaders(response);
    assert.doesNotMatch(await response.text(), /<script>|123456789012345678/);
  }
  assert.deepEqual(lookedUp, []);
  for (const method of ['GET', 'HEAD']) {
    for (const suffix of ['', '/card.png', '/og.png']) {
      const response = await fetch(`${base}/recap/s/${id}${suffix}`, { method });
      assert.equal(response.status, 404);
      assertPrivateHeaders(response);
      if (method === 'HEAD') assert.equal(await response.text(), '');
    }
  }
  assert.deepEqual(lookedUp, [id, id, id, id, id, id]);
});

test('share routes reject writes and never set session cookies', async t => {
  const base = await start(t);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    for (const suffix of ['', '/card.png', '/og.png']) {
      const response = await fetch(`${base}/recap/s/${id}${suffix}`, { method });
      assert.equal(response.status, 405);
      assert.equal(response.headers.get('allow'), 'GET, HEAD');
      assertPrivateHeaders(response);
    }
  }
});

test('snapshot failures hide bearer IDs and database errors from responses and logs', async t => {
  const errors: unknown[] = [];
  const fail = async () => { throw new Error(`private database lookup ${id}`); };
  const base = await start(t, {
    getRecapShareMeta: fail,
    getRecapShareImage: fail,
    onError: error => { errors.push(error); },
  });
  for (const suffix of ['', '/card.png', '/og.png']) {
    const response = await fetch(`${base}/recap/s/${id}${suffix}`);
    assert.equal(response.status, 503);
    assertPrivateHeaders(response);
    assert.doesNotMatch(await response.text(), /private database|0123456789abcdef/);
  }
  assert.equal(errors.length, 3);
  for (const error of errors) {
    assert.ok(error instanceof Error);
    assert.equal(error.message, 'Public recap snapshot lookup failed.');
  }
});

test('KakaoTalk crawlers receive the same complete metadata without JavaScript', async t => {
  const base = await start(t);
  for (const agent of ['Discordbot/2.0', 'KakaoTalk/26.1.0']) {
    const response = await fetch(`${base}/recap/s/${id}`, { headers: { 'User-Agent': agent } });
    assert.equal(response.status, 200);
    assertPrivateHeaders(response);
    const html = await response.text();
    const head = html.slice(0, html.indexOf('</head>'));
    assert.ok(head.includes('<meta property="og:title" content="아이콘님의 2025 리캡">'));
    assert.ok(head.includes(`<meta property="og:image" content="${canonical}/og.png">`));
    assert.ok(head.includes('<meta name="twitter:card" content="summary_large_image">'));
    const responseHead = await fetch(`${base}/recap/s/${id}`, {
      method: 'HEAD', headers: { 'User-Agent': agent },
    });
    assert.equal(responseHead.status, 200);
    assert.equal(responseHead.headers.get('content-length'), response.headers.get('content-length'));
    assert.equal(await responseHead.text(), '');
  }
});

test('card and landscape image routes select their own public snapshots', async t => {
  const requested: string[] = [];
  const landscape = Buffer.concat([png, Buffer.from('landscape snapshot')]);
  const base = await start(t, {
    getRecapShareMeta: async () => assert.fail('Image requests must only read public image snapshots.'),
    getRecapShareImage: async (value, kind) => {
      assert.equal(value, id);
      assert.ok(kind === 'card' || kind === 'og');
      requested.push(kind);
      return kind === 'og' ? landscape : png;
    },
  });
  for (const kind of ['card', 'og']) {
    const response = await fetch(`${base}/recap/s/${id}/${kind}.png`);
    assert.equal(response.status, 200);
    assertPrivateHeaders(response);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), kind === 'og' ? landscape : png);
  }
  assert.deepEqual(requested, ['card', 'og']);
});

test('snapshot nicknames are escaped in every server-rendered metadata field', async t => {
  const base = await start(t, {
    getRecapShareMeta: async () => ({
      year: 2025, memberName: '\"><script>alert(1)</script>&\'',
      messageCount: 0, activeDays: 0, streakDays: 0,
    }),
  });
  const response = await fetch(`${base}/recap/s/${id}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  const escapedTitle = '&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;&amp;&#39;님의 2025 리캡';
  assert.ok(html.includes(`<title>${escapedTitle}</title>`));
  assert.ok(html.includes(`<meta property="og:title" content="${escapedTitle}">`));
  assert.ok(html.includes(`<meta name="twitter:title" content="${escapedTitle}">`));
  assert.ok(html.includes(`<meta property="og:image:alt" content="${escapedTitle}">`));
  assert.ok(html.includes(`<meta name="twitter:image:alt" content="${escapedTitle}">`));
  assert.ok(html.includes(`alt="${escapedTitle}"`));
  assert.match(html, /메시지 0개 · 활동일수 0일 · 최장 연속 활동 0일/);
  assert.doesNotMatch(html, /<script>alert|content=""><script>/);
});

test('legacy shares use truthful generic metadata without invented names or counts', async t => {
  const base = await start(t, { getRecapShareMeta: async () => ({ year: 2024 }) });
  const response = await fetch(`${base}/recap/s/${id}`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(html.includes('<title>2024 리캡</title>'));
  assert.ok(html.includes('<meta property="og:description" content="2024 RECAP">'));
  assert.ok(html.includes(`<meta property="og:image" content="${canonical}/og.png">`));
  assert.ok(html.includes(`<img src="${canonical}/card.png"`));
  assert.doesNotMatch(html, /undefined|null|님의|메시지 [\d,]+개|\d+일 출석/);
});

test('stored brand marks disappear from all titles and alternatives without changing shares or statistics', async t => {
  let memberName = '';
  const base = await start(t, { getRecapShareMeta: async () => ({
    year: 2031, memberName, messageCount: 123, activeDays: 45, streakDays: 6,
  }) });
  for (const [name, cleaned] of [
    ['iCoNtTv봄ICONTTV날iconttv', '봄날'],
    ['ICONTTV', ''],
    ['  iCoNtTv  ', ''],
    ['ICONTiconttvTV봄날', '봄날'],
    ['ICONT\u202eTV봄날', '봄날'],
    ['<iCoNtTv>&"', '<>&"'],
  ]) {
    memberName = name;
    const html = await (await fetch(`${base}/recap/s/${id}`)).text();
    const cleanTitle = `${cleaned ? `${cleaned}님의 ` : ''}2031 리캡`;
    const title = cleanTitle.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    assert.ok(html.includes(`<title>${title}</title>`));
    for (const attribute of ['property="og:title"', 'name="twitter:title"', 'property="og:image:alt"', 'name="twitter:image:alt"']) {
      assert.ok(html.includes(`<meta ${attribute} content="${title}">`));
    }
    assert.ok(html.includes(`aria-label="${title}"`));
    assert.ok(html.includes(`src="${canonical}/card.png" alt="${title}"`));
    assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
    assert.match(html, /메시지 123개 · 활동일수 45일 · 최장 연속 활동 6일/);
    assert.match(html, /<header class="masthead">2031 RECAP<\/header>/);
    assert.doesNotMatch(html, /iconttv/iu);
    if (!cleaned) assert.doesNotMatch(html, /님의/);
  }
});

test('share canonical URLs discard configured query strings', async t => {
  const base = await start(t, { origin: 'https://recap.example/?unused="<>&' });
  const response = await fetch(`${base}/recap/s/${id}`);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  assert.doesNotMatch(html, /unused=/);
});

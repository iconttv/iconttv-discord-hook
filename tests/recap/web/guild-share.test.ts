import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { renderAsync } from '@resvg/resvg-js';
import mongoose from 'mongoose';
import sharp from 'sharp';
import type { GuildRecapView } from '../../../src/recap/guildReader';
import { fetchGuildRecapEmoji, getGuildRecapShareImage, getGuildRecapShareMeta, guildRecapPublicData, publishGuildRecap } from '../../../src/recap/guildShare';
import { guildRecapStats, guildRecapSvg, renderGuildRecapCard, renderGuildRecapOg } from '../../../src/recap/image/guildCard';
import { createRecapWeb, type RecapServices } from '../../../src/recap/web';
import { noStorage } from './services';

const id = '0123456789abcdef0123456789abcdef';
const fixture = () => ({
  yyyy: 2025, guildName: '우리 ICONTTV 서버', activeAuthors: 234,
  analysis: { typeLabel: '밤에 모이는 사랑방', topics: [{ label: '비공개 주제', url: 'https://private.example/topic' }], comment: '비공개 설명' },
  topChannelsByMessages: [{ channelName: '일반', count: 12345, url: 'https://discord.com/channels/private/channel' }],
  messages: { total: 12345, topChannels: [], weekdayHourCounts: Array.from({ length: 168 }, (_, i) => i === 22 ? 10 : 0),
    topEmoji: [{ emoji: 'party', label: 'party', count: 42, imageUrl: null }] },
  voice: { streaming: { durationMs: 3_600_000 }, selfVideo: { durationMs: 1_800_000 } },
}) as unknown as GuildRecapView;

const meta = () => guildRecapPublicData(fixture());

test('public projection keeps exactly the consented six aggregates and title without private data', () => {
  const data = meta();
  assert.deepEqual(data, { year: 2025, guildName: '우리 서버', messageCount: 12345, activeAuthors: 234, topChannel: '일반', peakHours: '밤', broadcastMs: 5_400_000, title: '밤에 모이는 사랑방', popularEmoji: { name: 'party', count: 42 } });
  assert.equal(guildRecapStats(data).length, 6);
  assert.doesNotMatch(JSON.stringify(data), /iconttv|https:|비공개|url|imageUrl|weekdayHourCounts/iu);
  const empty = fixture();
  empty.messages.total = 0; empty.activeAuthors = 0; empty.topChannelsByMessages = [];
  empty.messages.weekdayHourCounts.fill(0); empty.messages.topEmoji = [];
  empty.voice.streaming.durationMs = 0; empty.voice.selfVideo.durationMs = 0; empty.analysis = null;
  assert.deepEqual(guildRecapStats(guildRecapPublicData(empty)), []);
  empty.guildName = 'ICONTTV';
  assert.equal(guildRecapPublicData(empty).guildName, 'SERVER');
});

test('both poster sizes use only the bundled Pretendard outlines and vector Unicode fallback', async () => {
  const data = { ...meta(), popularEmoji: { name: '🎉', count: 42 } };
  const [card, og] = await Promise.all([renderGuildRecapCard(data), renderGuildRecapOg(data)]);
  for (const [png, width, height] of [[card, 1080, 1180], [og, 1200, 630]] as const) {
    const metadata = await sharp(png).metadata();
    assert.equal(metadata.width, width); assert.equal(metadata.height, height); assert.equal(metadata.format, 'png');
  }
  const svg = guildRecapSvg(data);
  assert.doesNotMatch(svg, /🎉|https?:\/\/[^w]|iconttv|font-family="(?!Pretendard)/iu);
  assert.match(svg, /<circle cx="22" cy="22"/);
  const reference = await renderAsync(svg, { font: { loadSystemFonts: false, defaultFontFamily: 'Pretendard', fontFiles: ['Medium', 'Bold', 'ExtraBold'].map(face => resolve(__dirname, `../../../src/recap/fonts/Pretendard-${face}.otf`)) }, languages: ['ko', 'en'] });
  assert.deepEqual(await sharp(card).raw().toBuffer(), await sharp(reference.asPng()).removeAlpha().raw().toBuffer());
});

test('custom emoji loading rejects arbitrary URLs and bounds CDN reads with static-image fallback', async () => {
  let calls = 0;
  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const fetcher: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(url, 'https://cdn.discordapp.com/emojis/1234567890123456.webp?size=128&animated=false');
    assert.equal(options?.redirect, 'error'); assert.ok(options?.signal);
    return new Response(new Uint8Array(image), { headers: { 'Content-Type': 'image/png' } });
  };
  for (const url of [null, 'https://private.example/a.png', 'https://cdn.discordapp.com@evil.example/emojis/1234567890123456.webp', 'https://cdn.discordapp.com/emojis/1234567890123456.webp?url=private']) assert.equal(await fetchGuildRecapEmoji(url, fetcher), undefined);
  assert.equal(calls, 0);
  const decoded = await fetchGuildRecapEmoji('https://cdn.discordapp.com/emojis/1234567890123456.gif', fetcher);
  assert.ok(decoded); assert.equal((await sharp(decoded).metadata()).format, 'png');
  assert.equal(calls, 1);
  const embedded = guildRecapSvg(meta(), 'og', decoded);
  assert.ok(embedded.includes(`href="data:image/png;base64,${decoded.toString('base64')}"`));
  let shortIdUrl = '';
  await fetchGuildRecapEmoji('https://cdn.discordapp.com/emojis/1234567890.webp', async url => { shortIdUrl = String(url); return new Response(null, { status: 404 }); });
  assert.equal(shortIdUrl, 'https://cdn.discordapp.com/emojis/1234567890.webp?size=128&animated=false');
  assert.equal(await fetchGuildRecapEmoji('https://cdn.discordapp.com/emojis/1234567890123456.webp', async () => new Response('gone', { status: 404 })), undefined);
  assert.equal(await fetchGuildRecapEmoji('https://cdn.discordapp.com/emojis/1234567890123456.webp', async () => new Response(new Uint8Array(262145), { headers: { 'Content-Type': 'image/webp' } })), undefined);
});

test('public HTML and images use trusted exact escaped metadata with GET/HEAD and redacted errors', async t => {
  const errors: unknown[] = [];
  const lookups: string[] = [];
  const png = Buffer.from('stored image');
  const dependencies: RecapServices = {
    ...noStorage,
    getGuildRecapShareMeta: async value => { lookups.push(value); return value === id ? { ...meta(), guildName: '서버 <별> "&\'', topChannel: '일반 <&"' } : null; },
    getGuildRecapShareImage: async (value, kind) => { lookups.push(`${value}:${kind}`); return value === id ? png : null; },
  };
  const recap = createRecapWeb('isolated-share-test-secret', dependencies);
  const server = createServer((req, res) => {
    void recap.handle(req, res, new URL(req.url!, 'http://local'), {
      origin: 'https://trusted.example/base', onError: error => errors.push(error),
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/recap/g`;
  const response = await fetch(`${base}/${id}?token=private`, { headers: { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example', Cookie: 'private=cookie' } });
  assert.equal(response.status, 200);
  const html = await response.text();
  const canonical = `https://trusted.example/recap/g/${id}`;
  assert.ok(html.includes(`<link rel="canonical" href="${canonical}">`));
  assert.ok(html.includes(`<meta property="og:image" content="${canonical}/og.png">`));
  assert.match(html, /서버 &lt;별&gt; &quot;&amp;&#39; 2025 서버 리캡/);
  for (const attribute of ['name="description"', 'property="og:description"', 'name="twitter:description"']) assert.ok(html.includes(`<meta ${attribute} content="메시지 12,345개 · 활동 멤버 234명 · 최다 채널 #일반 &lt;&amp;&quot;">`));
  assert.doesNotMatch(html, /private|evil\.example|iconttv|비공개 주제|discord\.com/iu);
  for (const suffix of ['', '/card.png', '/og.png']) {
    const get = await fetch(`${base}/${id}${suffix}`);
    const head = await fetch(`${base}/${id}${suffix}`, { method: 'HEAD' });
    assert.equal(head.status, 200); assert.equal(await head.text(), '');
    for (const key of ['content-type', 'content-length', 'cache-control']) assert.equal(head.headers.get(key), get.headers.get(key));
    assert.equal(get.headers.get('cache-control'), 'no-store'); assert.equal(get.headers.get('referrer-policy'), 'no-referrer'); assert.equal(get.headers.get('set-cookie'), null);
    await get.arrayBuffer();
  }
  const before = lookups.length;
  for (const path of ['bad', `${id}/other.png`, `${id}/`, id.toUpperCase()]) assert.equal((await fetch(`${base}/${path}`)).status, 404);
  assert.equal(lookups.length, before);
  assert.equal((await fetch(`${base}/${id}`, { method: 'POST' })).status, 405);
  dependencies.getGuildRecapShareMeta = async () => ({ year: 2025, guildName: 'ICONTTV', messageCount: 0, activeAuthors: 0 });
  const emptyHtml = await (await fetch(`${base}/${id}`)).text();
  assert.match(emptyHtml, /<title>SERVER 2025 서버 리캡<\/title>/);
  assert.ok(emptyHtml.includes('<meta property="og:description" content="2025 서버 리캡">'));
  assert.doesNotMatch(emptyHtml, /메시지 0개|활동 멤버 0명|최다 채널 #|iconttv/iu);
  dependencies.getGuildRecapShareMeta = async () => { throw new Error(`database secret ${id}`); };
  const failed = await fetch(`${base}/${id}`); assert.equal(failed.status, 503); assert.doesNotMatch(await failed.text(), /database|secret|012345/);
  assert.equal((errors[0] as Error).message, 'Public guild recap snapshot lookup failed.');
});

test('malformed share IDs never touch storage', async () => {
  for (const value of ['', 'a'.repeat(31), 'A'.repeat(32), '../card.png']) {
    assert.equal(await getGuildRecapShareMeta(value), null); assert.equal(await getGuildRecapShareImage(value), null);
  }
});

const uri = process.env.RECAP_TEST_MONGO_URI;
test('publishing isolates guild scopes, preserves immutable bytes/lifetime and enforces expiry before TTL cleanup', { skip: !uri }, async () => {
  await mongoose.connect(uri!, { dbName: `guild_share_test_${randomUUID().replace(/-/g, '')}` });
  try {
    const recap = fixture();
    const first = await publishGuildRecap('guild-a', recap);
    const storedCard = await getGuildRecapShareImage(first.id);
    const duplicate = await publishGuildRecap('guild-a', recap);
    assert.equal(duplicate.id, first.id); assert.equal(duplicate.expiresAt.getTime(), first.expiresAt.getTime());
    assert.ok(Math.abs(first.expiresAt.getTime() - Date.now() - 30 * 86400000) < 10000);
    const other = await publishGuildRecap('guild-b', recap); assert.notEqual(other.id, first.id);
    recap.messages.total = 222;
    const next = await publishGuildRecap('guild-a', recap); assert.notEqual(next.id, first.id);
    assert.deepEqual(await getGuildRecapShareImage(first.id), storedCard);
    assert.equal((await getGuildRecapShareMeta(first.id))?.messageCount, 12345);
    const snapshots = mongoose.connection.db!.collection('discordGuildRecapShares');
    const stored = await snapshots.findOne({ _id: first.id as never }); assert.ok(stored);
    assert.doesNotMatch(JSON.stringify(stored.meta), /iconttv|url|topics|private/iu);
    const indexes = await snapshots.indexes();
    assert.ok(indexes.some(index => index.expireAfterSeconds === 0));
    assert.ok(indexes.some(index => index.unique && index.key.scopeHash === 1 && index.key.contentHash === 1));
    await snapshots.updateOne({ _id: first.id as never }, { $set: { expiresAt: new Date(0) } });
    assert.equal(await getGuildRecapShareMeta(first.id), null);
    assert.equal(await getGuildRecapShareImage(first.id), null); assert.equal(await getGuildRecapShareImage(first.id, 'og'), null);
    const renewed = await publishGuildRecap('guild-a', fixture()); assert.notEqual(renewed.id, first.id);
  } finally {
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  }
});

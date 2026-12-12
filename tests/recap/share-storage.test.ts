import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { createRecapShare, getRecapShareImage, getRecapShareMeta } from '../../src/recap/memberShare';

const uri = process.env.RECAP_TEST_MONGO_URI;

async function png(background = 'white'): Promise<Buffer> {
  return sharp({ create: { width: 4, height: 4, channels: 3, background } }).png().toBuffer();
}

test('rejects malformed share ids without accessing Mongo', async () => {
  for (const id of ['', 'a'.repeat(31), 'a'.repeat(33), 'A'.repeat(32), '../card.png', 'g'.repeat(32)]) {
    assert.equal(await getRecapShareMeta(id), null);
    assert.equal(await getRecapShareImage(id), null);
  }
});

test('rejects invalid years, non-PNG bytes and snapshots at the 8 MiB boundary before storage', async () => {
  const image = await png();
  for (const year of [0, -1, 2025.5, NaN, Infinity, 10000]) {
    await assert.rejects(createRecapShare(year, image), /Invalid recap year/);
  }
  for (const data of [Buffer.alloc(0), Buffer.from('not a PNG'), Buffer.alloc(8 * 1024 * 1024)]) {
    await assert.rejects(createRecapShare(2025, data), /PNG smaller than 8 MiB/);
  }
  const truncated = Buffer.concat([image.subarray(0, 8), Buffer.from('invalid PNG contents')]);
  await assert.rejects(createRecapShare(2025, truncated));
});

test('stores independent binary snapshots with real indexes, bounded duplicates and enforced expiration', { skip: !uri }, async t => {
  const dbName = `recap_share_test_${randomUUID().replace(/-/g, '')}`;
  await mongoose.connect(uri!, { dbName });
  try {
    const db = mongoose.connection.db!;
    const snapshots = db.collection('discordRecapShares');
    const image = await png();
    const before = Date.now();
    // First-use concurrency also exercises installing the actual indexes before writes.
    const ids = await Promise.all(Array.from({ length: 6 }, () => createRecapShare(2025, image)));
    const id = ids[0];
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.ok(ids.every(value => value === id));
    assert.equal(await snapshots.countDocuments(), 1);
    const stored = await snapshots.findOne({ _id: id } as mongoose.mongo.Filter<mongoose.mongo.Document>);
    assert.ok(stored);
    assert.equal(stored.artworkVersion, 3);
    assert.ok(stored.png instanceof mongoose.mongo.Binary, 'PNG must be BSON binary, not a JSON Buffer object');
    assert.deepEqual(Buffer.from(stored.png.value()), image);
    assert.equal(stored.year, 2025);
    assert.match(stored.contentHash, /^[0-9a-f]{64}$/);
    assert.ok(stored.expiresAt instanceof Date);
    const lifetime = 30 * 24 * 60 * 60 * 1000;
    assert.ok(stored.expiresAt.getTime() >= before + lifetime);
    assert.ok(stored.expiresAt.getTime() <= Date.now() + lifetime);
    const indexes = await snapshots.listIndexes().toArray();
    const ttl = indexes.find(index => index.name === 'expiresAt_ttl');
    assert.deepEqual(ttl?.key, { expiresAt: 1 });
    assert.equal(ttl?.expireAfterSeconds, 0);
    const deduplication = indexes.find(index => index.name === 'contentHash_unique');
    assert.deepEqual(deduplication?.key, { contentHash: 1 });
    assert.equal(deduplication?.unique, true);

    assert.deepEqual(await getRecapShareMeta(id), { year: 2025 });
    assert.deepEqual(await getRecapShareImage(id), image);
    // HTML metadata never fetches the binary image or accesses private collections.
    const originalFindOne = snapshots.findOne.bind(snapshots);
    const queries: unknown[] = [];
    t.mock.method(db, 'collection', (name: string) => {
      assert.equal(name, 'discordRecapShares');
      return {
        findOne: (filter: mongoose.mongo.Filter<mongoose.mongo.Document>, options: mongoose.mongo.FindOptions) => {
          queries.push(options.projection);
          return originalFindOne(filter, options);
        },
      };
    });
    assert.deepEqual(await getRecapShareMeta(id), { year: 2025 });
    assert.deepEqual(queries, [{ _id: 0, year: 1, stats: 1 }]);
    t.mock.restoreAll();

    const expiry = stored.expiresAt.getTime();
    assert.equal(await createRecapShare(2025, image), id);
    assert.equal((await snapshots.findOne({ contentHash: stored.contentHash }))?.expiresAt.getTime(), expiry,
      'sharing again must not extend an existing public link lifetime');
    const changed = await createRecapShare(2025, await png('black'));
    const differentYear = await createRecapShare(2026, image);
    assert.notEqual(changed, id);
    assert.notEqual(differentYear, id);
    assert.deepEqual(await getRecapShareMeta(differentYear), { year: 2026 });
    const legacyOg = await getRecapShareImage(differentYear, 'og');
    assert.ok(legacyOg);
    const legacyInfo = await sharp(legacyOg).metadata();
    assert.deepEqual([legacyInfo.width, legacyInfo.height], [1200, 630]);
    assert.equal(await getRecapShareMeta('0'.repeat(32)), null);
    assert.equal(await getRecapShareImage('0'.repeat(32)), null);

    // Simulate a previously published poster and OG that contain old branding.
    const filter = { contentHash: stored.contentHash };
    await snapshots.updateOne(filter, { $set: { artworkVersion: 2,
      og: stored.png, stats: { memberName: 'ICONTTV 모아', messageCount: 8, activeDays: 3, streakDays: 2 },
    } });
    const migratedOg = await getRecapShareImage(id, 'og');
    const migratedCard = await getRecapShareImage(id);
    assert.ok(migratedOg && migratedCard);
    for (const [bytes, width, height] of [[migratedOg, 1200, 630], [migratedCard, 1080, 1180]] as const) {
      const meta = await sharp(bytes).metadata();
      assert.deepEqual([meta.width, meta.height], [width, height]);
      assert.notDeepEqual(bytes, image);
    }
    const upgraded = await snapshots.findOne(filter);
    assert.equal(upgraded?.expiresAt.getTime(), expiry);
    assert.deepEqual(Buffer.from(upgraded?.png.value()), migratedCard);
    assert.deepEqual(Buffer.from(upgraded?.og.value()), migratedOg);

    // Mongo TTL deletion is eventual: reads must reject a still-present expired document.
    await snapshots.updateOne({ contentHash: stored.contentHash }, { $set: { expiresAt: new Date(0) } });
    assert.equal(await getRecapShareMeta(id), null);
    assert.equal(await getRecapShareImage(id), null);
    const replacement = await createRecapShare(2025, image);
    assert.notEqual(replacement, id);
    assert.deepEqual(await getRecapShareImage(replacement), image);
    assert.equal(await snapshots.countDocuments({ contentHash: stored.contentHash }), 1);
    assert.equal(await getRecapShareImage(id), null);
    assert.deepEqual((await db.listCollections({}, { nameOnly: true }).toArray()).map(item => item.name),
      ['discordRecapShares'], 'sharing must not create or read a private recap/session collection');
  } finally {
    t.mock.restoreAll();
    try { await mongoose.connection.dropDatabase(); } finally { await mongoose.disconnect(); }
  }
});

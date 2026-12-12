import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';
import type { RecapCardData } from './memberReader';
import { renderRecapCard } from './image/memberCard';
import { renderHistoricalRecapPreview, renderRecapOg } from './image/memberOg';

export interface ShareMeta {
  year: number;
  memberName?: string;
  messageCount?: number;
  activeDays?: number;
  streakDays?: number;
}

// This collection is deliberately independent of recap/member and web-session data.
interface RecapShareSnapshot {
  _id: string;
  year: number;
  artworkVersion?: number;
  png: mongoose.mongo.Binary;
  og?: mongoose.mongo.Binary;
  stats?: Omit<ShareMeta, 'year'>;
  contentHash: string;
  expiresAt: Date;
}

const collectionName = 'discordRecapShares';
const artworkVersion = 3;
const lifetimeMs = 30 * 24 * 60 * 60 * 1000;
const maxPngBytes = 8 * 1024 * 1024;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const initialized = new WeakMap<mongoose.mongo.Db, Promise<void>>();

function collection() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected');
  return db.collection<RecapShareSnapshot>(collectionName);
}

async function ensureIndexes(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected');
  let ready = initialized.get(db);
  if (!ready) {
    ready = db.collection<RecapShareSnapshot>(collectionName).createIndexes([
      { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: 'expiresAt_ttl' },
      { key: { contentHash: 1 }, unique: true, name: 'contentHash_unique' },
    ]).then(() => undefined).catch(error => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, ready);
  }
  await ready;
}

export async function publishRecapCard(recap: RecapCardData): Promise<string> {
  const [png, og] = await Promise.all([renderRecapCard(recap), renderRecapOg(recap)]);
  const { memberName, messageCount, activeDays, streakDays } = recap;
  return createRecapShare(recap.year, png, { og, stats: { memberName, messageCount, activeDays, streakDays } });
}

export async function createRecapShare(year: number, png: Buffer, preview?: { og: Buffer; stats: Omit<ShareMeta, 'year'> }): Promise<string> {
  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new RangeError('Invalid recap year');
  }
  if (!Buffer.isBuffer(png) || png.length <= pngSignature.length || png.length >= maxPngBytes ||
    !png.subarray(0, pngSignature.length).equals(pngSignature)) {
    throw new RangeError('Recap snapshot must be a PNG smaller than 8 MiB');
  }
  const metadata = await sharp(png, { limitInputPixels: 16 * 1024 * 1024 }).metadata();
  if (metadata.format !== 'png' || !metadata.width || !metadata.height) {
    throw new Error('Invalid recap PNG');
  }

  await ensureIndexes();
  const snapshots = collection();
  const now = new Date();
  const hash = createHash('sha256').update(`${artworkVersion}:${year}:`).update(png);
  if (preview) hash.update(preview.og).update(JSON.stringify(preview.stats));
  const contentHash = hash.digest('hex');
  // TTL cleanup is asynchronous. Remove an expired duplicate before inserting a new link.
  await snapshots.deleteOne({ contentHash, expiresAt: { $lte: now } });
  const snapshot: RecapShareSnapshot = {
    _id: randomBytes(16).toString('hex'),
    year,
    artworkVersion,
    png: new mongoose.mongo.Binary(png),
    ...(preview ? { og: new mongoose.mongo.Binary(preview.og), stats: preview.stats } : {}),
    contentHash,
    expiresAt: new Date(now.getTime() + lifetimeMs),
  };
  try {
    const stored = await snapshots.findOneAndUpdate(
      { contentHash },
      { $setOnInsert: snapshot },
      { upsert: true, returnDocument: 'after', projection: { _id: 1 } }
    );
    return stored!._id;
  } catch (error) {
    // Concurrent upserts may race on the unique content key; reuse the winner.
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
    const existing = await snapshots.findOne(
      { contentHash, expiresAt: { $gt: now } }, { projection: { _id: 1 } }
    );
    if (!existing) throw error;
    return existing._id;
  }
}

export async function getRecapShareMeta(id: string): Promise<ShareMeta | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  const snapshot = await collection().findOne(
    { _id: id, expiresAt: { $gt: new Date() } },
    { projection: { _id: 0, year: 1, stats: 1 } }
  );
  return snapshot ? { year: snapshot.year, ...snapshot.stats } : null;
}

export async function getRecapShareImage(id: string, kind: 'card' | 'og' = 'card'): Promise<Buffer | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  const snapshots = collection();
  const field = kind === 'card' ? 'png' : 'og';
  const snapshot = await snapshots.findOne(
    { _id: id, expiresAt: { $gt: new Date() } },
    { projection: { _id: 0, year: 1, stats: 1, artworkVersion: 1,
      [field]: { $cond: [{ $eq: ['$artworkVersion', artworkVersion] }, `$${field}`, '$$REMOVE'] } } }
  );
  if (!snapshot) return null;
  if (snapshot.artworkVersion !== artworkVersion) {
    // Old PNG pixels have baked-in lettering. Rebuild once from public facts only;
    // do not OCR old images, access private records or extend a share's lifetime.
    const meta = { year: snapshot.year, ...snapshot.stats };
    const [png, og] = await Promise.all([
      renderHistoricalRecapPreview(meta, 'card'), renderHistoricalRecapPreview(meta, 'og'),
    ]);
    await snapshots.updateOne({ _id: id, artworkVersion: { $ne: artworkVersion }, expiresAt: { $gt: new Date() } },
      { $set: { png: new mongoose.mongo.Binary(png), og: new mongoose.mongo.Binary(og), artworkVersion } });
    return kind === 'card' ? png : og;
  }
  const binary = snapshot[field];
  if (!binary) {
    if (kind === 'card') return null;
    // Old shares contain only the published poster. Never reopen a member's private recap.
    const card = await getRecapShareImage(id);
    if (!card) return null;
    const og = await sharp(card).resize(1200, 630, { fit: 'contain', background: '#09090E' }).png().toBuffer();
    await collection().updateOne({ _id: id, og: { $exists: false }, expiresAt: { $gt: new Date() } },
      { $set: { og: new mongoose.mongo.Binary(og) } });
    return og;
  }
  const bytes = binary.value();
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

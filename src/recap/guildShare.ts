import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import sharp from 'sharp';
import type { GuildRecapView } from './guildReader';
import { guildRecapLabel, renderGuildRecapCard, renderGuildRecapOg } from './image/guildCard';
import type { GuildRecapPublicData } from './image/guildCard';

export type GuildRecapShareMeta = GuildRecapPublicData;
export interface PublishedGuildRecap { id: string; expiresAt: Date }
interface GuildShareSnapshot {
  _id: string;
  scopeHash: string;
  contentHash: string;
  meta: GuildRecapShareMeta;
  card: mongoose.mongo.Binary;
  og: mongoose.mongo.Binary;
  expiresAt: Date;
}
const lifetimeMs = 30 * 24 * 60 * 60 * 1000;
const collectionName = 'discordGuildRecapShares';
const initialized = new WeakMap<mongoose.mongo.Db, Promise<void>>();

function collection() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected');
  return db.collection<GuildShareSnapshot>(collectionName);
}

async function ensureIndexes(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('MongoDB is not connected');
  let ready = initialized.get(db);
  if (!ready) {
    ready = db.collection<GuildShareSnapshot>(collectionName).createIndexes([
      { key: { expiresAt: 1 }, expireAfterSeconds: 0, name: 'expiresAt_ttl' },
      { key: { scopeHash: 1, contentHash: 1 }, unique: true, name: 'scope_content_unique' },
    ]).then(() => undefined).catch(error => { initialized.delete(db); throw error; });
    initialized.set(db, ready);
  }
  await ready;
}

/** Consent covers this fixed aggregate allowlist, not topics, links, portraits or archive fields. */
export function guildRecapPublicData(recap: GuildRecapView): GuildRecapPublicData {
  const positive = (value: number) => Number.isFinite(value) && value > 0;
  const channel = recap.topChannelsByMessages[0] ?? recap.messages.topChannels[0];
  const topChannel = channel && positive(channel.count) && channel.channelName ? guildRecapLabel(channel.channelName.replace(/^#+/, '').trim(), 28) : '';
  const buckets = [{ start: 0, end: 5 }, { start: 6, end: 11 }, { start: 12, end: 17 }, { start: 18, end: 20 }, { start: 21, end: 23 }];
  const totals = buckets.map(({ start, end }) => recap.messages.weekdayHourCounts.reduce((sum, value, index) => index % 24 >= start && index % 24 <= end && positive(value) ? sum + value : sum, 0));
  const peak = Math.max(...totals);
  const period = ['새벽', '아침', '점심', '저녁', '밤'][totals.indexOf(peak)];
  const broadcastMs = recap.voice.streaming.durationMs + recap.voice.selfVideo.durationMs;
  const emoji = recap.messages.topEmoji[0];
  const title = recap.analysis ? guildRecapLabel(recap.analysis.typeLabel, 48) : '';
  return {
    year: recap.yyyy,
    guildName: guildRecapLabel(recap.guildName, 40) || 'SERVER',
    ...(positive(recap.messages.total) ? { messageCount: recap.messages.total } : {}),
    ...(positive(recap.activeAuthors) ? { activeAuthors: recap.activeAuthors } : {}),
    ...(topChannel ? { topChannel } : {}),
    ...(peak > 0 ? { peakHours: period } : {}),
    ...(positive(broadcastMs) ? { broadcastMs } : {}),
    ...(title ? { title } : {}),
    ...(emoji && positive(emoji.count) ? { popularEmoji: { name: guildRecapLabel(emoji.label || emoji.emoji, 24), count: emoji.count } } : {}),
  };
}

/** Only Discord emoji IDs become requests; redirects and arbitrary archive URLs never do. */
export async function fetchGuildRecapEmoji(imageUrl: string | null, fetcher: typeof fetch = fetch): Promise<Buffer | undefined> {
  const match = imageUrl && /^https:\/\/cdn\.discordapp\.com\/emojis\/(\d{1,22})\.(?:webp|gif)$/.exec(imageUrl);
  if (!match) return undefined;
  try {
    const response = await fetcher(`https://cdn.discordapp.com/emojis/${match[1]}.webp?size=128&animated=false`, {
      redirect: 'error', signal: AbortSignal.timeout(2500),
    });
    if (!response.ok || !response.body) { await response.body?.cancel(); return undefined; }
    if (!/^image\/(?:webp|png|gif)(?:;|$)/i.test(response.headers.get('content-type') ?? '') || Number(response.headers.get('content-length')) > 256 * 1024) {
      await response.body.cancel(); return undefined;
    }
    const chunks: Uint8Array[] = [];
    let length = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 256 * 1024) { await reader.cancel(); return undefined; }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    return await sharp(Buffer.concat(chunks, length), { animated: false, limitInputPixels: 1024 * 1024 })
      .resize(128, 128, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
  } catch {
    // Deleted emoji, CDN failures and invalid image bytes intentionally fall back to its name.
    return undefined;
  }
}

export async function publishGuildRecap(guildId: string, recap: GuildRecapView): Promise<PublishedGuildRecap> {
  if (!guildId || !Number.isInteger(recap.yyyy) || recap.yyyy < 1 || recap.yyyy > 9999) throw new RangeError('Invalid guild recap scope');
  const meta = guildRecapPublicData(recap);
  const scopeHash = createHash('sha256').update(guildId).digest('hex');
  const contentHash = createHash('sha256').update('guild-artwork:1:').update(JSON.stringify(meta)).digest('hex');
  await ensureIndexes();
  const snapshots = collection();
  const now = new Date();
  const filter = { scopeHash, contentHash };
  const existing = await snapshots.findOne({ ...filter, expiresAt: { $gt: now } }, { projection: { _id: 1, expiresAt: 1 } });
  if (existing) return { id: existing._id, expiresAt: existing.expiresAt };
  const emoji = await fetchGuildRecapEmoji(recap.messages.topEmoji[0]?.imageUrl ?? null);
  const [card, og] = await Promise.all([renderGuildRecapCard(meta, emoji), renderGuildRecapOg(meta, emoji)]);
  const snapshot: GuildShareSnapshot = {
    _id: randomBytes(16).toString('hex'), scopeHash, contentHash, meta,
    card: new mongoose.mongo.Binary(card), og: new mongoose.mongo.Binary(og),
    expiresAt: new Date(now.getTime() + lifetimeMs),
  };
  await snapshots.deleteOne({ ...filter, expiresAt: { $lte: now } });
  try {
    const stored = await snapshots.findOneAndUpdate(filter, { $setOnInsert: snapshot }, { upsert: true, returnDocument: 'after', projection: { _id: 1, expiresAt: 1 } });
    return { id: stored!._id, expiresAt: stored!.expiresAt };
  } catch (error) {
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
    const winner = await snapshots.findOne({ ...filter, expiresAt: { $gt: now } }, { projection: { _id: 1, expiresAt: 1 } });
    if (!winner) throw error;
    return { id: winner._id, expiresAt: winner.expiresAt };
  }
}

export async function getGuildRecapShareMeta(id: string): Promise<GuildRecapShareMeta | null> {
  if (!/^[a-f0-9]{32}$/.test(id)) return null;
  const snapshot = await collection().findOne({ _id: id, expiresAt: { $gt: new Date() } }, { projection: { _id: 0, meta: 1 } });
  return snapshot?.meta ?? null;
}

export async function getGuildRecapShareImage(id: string, kind: 'card' | 'og' = 'card'): Promise<Buffer | null> {
  if (!/^[a-f0-9]{32}$/.test(id)) return null;
  const snapshot = await collection().findOne({ _id: id, expiresAt: { $gt: new Date() } }, { projection: { _id: 0, [kind]: 1 } });
  if (!snapshot) return null;
  const bytes = snapshot[kind].value();
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

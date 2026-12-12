import mongoose, { Model } from 'mongoose';
import { Command } from 'commander';
import { config } from '../../config';
import MessageModel from '../../database/model/MessageModel';
import VoiceStateModel from '../../database/model/VoiceStateModel';
import type { MessageRow, VoiceRow } from './stats';
import { kstYearRange } from './stats';
import { preflightRecap } from './preflight';
import logger from '../../lib/logger';

type RecapMode = 'stats' | 'ai';

export interface PerGuildInput {
  yyyy: number;
  guildId: string;
  generatedAt: Date;
  mode?: RecapMode;
  textModel?: string;
  progress?: (message: string) => void;
  messages: AsyncIterable<MessageRow>;
  voices: AsyncIterable<VoiceRow>;
}

interface RecapKey { yyyy: number; guildId: string; memberId?: string; generatedAt: Date }
type Build<T> = (input: PerGuildInput) => AsyncIterable<T>;

// Historical archives used an object keyed by emoji identifier, before the entry array.
const reactionEntries = {
  $cond: [
    { $isArray: '$reactions' }, '$reactions',
    { $map: {
      input: { $objectToArray: { $ifNull: ['$reactions', {}] } }, as: 'pair',
      in: { $mergeObjects: ['$$pair.v', { legacyIdentifier: '$$pair.k' }] },
    } },
  ],
};

// Prefer the archived MIME type. Older attachments sometimes only have a filename.
const attachments = { $ifNull: ['$attachments', []] };
const imageCount = { $size: { $filter: { input: attachments, as: 'a', cond: {
  $let: {
    vars: { mime: { $ifNull: ['$$a.contentType', { $ifNull: ['$$a.content_type', ''] }] } },
    in: { $cond: [
      { $ne: ['$$mime', ''] },
      { $regexMatch: { input: '$$mime', regex: '^image/', options: 'i' } },
      { $regexMatch: { input: { $ifNull: ['$$a.name', { $ifNull: ['$$a.filename', ''] }] },
        regex: '\\.(?:png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|svg)$', options: 'i' } },
    ] },
  },
} } } };

// A separate media count preserves the historical image-only upload counters.
const mediaCount = { $add: [
  { $size: { $filter: { input: attachments, as: 'a', cond: {
    $let: {
      vars: { mime: { $ifNull: ['$$a.contentType', { $ifNull: ['$$a.content_type', ''] }] } },
      in: { $cond: [
        { $ne: ['$$mime', ''] },
        { $regexMatch: { input: '$$mime', regex: '^(?:image|video|audio)/', options: 'i' } },
        { $regexMatch: { input: { $ifNull: ['$$a.name', { $ifNull: ['$$a.filename', ''] }] },
          regex: '\\.(?:png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|svg|mp4|webm|mov|m4v|mkv|avi|mp3|m4a|wav|ogg|opus|flac|aac)$', options: 'i' } },
      ] },
    },
  } } } },
  { $size: { $filter: { input: { $ifNull: ['$embeds', []] }, as: 'e', cond: {
    $or: [
      { $in: ['$$e.type', ['image', 'video', 'gifv', 'audio']] },
      { $ne: [{ $ifNull: ['$$e.image.url', ''] }, ''] },
      { $ne: [{ $ifNull: ['$$e.video.url', ''] }, ''] },
    ],
  } } } },
] };

type Progress = (message: string) => void;

async function* reportRows<T>(rows: AsyncIterable<T>, label: string, progress?: Progress) {
  progress?.(`${label} 집계 시작`);
  let count = 0;
  for await (const row of rows) {
    yield row;
    if (++count % 10000 === 0) progress?.(`${label} ${count}건 처리`);
  }
  progress?.(`${label} 집계 완료 (${count}건)`);
}

async function* inputs(yyyy: number, generatedAt: Date, mode: RecapMode, progress?: Progress, textModel?: string): AsyncGenerator<PerGuildInput> {
  const { start, end } = kstYearRange(yyyy);
  const messageFilter = { createdAt: { $gte: start, $lt: end }, isDeleted: { $ne: true } };
  const cutoff = generatedAt < end ? generatedAt : end;
  const voiceFilter = {
    streamType: { $in: ['streaming', 'selfVideo'] },
    streamingStartAt: { $type: 'date' as const, $lt: cutoff },
    $or: [
      { isStreaming: false, streamingEndAt: { $gt: start }, $expr: { $lt: ['$streamingStartAt', '$streamingEndAt'] } },
      { isStreaming: true, streamingEndAt: null },
    ],
  };
  progress?.('대상 길드 조회 중');
  const [authors, broadcasters] = await Promise.all([
    MessageModel.distinct('guildId', messageFilter),
    cutoff > start ? VoiceStateModel.distinct('guildId', voiceFilter) : [],
  ]);
  const guilds = new Set([...authors, ...broadcasters]);
  // Archives can contain unscoped messages or sessions; neither belongs to a guild recap.
  for (const id of guilds) {
    if (typeof id !== 'string' || !id.trim()) guilds.delete(id);
  }
  progress?.(`대상 길드 ${guilds.size}개`);
  let index = 0;
  for (const guildId of guilds) {
    progress?.(`길드 ${++index}/${guilds.size} 집계 시작 (ID ${guildId})`);
    // Keep reaction senders and attachment contents out of the projection.
    const messages = MessageModel.aggregate<MessageRow>([
      { $match: { guildId, ...messageFilter } },
      { $project: {
        _id: 0, guildId: 1, senderId: 1, channelId: 1, messageId: 1, createdAt: 1,
        guildName: 1, channelName: 1, senderName: 1,
        text: '$message',
        messageType: 1,
        ...(mode !== 'stats' ? {
          embeddingModel: '$EMBEDDING_MODEL',
          topicText: '$EMBEDDING_INPUT',
          embedding: { $cond: [{ $eq: ['$EMBEDDING_STATUS', false] }, null, '$EMBEDDING'] },
        } : {}),
        attachmentCount: { $size: attachments }, imageCount, mediaCount,
        reactions: { $map: { input: reactionEntries, as: 'r', in: {
          emoji: { $ifNull: ['$$r.emoji.identifier', { $ifNull: ['$$r.legacyIdentifier', '$$r.emoji.name'] }] },
          count: { $ifNull: ['$$r.count', { $size: { $ifNull: ['$$r.senders', []] } }] },
        } } },
      } },
      { $sort: { createdAt: 1, channelId: 1, messageId: 1 } },
    ]).allowDiskUse(true).cursor();
    const voices = VoiceStateModel.aggregate<VoiceRow>([
      { $match: { guildId, ...voiceFilter, $expr: { $gt: [cutoff, start] } } },
      { $project: {
        _id: 0, guildId: 1, memberId: 1, channelId: 1, streamType: 1,
        guildName: 1, channelName: 1, memberName: 1,
        start: { $toLong: { $max: ['$streamingStartAt', start] } },
        end: { $toLong: { $min: [{ $ifNull: ['$streamingEndAt', cutoff] }, cutoff] } },
        startedThisYear: { $gte: ['$streamingStartAt', start] },
      } },
      { $sort: { start: 1, end: 1, memberId: 1 } },
    ]).allowDiskUse(true).cursor();
    try {
      yield { yyyy, generatedAt, guildId, mode, progress, textModel,
        messages: reportRows(messages, '메시지', progress),
        voices: reportRows(voices, '화면 공유·카메라', progress),
      };
    } finally {
      await Promise.all([messages.close(), voices.close()]);
    }
  }
}

// One staging collection per output/year also excludes concurrent writers to that scope.
// $merge publishes validated batches on standalone Mongo as well as replica sets.
async function rebuildYear<T extends RecapKey>(yyyy: number, model: Model<T>, build: Build<T>, mode: RecapMode, progress: Progress, textModel?: string) {
  const db = mongoose.connection.db!;
  const name = model.collection.name;
  const member = Boolean(model.schema.path('memberId'));
  const stage = db.collection(`${name}_building_${yyyy}`);
  const lock = new mongoose.Types.ObjectId('000000000000000000000000');
  progress?.('임시 컬렉션 잠금 및 인덱스 준비 중');
  await stage.insertOne({ _id: lock });
  try {
    await model.createIndexes();
    const generatedAt = new Date();
    const batch: mongoose.mongo.Document[] = [];
    const batchSize = 500;
    let count = 0;
    for await (const input of inputs(yyyy, generatedAt, mode, progress, textModel)) {
      for await (const record of build(input)) {
        const doc = new model(record);
        const error = doc.validateSync();
        if (error) throw error;
        batch.push(doc.toObject());
        count++;
        if (batch.length === batchSize) {
          await stage.insertMany(batch);
          progress?.(`임시 컬렉션에 ${count}건 저장`);
          batch.length = 0;
        }
      }
    }
    if (batch.length) await stage.insertMany(batch);
    const on = member ? ['yyyy', 'guildId', 'memberId'] : ['yyyy', 'guildId'];
    progress?.(`검증된 ${count}건 최종 반영 중`);
    await stage.aggregate([
      { $match: { _id: { $ne: lock } } },
      { $unset: '_id' },
      { $merge: { into: name, on, whenMatched: 'replace', whenNotMatched: 'insert' } },
    ]).toArray();
    progress?.(`${yyyy}년의 이전 결과 정리 중`);
    await db.collection(name).deleteMany({ yyyy, generatedAt: { $ne: generatedAt } });
    return count;
  } finally {
    await stage.drop();
  }
}

export async function runRecap<T extends RecapKey>(scope: 'guild' | 'member', model: Model<T>, build: Build<T>) {
  const cli = new Command(`recap:${scope}`)
    .description(`${scope === 'guild' ? '길드' : '멤버'} 연간 리캡을 한국 시간 기준으로 재생성합니다.`)
    .requiredOption('--year <yyyy>', '재생성할 네 자리 연도')
    .option('--ai', '임베딩 발췌문과 같은 작성자의 앞뒤 2분 메시지를 LLM에 보내 리캡 생성');
  cli.parse();
  const { year, ai } = cli.opts<{ year: string; ai?: boolean }>();
  const mode: RecapMode = ai ? 'ai' : 'stats';
  if (!/^[1-9]\d{3}$/.test(year)) cli.error('--year에는 네 자리 연도를 지정하세요.');
  let lastPhase = '설정 확인';
  const progress: Progress = message => {
    lastPhase = message;
    process.stdout.write(`[recap:${scope} ${year}] ${message}\n`);
  };
  try {
    // --ai uses the same provider configuration as the bot's text LLM.
    if (!config.MONGODB_HOST || !config.MONGODB_PORT || !config.MONGODB_DATABASE) {
      throw new Error('MONGODB_HOST, MONGODB_PORT, MONGODB_DATABASE 설정이 필요합니다.');
    }
    const textModel = mode === 'stats' ? undefined : await preflightRecap(scope, progress);
    progress(`MongoDB 연결 중 (생성 모드: ${mode})`);
    await mongoose.connect(`mongodb://${config.MONGODB_HOST}:${config.MONGODB_PORT}`, {
      dbName: config.MONGODB_DATABASE, authSource: 'admin',
      user: config.MONGODB_USERNAME, pass: config.MONGODB_PASSWORD,
      autoCreate: false, autoIndex: false,
    });
    const count = await rebuildYear(Number(year), model, build, mode, progress, textModel);
    process.stdout.write(`${model.collection.name}: ${year}년 ${count}건 재생성\n`);
  } catch (error) {
    const message = `[recap:${scope} ${year}] ${lastPhase}: ${error instanceof Error ? error.message : String(error)}`;
    logger.error(message);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

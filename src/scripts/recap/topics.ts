import type { MessageRow } from './stats';

export interface TopicExcerpt {
  text: string;
  before: string[];
  after: string[];
}

export interface TopicAnchor extends TopicExcerpt {
  senderId: string;
  channelId: string;
  messageId: string;
  at: number;
}

export interface TopicCluster {
  count: number;
  channelId: string;
  messageId: string;
  excerpts: TopicExcerpt[];
  model: string;
  dimension: number;
}

const MAX_DIMENSION = 8192;
const MAX_CLUSTERS = 8;
const MIN_SIMILARITY = 0.75;
export const MAX_TOPIC_EXCERPTS = 12;
export const MAX_EXCERPT_LENGTH = 320;

export function sanitizeTopicExcerpt(text: string): string {
  return text
    .replace(/^#{1,3}\s+(?:TEXT|ATTACHMENT|COMPONENT|EMBED|FILE|TITLE|DESCRIPTION|NAME|CONTENT_TYPE)\s*$/gm, ' ')
    .replace(/(?:https?:|www\.)[^\s<>]*|<[@#:][^>\n]*(?:>|$)|\b[\w.%+-]{1,64}@[\w.-]+|@[^\s<>]*|\d{15,}/gim, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, MAX_EXCERPT_LENGTH);
}

// Bottom-k hash sampling of distinct, redacted excerpts avoids a bias towards the
// beginning of the year. Only selected anchors retain their minimal local metadata.
function sampleExcerpt(center: Center, text: string,
  row: Pick<MessageRow, 'senderId' | 'channelId' | 'messageId' | 'createdAt'>) {
  const excerpt = sanitizeTopicExcerpt(text);
  if (!excerpt || center.samples.some(sample => sample.anchor.text === excerpt)) return;
  let hash = 2166136261;
  for (let i = 0; i < excerpt.length; i++) hash = Math.imul(hash ^ excerpt.charCodeAt(i), 16777619);
  const rank = hash >>> 0;
  const index = center.samples.findIndex(sample => rank < sample.rank
    || (rank === sample.rank && excerpt < sample.anchor.text));
  if (index < 0 && center.samples.length === MAX_TOPIC_EXCERPTS) return;
  center.samples.splice(index < 0 ? center.samples.length : index, 0, {
    rank,
    anchor: {
      text: excerpt,
      before: [],
      after: [],
      senderId: row.senderId,
      channelId: row.channelId,
      messageId: row.messageId,
      at: row.createdAt.getTime(),
    },
  });
  if (center.samples.length > MAX_TOPIC_EXCERPTS) center.samples.pop();
}

interface Center {
  count: number;
  firstMessage: Pick<MessageRow, 'channelId' | 'messageId'>;
  mean: Float32Array;
  norm: number;
  samples: { rank: number; anchor: TopicAnchor }[];
}

/**
 * Deterministic for a fixed input order (the recap cursor uses chronological order).
 * Online cosine clustering retains at most eight running means per exact model and
 * dimension plus a bounded excerpt sample, never full histories or individual vectors.
 * Once full, new points go to the nearest center: counts remain exact,
 * but rare topics can mix. Different models/dimensions are never compared or merged.
 *
 * Memory is O(distinct model/dimension pairs * 8 * dimension), not O(messages).
 * Dimensions above 8192, blank models and nonfinite/zero vectors are rejected.
 * Counts include every accepted vector, even with no usable text. The denominator
 * for topic proportions is sum(finish().map(cluster => cluster.count)), including
 * clusters without excerpts; it is NOT all messages or just labeled clusters.
 */
export class RecapTopics {
  private partitions = new Map<string, Map<number, Center[]>>();

  add(model: string, vector: number[], text: string,
    row: Pick<MessageRow, 'senderId' | 'channelId' | 'messageId' | 'createdAt'>): void {
    if (typeof model !== 'string' || !model.trim() || !Array.isArray(vector)
      || vector.length === 0 || vector.length > MAX_DIMENSION) return;
    let scale = 0;
    for (const value of vector) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return;
      scale = Math.max(scale, Math.abs(value));
    }
    if (!scale) return;
    // Scale first: both very large finite and subnormal vectors are valid.
    let scaledSquares = 0;
    for (const value of vector) scaledSquares += (value / scale) ** 2;
    const scaledNorm = Math.sqrt(scaledSquares);
    let dimensions = this.partitions.get(model);
    if (!dimensions) {
      dimensions = new Map();
      this.partitions.set(model, dimensions);
    }
    let centers = dimensions.get(vector.length);
    if (!centers) {
      centers = [];
      dimensions.set(vector.length, centers);
    }
    let nearest: Center | undefined;
    let similarity = -Infinity;
    for (const center of centers) {
      let dot = 0;
      for (let i = 0; i < vector.length; i++) {
        dot += (vector[i] / scale / scaledNorm) * center.mean[i];
      }
      const cosine = center.norm ? dot / center.norm : -1;
      if (cosine > similarity) {
        similarity = cosine;
        nearest = center;
      }
    }
    if (!nearest || (similarity < MIN_SIMILARITY && centers.length < MAX_CLUSTERS)) {
      nearest = { count: 0, mean: new Float32Array(vector.length), norm: 0, samples: [],
        firstMessage: { channelId: row.channelId, messageId: row.messageId } };
      centers.push(nearest);
    }
    nearest.count++;
    let squares = 0;
    for (let i = 0; i < vector.length; i++) {
      nearest.mean[i] += (vector[i] / scale / scaledNorm - nearest.mean[i]) / nearest.count;
      squares += nearest.mean[i] ** 2;
    }
    nearest.norm = Math.sqrt(squares);
    if (text) sampleExcerpt(nearest, text, row);
  }

  *anchors(): Iterable<TopicAnchor> {
    for (const dimensions of this.partitions.values()) {
      for (const centers of dimensions.values()) {
        for (const center of centers) {
          for (const sample of center.samples) yield sample.anchor;
        }
      }
    }
  }

  finish(): TopicCluster[] {
    const clusters: TopicCluster[] = [];
    for (const [model, dimensions] of this.partitions) {
      for (const [dimension, centers] of dimensions) {
        for (const center of centers) {
          const representative = center.samples[0]?.anchor ?? center.firstMessage;
          clusters.push({
            count: center.count,
            channelId: representative.channelId,
            messageId: representative.messageId,
            excerpts: center.samples.map(({ anchor }) => ({
              text: anchor.text,
              before: [...anchor.before],
              after: [...anchor.after],
            })),
            model,
            dimension,
          });
        }
      }
    }
    return clusters.sort((a, b) => b.count - a.count
      || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0)
      || a.dimension - b.dimension);
  }
}

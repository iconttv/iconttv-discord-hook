import MessageModel from '../../database/model/MessageModel';
import { RecapTopics, sanitizeTopicExcerpt, TopicAnchor } from './topics';

const WINDOW_MS = 2 * 60 * 1000;
const QUERY_BATCH = 64;

// Only surviving bottom-k anchors need a lookup. Reuse the archive index on
// (guildId, channelId, createdAt, messageId); don't fetch embeddings or attachments.
export async function loadTopicContext(guildId: string, topics: RecapTopics) {
  const anchors = [...topics.anchors()];
  anchors.sort((a, b) => a.channelId.localeCompare(b.channelId) ||
    a.senderId.localeCompare(b.senderId) || a.at - b.at);
  for (let offset = 0; offset < anchors.length; offset += QUERY_BATCH) {
    const groups = new Map<string, TopicAnchor[]>();
    const ranges: { channelId: string; senderId: string; createdAt: { $gte: Date; $lte: Date } }[] = [];
    for (const anchor of anchors.slice(offset, offset + QUERY_BATCH)) {
      const { channelId, senderId, at } = anchor;
      const key = `${channelId}:${senderId}`;
      const group = groups.get(key);
      if (group) group.push(anchor);
      else groups.set(key, [anchor]);
      const previous = ranges[ranges.length - 1];
      if (previous && previous.channelId === channelId && previous.senderId === senderId &&
          at - WINDOW_MS <= previous.createdAt.$lte.getTime()) {
        previous.createdAt.$lte = new Date(at + WINDOW_MS);
      } else {
        ranges.push({ channelId, senderId, createdAt: { $gte: new Date(at - WINDOW_MS), $lte: new Date(at + WINDOW_MS) } });
      }
    }
    const cursor = MessageModel.find({ guildId, isDeleted: { $ne: true }, $or: ranges },
      { _id: 0, senderId: 1, channelId: 1, createdAt: 1, messageId: 1, message: 1 })
      .sort({ createdAt: 1, messageId: 1 }).lean().cursor();
    try {
      for await (const row of cursor) {
        if (!row.message || !row.createdAt) continue;
        const at = row.createdAt.getTime();
        const group = groups.get(`${row.channelId}:${row.senderId}`)!;
        let excerpt: string | undefined;
        for (const anchor of group) {
          if (anchor.at > at + WINDOW_MS) break;
          if (anchor.at < at - WINDOW_MS || row.messageId === anchor.messageId) continue;
          excerpt ??= sanitizeTopicExcerpt(row.message);
          if (!excerpt) break;
          // A BSON date only resolves milliseconds; messageId breaks ties as in the cursor.
          const before = at < anchor.at || (at === anchor.at && row.messageId < anchor.messageId);
          (before ? anchor.before : anchor.after).push(excerpt);
        }
      }
    } finally {
      await cursor.close();
    }
  }
}

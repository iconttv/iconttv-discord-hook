import { Schema } from 'mongoose';
import type { DistinctiveWord } from '../../recap/model';

const stopwords = new Set((
  'a an the and or but if then else as at by for from in into of on onto to with without ' +
  'about above after again against all also am are aren is isn was wasn were weren be been being ' +
  'because before below between both can cannot could couldn did didn do does doesn doing don ' +
  'down during each few further had hadn has hasn have haven having he her here hers herself him ' +
  'himself his how i im ive id ill is it its itself just let lets me more most my myself no nor not ' +
  'now off once only other our ours ourselves out over own same she should shouldn so some such ' +
  'than that thats the their theirs them themselves there theres these they this those through ' +
  'too under until up us very want was we well what whats when where which while who whom why ' +
  'will won would wouldn you your yours yourself yourselves yeah yes yep nope okay ok lol lmao ' +
  'haha hahaha http https www com net org discord null undefined true false ' +
  '그리고 그러나 그래서 그러면 그래도 그런데 그럼 그냥 정말 진짜 너무 아주 조금 많이 ' +
  '이거 그거 저거 이것 그것 저것 이런 그런 저런 이렇게 그렇게 저렇게 여기 거기 저기 ' +
  '지금 오늘 내일 어제 이번 다음 아까 나중 이제 아직 벌써 다시 계속 항상 모두 전부 ' +
  '나는 내가 나를 나의 저는 제가 저를 저의 너는 네가 너의 우리 우리는 우리가 저희 ' +
  '누가 누구 무엇 무슨 뭔가 뭐가 어떤 어떻게 왜냐면 때문에 만큼 하고 하는 하면 하니 ' +
  '하다 했다 했어 했어요 합니다 하는데 했는데 있다 있어 있어요 있습니다 없다 없어 ' +
  '없어요 없습니다 아니다 아니 아니요 아님 맞아 맞아요 네 예 응 음 어 아 오 와 헐 ' +
  '좋아 좋아요 좋다 되는 되고 되면 된다 됐다 같은 같다 같아 같아요 입니다 인데 ' +
  '에게 에서 까지 부터 으로 으로는 이랑 라고 라는 하고도 이건 그건 저건 이게 그게 ' +
  '저게 것은 것이 것을 것도 수가 거야 거예요 감사합니다 고마워 죄송합니다'
).split(/\s+/));

/**
 * Lexical normalization for distinctive words, not a name/anonymization detector.
 * Returns unique NFKC/lowercase English or Hangul words (2–32 characters).
 * Korean surface forms are retained: this is deliberately not a morphological stemmer.
 * Transport identifiers, code, links, markup, mixed numeric IDs and trivial words are
 * excluded before counting. No input text is retained by the vocabulary aggregator.
 */
export function tokenizeRecapText(text: string): string[] {
  const cleaned = text.normalize('NFKC').toLowerCase()
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*(?:`|$)/g, ' ')
    .replace(/!?\[[^\]\n]*\]\([^\n)]*\)/g, ' ')
    .replace(/(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>]+/g, ' ')
    .replace(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/g, ' ')
    .replace(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/:?#][^\s<>]*)?/g, ' ')
    .replace(/<[^>\n]*(?:>|$)/g, ' ')
    .replace(/(?:@|#)[a-z0-9_가-힣-]+/g, ' ')
    .replace(/&(?:#[0-9]+|#x[0-9a-f]+|[a-z]+);/g, ' ')
    .replace(/:[a-z0-9_+-]+:/g, ' ')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, ' ');
  const candidates = cleaned.match(/[a-z0-9_가-힣ㄱ-ㅎㅏ-ㅣ]+/g) ?? [];
  const words = new Set<string>();
  for (const word of candidates) {
    if (word.length < 2 || word.length > 32 || stopwords.has(word)) continue;
    if (!/^[a-z가-힣]+$/.test(word) || /^(.)\1+$/.test(word)) continue;
    if (/^[a-f]{16,}$/.test(word)) continue;
    words.add(word);
  }
  return [...words];
}

interface Corpus {
  messages: number;
  words: Map<string, number>;
}

/**
 * One instance must contain exactly one guild/year, including all its members.
 * Denominators are messages with at least one eligible token; empty/filtered messages
 * and members without such a corpus contribute nothing. Each word counts at most
 * once per message, so repeating it in one message cannot boost its frequency.
 *
 * finish compares the member against the pooled corpus of every OTHER member by
 * exact subtraction from guild totals. A word needs three member messages and a
 * strictly higher unsmoothed prevalence than peers. Score is the positive log2
 * ratio of Jeffreys-smoothed document prevalences:
 * ((memberCount + .5) / (memberMessages + 1)) /
 * ((otherCount + .5) / (otherMessages + 1)).
 * Smoothing keeps peer-absent words finite; no corpus means no comparison/result.
 * Publishes at most ten words, ordered by score, member count, then lexical order.
 * State contains only member IDs, words and integer counts, never message text.
 */
export class GuildVocabulary {
  private readonly members = new Map<string, Corpus>();
  private readonly words = new Map<string, number>();
  private messages = 0;

  add(memberId: string, text: string): void {
    const words = tokenizeRecapText(text);
    if (words.length === 0) return;
    let corpus = this.members.get(memberId);
    if (!corpus) {
      corpus = { messages: 0, words: new Map() };
      this.members.set(memberId, corpus);
    }
    corpus.messages++;
    this.messages++;
    for (const word of words) {
      corpus.words.set(word, (corpus.words.get(word) ?? 0) + 1);
      this.words.set(word, (this.words.get(word) ?? 0) + 1);
    }
  }

  finish(memberId: string): DistinctiveWord[] {
    const corpus = this.members.get(memberId);
    if (!corpus || corpus.messages < 3) return [];
    const otherMessages = this.messages - corpus.messages;
    if (otherMessages === 0) return [];
    const result: DistinctiveWord[] = [];
    for (const [word, memberCount] of corpus.words) {
      if (memberCount < 3) continue;
      const otherCount = this.words.get(word)! - memberCount;
      if (memberCount * otherMessages <= otherCount * corpus.messages) continue;
      const score = Math.log2(
        ((memberCount + 0.5) / (corpus.messages + 1)) /
        ((otherCount + 0.5) / (otherMessages + 1))
      );
      if (score <= 0) continue;
      result.push({ word, memberCount, otherCount, memberMessages: corpus.messages, otherMessages, score });
      result.sort((a, b) => b.score - a.score || b.memberCount - a.memberCount ||
        (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));
      if (result.length > 10) result.pop();
    }
    return result;
  }
}

export const distinctiveWordSchema = new Schema({
  word: String,
  memberCount: Number,
  otherCount: Number,
  memberMessages: Number,
  otherMessages: Number,
  score: Number,
}, { _id: false });

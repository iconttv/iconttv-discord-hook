import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GuildVocabulary, tokenizeRecapText } from '../../src/scripts/recap/words';

test('normalizes Korean and English and deduplicates per-message vocabulary', () => {
  assert.deepEqual(
    tokenizeRecapText('ＰＹＴＨＯＮ Python python **개발** 개발 게임!'),
    ['python', '개발', '게임']
  );
});

test('removes transport data, code, markup, IDs, stopwords and trivial tokens', () => {
  const text = [
    'https://private.example.com/sensitive www.secret.org/path private.example.net/path ftp://private.org',
    'some.person+secret@example.com <@123456789012345678> <@!123456789012345678>',
    '<@&123456789012345678> <#123456789012345678> <:secret:123456789012345678>',
    '<a:private:123456789012345678> <t:1234567890:F> @private_user #private-channel',
    '```ts\nconst privateKey = "secret";\n``` `privateInline` [private label](https://private.org)',
    '<script> &amp; &#123; &#x123; :private_emoji:',
    '123456789012345678 abc123 user_name aaaaa ㅋㅋㅋㅋ ㅠㅠ x the and 그리고 그냥',
    'abcdeabc-deab-cdea-bcde-abcdeabcdeab 개발 Python',
  ].join(' ');
  assert.deepEqual(tokenizeRecapText(text), ['개발', 'python']);
  assert.deepEqual(tokenizeRecapText('```private unclosed code'), []);
  assert.deepEqual(tokenizeRecapText('`private unclosed code'), []);
});

test('uses exact pooled other-member document frequencies and eligible-message denominators', () => {
  const vocabulary = new GuildVocabulary();
  for (let i = 0; i < 3; i++) vocabulary.add('member', 'Python PYTHON python 개발');
  vocabulary.add('member', '게임');
  vocabulary.add('peer-a', 'python 게임');
  vocabulary.add('peer-a', '음악');
  vocabulary.add('peer-b', '음악');
  vocabulary.add('empty-peer', '<@123456789012345678> https://example.com');
  vocabulary.add('member', 'ㅋㅋㅋㅋ');
  const result = vocabulary.finish('member');
  assert.deepEqual(result.map(({ word }) => word), ['개발', 'python']);
  assert.deepEqual(result[0], {
    word: '개발', memberCount: 3, otherCount: 0,
    memberMessages: 4, otherMessages: 3,
    score: Math.log2(((3 + 0.5) / (4 + 1)) / ((0 + 0.5) / (3 + 1))),
  });
  assert.deepEqual(result[1], {
    word: 'python', memberCount: 3, otherCount: 1,
    memberMessages: 4, otherMessages: 3,
    score: Math.log2(((3 + 0.5) / (4 + 1)) / ((1 + 0.5) / (3 + 1))),
  });
  // finish neither consumes nor mutates the shared guild corpus.
  assert.deepEqual(vocabulary.finish('member'), result);
});

test('a repeated lone message is not enough evidence for a distinctive word', () => {
  const vocabulary = new GuildVocabulary();
  vocabulary.add('member', 'python '.repeat(1000));
  vocabulary.add('member', '개발');
  vocabulary.add('member', '개발');
  for (let i = 0; i < 3; i++) vocabulary.add('peer', '게임');
  assert.deepEqual(vocabulary.finish('member'), []);
});

test('requires a real peer corpus and does not reward equal or lower prevalence', () => {
  const vocabulary = new GuildVocabulary();
  for (let i = 0; i < 3; i++) vocabulary.add('member', 'python');
  vocabulary.add('empty-peer', 'the ㅋㅋㅋㅋ 123456789');
  assert.deepEqual(vocabulary.finish('member'), []);
  assert.deepEqual(vocabulary.finish('empty-peer'), []);
  assert.deepEqual(vocabulary.finish('unknown'), []);
  for (let i = 0; i < 3; i++) vocabulary.add('peer', 'python');
  assert.deepEqual(vocabulary.finish('member'), []);
  vocabulary.add('member', '게임');
  assert.deepEqual(vocabulary.finish('member'), []);
});

test('publishes at most ten words with deterministic lexical ties independent of input order', () => {
  const terms = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot',
    'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
  const first = new GuildVocabulary();
  const second = new GuildVocabulary();
  for (let i = 0; i < 3; i++) {
    first.add('member', terms.join(' '));
    second.add('member', [...terms].reverse().join(' '));
    first.add('peer', '음악');
    second.add('peer', '음악');
  }
  assert.deepEqual(first.finish('member').map(({ word }) => word), [...terms].sort().slice(0, 10));
  assert.deepEqual(first.finish('member'), second.finish('member'));
});

test('separate guild/year instances never share vocabulary or denominators', () => {
  const first = new GuildVocabulary();
  const second = new GuildVocabulary();
  for (let i = 0; i < 3; i++) {
    first.add('member', 'python');
    first.add('peer', '음악');
    second.add('member', 'python');
    second.add('peer', 'python');
  }
  assert.equal(first.finish('member')[0].word, 'python');
  assert.deepEqual(second.finish('member'), []);
});

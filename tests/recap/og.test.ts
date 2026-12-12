import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import type { RecapCardData } from '../../src/recap/memberReader';
import { renderHistoricalRecapPreview, renderRecapOg } from '../../src/recap/image/memberOg';

function fixture(overrides: Partial<RecapCardData> = {}): RecapCardData {
  return {
    year: 2025, guildName: '우리 서버', memberName: '봄날', messageCount: 12480,
    activeDays: 182, streakDays: 24, streakStart: '2025-03-01', streakEnd: '2025-03-24',
    messageRank: { rank: 3, population: 42 }, broadcastMs: 49.5 * 3_600_000,
    broadcastRank: { rank: 5, population: 42 }, monthlyCounts: [1, 2, 3],
    favoriteChannel: '비공개 채널', topics: ['비밀'], words: ['비밀'], description: '비공개 분석',
    ...overrides,
  };
}

// Region comparisons assert visible output, not implementation-specific SVG or markup.
async function region(image: Buffer, left: number, top: number, width: number, height: number): Promise<Buffer> {
  return sharp(image).extract({ left, top, width, height }).raw().toBuffer();
}

test('OG is an opaque metadata-free 1200×630 PNG with antialiased high-contrast statistics', async () => {
  const image = await renderRecapOg(fixture());
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 1200);
  assert.equal(metadata.height, 630);
  assert.equal(metadata.hasAlpha, false);
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.xmp, undefined);
  assert.equal(metadata.icc, undefined);
  assert.ok(!metadata.pages || metadata.pages === 1);
  assert.ok(image.length < 8 * 1024 * 1024);
  assert.deepEqual([...await region(image, 1160, 250, 1, 1)], [25, 25, 36]);
  const pixels = await region(image, 504, 284, 284, 64);
  let lime = 0;
  let antialiased = 0;
  for (let offset = 0; offset < pixels.length; offset += 3) {
    const [r, g, b] = pixels.subarray(offset, offset + 3);
    if (r === 204 && g === 255 && b === 0) lime++;
    if (r > 25 && r < 204 && g > r && b < 36) antialiased++;
  }
  assert.ok(lime > 100, 'message number is rendered in the lime accent');
  assert.ok(antialiased > 20, 'text edges have intermediate antialiased pixels');
});

test('private recap fields and source metadata cannot affect the shared bytes', async () => {
  const original = await renderRecapOg(fixture());
  const changed = await renderRecapOg(fixture({
    guildName: 'PRIVATE_GUILD', favoriteChannel: '<#123456789012345678>',
    description: 'PRIVATE_DESCRIPTION', topics: ['PRIVATE_TOPIC'], words: ['PRIVATE_WORD'],
    monthlyCounts: [999999], streakStart: '1900-01-01', streakEnd: '2100-12-31',
  }));
  assert.deepEqual(changed, original);
  assert.equal(changed.includes(Buffer.from('PRIVATE_')), false);
});

test('changing the year updates the year panel without changing statistics', async () => {
  const expected = await renderRecapOg(fixture());
  const nextYear = await renderRecapOg(fixture({ year: 2026 }));
  assert.notDeepEqual(await region(nextYear, 60, 224, 360, 156), await region(expected, 60, 224, 360, 156));
  assert.deepEqual(await region(nextYear, 480, 228, 688, 370), await region(expected, 480, 228, 688, 370));
});

test('names are safely escaped and bounded without painting over adjacent statistics', async () => {
  const expected = await renderRecapOg(fixture());
  assert.deepEqual(await renderRecapOg(fixture({ memberName: '봄날\u202e\u0000 https://example.invalid/private <@123456789012345678>' })), expected);
  const hostile = await renderRecapOg(fixture({ memberName: '<span foreground="red">한글 & 中文 👩‍💻</span>'.repeat(200) }));
  assert.notDeepEqual(await region(hostile, 480, 94, 688, 74), await region(expected, 480, 94, 688, 74));
  assert.deepEqual(await region(hostile, 480, 228, 688, 370), await region(expected, 480, 228, 688, 370));
  assert.deepEqual(await region(hostile, 0, 0, 454, 630), await region(expected, 0, 0, 454, 630));
});

test('each public statistic, optional rank and member name remains visibly represented', async () => {
  const expected = await renderRecapOg(fixture());
  for (const [overrides, bounds] of [
    [{ memberName: '다른 멤버' }, [480, 94, 688, 74]],
    [{ messageCount: 777 }, [480, 228, 332, 174]],
    [{ messageRank: null }, [480, 228, 332, 174]],
    [{ activeDays: 300 }, [836, 228, 332, 174]],
    [{ streakDays: 100 }, [480, 424, 332, 174]],
    [{ broadcastMs: 123 * 3_600_000 }, [836, 424, 332, 174]],
    [{ broadcastRank: null }, [836, 424, 332, 174]],
  ] as [Partial<RecapCardData>, [number, number, number, number]][]) {
    const changed = await renderRecapOg(fixture(overrides));
    assert.notDeepEqual(await region(changed, ...bounds), await region(expected, ...bounds));
  }
});

test('brand marks in stored member names leave exactly the sanitized OG bytes', async () => {
  const expected = await renderRecapOg(fixture());
  assert.deepEqual(await renderRecapOg(fixture({ memberName: 'iCoNtTv봄ICONTiconttvTV날ICONTTV' })), expected);
  assert.deepEqual(await renderRecapOg(fixture({ memberName: 'iCoNtTv' })), await renderRecapOg(fixture({ memberName: '' })));
});

test('historical previews retain only available published year, name and statistics', async () => {
  for (const kind of ['card', 'og'] as const) {
    const yearOnly = await renderHistoricalRecapPreview({ year: 2024 }, kind);
    const metadata = await sharp(yearOnly).metadata();
    assert.equal(metadata.width, kind === 'card' ? 1080 : 1200);
    assert.equal(metadata.height, kind === 'card' ? 1180 : 630);
    assert.equal(metadata.hasAlpha, false);
    assert.equal(metadata.exif, undefined);
    assert.equal(metadata.xmp, undefined);
    assert.equal(metadata.icc, undefined);
    assert.deepEqual(await renderHistoricalRecapPreview({ year: 2024, memberName: ' iCoNtTv ' }, kind), yearOnly);
    const nextYear = await renderHistoricalRecapPreview({ year: 2031 }, kind);
    assert.notDeepEqual(await region(nextYear, 64, 64, 700, 200), await region(yearOnly, 64, 64, 700, 200));
    const statsTop = kind === 'card' ? 430 : 370;
    const statsHeight = kind === 'card' ? 300 : 204;
    const emptyStats = await region(yearOnly, 64, statsTop, 950, statsHeight);
    assert.ok(emptyStats.every((channel, index) => channel === [9, 9, 14][index % 3]), 'absent published statistics leave no invented values');
    for (const stat of ['messageCount', 'activeDays', 'streakDays'] as const) {
      const actual = await renderHistoricalRecapPreview({ year: 2024, [stat]: 0 }, kind);
      assert.notDeepEqual(await region(actual, 64, statsTop, 950, statsHeight), emptyStats, `published zero ${stat} is shown`);
    }
    const published = { year: 2024, memberName: '봄날', messageCount: 12480, activeDays: 182, streakDays: 24 };
    const expected = await renderHistoricalRecapPreview(published, kind);
    assert.deepEqual(await renderHistoricalRecapPreview({ ...fixture(), ...published, memberName: 'iCoNtTv봄ICONTTV날' }, kind), expected);
    const hostile = await renderHistoricalRecapPreview({ ...published, memberName: '<span foreground="red">한글 & 中文 👩‍💻</span>'.repeat(200) }, kind);
    assert.notDeepEqual(await region(hostile, 64, 270, 950, 80), await region(expected, 64, 270, 950, 80));
    assert.deepEqual(await region(hostile, 64, statsTop, 950, statsHeight), await region(expected, 64, statsTop, 950, statsHeight));
  }
});

test('fractional broadcast hours preserve decimal digits beside their Korean unit', async () => {
  const tenth = await renderRecapOg(fixture({ broadcastMs: 0.1 * 3_600_000, broadcastRank: null }));
  const fifth = await renderRecapOg(fixture({ broadcastMs: 0.2 * 3_600_000, broadcastRank: null }));
  const roundedTenth = await renderRecapOg(fixture({ broadcastMs: 0.14 * 3_600_000, broadcastRank: null }));
  assert.notDeepEqual(await region(tenth, 860, 480, 284, 64), await region(fifth, 860, 480, 284, 64));
  assert.deepEqual(roundedTenth, tenth, 'hours retain the public one-decimal rounding contract');
  assert.deepEqual(await region(tenth, 480, 228, 332, 370), await region(fifth, 480, 228, 332, 370));
});

test('unavailable broadcast totals and invalid ranks never fabricate optional statistics', async () => {
  const absent = await renderRecapOg(fixture({ broadcastMs: 0, messageRank: null, broadcastRank: null }));
  assert.deepEqual(await renderRecapOg(fixture({ broadcastMs: 0, messageRank: null, broadcastRank: { rank: 1, population: 42 } })), absent);
  for (const messageRank of [{ rank: 0, population: 42 }, { rank: 43, population: 42 }, { rank: 1.5, population: 42 }]) {
    assert.deepEqual(await renderRecapOg(fixture({ broadcastMs: 0, broadcastRank: null, messageRank })), absent);
  }
});

test('compact large totals and ranks remain visible within their original boxes', async () => {
  const smaller = await renderRecapOg(fixture({ messageCount: 1_200_000, messageRank: { rank: 1_000_000, population: Number.MAX_SAFE_INTEGER }, broadcastMs: 1_200_000 * 3_600_000 }));
  const larger = await renderRecapOg(fixture({ messageCount: 9_800_000, messageRank: { rank: 9_000_000, population: Number.MAX_SAFE_INTEGER }, broadcastMs: 9_800_000 * 3_600_000 }));
  assert.notDeepEqual(await region(smaller, 504, 284, 284, 64), await region(larger, 504, 284, 284, 64));
  assert.notDeepEqual(await region(smaller, 516, 360, 256, 29), await region(larger, 516, 360, 256, 29));
  assert.notDeepEqual(await region(smaller, 860, 480, 284, 64), await region(larger, 860, 480, 284, 64));
  assert.deepEqual(await region(smaller, 813, 228, 22, 370), await region(larger, 813, 228, 22, 370));
  assert.deepEqual(await region(smaller, 480, 94, 688, 114), await region(larger, 480, 94, 688, 114));
});

test('nonfinite and negative totals normalize to zero; huge totals stay within their cells', async () => {
  const empty = fixture({ messageCount: 0, activeDays: 0, streakDays: 0, broadcastMs: 0, messageRank: null, broadcastRank: null });
  const expected = await renderRecapOg(empty);
  assert.deepEqual(await renderRecapOg({ ...empty, messageCount: NaN, activeDays: Infinity, streakDays: -20, broadcastMs: -Infinity,
    messageRank: { rank: 0, population: 100 }, broadcastRank: { rank: 30, population: 20 } }), expected);
  const huge = await renderRecapOg({ ...empty, messageCount: Number.MAX_VALUE, activeDays: Number.MAX_VALUE, streakDays: Number.MAX_VALUE, broadcastMs: Number.MAX_VALUE });
  assert.notDeepEqual(await region(huge, 480, 228, 332, 174), await region(expected, 480, 228, 332, 174));
  assert.deepEqual(await region(huge, 813, 228, 22, 370), await region(expected, 813, 228, 22, 370));
  assert.deepEqual(await region(huge, 480, 94, 688, 114), await region(expected, 480, 94, 688, 114));
});

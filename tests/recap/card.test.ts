import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import type { RecapCardData } from '../../src/recap/memberReader';
import { renderRecapCard } from '../../src/recap/image/memberCard';
import { recapText, renderRecapSvg } from '../../src/recap/image/typography';

function fixture(overrides: Partial<RecapCardData> = {}): RecapCardData {
  return {
    year: 2025,
    guildName: '우리들의 작은 서버',
    memberName: '봄날',
    messageCount: 12480,
    activeDays: 182,
    streakDays: 24,
    streakStart: '2025-03-01',
    streakEnd: '2025-03-24',
    messageRank: { rank: 3, population: 42 },
    broadcastMs: 49.5 * 3_600_000,
    broadcastRank: { rank: 5, population: 42 },
    monthlyCounts: [40, 10, 120, 50, 30, 75, 20, 80, 100, 25, 50, 15],
    favoriteChannel: '일상 이야기',
    topics: ['함께한 게임', '좋아하는 음악'],
    words: ['안녕', '고마워'],
    description: '웃음과 다정한 인사로 가득했던 한 해',
    ...overrides,
  };
}

test('recap card is one opaque Discord-safe tall PNG with a meaningful monthly chart', async () => {
  const image = await renderRecapCard(fixture());
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 1080);
  assert.equal(metadata.height, 1180);
  assert.ok(!metadata.pages || metadata.pages === 1);
  assert.equal(metadata.hasAlpha, false);
  assert.ok(image.length < 8 * 1024 * 1024);
  assert.equal(metadata.exif, undefined);
  // March is the peak: its full-height bar uses the high-contrast citrus accent.
  const peak = await sharp(image).extract({ left: 246, top: 945, width: 20, height: 20 }).raw().toBuffer();
  assert.deepEqual([...peak.subarray(0, 3)], [216, 255, 103]);
  const background = await sharp(image).extract({ left: 0, top: 600, width: 1, height: 1 }).raw().toBuffer();
  assert.deepEqual([...background], [22, 20, 42]);
});

test('all twelve month labels share a baseline and center under their rendered bars', async () => {
  const image = await renderRecapCard(fixture({ monthlyCounts: Array(12).fill(1) }));
  // Read only the bar row and label band, not the full poster.
  const barRow = await sharp(image).extract({ left: 76, top: 1000, width: 928, height: 1 }).raw().toBuffer();
  const labels = await sharp(image).extract({ left: 76, top: 1040, width: 928, height: 42 }).raw().toBuffer();
  const bounds: { top: number; bottom: number }[] = [];
  for (let month = 0; month < 12; month++) {
    const start = month * 77;
    let barLeft = Infinity;
    let barRight = -Infinity;
    let labelLeft = Infinity;
    let labelRight = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (let x = start; x < Math.min(start + 77, 928); x++) {
      const barOffset = x * 3;
      if (barRow[barOffset] === 216 && barRow[barOffset + 1] === 255 && barRow[barOffset + 2] === 103) {
        barLeft = Math.min(barLeft, x);
        barRight = Math.max(barRight, x);
      }
      for (let y = 0; y < 42; y++) {
        const offset = (y * 928 + x) * 3;
        if (labels[offset] > 100 && labels[offset + 1] > 100 && labels[offset + 2] > 100) {
          labelLeft = Math.min(labelLeft, x);
          labelRight = Math.max(labelRight, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
    }
    assert.ok(Number.isFinite(barLeft) && Number.isFinite(labelLeft), `month ${month + 1} has a bar and visible label`);
    assert.ok(Math.abs((labelLeft + labelRight - barLeft - barRight) / 2) <= 2.5, `month ${month + 1} is centered on its bar`);
    bounds.push({ top, bottom });
  }
  assert.ok(Math.max(...bounds.map(({ top }) => top)) - Math.min(...bounds.map(({ top }) => top)) <= 1);
  assert.ok(Math.max(...bounds.map(({ bottom }) => bottom)) - Math.min(...bounds.map(({ bottom }) => bottom)) <= 1);
});

test('10개, 8일, 1일 and 0.1시간 render as complete number-unit runs on their intended baselines', async () => {
  const image = await renderRecapCard(fixture({ messageCount: 10, activeDays: 8, streakDays: 1, broadcastMs: 360_000 }));
  const runs = [
    { value: '10개', left: 72, top: 370, width: 928, height: 100, baseline: 86, size: 78, fill: '#16142a', background: '#bfa5ff' },
    { value: '8일', left: 72, top: 664, width: 264, height: 65, baseline: 53, size: 43, fill: '#16142a', background: '#d8ff67' },
    { value: '1일', left: 408, top: 664, width: 264, height: 65, baseline: 53, size: 43, fill: '#16142a', background: '#ff8f94' },
    { value: '0.1시간', left: 744, top: 664, width: 264, height: 65, baseline: 51, size: 41, fill: '#ffffff', background: '#25213d' },
  ];
  for (const run of runs) {
    const expected = await renderRecapSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${run.width}" height="${run.height}"><rect width="${run.width}" height="${run.height}" fill="${run.background}"/>${recapText(run.value, 0, run.baseline, run.size, 800, run.fill, { maxWidth: run.width })}</svg>`);
    const actual = await sharp(image).extract({ left: run.left, top: run.top, width: run.width, height: run.height }).raw().toBuffer();
    assert.deepEqual(actual, await sharp(expected).raw().toBuffer(), `${run.value} keeps its complete text and baseline`);
  }
});


test('raw URLs, Discord identifiers and directional control characters do not reach visible labels', async () => {
  const expected = await renderRecapCard(fixture({ memberName: '봄날', favoriteChannel: '일상', description: '안녕하세요' }));
  const actual = await renderRecapCard(fixture({
    memberName: '봄날\u202e\u0000 https://example.invalid/private',
    favoriteChannel: '일상 <#123456789012345678> 123456789012345678',
    description: '안녕하세요 https://example.invalid/secret data:private',
  }));
  assert.deepEqual(actual, expected);
});

test('hostile mixed-language prose is escaped, clamped, and cannot paint outside its text panels', async () => {
  const hostile = '<span foreground="red">&"\' 👩🏽‍💻 한글 English WMWM </span>'.repeat(120);
  const image = await renderRecapCard(fixture({ memberName: hostile, guildName: hostile, description: hostile, favoriteChannel: hostile, topics: [hostile], words: [hostile], messageCount: Number.MAX_VALUE, activeDays: Number.MAX_VALUE, streakDays: Number.MAX_VALUE, broadcastMs: Number.MAX_VALUE }));
  const empty = await renderRecapCard(fixture());
  // Names can vary, but no overflowing text may reach these panel gaps.
  for (const top of [596, 796, 1104]) {
    const area = { left: 48, top, width: 984, height: 8 };
    assert.deepEqual(await sharp(image).extract(area).raw().toBuffer(), await sharp(empty).extract(area).raw().toBuffer());
  }
});

test('voice-only activity retains voice totals while monthly zeroes have no invented bars', async () => {
  const data = fixture({ messageCount: 0, activeDays: 0, streakDays: 0, streakStart: null, streakEnd: null, messageRank: null, monthlyCounts: [], favoriteChannel: null, topics: [], words: [], description: null });
  const voice = await renderRecapCard(data);
  const quiet = await renderRecapCard({ ...data, broadcastMs: 0, broadcastRank: null });
  const chart = { left: 76, top: 930, width: 928, height: 100 };
  const chartPixels = await sharp(voice).extract(chart).raw().toBuffer();
  const panelColor = [37, 33, 61];
  assert.ok(chartPixels.every((channel, index) => channel === panelColor[index % 3]));
  const voicePanel = { left: 720, top: 612, width: 312, height: 174 };
  assert.notDeepEqual(await sharp(voice).extract(voicePanel).raw().toBuffer(), await sharp(quiet).extract(voicePanel).raw().toBuffer());
});

test('changing private channel, topics, words and description never changes the shared image', async () => {
  const [before, after] = await Promise.all([
    renderRecapCard(fixture()),
    renderRecapCard(fixture({ favoriteChannel: '비공개 채널', topics: ['비공개 주제'], words: ['비공개 표현'], description: '개인 대화 설명' })),
  ]);
  assert.deepEqual(before, after);
  assert.equal((await sharp(before).metadata()).height, 1180);
});

test('unknown and invalid public values normalize without invented labels', async () => {
  const unknown = fixture({
    year: NaN, memberName: '\u202e https://example.invalid/name', guildName: '<#123456789012345678>',
    messageCount: NaN, activeDays: -1, streakDays: Infinity,
    streakStart: 'not a date', streakEnd: null,
    messageRank: { rank: 5, population: 2 }, broadcastMs: NaN,
    broadcastRank: { rank: 0, population: 42 }, monthlyCounts: [NaN, -1, Infinity],
  });
  const empty = fixture({
    year: 0, memberName: '', guildName: '', messageCount: 0, activeDays: 0,
    streakDays: 0, streakStart: null, streakEnd: null, messageRank: null,
    broadcastMs: 0, broadcastRank: null, monthlyCounts: [],
  });
  assert.deepEqual(await renderRecapCard(unknown), await renderRecapCard(empty));
});

test('public names, both ranks, active days and streak dates remain visible in their own panels', async () => {
  const before = await renderRecapCard(fixture());
  const after = await renderRecapCard(fixture({
    memberName: '여름', guildName: '새로운 서버', activeDays: 200,
    messageRank: { rank: 1, population: 42 }, broadcastRank: { rank: 2, population: 42 },
    streakStart: '2025-06-01', streakEnd: '2025-06-24',
  }));
  const panels = [
    { left: 48, top: 204, width: 984, height: 100 },
    { left: 78, top: 481, width: 640, height: 48 },
    { left: 48, top: 612, width: 312, height: 174 },
    { left: 384, top: 612, width: 312, height: 174 },
    { left: 720, top: 612, width: 312, height: 174 },
  ];
  for (const panel of panels) {
    assert.notDeepEqual(
      await sharp(before).extract(panel).raw().toBuffer(),
      await sharp(after).extract(panel).raw().toBuffer(),
    );
  }
});

test('case-mixed and embedded brand marks cannot change public card pixels', async () => {
  const expected = await renderRecapCard(fixture({ memberName: '봄날', guildName: '우리 서버' }));
  assert.deepEqual(await renderRecapCard(fixture({
    memberName: 'iCoNtTv봄ICONTiconttvTV날ICONTTV', guildName: '우리 iCoNtTv서버',
  })), expected);
  const emptyNames = await renderRecapCard(fixture({ memberName: '', guildName: '' }));
  assert.deepEqual(await renderRecapCard(fixture({ memberName: 'iCoNtTv', guildName: ' ICONTTV ' })), emptyNames);
  const nextYear = await renderRecapCard(fixture({ year: 2031, memberName: '봄날', guildName: '우리 서버' }));
  assert.notDeepEqual(nextYear, expected);
  const statistics = { left: 48, top: 310, width: 984, height: 784 };
  assert.deepEqual(await sharp(nextYear).extract(statistics).raw().toBuffer(), await sharp(expected).extract(statistics).raw().toBuffer());
});

test('streak calendar dates do not shift with timestamp offsets', async () => {
  const [dates, timestamps] = await Promise.all([
    renderRecapCard(fixture()),
    renderRecapCard(fixture({ streakStart: '2025-03-01T00:00:00+09:00', streakEnd: '2025-03-24T23:59:59-08:00' })),
  ]);
  assert.deepEqual(timestamps, dates);
});

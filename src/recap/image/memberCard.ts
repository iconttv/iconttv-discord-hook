/// <reference lib="es2022.intl" />
import type { RecapCardData } from '../memberReader';
import { cleanRecapLabel } from '../label';
import { recapText, renderRecapSvg } from './typography';

const WIDTH = 1080;
const HEIGHT = 1180;
const INK = '#16142a';
const MUTED = '#c8c4dc';
const LILAC = '#bfa5ff';
const CITRUS = '#d8ff67';
const CORAL = '#ff8f94';
const PANEL = '#25213d';
const BAR_START = 82;
const BAR_WIDTH = 49;
const BAR_PITCH = 77;
const MONTH_BASELINE = 1071;
const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

function nameLabel(value: string, maximum: number): string {
  const sanitized = cleanRecapLabel(value);
  let display = '';
  let count = 0;
  for (const { segment } of segmenter.segment(sanitized)) {
    if (count === maximum) return `${display.trimEnd()}…`;
    display += segment;
    count++;
  }
  return display;
}

function amount(value: number): number {
  return Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(value))) : 0;
}

function number(value: number): string {
  const safe = amount(value);
  return safe >= 1_000_000_000 ? new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 }).format(safe) : safe.toLocaleString('ko-KR');
}

function rank(value: RecapCardData['messageRank']): string {
  return value && amount(value.rank) > 0 && amount(value.population) >= amount(value.rank)
    ? `서버 ${number(value.rank)}위`
    : '';
}

function streakRange(data: RecapCardData): string {
  // Read calendar components directly; UTC conversion would change local dates.
  const start = data.streakStart?.match(/^\d{4}-(\d{2})-(\d{2})(?:$|T)/);
  const end = data.streakEnd?.match(/^\d{4}-(\d{2})-(\d{2})(?:$|T)/);
  return start && end && amount(data.streakDays) > 0 ? `${start[1]}.${start[2]} – ${end[1]}.${end[2]}` : '';
}

/** Render the public summary poster using only existing public statistics. */
export async function renderRecapCard(data: RecapCardData): Promise<Buffer> {
  const monthly = Array.from({ length: 12 }, (_, index) => amount(data.monthlyCounts[index] ?? 0));
  const peak = Math.max(...monthly);
  const peakMonth = monthly.indexOf(peak) + 1;
  const chartBottom = 1030;
  const bars = monthly.map((count, index) => {
    const height = peak > 0 && count > 0 ? Math.max(4, Math.round(count / peak * 100)) : 0;
    return `<rect x="${BAR_START + index * BAR_PITCH}" y="${chartBottom - height}" width="${BAR_WIDTH}" height="${height}" rx="7" fill="${count === peak && peak > 0 ? CITRUS : LILAC}"/>`;
  }).join('');
  const months = monthly.map((_, index) => recapText(String(index + 1), BAR_START + index * BAR_PITCH + BAR_WIDTH / 2, MONTH_BASELINE, 25, 500, MUTED, { anchor: 'middle' })).join('');
  // Conservative complete-grapheme limits leave room for the ellipsis, even
  // for wide names; shared clipping remains the final panel boundary.
  const guild = nameLabel(data.guildName, 32);
  const member = nameLabel(data.memberName, 22);
  const hours = amount(data.broadcastMs) / 3_600_000;
  const duration = hours >= 100 ? number(hours) : hours.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  // Each number and unit is one run on one baseline. Shared SVG clipping
  // bounds hostile numeric values without changing native glyph proportions.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <rect width="${WIDTH}" height="${HEIGHT}" fill="${INK}"/>
    <rect x="48" y="310" width="984" height="276" rx="30" fill="${LILAC}"/>
    <rect x="48" y="612" width="312" height="174" rx="24" fill="${CITRUS}"/>
    <rect x="384" y="612" width="312" height="174" rx="24" fill="${CORAL}"/>
    ${hours > 0 ? `<rect x="720" y="612" width="312" height="174" rx="24" fill="${PANEL}"/>` : ''}
    <rect x="48" y="812" width="984" height="282" rx="24" fill="${PANEL}"/>
    <path d="M76 1032 H1004" stroke="${MUTED}" stroke-opacity=".35" stroke-width="2"/>
    ${bars}
    <path d="M48 1126 H1032" stroke="${MUTED}" stroke-opacity=".35"/>
    ${recapText(`${amount(data.year)} RECAP`, 48, 67, 27, 700, CITRUS, { maxWidth: 984 })}
    ${recapText(amount(data.year) > 0 ? `${amount(data.year)} 요약` : '요약', 45, 169, 78, 800, '#ffffff', { maxWidth: 990 })}
    ${recapText(member, 48, 245, 41, 800, '#ffffff', { maxWidth: 984 })}
    ${recapText(guild, 50, 290, 26, 500, MUTED, { maxWidth: 980 })}
    ${recapText('올해 남긴 메시지', 76, 361, 28, 700, INK, { maxWidth: 650 })}
    ${recapText(`${number(data.messageCount)}개`, 72, 456, 78, 800, INK, { maxWidth: 928 })}
    ${recapText(rank(data.messageRank), 78, 510, 29, 700, INK, { maxWidth: 640 })}
    ${recapText('활동일수', 72, 659, 26, 700, INK, { maxWidth: 264 })}
    ${recapText(`${number(data.activeDays)}일`, 72, 717, 43, 800, INK, { maxWidth: 264 })}
    ${recapText('최장 연속 활동', 408, 659, 26, 700, INK, { maxWidth: 264 })}
    ${recapText(`${number(data.streakDays)}일`, 408, 717, 43, 800, INK, { maxWidth: 264 })}
    ${recapText(streakRange(data), 408, 767, 23, 500, INK, { maxWidth: 264 })}
    ${hours > 0 ? `
      ${recapText('함께한 방송', 744, 659, 26, 700, '#ffffff', { maxWidth: 264 })}
      ${recapText(`${duration}시간`, 744, 715, 41, 800, '#ffffff', { maxWidth: 264 })}
      ${recapText(rank(data.broadcastRank), 744, 767, 23, 500, MUTED, { maxWidth: 264 })}
    ` : ''}
    ${recapText('월별 메시지 · 1월 — 12월', 76, 863, 28, 700, '#ffffff', { maxWidth: 928 })}
    ${peak ? recapText(`최다 메시지 ${peakMonth}월 · ${number(peak)}개`, 76, 905, 25, 500, MUTED, { maxWidth: 928 }) : ''}
    ${months}
    ${recapText(`${amount(data.year)}${guild ? ` · ${guild}` : ''}`, 48, 1164, 23, 700, CITRUS, { maxWidth: 984 })}
  </svg>`;
  return renderRecapSvg(svg);
}

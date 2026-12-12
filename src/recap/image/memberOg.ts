/// <reference lib="es2022.intl" />
import type { RecapCardData } from '../memberReader';
import { cleanRecapLabel } from '../label';
import { recapText, renderRecapSvg } from './typography';

const WIDTH = 1200;
const HEIGHT = 630;
const BACKGROUND = '#09090E';
const LIME = '#CCFF00';
const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });
const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 });

function publicName(value: string): string {
  const cleaned = cleanRecapLabel(value);
  const parts: string[] = [];
  for (const { segment } of segmenter.segment(cleaned)) {
    if (parts.length === 22) return `${parts.slice(0, 21).join('')}…`;
    parts.push(segment);
  }
  return cleaned;
}

function amount(value: number): number {
  return Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(value))) : 0;
}

function number(value: number): string {
  const normalized = amount(value);
  return normalized >= 1_000_000 ? compact.format(normalized) : normalized.toLocaleString('en-US');
}

function rank(value: RecapCardData['messageRank']): string | null {
  if (!value || !Number.isSafeInteger(value.rank) || !Number.isSafeInteger(value.population) || value.rank < 1 || value.rank > value.population) return null;
  return `${number(value.rank)}위 / ${number(value.population)}명`;
}

/** Replace historical artwork using only the metadata already published with it. */
export async function renderHistoricalRecapPreview(
  meta: { year: number; memberName?: string; messageCount?: number; activeDays?: number; streakDays?: number },
  kind: 'card' | 'og'
): Promise<Buffer> {
  const width = kind === 'card' ? 1080 : WIDTH;
  const height = kind === 'card' ? 1180 : HEIGHT;
  const year = String(amount(meta.year));
  const name = publicName(meta.memberName ?? '');
  const text = [
    recapText(`${year} RECAP`, 64, 96, 32, 700, LIME, { maxWidth: width - 128 }),
    recapText(`${year} 요약`, 64, 222, Math.min(92, (width - 128) / (year.length * 0.65 + 3)), 800, '#FFFFFF', { maxWidth: width - 128 }),
    recapText(name, 64, 318, Math.min(48, (width - 128) / Math.max(1, name.length)), 500, '#B8B9FF', { maxWidth: width - 128 }),
  ];
  let top = kind === 'card' ? 430 : 370;
  for (const [label, value, unit] of [
    ['메시지', meta.messageCount, '개'],
    ['활동일수', meta.activeDays, '일'],
    ['최장 연속 활동', meta.streakDays, '일'],
  ] as const) {
    if (value == null) continue;
    const total = `${number(value)}${unit}`;
    text.push(
      recapText(label, 64, top + 34, 26, 700, '#C7C7D7', { maxWidth: 300 }),
      recapText(total, 390, top + 34, Math.min(34, (width - 454) / total.length), 800, '#FFFFFF', { maxWidth: width - 454 }),
    );
    top += kind === 'card' ? 100 : 68;
  }
  return renderRecapSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${BACKGROUND}"/>${text.join('')}</svg>`);
}

/** Public-only, metadata-free typographic artwork, independent of private recap prose. */
export async function renderRecapOg(data: RecapCardData): Promise<Buffer> {
  const hours = Number.isFinite(data.broadcastMs) ? Math.max(0, data.broadcastMs) / 3_600_000 : 0;
  const hoursText = hours < 1000 ? (Math.round(hours * 10) / 10).toLocaleString('en-US') : number(hours);
  const year = String(amount(data.year));
  const name = publicName(data.memberName);
  const stat = (label: string, value: string, unit: string, x: number, y: number, position: string | null = null): string => {
    const total = `${value}${unit}`;
    // One em per code unit is a conservative bound for the bundled static font.
    const text = recapText(label, x + 24, y + 40, 22, 700, '#C7C7D7', { maxWidth: 284 })
      + recapText(total, x + 24, y + 104, Math.min(53, 284 / total.length), 800, LIME, { maxWidth: 284 });
    if (!position) return text;
    return `${text}<rect x="${x + 22}" y="${y + 130}" width="284" height="30" rx="15" fill="#163033" stroke="#49D3CB"/>`
      + recapText(position, x + 36, y + 151, Math.min(19, 256 / position.length), 700, '#A8FFF5', { maxWidth: 256 });
  };
  return renderRecapSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
    <defs>
      <radialGradient id="blurple"><stop stop-color="#5865F2" stop-opacity=".65"/><stop offset="1" stop-color="#5865F2" stop-opacity="0"/></radialGradient>
      <radialGradient id="lime"><stop stop-color="#CCFF00" stop-opacity=".2"/><stop offset="1" stop-color="#CCFF00" stop-opacity="0"/></radialGradient>
      <pattern id="mesh" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#FFFFFF" stroke-opacity=".035"/></pattern>
    </defs>
    <rect width="1200" height="630" fill="${BACKGROUND}"/>
    <ellipse cx="170" cy="160" rx="620" ry="520" fill="url(#blurple)"/>
    <ellipse cx="1140" cy="620" rx="500" ry="390" fill="url(#lime)"/>
    <rect width="1200" height="630" fill="url(#mesh)"/>
    <rect x="26" y="26" width="428" height="578" rx="30" fill="none" stroke="#5865F2" stroke-opacity=".25" stroke-width="8"/>
    <rect x="32" y="32" width="416" height="566" rx="24" fill="#17162A" stroke="${LIME}" stroke-width="2"/>
    <path d="M60 32H148M332 598H420" stroke="${LIME}" stroke-width="4"/>
    <rect x="480" y="34" width="282" height="38" rx="19" fill="${LIME}"/>
    <rect x="480" y="228" width="332" height="174" rx="22" fill="#191924" stroke="#363449"/>
    <rect x="836" y="228" width="332" height="174" rx="22" fill="#191924" stroke="#363449"/>
    <rect x="480" y="424" width="332" height="174" rx="22" fill="#191924" stroke="#363449"/>
    ${hours > 0 ? '<rect x="836" y="424" width="332" height="174" rx="22" fill="#191924" stroke="#363449"/>' : ''}
    ${recapText(`${year} RECAP`, 66, 108, Math.min(32, 340 / (year.length + 6)), 700, '#B8B9FF', { maxWidth: 340 })}
    ${recapText(year, 60, 366, Math.min(146, 360 / (year.length * 0.65)), 800, LIME, { maxWidth: 360 })}
    ${recapText('RECAP', 66, 548, 34, 700, '#FFFFFF', { maxWidth: 340 })}
    ${recapText(`${year} RECAP`, 498, 62, Math.min(22, 246 / (year.length + 6)), 700, BACKGROUND, { maxWidth: 246 })}
    ${recapText(name, 480, 153, Math.min(58, 688 / Math.max(1, name.length)), 800, '#FFFFFF', { maxWidth: 688 })}
    ${recapText(`${year} 요약`, 482, 203, 23, 500, '#B8B9D0', { maxWidth: 686 })}
    ${stat('메시지', number(data.messageCount), '개', 480, 228, rank(data.messageRank))}
    ${stat('활동일수', number(data.activeDays), '일', 836, 228)}
    ${stat('최장 연속 활동', number(data.streakDays), '일', 480, 424)}
    ${hours > 0 ? stat('함께한 방송', hoursText, '시간', 836, 424, rank(data.broadcastRank)) : ''}
  </svg>`);
}

/// <reference lib="es2022.intl" />
import { cleanRecapLabel } from '../label';
import { recapText, renderRecapSvg } from './typography';

/** The entire public surface: never pass archive records or resource URLs to artwork. */
export interface GuildRecapPublicData {
  year: number;
  guildName: string;
  messageCount?: number;
  activeAuthors?: number;
  topChannel?: string;
  peakHours?: string;
  broadcastMs?: number;
  title?: string;
  popularEmoji?: { name: string; count: number };
}

export interface GuildRecapStat { label: string; value: string; detail?: string }
const count = (value: number) => value.toLocaleString('ko-KR');
const positive = (value: number | undefined): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

export function guildRecapLabel(value: string, limit = 28): string {
  const name = cleanRecapLabel(value);
  let result = '';
  let length = 0;
  for (const { segment } of segmenter.segment(name)) {
    if (length++ === limit) return `${result}…`;
    result += segment;
  }
  return result;
}

// Pretendard has no pictographic emoji font. Use the actual custom emoji name;
// for Unicode emoji use a vector reaction symbol instead of a missing-glyph box.
export function guildEmojiName(value: string): string {
  const custom = /^<a?:([\w-]+):\d+>$/.exec(value);
  const name = guildRecapLabel(custom?.[1] ?? value, 20);
  return /[\p{L}\p{N}]/u.test(name) && !/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(name) ? name : '';
}

export function guildRecapStats(data: GuildRecapPublicData): GuildRecapStat[] {
  const stats: GuildRecapStat[] = [];
  if (positive(data.messageCount)) stats.push({ label: '총 메시지', value: `${count(data.messageCount)}개` });
  if (positive(data.activeAuthors)) stats.push({ label: '활동 멤버', value: `${count(data.activeAuthors)}명` });
  if (data.topChannel) stats.push({ label: '최다 채널', value: `#${guildRecapLabel(data.topChannel, 18)}` });
  if (data.peakHours) stats.push({ label: '피크 시간대', value: data.peakHours });
  if (positive(data.broadcastMs)) stats.push({ label: '총 방송 시간', value: `${Math.max(0.1, Math.round(data.broadcastMs / 360_000) / 10).toLocaleString('ko-KR')}시간` });
  if (data.popularEmoji && positive(data.popularEmoji.count)) stats.push({
    label: '인기 이모지 1위', value: guildEmojiName(data.popularEmoji.name), detail: `${count(data.popularEmoji.count)}회`,
  });
  return stats;
}

const reactionVector = (x: number, y: number) => `<g transform="translate(${x} ${y})" fill="none" stroke="#d8ff67" stroke-width="4"><circle cx="22" cy="22" r="20"/><circle cx="15" cy="17" r="1.8" fill="#d8ff67"/><circle cx="29" cy="17" r="1.8" fill="#d8ff67"/><path d="M12 27 Q22 39 32 27"/></g>`;

export function guildRecapSvg(data: GuildRecapPublicData, kind: 'card' | 'og' = 'card', emojiPng?: Buffer): string {
  const og = kind === 'og';
  const width = og ? 1200 : 1080;
  const height = og ? 630 : 1180;
  const name = guildRecapLabel(data.guildName, og ? 18 : 24) || 'SERVER';
  const stats = guildRecapStats(data);
  const columns = og ? 3 : 2;
  const gap = og ? 16 : 20;
  const left = og ? 54 : 64;
  const tileWidth = (width - left * 2 - gap * (columns - 1)) / columns;
  const tileHeight = og ? 131 : 204;
  const top = og ? 284 : 393;
  const tiles = stats.map((stat, index) => {
    const x = left + index % columns * (tileWidth + gap);
    const y = top + Math.floor(index / columns) * (tileHeight + gap);
    const padding = og ? 22 : 28;
    const numberSize = og ? 32 : 45;
    const emojiTile = Boolean(stat.detail);
    const emojiArtwork = emojiTile && emojiPng ? `<image href="data:image/png;base64,${emojiPng.toString('base64')}" x="${x + tileWidth - (og ? 68 : 94)}" y="${y + (og ? 53 : 77)}" width="${og ? 46 : 64}" height="${og ? 46 : 64}"/>` : '';
    return `<rect x="${x}" y="${y}" width="${tileWidth}" height="${tileHeight}" rx="22" fill="#25213d"/>`
      + recapText(stat.label, x + padding, y + (og ? 37 : 47), og ? 18 : 23, 500, '#c8c4dc', { maxWidth: tileWidth - padding * 2 })
      + (stat.value ? recapText(stat.value, x + padding, y + (og ? 87 : 119), numberSize, 800, index === 0 ? '#d8ff67' : '#faf7ff', { maxWidth: tileWidth - padding * 2 - (emojiArtwork ? og ? 55 : 75 : 0) }) : emojiArtwork ? '' : reactionVector(x + padding, y + (og ? 53 : 78)))
      + emojiArtwork
      + (stat.detail ? recapText(stat.detail, x + padding + (stat.value ? 0 : 60), y + (og ? 115 : 171), og ? 16 : 23, 700, '#bfa5ff') : '');
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#16142a"/><circle cx="${width - 55}" cy="32" r="180" fill="#bfa5ff" opacity=".08"/><path d="M${width - 150} 55v86m-43-43h86" stroke="#d8ff67" stroke-width="10" opacity=".7"/>`
    + recapText(`${data.year} SERVER RECAP`, left, og ? 58 : 83, og ? 22 : 28, 700, '#bfa5ff')
    + recapText(name, left, og ? 139 : 203, og ? 63 : 78, 800, '#faf7ff', { maxWidth: width - left * 2 })
    + (data.title ? `<rect x="${left}" y="${og ? 174 : 244}" width="${Math.min(width - left * 2, og ? 640 : 820)}" height="${og ? 43 : 55}" rx="${og ? 21 : 27}" fill="#25213d" stroke="#bfa5ff" stroke-opacity=".35"/>` + recapText(guildRecapLabel(data.title, 32), left + 20, og ? 202 : 280, og ? 22 : 28, 700, '#d8ff67', { maxWidth: Math.min(width - left * 2, og ? 640 : 820) - 40 }) : '')
    + `<path d="M${left} ${og ? 239 : 335}H${width - left}" stroke="#bfa5ff" stroke-opacity=".25"/>${tiles}`
    + '</svg>';
}

export async function renderGuildRecapCard(data: GuildRecapPublicData, emojiPng?: Buffer): Promise<Buffer> {
  return renderRecapSvg(guildRecapSvg(data, 'card', emojiPng));
}

export async function renderGuildRecapOg(data: GuildRecapPublicData, emojiPng?: Buffer): Promise<Buffer> {
  return renderRecapSvg(guildRecapSvg(data, 'og', emojiPng));
}

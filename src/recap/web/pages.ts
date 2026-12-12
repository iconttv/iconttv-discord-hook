import type { GuildRecapShareMeta } from '../guildShare';
import type { ShareMeta } from '../memberShare';
import { guildRecapLabel, guildRecapStats } from '../image/guildCard';
import { cleanRecapLabel } from '../label';

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, character => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });

export const renderMemberPage = (meta: ShareMeta, canonical: string) => {
  const { year, memberName, messageCount, activeDays, streakDays } = meta;
  const url = escapeHtml(canonical);
  const image = escapeHtml(`${canonical}/card.png`);
  const ogImage = escapeHtml(`${canonical}/og.png`);
  const cleanName = cleanRecapLabel(memberName ?? '');
  const title = escapeHtml(`${cleanName ? `${cleanName}님의 ` : ''}${year} 리캡`);
  const description = messageCount != null && activeDays != null && streakDays != null
    ? `메시지 ${messageCount.toLocaleString('ko-KR')}개 · 활동일수 ${activeDays.toLocaleString('ko-KR')}일 · 최장 연속 활동 ${streakDays.toLocaleString('ko-KR')}일`
    : `${year} RECAP`;
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<meta name="referrer" content="no-referrer">
<meta name="theme-color" content="#5865F2">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:locale" content="ko_KR">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${title}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${ogImage}">
<meta name="twitter:image:alt" content="${title}">
<style>
:root{color-scheme:dark;font-family:Pretendard,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#16142a;color:#faf7ff;font-synthesis:none}*{box-sizing:border-box}body{margin:0}[hidden]{display:none!important}a{color:inherit}button,input{font:inherit}button:focus-visible,a:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #d8ff67;outline-offset:5px}.skip{position:absolute;left:16px;top:12px;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;z-index:2;background:#d8ff67;color:#16142a;padding:12px}.skip:focus{clip-path:none;width:auto;height:auto;overflow:visible}.shell{max-width:1160px;margin:auto;padding:24px clamp(20px,5vw,64px) 36px}.masthead{border-bottom:1px solid #bfa5ff40;padding-bottom:20px;font-size:.75rem;letter-spacing:.16em;font-weight:800}.layout{display:grid;gap:28px;margin-top:32px}h1{font-size:clamp(2rem,6vw,3.5rem);line-height:1.1;letter-spacing:-.05em;margin:0;font-weight:900}.intro{color:#d0c8e2;line-height:1.8;margin:20px 0}.poster{margin:0;min-width:0}.poster-frame{background:#211e38;border:1px solid #bfa5ff40;border-radius:20px;overflow:hidden}.poster img{display:block;width:100%;height:auto;aspect-ratio:1080/1180;object-fit:contain}.image-error{padding:28px;color:#ffd1d4;line-height:1.7}.actions{display:grid;gap:10px;margin-top:28px}.action{display:flex;align-items:center;justify-content:center;min-height:50px;padding:12px 16px;border-radius:12px;background:#2b2643;color:#faf7ff;border:1px solid #bfa5ff55;cursor:pointer;text-decoration:none;font-size:.9rem;font-weight:750}.action:hover{background:#393050}.primary{background:#d8ff67;border-color:#d8ff67;color:#16142a}.primary:hover{background:#e5ff9e}.status{margin:12px 0;color:#d8ff67;font-size:.85rem;line-height:1.7}.status:empty{display:none}.manual{font-size:.85rem;color:#d0c8e2;line-height:1.7;margin-top:16px}.manual summary{cursor:pointer;text-decoration:underline;text-underline-offset:4px}.manual label{display:block;margin:14px 0 6px}.manual input{width:100%;min-height:48px;background:#100e20;color:#faf7ff;border:1px solid #bfa5ff80;border-radius:8px;padding:12px;font-size:.85rem}.privacy{border-top:1px solid #bfa5ff40;margin-top:32px;padding-top:20px;color:#c9c1dc;font-size:.75rem}@media(min-width:800px){.layout{grid-template-columns:1fr 1.15fr;gap:48px;align-items:center}.poster{grid-column:2;grid-row:1}}@media(max-width:799px){.poster{grid-row:1}}@media(forced-colors:active){.action,.poster-frame,.manual input{border:1px solid CanvasText}}
</style>
<script src="/recap-share.js" defer></script>
</head>
<body><a class="skip" href="#recap-card">리캡 카드로 건너뛰기</a><main class="shell">
<header class="masthead">${year} RECAP</header>
<div class="layout">
<section class="copy" aria-labelledby="recap-title">
<h1 id="recap-title">${year} 요약</h1>
<p class="intro">${description}</p>
<nav class="actions" aria-label="리캡 공유">
<button class="action primary" id="share-button" type="button" hidden>공유하기</button>
<button class="action" id="copy-button" type="button" hidden>링크 복사</button>
<a class="action" href="${image}" download="recap-${year}.png">이미지 저장</a>
</nav>
<p class="status" id="share-status" role="status" aria-live="polite" aria-atomic="true"></p>
<details class="manual" id="manual-share"><summary>공유 링크</summary><label for="share-url">링크</label><input id="share-url" type="text" inputmode="url" value="${url}" readonly spellcheck="false" autocomplete="off"></details>
</section>
<figure class="poster" id="recap-card" tabindex="-1" aria-label="${title}">
<div class="poster-frame"><img src="${image}" alt="${title}" width="1080" height="1180" id="share-card"><p class="image-error" id="image-error" role="status" hidden>이미지를 불러오지 못했어요.</p></div>
</figure>
</div>
<footer class="privacy">원본 대화 내용은 포함되지 않아요.</footer>
</main></body></html>`;
};

export function renderGuildPage(meta: GuildRecapShareMeta, canonical: string): string {
  const name = guildRecapLabel(meta.guildName, 40) || 'SERVER';
  const title = escapeHtml(`${name} ${meta.year} 서버 리캡`);
  const parts: string[] = [];
  if (meta.messageCount && meta.messageCount > 0) parts.push(`메시지 ${meta.messageCount.toLocaleString('ko-KR')}개`);
  if (meta.activeAuthors && meta.activeAuthors > 0) parts.push(`활동 멤버 ${meta.activeAuthors.toLocaleString('ko-KR')}명`);
  const channel = meta.topChannel ? guildRecapLabel(meta.topChannel) : '';
  if (channel) parts.push(`최다 채널 #${channel}`);
  const description = escapeHtml(parts.join(' · ') || `${meta.year} 서버 리캡`);
  const url = escapeHtml(canonical);
  const image = escapeHtml(`${canonical}/card.png`);
  const og = escapeHtml(`${canonical}/og.png`);
  const stats = guildRecapStats(meta).map(stat => `<div><dt>${escapeHtml(stat.label)}</dt><dd>${escapeHtml(stat.value || '인기 이모지')}${stat.detail ? `<small>${escapeHtml(stat.detail)}</small>` : ''}</dd></div>`).join('');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow, noarchive"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#16142a">
<title>${title}</title><meta name="description" content="${description}"><link rel="canonical" href="${url}">
<meta property="og:type" content="website"><meta property="og:locale" content="ko_KR"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="${url}"><meta property="og:image" content="${og}"><meta property="og:image:type" content="image/png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${title}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${og}"><meta name="twitter:image:alt" content="${title}">
<link rel="stylesheet" crossorigin href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@600;700;800&amp;family=Space+Grotesk:wght@700&amp;display=swap">
<style>
:root{color-scheme:dark;background:#07070b;color:#faf7ff;font:16px 'Pretendard Variable',sans-serif;letter-spacing:-.01em;font-variant-numeric:tabular-nums}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at top right,#6e7bff20,transparent 60%)}a{color:inherit}a:focus-visible{outline:3px solid #caff65;outline-offset:5px}.shell{max-width:1100px;margin:auto;padding:26px clamp(18px,5vw,60px)}header{color:#caff65;font-weight:700;letter-spacing:.12em;border-bottom:1px solid #ffffff25;padding-bottom:18px}.layout{display:grid;grid-template-columns:1fr 1.15fr;gap:6%;align-items:center;padding:32px 0}h1{font-size:clamp(32px,4vw,56px);letter-spacing:-.03em;margin:0;word-break:keep-all;overflow-wrap:anywhere}.chip{display:inline-block;color:#caff65;background:#12121a;border:1px solid #ffffff25;border-radius:12px;padding:8px 14px}.intro,dt{color:#bebaca}dl{display:grid;grid-template-columns:1fr 1fr;gap:20px}dd{margin:5px 0;font-size:21px;font-weight:700;overflow-wrap:anywhere}small{font-size:13px;margin-left:6px}.action{display:inline-flex;border-radius:12px;padding:12px 20px;background:#caff65;color:#07070b;text-decoration:none;font-weight:700}.poster{margin:0}.poster img{display:block;width:100%;height:auto;border-radius:18px}.skip{position:absolute;clip-path:inset(50%)}.skip:focus{clip-path:none;background:#07070b}@media(max-width:760px){.layout{grid-template-columns:1fr;gap:24px}.poster{grid-row:1}dl{margin:24px 0}}
</style></head><body><a class="skip" href="#recap-card">리캡 카드로 건너뛰기</a><main class="shell"><header>${meta.year} SERVER RECAP</header><div class="layout"><section aria-labelledby="recap-title"><h1 id="recap-title">${escapeHtml(name)}<br>${meta.year} 서버 요약</h1>${meta.title ? `<p class="chip">${escapeHtml(guildRecapLabel(meta.title, 48))}</p>` : ''}<p class="intro">${description}</p><dl>${stats}</dl><a class="action" href="${image}" download="guild-recap-${meta.year}.png">이미지 저장</a></section><figure class="poster" id="recap-card" tabindex="-1"><img src="${image}" alt="${title}" width="1080" height="1180"></figure></div></main></body></html>`;
}

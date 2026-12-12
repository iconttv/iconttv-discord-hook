const $ = id => document.getElementById(id);
const deck = $('guild-recap');
const pages = [...document.querySelectorAll('.slide[data-step]')];
const storageKey = 'guild.recap.token';
const fragment = new URLSearchParams(location.hash.slice(1)).get('token');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
let bearer = fragment || '';
try {
  if (fragment !== null) sessionStorage.setItem(storageKey, bearer);
  else bearer = sessionStorage.getItem(storageKey) || '';
} catch { /* Fragment authentication does not require browser storage. */ }
addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('token')) location.reload();
});
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const format = new Intl.NumberFormat('ko-KR');
const n = value => Number.isFinite(value) && value > 0 ? value : 0;
const fmt = value => format.format(Math.round(n(value)));
const clean = value => typeof value === 'string' ? value.replace(/iconttv/gi, '').trim() : '';
const channel = value => {
  const name = clean(value).replace(/^#+/, '').trim();
  return name ? `#${name}` : '';
};
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const put = (id, text) => {
  const node = $(id);
  node.textContent = text;
  node.hidden = !text;
};
const duration = ms => {
  const minutes = Math.floor(n(ms) / 60000);
  if (!minutes) return '1분 미만';
  const hours = Math.floor(minutes / 60);
  return hours ? `${fmt(hours)}시간${minutes % 60 ? ` ${minutes % 60}분` : ''}` : `${minutes}분`;
};
const dateLabel = value => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return `${parts.find(p => p.type === 'month').value}월 ${parts.find(p => p.type === 'day').value}일`;
};
const timestamp = value => {
  const label = dateLabel(value);
  if (!label) return '';
  return `${label} ${new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value))}`;
};
const shortDate = value => {
  const label = dateLabel(value);
  return label ? label.replace('월 ', '.').replace('일', '') : '';
};
function discordUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.origin === 'https://discord.com' && /^\/channels\/\d+\/\d+(?:\/\d+)?$/.test(url.pathname) && !url.search && !url.hash ? url.href : null;
  } catch { return null; }
}
async function api(suffix = '', method = 'GET') {
  const response = await fetch(`/api/guild-recap${suffix}`, {
    method, headers: { Authorization: `Bearer ${bearer}` }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  if (!response.ok) {
    if ([401, 403].includes(response.status)) {
      bearer = '';
      try { sessionStorage.removeItem(storageKey); } catch { /* Optional browser storage. */ }
    }
    throw new Error(String(response.status));
  }
  return response.json();
}
const counterTargets = new Map();
let countFrame = 0;
let running = [];
const animations = new Set();
function finishMotion() {
  cancelAnimationFrame(countFrame);
  for (const [node, value] of running) node.textContent = fmt(value);
  running = [];
  for (const animation of animations) animation.cancel();
  animations.clear();
}
function animate(node, frames, options) {
  if (reduced.matches) return;
  const animation = node.animate(frames, options);
  animations.add(animation);
  animation.onfinish = () => {
    if (options.fill === 'forwards') return;
    animation.cancel();
    animations.delete(animation);
  };
}
function playBars(container) {
  container.querySelectorAll('.bar-fill').forEach((bar, i) => animate(bar, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 650, delay: i * 60, easing: 'cubic-bezier(0.16,1,0.3,1)', fill: 'backwards' }));
}
function playColumns(container) {
  const bars = [...container.querySelectorAll('.column-fill')];
  bars.forEach((bar, i) => animate(bar, [{ opacity: .15 }, { opacity: bar.closest('.peak-column') ? 1 : .65 }], { duration: 240, delay: i * 35, fill: 'backwards' }));
  const peak = container.querySelector('.peak-column .column-fill');
  if (peak) animate(peak, [{ filter: 'drop-shadow(0 0 0 transparent)' }, { filter: 'drop-shadow(0 0 8px var(--accent))' }], { duration: 240, delay: bars.length * 35, fill: 'forwards' });
}
function playSlide(page) {
  if (reduced.matches) return;
  animate(page, [{ opacity: 0, transform: 'scale(.985)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 240, easing: 'cubic-bezier(0.22,1,0.36,1)' });
  playBars(page);
  playColumns(page);
  page.querySelectorAll('.stack').forEach(node => animate(node, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }], { duration: 700, easing: 'cubic-bezier(0.16,1,0.3,1)' }));
  running = [...counterTargets].filter(([node]) => page.contains(node) && !node.closest('[hidden]'));
  if (!running.length) return;
  const start = performance.now();
  const tick = now => {
    const progress = Math.min(1, (now - start) / 500);
    const ease = progress === 1 ? 1 : 1 - 2 ** (-10 * progress);
    for (const [node, value] of running) node.textContent = fmt(value * ease);
    if (progress < 1) countFrame = requestAnimationFrame(tick);
    else running = [];
  };
  countFrame = requestAnimationFrame(tick);
}
reduced.addEventListener('change', finishMotion);
let outgoing;
function endTransition() {
  if (!outgoing) return;
  const { page, motion } = outgoing;
  outgoing = undefined;
  motion.cancel(); page.hidden = true; page.inert = false;
}
reduced.addEventListener('change', endTransition);
let step = -1;
let voiceVisible = true;
const accents = ['#CAFF65', '#CAFF65', '#6E7BFF', '#5CE1E6', '#FF8A5B', '#B5A1FF', '#5CE1E6', '#CAFF65'];
const stops = pages.map((page, index) => {
  const button = el('button');
  button.type = 'button';
  button.dataset.go = String(index);
  button.setAttribute('aria-label', `${index + 1}번 슬라이드: ${page.querySelector('h1,h2').textContent || '서버 정체성'}`);
  $('story-progress').append(button);
  return button;
});
function showStep(next) {
  next = Math.max(0, Math.min(7, next));
  if (next === 4 && !voiceVisible) next += next > step ? 1 : -1;
  if (next === step) return;
  finishMotion(); endTransition();
  const old = pages[step];
  const moveFocus = old?.contains(document.activeElement);
  if (old && !reduced.matches) {
    old.inert = true;
    const motion = old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'cubic-bezier(0.22,1,0.36,1)' });
    outgoing = { page: old, motion };
    motion.onfinish = () => { if (outgoing?.motion === motion) endTransition(); };
  } else if (old) old.hidden = true;
  step = next;
  const page = pages[step];
  page.hidden = false;
  page.scrollTop = 0;
  document.querySelector('.story-shell').style.setProperty('--accent', accents[step]);
  $('story-position').textContent = `${String(step + 1).padStart(2, '0')} / 08`;
  $('footer-step').textContent = `${String(step + 1).padStart(2, '0')} — 08`;
  stops.forEach((button, index) => {
    button.classList.toggle('passed', index < step);
    if (index === step) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-move]').forEach(button => { button.disabled = Number(button.dataset.move) < 0 ? step === 0 : step === 7; });
  if (moveFocus) {
    const heading = page.querySelector('h1,h2');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  playSlide(page);
}
let touch = null;
let suppressClick = false;
deck.addEventListener('pointerdown', event => {
  if (event.pointerType === 'mouse' || !event.isPrimary || event.target.closest('button,a,input,select')) return;
  touch = { x: event.clientX, y: event.clientY, id: event.pointerId };
});
deck.addEventListener('pointercancel', () => { touch = null; });
deck.addEventListener('pointerup', event => {
  if (!touch || event.pointerId !== touch.id) return;
  const dx = event.clientX - touch.x, dy = event.clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    suppressClick = true;
    showStep(step + (dx < 0 ? 1 : -1));
    setTimeout(() => { suppressClick = false; }, 0);
  }
});
document.addEventListener('click', event => {
  if (suppressClick) { event.preventDefault(); return; }
  const button = event.target.closest('[data-move],[data-go]');
  if (button && !button.disabled) showStep(button.dataset.go !== undefined ? Number(button.dataset.go) : step + Number(button.dataset.move));
});
document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.target.closest('input,textarea,select,[contenteditable=true]') || deck.hidden) return;
  if (event.target.closest('[role=tablist]')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault(); showStep(step + (event.key === 'ArrowLeft' ? -1 : 1));
  }
});
function tabs(container, callback) {
  const buttons = [...container.querySelectorAll('[role=tab]')];
  const select = button => {
    buttons.forEach(item => { item.setAttribute('aria-selected', String(item === button)); item.tabIndex = item === button ? 0 : -1; });
    callback(button);
  };
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => select(button));
    button.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].focus(); select(buttons[next]);
    });
  });
}
function metric(label, value, unit, extra) {
  if (!n(value)) return null;
  const tile = el('div', 'tile');
  tile.append(el('span', '', label));
  const strong = el('strong');
  const number = el('b', 'number', fmt(value));
  counterTargets.set(number, value);
  strong.append(number, el('span', 'unit', unit));
  tile.append(strong);
  if (extra) tile.append(el('small', '', extra));
  return tile;
}
function appendIf(parent, node) { if (node) parent.append(node); }
function peakCard(label, data, unit, hour = false) {
  if (!n(data?.count)) return;
  const card = el('div', `peak${hour ? ' hour' : ''}`);
  card.append(el('span', '', label));
  card.append(el('strong', '', `${fmt(data.count)}${unit}`));
  const date = hour ? timestamp(data.startAt) : dateLabel(data.date);
  if (date) card.append(el('small', '', `${date}${hour ? '부터 60분간' : ''}`));
  $('peak-moments').append(card);
}
function gaugeRow(label, count, max, rank, unit, badge, subtitle) {
  const row = el('li', 'rank-row');
  row.append(el('span', 'rank', rank));
  const name = el('span', 'row-label', label);
  if (badge) name.append(el('b', 'badge', 'PEAK'));
  row.append(name, el('span', 'row-value', `${fmt(count)}${unit}`));
  const track = el('div', 'bar-track');
  const fill = el('div', 'bar-fill');
  fill.style.width = `${count / max * 100}%`;
  track.append(fill); row.append(track);
  if (subtitle) name.append(el('small', '', ` ${subtitle}`));
  return row;
}
function emojiNode(item) {
  const node = el('span', 'emoji');
  const raw = clean(item.emoji), label = clean(item.label);
  if (item.imageUrl) {
    try {
      const url = new URL(item.imageUrl);
      if (url.origin === 'https://cdn.discordapp.com' && /^\/emojis\/\d+\.(?:gif|webp|png)$/.test(url.pathname)) {
        const image = el('img'); image.src = url.href; image.alt = label || '이모지'; image.width = 40; image.height = 40; image.decoding = 'async';
        image.addEventListener('error', () => { node.textContent = label; node.classList.add('unavailable-emoji'); }, { once: true });
        node.append(image); return node;
      }
    } catch { /* Only normalized Discord CDN images are displayed. */ }
  }
  if (raw && !/^<a?:/.test(raw)) node.textContent = raw;
  else node.hidden = true;
  return node;
}
const periods = [
  { label: '새벽', start: 0, end: 6, range: '00~05시' },
  { label: '아침', start: 6, end: 12, range: '06~11시' },
  { label: '점심', start: 12, end: 18, range: '12~17시' },
  { label: '저녁', start: 18, end: 21, range: '18~20시' },
  { label: '밤', start: 21, end: 24, range: '21~23시' },
];
function column(value, max, label, peak, index, button = false) {
  const node = el(button ? 'button' : 'div', `column${peak ? ' peak-column' : ''}`);
  node.style.setProperty('--wave', index);
  const track = el('span', 'column-track');
  const fill = el('span', 'column-fill'); fill.style.height = `${max ? n(value) / max * 100 : 0}%`;
  track.append(fill); node.append(track, el('span', 'column-label', label));
  if (!button) node.setAttribute('aria-label', `${label}요일 ${fmt(value)}개`);
  return node;
}
function hideEmpty(id) { const node = $(id); node.hidden = !node.children.length; }
let data;
let channelMode = 'messages';
let monthMode = 'messages';
let selectedMonth = 0;
function renderChannels(replay = false) {
  const list = $('channel-list'); list.replaceChildren();
  const rows = (channelMode === 'messages' ? data.topChannelsByMessages : data.topChannelsByAuthors).filter(item => n(item.count) && channel(item.channelName)).slice(0, 3);
  const max = Math.max(0, ...rows.map(item => item.count));
  rows.forEach((item, index) => list.append(gaugeRow(channel(item.channelName), item.count, max, index + 1, channelMode === 'messages' ? '개' : '명')));
  list.hidden = !rows.length;
  list.setAttribute('aria-labelledby', `channel-${channelMode}`);
  if (replay) playBars(list);
}
function updateReadout() {
  const readout = $('month-readout'); readout.replaceChildren();
  readout.append(el('strong', '', `${selectedMonth + 1}월`));
  readout.append(el('span', '', `메시지 ${fmt(data.messages.monthlyCounts[selectedMonth])}개 · 활동 멤버 ${fmt(data.monthlyActiveAuthors[selectedMonth])}명`));
  $('monthly-chart').querySelectorAll('button').forEach((button, index) => button.setAttribute('aria-pressed', String(index === selectedMonth)));
}
function renderMonths(replay = false) {
  const chart = $('monthly-chart'); chart.replaceChildren();
  const values = monthMode === 'messages' ? data.messages.monthlyCounts : data.monthlyActiveAuthors;
  const max = Math.max(0, ...values.map(n));
  for (let index = 0; index < 12; index++) {
    const value = n(values[index]);
    const node = column(value, max, String(index + 1), value === max && max > 0, index, true);
    node.type = 'button';
    node.setAttribute('aria-label', `${index + 1}월: 메시지 ${fmt(data.messages.monthlyCounts[index])}개, 활동 멤버 ${fmt(data.monthlyActiveAuthors[index])}명`);
    node.addEventListener('click', () => { selectedMonth = index; updateReadout(); });
    chart.append(node);
  }
  chart.setAttribute('aria-labelledby', `month-${monthMode}`);
  updateReadout();
  if (replay) playColumns(chart);
}
function bindRecap(recap) {
  data = recap;
  const messages = data.messages;
  const guildName = clean(data.guildName) || 'SERVER';
  document.title = `${data.yyyy} ${guildName}`;
  put('recap-heading', `${guildName} · ${data.yyyy}`);
  put('intro-badge', `${data.yyyy} SERVER RECAP`);
  put('recap-title', guildName);
  const typeLabel = clean(data.analysis?.typeLabel);
  put('activity-type', typeLabel);
  put('analysis-comment', clean(data.analysis?.comment));
  pages.forEach((page, index) => stops[index].setAttribute('aria-label', `${index + 1}번 슬라이드: ${page.querySelector('h1,h2').textContent || `${data.yyyy} 서버 요약`}`));
  const scale = $('scale-stats');
  appendIf(scale, metric('총 메시지', messages.total, '개'));
  appendIf(scale, metric('활동 멤버', data.activeAuthors, '명'));
  appendIf(scale, metric('대화한 날', messages.activeDays, '일'));
  const start = shortDate(messages.longestStreakStartDate), end = shortDate(messages.longestStreakEndDate);
  appendIf(scale, metric('최장 연속 대화', messages.longestStreakDays, '일', start && end ? `${start} - ${end}` : ''));
  hideEmpty('scale-stats');
  peakCard('가장 시끄러웠던 하루', messages.peakDay, '개');
  peakCard('가장 많은 멤버가 모인 날', data.peakAuthorsDay, '명');
  peakCard('역대급 화력 1시간', messages.peak60Minutes, '개', true);
  hideEmpty('peak-moments');
  $('channels-panel').hidden = ![...data.topChannelsByMessages, ...data.topChannelsByAuthors].some(item => n(item.count) && channel(item.channelName));
  renderChannels();
  const kinds = messages.messageKinds;
  const kindValues = kinds ? [n(kinds.text), n(kinds.linkOrFile), n(kinds.media)] : [];
  const denominator = kindValues.reduce((sum, value) => sum + value, 0);
  $('kinds-panel').hidden = !denominator;
  const labels = ['텍스트', '링크·첨부', '사진·미디어'], colors = ['#6E7BFF', '#5CE1E6', '#B5A1FF'];
  kindValues.forEach((value, index) => {
    if (!value) return;
    const percent = value / denominator * 100;
    const segment = el('span'); segment.style.width = `${percent}%`; segment.style.background = colors[index]; segment.setAttribute('aria-label', `${labels[index]} ${percent.toFixed(1)}%`); $('type-bar').append(segment);
    const legend = el('div'); legend.style.setProperty('--segment', colors[index]);
    const label = el('span'); label.append(el('i'), document.createTextNode(labels[index]));
    legend.append(label, el('b', '', `${percent.toFixed(1)}%`)); $('type-legend').append(legend);
  });
  const hours = messages.weekdayHourCounts;
  const periodCounts = periods.map(period => {
    let count = 0;
    for (let day = 0; day < 7; day++) for (let hour = period.start; hour < period.end; hour++) count += n(hours[day * 24 + hour]);
    return count;
  });
  const periodMax = Math.max(...periodCounts), peakPeriod = periodCounts.indexOf(periodMax);
  $('period-panel').hidden = !periodMax;
  if (periodMax) {
    put('time-summary', `${periods[peakPeriod].label}에 가장 활발했어요`);
    periods.forEach((period, index) => {
      if (periodCounts[index]) $('period-list').append(gaugeRow(period.label, periodCounts[index], periodMax, '', '개', index === peakPeriod, period.range));
    });
  }
  const days = [1, 2, 3, 4, 5, 6, 0], dayNames = ['월', '화', '수', '목', '금', '토', '일'];
  const dayCounts = days.map(day => { let count = 0; for (let hour = 0; hour < 24; hour++) count += n(hours[day * 24 + hour]); return count; });
  const dayMax = Math.max(...dayCounts);
  $('weekday-panel').hidden = !dayMax;
  if (dayMax) {
    put('weekday-summary', `가장 활발한 요일: ${dayNames[dayCounts.indexOf(dayMax)]}요일`);
    dayCounts.forEach((value, index) => $('weekday-chart').append(column(value, dayMax, dayNames[index], value === dayMax, index)));
  }
  const streaming = data.voice.streaming, video = data.voice.selfVideo;
  voiceVisible = !!(n(streaming.durationMs) || n(video.durationMs));
  stops[4].disabled = !voiceVisible;
  const voiceStat = (label, stat, members, memberLabel) => {
    if (!n(stat.durationMs)) return;
    const node = el('div', 'tile'); node.append(el('span', '', label), el('strong', '', duration(stat.durationMs)));
    const details = [];
    if (n(stat.sessions)) details.push(`${fmt(stat.sessions)}회`);
    if (n(members)) details.push(`${memberLabel} ${fmt(members)}명`);
    if (details.length) node.append(el('small', '', details.join(' · ')));
    $('voice-stats').append(node);
  };
  voiceStat('화면 공유 방송', streaming, data.broadcasters.streaming, '방송한 멤버');
  voiceStat('캠/비디오 방송', video, data.broadcasters.selfVideo, '참여한 멤버');
  const highlight = (label, value, detail) => {
    const row = el('div'); row.append(el('span', '', label)); const strong = el('strong', '', value);
    if (detail) strong.append(el('small', '', detail)); row.append(strong); $('voice-highlights').append(row);
  };
  const longest = Math.max(n(streaming.longestMs), n(video.longestMs));
  if (longest) highlight('최장 단일 방송', duration(longest));
  if (n(data.topStreamingChannel?.durationMs) && channel(data.topStreamingChannel.channelName)) highlight('최다 방송 채널', channel(data.topStreamingChannel.channelName), duration(data.topStreamingChannel.durationMs));
  if (n(data.peakConcurrentStreaming?.count)) highlight('최다 동시 방송', `${fmt(data.peakConcurrentStreaming.count)}개 동시 송출`, timestamp(data.peakConcurrentStreaming.startAt));
  hideEmpty('voice-highlights');
  put('reaction-summary', n(messages.reactionsReceived) ? `총 ${fmt(messages.reactionsReceived)}개의 반응` : '');
  const emojis = messages.topEmoji.filter(item => n(item.count) && (item.imageUrl || clean(item.emoji))).slice(0, 3);
  emojis.forEach((item, index) => {
    const tile = el('div', 'emoji-tile'); tile.append(el('small', '', `${index + 1}위`), emojiNode(item), el('strong', '', `${fmt(item.count)}회`)); $('emoji-list').append(tile);
  });
  $('emoji-panel').hidden = !n(messages.reactionsReceived) && !emojis.length;
  const legend = messages.topReactedMessage;
  if (n(legend?.count) && channel(legend.channelName)) {
    $('legend-message').hidden = false;
    $('legend-description').append(document.createTextNode(`${channel(legend.channelName)}에서 `), el('strong', '', `${fmt(legend.count)}개`), document.createTextNode('의 반응을 받은 메시지'));
    const url = discordUrl(legend.url); $('discord-link').hidden = !url; if (url) $('discord-link').href = url;
  }
  const topics = (data.analysis?.topics || []).filter(topic => clean(topic.label) && n(topic.count));
  topics.slice(0, 3).forEach((topic, index) => {
    const row = el('li', 'rank-row'); row.append(el('span', 'rank', index + 1), el('span', 'row-label', clean(topic.label)), el('span', 'row-value', `${fmt(topic.count)}개`)); $('topic-list').append(row);
  });
  topics.slice(3).forEach(topic => $('topic-chips').append(el('span', 'chip', clean(topic.label))));
  $('topics-panel').hidden = !topics.length;
  const monthTop = messages.monthlyCounts.map((value, index) => ({ value: n(value), index })).filter(item => item.value).sort((a, b) => b.value - a.value || a.index - b.index).slice(0, 3);
  monthTop.forEach((item, index) => { const row = el('li'); row.append(el('span', 'rank', `${index + 1}위`), el('span', '', `${item.index + 1}월`), el('strong', '', `${fmt(item.value)}개`)); $('month-top').append(row); });
  hideEmpty('month-top');
  $('monthly-panel').hidden = !messages.monthlyCounts.some(n) && !data.monthlyActiveAuthors.some(n);
  selectedMonth = monthTop[0]?.index ?? data.monthlyActiveAuthors.findIndex(n);
  if (selectedMonth < 0) selectedMonth = 0;
  renderMonths();
  put('summary-title', `${data.yyyy} 서버 요약`); put('poster-context', `${data.yyyy} SERVER RECAP`); put('poster-guild', guildName); put('poster-title', typeLabel);
  const posterStat = (label, value) => {
    if (!value) return;
    const node = el('div', 'poster-stat'); node.append(el('span', '', label));
    const strong = el('strong'); if (value instanceof Node) strong.append(value); else strong.textContent = value;
    node.append(strong); $('poster-stats').append(node);
  };
  posterStat('총 메시지', n(messages.total) ? `${fmt(messages.total)}개` : '');
  posterStat('활동 멤버', n(data.activeAuthors) ? `${fmt(data.activeAuthors)}명` : '');
  const topChannel = data.topChannelsByMessages.find(item => n(item.count) && channel(item.channelName));
  posterStat('최다 채널', topChannel ? channel(topChannel.channelName) : '');
  posterStat('피크 시간대', periodMax ? periods[peakPeriod].label : '');
  const totalVoice = n(streaming.durationMs) + n(video.durationMs);
  posterStat('총 방송 시간', totalVoice ? duration(totalVoice) : '');
  posterStat('인기 이모지 1위', emojis[0] ? emojiNode(emojis[0]) : '');
}
tabs($('channels-panel').querySelector('.tabs'), button => { channelMode = button.dataset.channel; renderChannels(true); });
tabs($('monthly-panel').querySelector('.tabs'), button => { monthMode = button.dataset.monthMode; renderMonths(true); });
$('share').addEventListener('click', async () => {
  const button = $('share'); button.disabled = true; $('share-status').textContent = '';
  try {
    const result = await api('/share', 'POST');
    const url = new URL(result.url, location.origin);
    if (url.origin !== location.origin || !/^\/recap\/g\/[0-9a-f]{32}$/.test(url.pathname) || url.search || url.hash) throw new Error('Invalid share URL');
    $('share-link').href = $('share-link').textContent = url.href;
    $('share-result').hidden = false; button.hidden = true;
  } catch {
    button.disabled = !bearer;
    $('share-status').textContent = bearer ? '공유 링크 생성 실패' : '링크 만료';
  }
});
$('copy-share').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('share-link').href); $('share-status').textContent = '복사 완료';
  } catch {
    const range = document.createRange(); range.selectNodeContents($('share-link'));
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    $('share-link').focus();
  }
});
async function loadRecap() {
  $('retry').hidden = true;
  if (!bearer) { $('load-message').textContent = '링크 만료'; return; }
  $('load-message').textContent = '불러오는 중';
  try {
    const recap = await api();
    bindRecap(recap);
    $('load-state').hidden = true; deck.hidden = false; showStep(0);
  } catch {
    $('load-message').textContent = bearer ? '리캡을 불러오지 못했어요' : '링크 만료';
    $('retry').hidden = !bearer;
  }
}
$('retry').addEventListener('click', loadRecap);
void loadRecap();

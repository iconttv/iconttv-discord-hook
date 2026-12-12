const byId = id => document.getElementById(id);
const pages = [...document.querySelectorAll('.slide[data-step]')];
const storageKey = 'iconttv.recap.token';
const fragment = new URLSearchParams(location.hash.slice(1)).get('token');
if (location.hash)
  history.replaceState(null, '', location.pathname + location.search);
let bearer = fragment || '';
try {
  if (fragment !== null) sessionStorage.setItem(storageKey, bearer);
  else bearer = sessionStorage.getItem(storageKey) || '';
} catch {
  /* The fragment works without browser storage. */
}
addEventListener('hashchange', () => {
  if (new URLSearchParams(location.hash.slice(1)).has('token'))
    location.reload();
});
async function api(path, method = 'GET') {
  const r = await fetch(`/api/recap/${path}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}` },
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  });
  if (!r.ok) {
    if ([401, 403].includes(r.status)) {
      bearer = '';
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* Optional storage. */
      }
    }
    throw new Error(String(r.status));
  }
  return r.json();
}
let step = -1;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const counters = new Map();
let countFrame = 0;
let runningCounts = [];
const slideAnimations = new Map();
function finishCounts() {
  cancelAnimationFrame(countFrame);
  countFrame = 0;
  for (const [element, counter] of runningCounts)
    element.textContent = counter.render(counter.values);
  runningCounts = [];
}
function playCounts(slide) {
  finishCounts();
  if (reducedMotion.matches) return;
  runningCounts = [...counters].filter(
    ([element]) => slide.contains(element) && !element.closest('[hidden]')
  );
  if (!runningCounts.length) return;
  const started = performance.now();
  const tick = now => {
    const progress = Math.max(0, Math.min(1, (now - started) / 500));
    const eased = progress === 1 ? 1 : 1 - 2 ** (-10 * progress);
    for (const [element, counter] of runningCounts) {
      for (let index = 0; index < counter.values.length; index++)
        counter.current[index] = counter.values[index] * eased;
      element.textContent = counter.render(counter.current);
    }
    if (progress < 1) countFrame = requestAnimationFrame(tick);
    else finishCounts();
  };
  tick(started);
}
function finishSlideAnimations() {
  for (const [slide, animation] of slideAnimations) {
    animation.cancel();
    slide.classList.remove('slide-exit');
    slide.inert = false;
    slide.removeAttribute('aria-hidden');
  }
  slideAnimations.clear();
}
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) {
    finishCounts();
    finishSlideAnimations();
  }
});
const stops = pages.map((slide, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.go = i;
  b.setAttribute('aria-label', `${i + 1} / 7`);
  byId('story-progress').append(b);
  return b;
});
function showStep(next) {
  if (byId('recap').hidden || !pages[next] || next === step) return;
  const previous = pages[step];
  const previousScroll = previous?.scrollTop;
  const moveFocus = previous?.contains(document.activeElement);
  finishCounts();
  finishSlideAnimations();
  if (previous) {
    previous.classList.remove('is-active');
    previous.hidden = true;
  }
  step = next;
  const current = pages[step];
  current.hidden = false;
  current.scrollTop = 0;
  // Both slides occupy the same grid cell; the outgoing slide keeps its scroll.
  if (!reducedMotion.matches) {
    const transition = (slide, frames, exiting = false) => {
      const animation = slide.animate(frames, {
        duration: 240,
        easing: 'cubic-bezier(.22,1,.36,1)',
      });
      slideAnimations.set(slide, animation);
      animation.finished.then(() => {
        if (slideAnimations.get(slide) !== animation) return;
        slideAnimations.delete(slide);
        if (exiting) {
          slide.classList.remove('slide-exit');
          slide.inert = false;
          slide.removeAttribute('aria-hidden');
        }
      }, () => {});
    };
    if (previous) {
      previous.classList.add('slide-exit');
      previous.scrollTop = previousScroll;
      previous.inert = true;
      previous.setAttribute('aria-hidden', 'true');
      transition(previous, [{ opacity: 1 }, { opacity: 0 }], true);
    }
    transition(current, [
      { opacity: 0, transform: 'scale(.985)' },
      { opacity: 1, transform: 'scale(1)' },
    ]);
  }
  current.classList.add('is-active');
  if (!reducedMotion.matches) {
    // Reset CSS timelines even when rapid navigation revisits within one frame.
    for (const animation of current.getAnimations({ subtree: true })) {
      if ('animationName' in animation) {
        animation.currentTime = 0;
        animation.play();
      }
    }
  }
  playCounts(current);
  if (moveFocus) {
    pages[step].tabIndex = -1;
    pages[step].focus({ preventScroll: true });
  }
  byId('story-position').textContent =
    `${String(step + 1).padStart(2, '0')} / 07`;
  stops.forEach((b, i) => {
    b.classList.toggle('complete', i < step);
    b.setAttribute('aria-current', i === step ? 'step' : 'false');
  });
  for (const b of document.querySelectorAll('[data-move]'))
    b.disabled = !pages[step + Number(b.dataset.move)];
}
const interactive =
  'button,a,input,select,summary,[role="meter"],[role="grid"],.heatmap';
let touch,
  swiped = false;
const deck = byId('recap');
deck.addEventListener('pointerdown', e => {
  swiped = false;
  touch =
    e.isPrimary &&
    e.button === 0 &&
    e.target.closest('.slide') &&
    !e.target.closest(interactive)
      ? [e.clientX, e.clientY, e.pointerId]
      : null;
});
deck.addEventListener('pointercancel', () => {
  touch = null;
});
deck.addEventListener('pointerup', e => {
  if (!touch || e.pointerId !== touch[2]) return;
  const dx = e.clientX - touch[0],
    dy = e.clientY - touch[1];
  touch = null;
  if (Math.abs(dx) > 44 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
    swiped = true;
    showStep(step + (dx < 0 ? 1 : -1));
  }
});
document.addEventListener('click', e => {
  if (swiped && e.detail) {
    swiped = false;
    return;
  }
  const b = e.target.closest('[data-move],[data-go]');
  if (b) {
    showStep(
      b.dataset.go !== undefined
        ? Number(b.dataset.go)
        : step + Number(b.dataset.move)
    );
    return;
  }
  const slide = e.target.closest('.slide');
  if (
    !slide ||
    !e.detail ||
    e.target.closest(interactive) ||
    window.getSelection()?.toString()
  )
    return;
  const r = slide.getBoundingClientRect(),
    x = (e.clientX - r.left) / r.width;
  if (x < 0.18 || x > 0.82) showStep(step + (x < 0.18 ? -1 : 1));
});
document.addEventListener('keydown', e => {
  if (
    e.defaultPrevented ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    e.target.closest('input,textarea,select,[contenteditable=true]')
  )
    return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    showStep(step + (e.key === 'ArrowLeft' ? -1 : 1));
  }
});
byId('share').addEventListener('click', async () => {
  const b = byId('share');
  b.disabled = true;
  byId('share-status').textContent = '';
  try {
    const { url } = await api('share', 'POST');
    const link = new URL(url);
    if (
      link.origin !== location.origin ||
      !/^\/recap\/s\/[0-9a-f]{32}$/.test(link.pathname) ||
      link.search ||
      link.hash
    )
      throw new Error('Invalid URL');
    const a = byId('share-link');
    a.href = a.textContent = link.href;
    byId('share-result').hidden = false;
    b.hidden = true;
  } catch {
    b.disabled = !bearer;
    byId('share-status').textContent = bearer
      ? '공유 링크 생성 실패'
      : '링크 만료';
  }
});
byId('copy-share').addEventListener('click', async () => {
  const a = byId('share-link');
  try {
    await navigator.clipboard.writeText(a.href);
    byId('share-status').textContent = '복사 완료';
  } catch {
    const r = document.createRange();
    r.selectNodeContents(a);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }
});
async function loadRecap() {
  byId('retry').hidden = true;
  if (!bearer) {
    byId('load-message').textContent = '/recap';
    return;
  }
  try {
    bindRecap(await api('me'));
    byId('load-state').hidden = true;
    deck.hidden = false;
    showStep(0);
  } catch (e) {
    byId('load-message').textContent = !bearer
      ? '링크 만료'
      : e.message === '404'
        ? '404'
        : '연결 실패';
    byId('retry').hidden = !bearer || e.message === '404';
  }
}
byId('retry').addEventListener('click', loadRecap);
void loadRecap();
function bindRecap(data) {
  finishCounts();
  counters.clear();
  const list = value => (Array.isArray(value) ? value : []);
  const valid = value =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const positive = value => valid(value) && value > 0;
  const format = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
  const number = value => format.format(value);
  const count = (value, suffix = '', prefix = '') => ({
    values: [value],
    render: ([current]) =>
      `${prefix}${number(Number.isInteger(value) ? Math.round(current) : current)}${suffix}`,
  });
  const setContent = (element, value) => {
    if (value?.render) {
      value.current = [...value.values];
      counters.set(element, value);
      element.textContent = value.render(value.values);
    } else element.textContent = value ?? '';
  };
  const details = data.details ?? {};
  const messages = details.messages ?? {};
  const choose = (value, fallback) => value ?? fallback;
  const channels = list(messages.topChannels);
  const channelNames = new Map(
    channels
      .filter(channel => channel?.channelName)
      .map(channel => [channel.channelId, channel.channelName])
  );
  if (details.favoriteChannel?.channelName)
    channelNames.set(
      details.favoriteChannel.channelId,
      details.favoriteChannel.channelName
    );
  const clean = value =>
    typeof value === 'string'
      ? value
          .trim()
          .replace(
            /<#(\d+)>/g,
            (_, id) =>
              `#${String(channelNames.get(id) ?? '채널').replace(/^#+/, '')}`
          )
          .replace(/<@!?(\d+)>/g, (_, id) =>
            id === details.memberId ? data.memberName || '멤버' : '멤버'
          )
          .replace(/<@&\d+>/g, '역할')
          .replace(/<a?:([A-Za-z0-9_]+):\d+>/g, ':$1:')
          .replace(/iconttv/gi, ' ').replace(/\s+/g, ' ').trim()
      : '';
  const channelLabel = value => {
    const label = clean(value).replace(/^#+\s*/, '');
    return label ? `#${label}` : '';
  };
  const node = (tag, content, className) => {
    const element = document.createElement(tag);
    if (content !== undefined) setContent(element, content);
    if (className) element.className = className;
    return element;
  };
  const reveal = (element, visible) => {
    if (!element) return;
    const block = element.closest('[data-block]') ?? element;
    block.hidden = !visible;
  };
  const text = (id, value, visible = Boolean(value)) => {
    const element = byId(id);
    if (!element) return;
    setContent(element, value);
    reveal(element, visible);
  };
  const fill = (id, children) => {
    const element = byId(id);
    if (!element) return;
    element.replaceChildren(...children);
    reveal(element, children.length > 0);
  };
  const meter = (value, maximum, className, index) => {
    const element = node('div', undefined, `bar-track ${className}`);
    element.setAttribute('role', 'meter');
    element.setAttribute('aria-valuemin', '0');
    element.setAttribute('aria-valuemax', String(maximum));
    element.setAttribute('aria-valuenow', String(value));
    element.setAttribute('aria-label', `${number(value)}개`);
    const fill = node('div', undefined, 'bar-fill');
    fill.style.width = `${(value / maximum) * 100}%`;
    fill.style.animationDelay = `${index * 60}ms`;
    element.append(fill);
    return element;
  };
  const row = (label, value, className = 'metric-row') => {
    const element = node('li', undefined, className);
    element.append(
      node('span', label, 'metric-label'),
      node('span', value, 'metric-value')
    );
    return element;
  };
  const tile = (label, value, className) => {
    const element = node('div', undefined, className);
    element.setAttribute('data-block', '');
    element.append(
      node('span', label, 'metric-label'),
      node('strong', value, 'metric-value')
    );
    return element;
  };
  const duration = value =>
    value < 3600000
      ? count(value / 60000, '분')
      : count(value / 3600000, '시간');
  const date = value =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value.replace(/-/g, '.')
      : '';
  const rankLabel = value =>
    positive(value?.rank) ? `서버 ${number(value.rank)}위` : '';
  const total = choose(messages.total, data.messageCount);
  const days = choose(messages.activeDays, data.activeDays);
  const streak = choose(messages.longestStreakDays, data.streakDays);
  const start = date(choose(messages.longestStreakStartDate, data.streakStart));
  const end = date(choose(messages.longestStreakEndDate, data.streakEnd));
  const voice = details.voice;
  const voiceDuration =
    voice &&
    (valid(voice.streaming?.durationMs) || valid(voice.selfVideo?.durationMs))
      ? (voice.streaming?.durationMs ?? 0) + (voice.selfVideo?.durationMs ?? 0)
      : undefined;
  const broadcast = choose(
    details.broadcastDurationMs,
    choose(voiceDuration, data.broadcastMs)
  );
  const year = choose(details.yyyy, data.year);
  const member = clean(data.memberName || details.memberName);
  // The summary DTO supplies a placeholder even when no guild name was archived.
  const guild = clean(data.details ? details.guildName : data.guildName);
  const yearHeading = `${year} RECAP`;
  const context = guild ? `${year} · ${guild}` : yearHeading;
  const titles = list(details.titles)
    .map(title => clean(title?.label))
    .filter(Boolean);
  const activityLabels = {
    sparse: '활동 기록이 적은 조용한 참여자',
    live_presence: '화면과 카메라로 남긴 참여 기록',
    conversationalist: '메시지를 통한 대화 중심 참여자',
    regular: '꾸준히 방문하고 대화하는 참여자',
    night_owl: '야간 메시지 비중이 높은 참여자',
    resource_curator: '링크와 자료를 나누는 서가 지기',
    photo_diary: '올해의 사진 일기',
    community_connector: '반응을 많이 받는 대화 참여자',
    channel_regular: '특정 채널 중심으로 활동하는 참여자',
    balanced: '여러 방식으로 고르게 참여',
  };
  const title = titles[0] || member;
  text('recap-heading', yearHeading);
  text('intro-badge', context);
  text('recap-title', title);
  fill(
    'title-chips',
    titles.slice(1).map(label => node('span', label, 'chip'))
  );
  text(
    'activity-type',
    activityLabels[details.analysis?.type] ?? clean(details.analysis?.type)
  );
  text('description', clean(details.analysis?.comment));
  text('message-count', positive(total) ? count(total, '개') : '');
  text(
    'message-rank',
    rankLabel(choose(details.messageRank, data.messageRank))
  );
  text('active-days', positive(days) ? count(days, '일') : '');

  const topChannels = channels
    .filter(
      channel => positive(channel?.count) && channelLabel(channel.channelName)
    )
    .slice(0, 3);
  const channelMaximum = Math.max(
    0,
    ...topChannels.map(channel => channel.count)
  );
  const channelRows = topChannels.map((channel, index) => {
    const element = row(
      channelLabel(channel.channelName),
      count(channel.count, '개'),
      'metric-row channel-row'
    );
    element.insertBefore(
      meter(channel.count, channelMaximum, 'channel-meter', index),
      element.lastChild
    );
    return element;
  });
  const historicalChannel = channelLabel(data.favoriteChannel);
  if (!channelRows.length && historicalChannel)
    channelRows.push(row(historicalChannel, '', 'metric-row channel-row'));
  fill('channel-list', channelRows);

  const svgNS = 'http://www.w3.org/2000/svg';
  const svgElement = (tag, attributes, className) => {
    const element = document.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attributes))
      element.setAttribute(key, String(value));
    if (className) element.setAttribute('class', className);
    return element;
  };
  const kinds = messages.messageKinds;
  const kindDefinitions = [
    ['text', '텍스트'],
    ['linkOrFile', '링크 · 첨부'],
    ['media', '사진 · 이미지'],
  ];
  const kindTotal =
    kinds && kindDefinitions.every(([key]) => valid(kinds[key]))
      ? kindDefinitions.reduce((sum, [key]) => sum + kinds[key], 0)
      : 0;
  const typeChart = svgElement(
    'svg',
    { viewBox: '0 0 100 10', preserveAspectRatio: 'none', role: 'img' },
    'type-stack'
  );
  let offset = 0;
  const kindLegend = [];
  if (kindTotal > 0) {
    typeChart.setAttribute(
      'aria-label',
      kindDefinitions
        .map(([key, label]) => `${label} ${number(kinds[key])}개`)
        .join(', ')
    );
    kindDefinitions.forEach(([key, label]) => {
      const width = (kinds[key] / kindTotal) * 100;
      typeChart.append(
        svgElement(
          'rect',
          { x: offset, y: 0, width, height: 10 },
          `type-segment type-${key}`
        )
      );
      offset += width;
      const item = node('span', undefined, `type-item type-${key}`);
      item.append(
        node('span', label, 'type-label'),
        node(
          'strong',
          {
            values: [kinds[key], width],
            render: ([value, ratio]) =>
              `${number(Number.isInteger(kinds[key]) ? Math.round(value) : value)}개 · ${number(ratio)}%`,
          },
          'type-value'
        )
      );
      kindLegend.push(item);
    });
  }
  fill('type-bar', kindTotal > 0 ? [typeChart] : []);
  fill('type-legend', kindLegend);

  // Stored weekday/hour buckets are already KST, with Sunday at index zero.
  const hourBuckets = list(messages.weekdayHourCounts);
  const hourTotals = Array(24).fill(0);
  const dayTotals = Array(7).fill(0);
  for (let day = 0; day < 7; day++) {
    for (let hour = 0; hour < 24; hour++) {
      const count = hourBuckets[day * 24 + hour];
      if (valid(count)) {
        hourTotals[hour] += count;
        dayTotals[day] += count;
      }
    }
  }
  const periods = [
    ['아침', 6, 11],
    ['점심', 11, 17],
    ['저녁', 17, 21],
    ['밤', 21, 24],
    ['새벽', 0, 6],
  ].map(([label, from, to]) => ({
    label,
    from,
    to,
    count: hourTotals.slice(from, to).reduce((sum, count) => sum + count, 0),
  }));
  const peakPeriodCount = Math.max(...periods.map(period => period.count));
  const peakPeriods = periods.filter(
    period => period.count === peakPeriodCount && peakPeriodCount > 0
  );
  text(
    'time-summary',
    peakPeriods.length
      ? `${peakPeriods.map(period => period.label).join(' · ')} 시간대에 가장 활발했어요`
      : ''
  );
  fill(
    'period-list',
    peakPeriodCount > 0
      ? periods.map((period, index) => {
          const element = row(
            period.label,
            count(period.count, '개'),
            `period-row${period.count === peakPeriodCount ? ' peak' : ''}`
          );
          element.setAttribute(
            'aria-label',
            `${period.label} ${period.from}–${period.to}시 KST, ${number(period.count)}개`
          );
          element.insertBefore(
            meter(period.count, peakPeriodCount, 'activity-meter', index),
            element.lastChild
          );
          if (period.count === peakPeriodCount)
            element.append(node('span', 'PEAK', 'peak-label'));
          return element;
        })
      : []
  );
  const weekdays = [1, 2, 3, 4, 5, 6, 0];
  const shortDays = ['일', '월', '화', '수', '목', '금', '토'];
  const fullDays = [
    '일요일',
    '월요일',
    '화요일',
    '수요일',
    '목요일',
    '금요일',
    '토요일',
  ];
  const peakDayCount = Math.max(...dayTotals);
  const peakWeekdays = weekdays.filter(
    day => dayTotals[day] === peakDayCount && peakDayCount > 0
  );
  text(
    'weekday-summary',
    peakWeekdays.length
      ? `가장 활발한 요일: ${peakWeekdays.map(day => fullDays[day]).join(' · ')}`
      : ''
  );
  fill(
    'weekday-list',
    peakDayCount > 0
      ? weekdays.map((day, index) => {
          const element = node(
            'li',
            undefined,
            `weekday-col${dayTotals[day] === peakDayCount ? ' peak' : ''}`
          );
          element.setAttribute(
            'aria-label',
            `${fullDays[day]} ${number(dayTotals[day])}개`
          );
          const svg = svgElement(
            'svg',
            {
              viewBox: '0 0 10 100',
              preserveAspectRatio: 'none',
              'aria-hidden': true,
            },
            'weekday-barplot'
          );
          svg.style.animationDelay = `${index * 35}ms`;
          svg.style.setProperty('--peak-delay', `${index * 35 + 500}ms`);
          const height = (dayTotals[day] / peakDayCount) * 100;
          svg.append(
            svgElement(
              'rect',
              { x: 0, y: 100 - height, width: 10, height, rx: 1 },
              'weekday-bar'
            )
          );
          element.append(
            node('span', count(dayTotals[day]), 'metric-value'),
            svg,
            node('span', shortDays[day], 'metric-label')
          );
          return element;
        })
      : []
  );

  text('streak-days', positive(streak) ? count(streak, '일') : '');
  text(
    'streak-range',
    positive(streak) && start && end ? `${start} — ${end}` : ''
  );
  text('broadcast-time', positive(broadcast) ? duration(broadcast) : '');
  text(
    'broadcast-rank',
    positive(broadcast)
      ? rankLabel(choose(details.broadcastDurationRank, data.broadcastRank))
      : ''
  );
  const storedMonthly = choose(messages.monthlyCounts, data.monthlyCounts);
  const months = Array.from({ length: 12 }, (_, index) =>
    valid(storedMonthly?.[index]) ? storedMonthly[index] : null
  );
  const monthPeak = Math.max(0, ...months.filter(valid));
  const rankedMonths = months
    .map((count, index) => ({ count, index }))
    .filter(month => positive(month.count))
    .sort((a, b) => b.count - a.count || a.index - b.index);
  fill(
    'month-top',
    rankedMonths
      .slice(0, 3)
      .map(month =>
        row(
          `${month.index + 1}월`,
          count(month.count, '개'),
          'metric-row month-row'
        )
      )
  );

  const detailedTopics = list(details.analysis?.topics);
  const topics = (
    detailedTopics.length
      ? detailedTopics
      : list(data.topics).map(label => ({ label }))
  )
    .filter(t => clean(t?.label) && (t.count == null || positive(t.count)))
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  function topicLabel(topic) {
    const ids = [details.guildId, topic.channelId, topic.messageId];
    const linkable = ids.every(
      id => typeof id === 'string' && /^\d{1,20}$/.test(id)
    );
    const el = node(
      linkable ? 'a' : 'span',
      clean(topic.label),
      'metric-label'
    );
    if (linkable) {
      el.href = `https://discord.com/channels/${ids.join('/')}`;
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    }
    return el;
  }
  fill(
    'topic-list',
    topics.slice(0, 3).map(topic => {
      const el = row(
        '',
        positive(topic.count) ? count(topic.count, '개') : '',
        'metric-row topic-row'
      );
      el.firstChild.replaceWith(topicLabel(topic));
      return el;
    })
  );
  const words = list(details.distinctiveWords).length
    ? details.distinctiveWords.map(word => clean(word?.word))
    : list(data.words).map(clean);
  fill('topic-chips', [
    ...topics.slice(3).map(t => {
      const e = topicLabel(t);
      e.className = 'chip';
      return e;
    }),
    ...words.filter(Boolean).map(w => node('span', w, 'chip')),
  ]);

  const chart = byId('monthly-counts');
  if (chart) {
    chart.replaceChildren();
    reveal(chart, monthPeak > 0);
    if (monthPeak > 0) {
      const buttons = months.map((count, index) => {
        const button = node(
          'button',
          undefined,
          `chart-col${count === monthPeak ? ' peak' : ''}${count === null ? ' missing' : ''}`
        );
        button.type = 'button';
        button.dataset.month = String(index);
        button.setAttribute(
          'aria-label',
          `${index + 1}월${count === null ? '' : ` · ${number(count)}개`}`
        );
        const svg = svgElement(
          'svg',
          {
            viewBox: '0 0 10 100',
            preserveAspectRatio: 'none',
            'aria-hidden': true,
          },
          'barplot'
        );
        svg.style.animationDelay = `${index * 35}ms`;
        svg.style.setProperty('--peak-delay', `${index * 35 + 500}ms`);
        const height = positive(count) ? (count / monthPeak) * 100 : 0;
        svg.append(
          svgElement(
            'rect',
            { x: 0, y: 100 - height, width: 10, height, rx: 1 },
            'bar'
          )
        );
        button.append(
          svg,
          node('span', `${index + 1}월`, 'month'),
          node('span', count === null ? '—' : {
            values: [count],
            render: ([value]) =>
              number(Number.isInteger(count) ? Math.round(value) : value),
          }, 'month-count')
        );
        return button;
      });
      const select = (index, focus = false) => {
        buttons.forEach((button, position) => {
          button.setAttribute('aria-pressed', String(position === index));
          button.tabIndex = position === index ? 0 : -1;
        });
        text('month-readout', buttons[index].getAttribute('aria-label'));
        if (focus) buttons[index].focus();
      };
      buttons.forEach((button, index) => {
        button.addEventListener('click', () => select(index));
        button.addEventListener('keydown', event => {
          let next;
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown')
            next = (index + 1) % 12;
          if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
            next = (index + 11) % 12;
          if (event.key === 'Home') next = 0;
          if (event.key === 'End') next = 11;
          if (next === undefined) return;
          event.preventDefault();
          event.stopPropagation();
          select(next, true);
        });
      });
      chart.append(...buttons);
      const readout = byId('month-readout');
      if (readout) {
        readout.setAttribute('aria-live', 'polite');
        readout.setAttribute('aria-atomic', 'true');
      }
      select(rankedMonths[0].index);
    } else text('month-readout', '');
  }

  const useful = [];
  const addUseful = (label, value, show) => {
    if (show) useful.push(tile(label, value, 'detail-tile'));
  };
  addUseful(
    '가장 뜨거웠던 날',
    count(messages.peakDay?.count ?? 0, '개', `${date(messages.peakDay?.date)} · `),
    positive(messages.peakDay?.count) && Boolean(date(messages.peakDay?.date))
  );
  addUseful(
    '최고의 60분',
    count(messages.peak60Minutes?.count ?? 0, '개'),
    positive(messages.peak60Minutes?.count)
  );
  addUseful(
    '받은 반응',
    count(messages.reactionsReceived ?? 0, '개'),
    positive(messages.reactionsReceived)
  );
  addUseful(
    '서버 대화 지분',
    count((details.messageShare ?? 0) * 100, '%'),
    positive(details.messageShare)
  );
  addUseful(
    '화면 공유',
    positive(voice?.streaming?.durationMs)
      ? duration(voice.streaming.durationMs)
      : '',
    positive(voice?.streaming?.durationMs)
  );
  addUseful(
    '카메라',
    positive(voice?.selfVideo?.durationMs)
      ? duration(voice.selfVideo.durationMs)
      : '',
    positive(voice?.selfVideo?.durationMs)
  );
  fill('detail-grid', useful);

  text('summary-title', year ? `${year} 요약` : '');
  text('poster-context', context);
  text('poster-member', member);
  text('poster-title', titles.join(' · '));
  const posterStats = [];
  const poster = (label, value, show) => {
    if (show) posterStats.push(tile(label, value, 'poster-stat'));
  };
  poster(
    '총 메시지',
    positive(total) ? count(total, '개') : '',
    positive(total)
  );
  poster('활동일수', positive(days) ? count(days, '일') : '', positive(days));
  poster(
    '최장 연속',
    positive(streak) ? count(streak, '일') : '',
    positive(streak)
  );
  const favorite =
    channelLabel(details.favoriteChannel?.channelName) ||
    channelLabel(topChannels[0]?.channelName) ||
    historicalChannel;
  poster('주요 채널', favorite, Boolean(favorite));
  poster(
    '피크 시간',
    peakPeriods.map(period => period.label).join(' · '),
    peakPeriods.length > 0
  );
  poster(
    '피크 요일',
    peakWeekdays.map(day => fullDays[day]).join(' · '),
    peakWeekdays.length > 0
  );
  fill('poster-stats', posterStats);
  document.title = [year, member && `${member}의 리캡`]
    .filter(Boolean)
    .join(' ');
}

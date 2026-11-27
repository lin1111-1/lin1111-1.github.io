(() => {
  const marketKey = window.usMarket ? 'us' : 'sh';
  const zone = marketKey === 'us' ? 'America/New_York' : 'Asia/Shanghai';
  const zoneLabel = marketKey === 'us' ? '纽约时间' : '北京时间';
  const archiveEnd = INDEX_ROWS.at(-1)[0];
  const extraBars = new Map();
  const numeric = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
  const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
  const zoneClock = new Intl.DateTimeFormat('sv-SE', {
    timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
  });
  let latestQuote = null;
  let requestInFlight = false;
  let timer = 0;
  let nextPoll = 15000;
  let readFeed;
  let panel;

  function quoteTime(value) {
    if (typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) return zoneClock.format(date);
    }
    return typeof value === 'string' ? value.replace('T',' ') : '';
  }

  function mergeConfirmedBars(bars) {
    if (!Array.isArray(bars)) return false;
    let changed = false;
    for (const row of bars) {
      if (!Array.isArray(row)) continue;
      const [date, close, high, low] = row;
      if (!validDate(date) || date <= archiveEnd || !numeric(close)) continue;
      const next = numeric(high) && numeric(low) && high >= close && close >= low
        ? [date, close, high, low] : [date, close];
      const old = extraBars.get(date);
      if (old && next.length === old.length && next.every((v, i) => v === old[i])) continue;
      extraBars.set(date, next);
      changed = true;
    }
    if (changed) {
      const sorted = [...extraBars.values()].sort((a,b) => a[0].localeCompare(b[0]));
      chart.confirmedRows = INDEX_ROWS.concat(sorted);
      chart.lastCloseDate = sorted.at(-1)[0];
    }
    return changed;
  }

  function drawLatest(historyChanged) {
    const lastClose = chart.lastCloseDate;
    // An intraday quote can extend a recent daily series. Show it separately
    // when missing history would draw a fictitious line across a long gap.
    const distance = latestQuote ? days(lastClose,latestQuote.date) : 0;
    const append = distance > 0 && distance <= 16;
    const nextDate = append ? latestQuote.date : null;
    if (!historyChanged && chart.quoteDate === nextDate &&
        (!append || chart.rows.at(-1)[1] === latestQuote.price)) return;
    chart.quoteDate = nextDate;
    chart.rows = append ? [...chart.confirmedRows, [nextDate, latestQuote.price]] : chart.confirmedRows;
    if (page === 'overview') {
      if (!chart.focus) chart.draw();
      if (historyChanged) brief();
    }
  }

  function applyData(data) {
    const changed = mergeConfirmedBars(data.bars);
    const q = data.quote;
    if (q && numeric(q.price) && validDate(q.date) &&
        (!latestQuote || quoteTime(q.asof || q.date) >= quoteTime(latestQuote.asof || latestQuote.date))) {
      latestQuote = q;
    }
    drawLatest(changed);
    const el = name => panel.querySelector(name);
    const qt = latestQuote;
    el('.feed-last').textContent = qt ? fmt(qt.price) : '—';
    const delta = el('.feed-change');
    if (qt && numeric(qt.previous_close)) {
      const diff = qt.price - qt.previous_close;
      delta.textContent = (diff > 0 ? '+' : '') + fmt(diff) + ' (' + pct(change(qt.price,qt.previous_close)) + ')';
      delta.dataset.direction = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
    } else {
      delta.textContent = '';
      delete delta.dataset.direction;
    }
    const stamp = qt ? quoteTime(qt.asof || qt.date) : '';
    const delay = qt?.delay_minutes ?? data.delay_minutes;
    const timing = Number.isFinite(delay) && delay > 0 ? '源延迟约 ' + delay + ' 分钟' : '公开报价可能延迟';
    el('.feed-stamp').textContent = stamp ? [zoneLabel + ' ' + stamp, qt.source, timing].filter(Boolean).join(' · ') : '';
    el('.feed-history').textContent = '日线至 ' + chart.lastCloseDate
      + (data.history_state === 'offline' ? '（已缓存）' : '');
    const span = document.querySelector('.snapshot');
    if (extraBars.size) {
      span.replaceChildren();
      const rangeLabel = document.createElement('b');
      rangeLabel.textContent = INDEX_ROWS[0][0].slice(0,4) + ' — ' + chart.lastCloseDate.slice(0,4);
      span.append(document.createElement('i'), '日线覆盖 ', rangeLabel);
    }
    return !!qt;
  }

  function status(text, offline=false) {
    const state = panel.querySelector('.feed-state');
    if (state.textContent !== text) state.textContent = text;
    panel.querySelector('.feed-details').toggleAttribute('data-offline',offline);
  }

  function makePanel() {
    panel = document.createElement('section');
    panel.className = 'atlas-feed';
    panel.setAttribute('aria-label','指数最新行情');
    panel.innerHTML = '<div class="feed-price"><span class="feed-name">指数报价</span><strong class="feed-last">—</strong><span class="feed-change" title="较上一交易日收盘"></span></div>'
      + '<div class="feed-details"><span class="feed-state" role="status">正在读取行情…</span><time class="feed-stamp"></time></div>'
      + '<div class="feed-actions"><span class="feed-history"></span><button type="button" class="feed-refresh">刷新行情</button></div>';
    document.querySelector('.intro').after(panel);
    panel.querySelector('.feed-history').textContent = '日线至 ' + archiveEnd;
    panel.querySelector('.feed-refresh').addEventListener('click',() => refresh(true));
    const recent = document.createElement('button');
    recent.type = 'button'; recent.dataset.range = 'recent'; recent.textContent = '近60日';
    recent.setAttribute('aria-pressed','false');
    document.querySelector('[data-range="all"]').after(recent);
  }

  async function refresh(force=false) {
    if (document.hidden || requestInFlight) return;
    clearTimeout(timer);
    requestInFlight = true;
    const btn = panel.querySelector('.feed-refresh');
    btn.disabled = true;
    if (force) btn.textContent = '刷新中…';
    try {
      const data = await readFeed(marketKey,force);
      if (!data || (!data.quote && !Array.isArray(data.bars))) throw new Error('行情暂未返回');
      const hasQuote = applyData(data);
      const offline = data.offline === true || data.quote_state === 'offline';
      const interval = Number(data.poll_interval_ms);
      if (Number.isFinite(interval) && interval > 0) nextPoll = Math.max(5000,Math.min(300000,interval));
      const state = offline ? '报价源暂未连通 · 保留最近数据' : !hasQuote || !data.quote ? '暂无新报价' :
        typeof data.session === 'string' ? data.session : '最新行情';
      status(state + ' · 每 ' + Math.round(nextPoll/1000) + ' 秒检查',offline);
    } catch {
      status(latestQuote ? '数据源暂未连通 · 保留上次报价' : '暂未取得报价 · 可查看历史日线',true);
    } finally {
      requestInFlight = false; btn.disabled = false; btn.textContent = '刷新行情';
      if (!document.hidden) timer = setTimeout(refresh,nextPoll);
    }
  }

  function start(reader) {
    if (readFeed) return;
    readFeed = reader;
    makePanel();
    document.addEventListener('visibilitychange', () => {
      clearTimeout(timer);
      if (!document.hidden) refresh();
    });
    window.addEventListener('pageshow',e => { if (e.persisted) refresh(); });
    refresh();
  }

  window.startAtlasFeed = start;
    start(async (key,force) => {
      const response = await window.publicMarketFetch('/api/atlas?market=' + key + (force ? '&refresh=1' : ''),{
        cache:'no-store', signal:AbortSignal.timeout(30000)
      });
      if (!response.ok) throw new Error('行情服务暂不可用');
      return response.json();
    });
})();

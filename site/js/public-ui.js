(() => {
  'use strict';
  const id = key => document.getElementById(key);
  const tabs = [...document.querySelectorAll('#tabs .tab')];
  let active, generation = 0;
  let news = [], commodities, stockRows = [], currentStockMarket = '', quoteBusy = false;
  let signalsPending, signalsRendered;
  const signalGroups = [
    ['companies','上市公司买卖股票','关注公司回购、控股股东及高管增减持的计划和落地进度。'],
    ['petrochina','中国石油','关注中国石油集团对上市公司的 A/H 股增减持，以及公司分红和业绩。'],
    ['huijin','中央汇金','关注银行等权重股的权益变化、宽基 ETF 披露及稳市表态。'],
    ['social','全国社保基金','关注理事会投资动态、年度报告，以及媒体报道中的持仓线索。']
  ];
  const signalExpanded = new Set();
  const edited = new Set();

  function node(tag, text, cls) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
  }
  async function json(url) {
    const response = await window.publicMarketFetch(url, {cache:'no-store', credentials:'omit'});
    if (!response.ok) throw Error('公开数据暂不可用');
    const data = await response.json();
    if (!data || data.ok === false) throw Error(data?.message || '暂无已发布数据');
    return data;
  }
  function renderSignals(data) {
    const cards = signalGroups.map(([group,heading,focus]) => {
      const reading = data.groups[group] || {};
      const card = node('article',null,'signal-card');
      card.append(node('h3',heading),node('p',focus,'note'));
      const checked = reading.checked ? reading.checked.slice(0,16).replace('T',' ') : '';
      card.append(node('small',checked ? (reading.state === 'fresh' ? '已检查 ' : '最近成功检查 ') + checked + ' 北京时间' :
        '公开披露更新待确认','signal-meta'));
      const items = Array.isArray(reading.items) ? reading.items : [];
      if (!items.length) card.append(node('p','本轮未找到符合口径的消息。','note'));
      const list = node('ul',null,'signal-list');
      for (const entry of items.slice(0,signalExpanded.has(group) ? items.length : 5)) {
        const li = node('li'), title = node('a',entry.title, 'signal-title');
        const url = new URL(entry.url);
        const sources = ['static.cninfo.com.cn','www.ssf.gov.cn','www.cls.cn','jrj.sh.gov.cn','www.csrc.gov.cn'];
        if (url.protocol !== 'https:' || !sources.includes(url.hostname)) continue;
        title.href = url.href;
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
        li.append(node('span',[entry.date,entry.kind,entry.issuer,entry.source].filter(Boolean).join(' · '),'signal-meta'),title);
        list.append(li);
      }
      card.append(list);
      if (items.length > 5) {
        const toggle = node('button',signalExpanded.has(group) ? '收起' : '查看更多','signal-more');
        toggle.type = 'button';
        toggle.setAttribute('aria-expanded',String(signalExpanded.has(group)));
        toggle.onclick = () => {
          if (!signalExpanded.delete(group)) signalExpanded.add(group);
          renderSignals(data);
          id('signalGroups').querySelector('[data-group="'+group+'"] .signal-more')?.focus();
        };
        card.dataset.group = group;
        card.append(toggle);
      }
      return card;
    });
    id('signalGroups').replaceChildren(...cards);
  }
  async function refreshSignals() {
    if (signalsPending) return signalsPending;
    signalsPending = (async () => {
      try {
        const data = await json('/api/market/signals');
        const serialized = JSON.stringify(data.groups);
        if (serialized !== signalsRendered) { renderSignals(data); signalsRendered = serialized; }
        id('signalStatus').textContent = '自动检查更新 · 北京时间';
      } catch (error) {
        id('signalStatus').textContent = signalsRendered ? '本次检查失败，显示最近取得的消息。' : '暂未取得最新消息，请稍后刷新。';
        throw error;
      } finally { signalsPending = null; }
    })();
    return signalsPending;
  }
  function table(target, headings, rows) {
    const grid = node('table');
    const header = grid.createTHead().insertRow();
    headings.forEach(label => header.append(node('th', label)));
    const body = grid.createTBody();
    rows.forEach(row => {
      const line = body.insertRow();
      row.forEach(value => { line.insertCell().textContent = value ?? '—'; });
    });
    target.replaceChildren(rows.length ? grid : node('p', '暂无符合条件的公开数据。', 'note'));
  }
  async function rescue() {
    try {
      const data = await json('/api/rescue');
      const steps = data.steps || [], frames = data.framework || [];
      const position = data.consensus?.step ?? data.current_step;
      const current = frames.find(x => x.step === position);
      const label = current ? '第' + position + '步 · ' + current.name : '尚未发布当前步骤';
      id('rescueMiniStatus').textContent = id('rescueUpdated').textContent = '研判更新 ' + (data.updated || '—');
      id('rescueMiniBody').replaceChildren(node('strong', label));
      id('rescueOverall').textContent = data.overall || label;
      id('rescueConsensus').textContent = data.consensus?.samples
        ? '最近 ' + data.consensus.samples + ' 次研判的共识 · ' + label : label;
      id('rescueSteps').replaceChildren(...frames.map(frame => {
        const step = steps.find(x => x.step === frame.step) || {};
        const box = node('article', null, 'card');
        box.append(node('h3', frame.step + ' · ' + frame.name + '　' + (step.status || '')), node('p', frame.desc), node('p', step.evidence));
        return box;
      }));
      const items = data.news || data.evidence_news || [];
      id('rescueNews').replaceChildren(...items.map(item => node('p', [item.dt,item.title,item.brief].filter(Boolean).join('　'))));
      if (!items.length) id('rescueNews').textContent = '暂无已发布的佐证新闻。';
    } catch {
      for (const key of ['rescueMiniStatus','rescueUpdated']) id(key).textContent = '暂未取得研判更新';
      if (!id('rescueOverall').textContent) id('rescueMiniBody').textContent = '暂无已发布的数据。';
    }
  }
  function renderNews() {
    const query = id('newsQuery').value.trim();
    const rows = news.filter(x => (!id('newsKey').checked || ['A','B'].includes(x.level)) &&
      (!query || [x.title,x.brief,x.content].some(v => v?.includes(query))));
    id('publicNews').replaceChildren(...rows.slice(0,200).map(x => {
      const article = node('article', null, 'public-news-item');
      article.append(node('small', [x.dt || x.time, x.level].filter(Boolean).join('　')), node('h3', x.title), node('p', x.brief || x.content));
      return article;
    }));
    if (!rows.length) id('publicNews').textContent = '暂无匹配电报。';
  }
  async function refreshNews() {
    const data = await json('/api/cls');
    news = data.items || []; renderNews();
    id('newsStamp').textContent = data.updated ? '更新于 ' + data.updated : '';
  }
  function renderStocks() {
    const q = id('stocksQuery').value.trim();
    const fields = ['code','name','price','chg','pe','pb','div','centile','mktcap_yi','quote_time','updated'];
    const rows = stockRows.filter(x => !q || String(x.code).includes(q) || String(x.name).includes(q));
    table(id('publicStocks'), ['代码','股票','现价','涨跌幅（%）','市盈率','市净率','股息率（%）','估值分位（%）','市值（亿元）','最新报价时间','指标更新'],
      rows.map(stock => fields.map(key => stock[key])));
  }
  async function refreshQuotes() {
    if (quoteBusy || document.hidden || active !== 's5' || !stockRows.length) return;
    const market = currentStockMarket;
    quoteBusy = true;
    try {
      const data = await json('/api/quotes?' + new URLSearchParams({market}));
      if (market !== currentStockMarket || active !== 's5') return;
      stockRows = stockRows.map(stock => {
        const quote = data.rows?.[stock.code];
        return quote && quote.quote_time >= (stock.quote_time || stock.updated || '') ? {...stock, ...quote} : stock;
      });
      renderStocks();
    } finally { quoteBusy = false; }
  }
  async function refreshStocks() {
    const market = id('stockMarket').value, sort = id('stockSort').value;
    const order = ['div','mkt'].includes(sort) ? 'desc' : 'asc';
    const result = await json('/api/market-good-stocks?' + new URLSearchParams({market,sort,order}));
    if (market !== id('stockMarket').value || sort !== id('stockSort').value) return;
    currentStockMarket = market; stockRows = result.good || []; renderStocks();
    await refreshQuotes();
  }
  function renderCommodity() {
    const key = id('commodityChoice').value, categories = commodities?.categories || {};
    const category = categories[key === 'brent' ? 'oil' : key];
    window.marketSeries.commodity(key);
    id('commoditySupply').hidden = !category;
    if (!category) return;
    id('commoditySource').textContent = [category.caliber,category.sourceShort].filter(Boolean).join('　');
    table(id('commodityProduction'), ['国家或地区',category.colLabel || '年产量','占比','主要产地'],
      (category.items || []).map(row => [row.n,row.v,row.s,row.sites]));
    const stock = commodities.inventory?.[key];
    id('commodityDate').textContent = stock?.built_at ? '库存更新于 ' + stock.built_at : '此品类暂无交易所库存数据';
    table(id('commodityInventory'), ['交易所','公开库存（吨）','统计口径'], (stock?.exchanges || []).map(row => [row.name,row.ton,row.note]));
  }
  async function refreshCommodities() {
    const [supply, prices] = await Promise.allSettled([json('/api/commodity-public'),Promise.all([
      window.marketSeries.load(),window.marketSeries.archive('commodity'),window.marketSeries.archive('housing')
    ])]);
    if (supply.status === 'fulfilled') commodities = supply.value;
    const select = id('commodityChoice');
    const choices = {...(commodities?.categories || {}), ...window.marketSeries.choices};
    const selected = select.value || new URLSearchParams(location.search).get('commodity');
    select.replaceChildren(...Object.entries(choices).map(([key,value]) => new Option(value.name,key)));
    select.value = Object.hasOwn(choices,selected) ? selected : 'gold';
    renderCommodity();
    if (supply.status === 'rejected' || prices.status === 'rejected') throw Error('部分商品数据暂不可用');
  }
  let sectorData;
  const signedPct = n => (n>0?'+':'')+n.toFixed(2)+'%';
  function renderSectors() {
    if (!sectorData) return;
    const order = id('sectorOrder').value;
    const rows = [...sectorData.rows].sort((a,b) => b[order]-a[order]);
    id('sectorRows').replaceChildren(...rows.map(row => {
      const tr = document.createElement('tr');
      for (const value of [row.name,signedPct(row.change),signedPct(row.alpha),row.beta.toFixed(2),(100*row.r2).toFixed(0)+'%']) {
        const cell = document.createElement('td');
        cell.textContent = value;
        tr.append(cell);
      }
      return tr;
    }));
  }
  async function refreshSectors() {
    const status = id('sectorStatus');
    try {
      const response = await window.fetch('/feeds/sector-alpha-beta.json',{cache:'no-cache'});
      if (!response.ok) throw Error('行业统计暂未取得');
      const result = await response.json();
      if (!result.asOf || result.rows?.length!==31) throw Error('行业统计不完整');
      sectorData = result;
      const {start,asOf,count,omitted,benchmarkChange,rows} = result;
      const byAlpha = [...rows].sort((a,b)=>b.alpha-a.alpha);
      const byBeta = [...rows].sort((a,b)=>b.beta-a.beta);
      const values = (slice,key,format)=>slice.map(r=>r.name+' '+format(r[key])).join('、');
      const pos = rows.filter(r=>r.alpha>0).length;
      status.textContent = '收盘数据 '+start+' 至 '+asOf+' · '+count+' 个日收益样本 · 沪深 300 '+signedPct(benchmarkChange)
        +(omitted ? ' · 因缺数跳过 '+omitted+' 个日收益样本' : '');
      id('sectorSummary').textContent = pos+' 个行业录得正 α。α 较高的有 '+values(byAlpha.slice(0,3),'alpha',signedPct)
        +'，较低的有 '+values(byAlpha.slice(-2).reverse(),'alpha',signedPct)
        +'。β 较高的有 '+values(byBeta.slice(0,2),'beta',n=>n.toFixed(2))
        +'，β 较低的有 '+values(byBeta.slice(-2).reverse(),'beta',n=>n.toFixed(2))+'。';
      id('sectorReadings').hidden = false;
      renderSectors();
    } catch (error) {
      status.textContent = sectorData ? '本次更新未取得新数据，当前展示 '+sectorData.asOf+' 收盘统计。' : '暂时无法读取行业收盘数据。';
      throw error;
    }
  }
  function updateDcaExample() {
    const field = id('dca-pe');
    const pe = field.valueAsNumber;
    const result = id('dca-result');
    if (!Number.isFinite(pe) || pe <= 0 || !Number.isFinite(100 / pe)) {
      result.textContent = '请输入正市盈率，亏损时不适用此规则。';
      return;
    }
    // Compare unrounded PE against the reciprocal of each earnings-yield threshold.
    const high = 100 / 10, low = 100 / 6.4;
    const action = pe === high || pe === low ? '恰好在分界线上，原规则未指定操作'
      : pe < high ? '坚持定投' : pe > low ? '卖出' : '暂停定投，继续持有';
    const rate = 100 / pe;
    const rounded = Number(rate.toFixed(4));
    const display = [0, 6.4, 10].includes(rounded) && rate !== rounded
      ? (rate > rounded ? '略高于 ' : '略低于 ') + rounded : String(rounded);
    result.textContent = '盈利收益率 ' + display + '% · ' + action;
  }
  const clockTable = document.querySelector('#cycle-matrix .cycle-table');
  const clockRows = [...clockTable.tBodies[0].rows];
  const clockDialog = id('cycle-dialog');
  let lastCycle, cycleRequest = 0;
  const monthLabel = m => m.slice(0,4) + ' 年 ' + Number(m.slice(5)) + ' 月';
  function renderCycle(data, offline = false) {
    const {month, phase, checked, pmi, cpi} = data;
    const row = clockRows.find(r => r.dataset.phase === phase);
    const start = Date.parse(month + '-01T00:00:00Z');
    const prev = new Date(start - 86400000).toISOString().slice(0,7);
    const age = Date.now() - Date.parse(checked);
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth()+1);
    if (!row || !Number.isFinite(age) || ![pmi[month], pmi[prev], cpi[month], cpi[prev]].every(v => Number.isFinite(v?.value))) {
      throw Error('月度数据不完整');
    }
    const delayed = Date.now() - end > 55 * 86400000 || age > 48 * 3600000 || !data.confirmed || offline;
    const p = pmi[month].value, c = cpi[month].value;
    const direction = c > cpi[prev].value ? '上升' : c < cpi[prev].value ? '回落' : '持平';
    id('cycle-result').textContent = (delayed ? '上次判断 · ' : '') + row.cells[0].textContent + ' · ' + monthLabel(month);
    id('cycle-reason').textContent = '制造业 PMI ' + (p < 50 ? '低于' : p > 50 ? '高于' : '位于') +
      ' 50 荣枯线，CPI 同比涨幅较上月' + direction + '。' +
      (phase === 'early' ? 'PMI 刚回到 50 或以上，尚未满三个月。' : phase === 'late' ? 'PMI 已连续至少三个月达到 50。' : '');
    for (const [key, readings] of [['pmi',pmi],['cpi',cpi]]) {
      const source = readings[month].source;
      const format = v => v.toFixed(1) + (key === 'cpi' ? '%' : '');
      id('cycle-' + key).textContent = format(readings[month].value);
      id('cycle-' + key + '-prev').textContent = '上月 ' + format(readings[prev].value);
      const link = id('cycle-' + key + '-source');
      const official = /^https:\/\/www\.stats\.gov\.cn\/sj\/zxfb\/\d{6}\/t\d+_\d+\.html$/.test(source);
      link.href = official ? source : 'https://data.eastmoney.com/cjsj/' + key + '.html';
      link.title = official ? '国家统计局' : '东方财富';
    }
    const latest = readings => Object.keys(readings).sort().at(-1);
    let note = '按月公布，自动更新';
    if (offline) note = '网络异常，保留上次判断';
    else if (delayed) note = '数据待核验，仅供历史参考';
    else if (latest(pmi) > latest(cpi)) note = monthLabel(latest(pmi)) + ' PMI 已公布，待同月 CPI';
    else if (latest(cpi) > latest(pmi)) note = monthLabel(latest(cpi)) + ' CPI 已公布，待同月 PMI';
    else if (latest(cpi) > month) note = '最新月份缺少连续数据，暂用上一完整期';
    const status = id('cycle-checked');
    status.textContent = note + ' · 数据源检查于 ' + checked.slice(0,16).replace('T',' ') + '（北京时间）';
    status.classList.toggle('cycle-lag', delayed);
    for (const tr of clockRows) {
      if (!delayed && row === tr) tr.setAttribute('aria-current','true');
      else tr.removeAttribute('aria-current');
    }
  }
  async function refreshCycle() {
    const request = ++cycleRequest;
    try {
      const response = await window.fetch('/feeds/economic-cycle.json?v=' + Math.floor(Date.now()/60000), {cache:'no-store'});
      if (!response.ok) throw Error('数据源暂不可用');
      const data = await response.json();
      if (request !== cycleRequest) return;
      if (lastCycle && (data.month < lastCycle.month || data.checked < lastCycle.checked)) throw Error('尚未同步');
      renderCycle(data);
      lastCycle = data;
    } catch (error) {
      if (request !== cycleRequest) return;
      if (lastCycle) renderCycle(lastCycle, true);
      else id('cycle-result').textContent = '数据暂不可用，请稍后刷新';
      throw error;
    }
  }
  id('cycle-copy').onclick = async function () {
    const text = [...clockTable.rows].map(r => [...r.cells].map(c => c.textContent).join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.textContent = '已复制';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(clockTable);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      this.textContent = '已选中，请复制';
    }
    setTimeout(() => { this.textContent = '复制表格'; }, 2200);
  };
  id('cycle-expand').onclick = () => {
    clockDialog.querySelector('div').append(clockTable);
    clockDialog.showModal();
  };
  clockDialog.onclose = () => document.querySelector('.cycle-title').after(clockTable);

  async function refresh(manual = false) {
    if (document.hidden) return;
    const token = ++generation;
    const current = active;
    const jobs = [];
    const call = (name, ...args) => { if (typeof window[name] === 'function') jobs.push(window[name](...args)); };
    window.marketManualRefresh = manual;
    if (manual) id('refresh-now').disabled = true;
    try {
      if (current === 's10') {
        jobs.push(window.marketSeries.volume());
        for (const name of ['loadMarketIPO','loadMarketAccounts','loadMarketTurnover','loadResearchCards','refreshMarketPosition']) call(name,true);
        call('loadMarketIndustry', null, true); jobs.push(rescue());
      } else if (current === 's15') {
        jobs.push(window.marketSeries.yields());
        for (const name of ['loadMarketEvents','loadBondEquity','loadResearchCards']) call(name,true);
      } else if (current === 's17') jobs.push(window.marketSeries.overseas());
      else if (current === 'rotation') jobs.push(window.marketSeries.rotation(manual));
      else if (current === 'jingshui') jobs.push(refreshSectors());
      else if (current === 'investment-clock') jobs.push(refreshCycle());
      else if (current === 'signals') jobs.push(refreshSignals());
      else if (current === 's11') call('loadInsiderReduceView',true);
      else if (current === 's12') call('loadIndustryEtfView',true);
      else if (current === 's16') call('loadMacroView',true);
      else if (current === 's9') jobs.push(rescue());
      else if (current === 's7') jobs.push(refreshNews());
      else if (current === 's5') jobs.push(refreshStocks());
      else if (current === 's13') jobs.push(refreshCommodities());
      else if (current === 'gold') jobs.push(window.goldMarket.refresh(manual));
      else if (current === 's2' && (manual || !edited.has(current))) call('loadEntrySeed');
      else if (current === 's3') { if (manual || !edited.has(current)) call('loadDash'); call('loadIndexPE'); }
      const results = await Promise.allSettled(jobs);
      if (token === generation) id('refresh-label').textContent = (results.some(r => r.status === 'rejected')
        ? '部分数据暂未取得 · ' : '每分钟检查 · ') + '刚检查于 ' + new Date().toLocaleTimeString('zh-CN',{hour12:false});
    } finally {
      if (token === generation) { id('refresh-now').disabled = false; window.marketManualRefresh = false; }
    }
  }
  function select(tab, navigate) {
    active = tabs.some(x => x.dataset.s === tab) ? tab : 's10';
    id('refresh-label').hidden = id('refresh-now').hidden = active === 'etf-dca';
    window.marketSeries.navigation(active);
    for (const button of tabs) {
      const selected = button.dataset.s === active;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-current', selected ? 'page' : 'false');
      id(button.dataset.s).classList.toggle('active', selected);
    }
    if (navigate) {
      const url = new URL(location.href);
      url.searchParams.set('tab', active);
      history.pushState(null, '', url);
    }
    refresh();
  }
  tabs.forEach(button => button.addEventListener('click', () => select(button.dataset.s, true)));
  id('rescueMiniGo').onclick = () => { select('s9',true); id('tabs').scrollIntoView(); };
  id('refresh-now').onclick = () => refresh(true);
  for (const key of ['newsQuery','newsKey']) id(key).oninput = renderNews;
  for (const key of ['stockMarket','stockSort']) id(key).onchange = () => refresh();
  id('stocksQuery').oninput = renderStocks; id('commodityChoice').onchange = renderCommodity;
  id('sectorOrder').onchange = renderSectors;
  id('dca-pe').addEventListener('input', updateDcaExample);
  updateDcaExample();
  for (const tab of ['s2','s3']) id(tab).oninput = () => edited.add(tab);
  const restore = () => select(new URLSearchParams(location.search).get('tab'), false);
  window.addEventListener('popstate', restore);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.setInterval(() => refresh(), 60_000);
  window.setInterval(() => refreshQuotes().catch(() => {}), 15_000);
  document.addEventListener('DOMContentLoaded', restore);
})();

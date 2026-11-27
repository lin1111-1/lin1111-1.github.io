(() => {
// Public quote and market feeds. Only the fixed upstream paths below are reachable.
const liveEdge = (() => {
  const memory = new Map(), pending = new Map(), recentBars = new Map();
  const sourceFetch = globalThis.fetch.bind(globalThis);
  const mainland = 'Asia/Shanghai', eastern = 'America/New_York';
  const source = 'https://www.jzzglod.site';
  const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const keep = (obj, fields) => {
    const out = {};
    for (const key of fields.split(' ')) {
      const v = obj?.[key];
      if (v === null || typeof v === 'boolean' || finite(v) || typeof v === 'string' && v.length <= 16000) out[key] = v;
    }
    return out;
  };
  function marketDay(zone, now = new Date()) {
    return new Intl.DateTimeFormat('sv-SE', {timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  }
  function published(body) {
    return String(body?.snapshot_time || body?.generated_at || body?.updated || body?.now || body?.time || '').replace('T',' ');
  }
  function currentStamp(value, old) {
    if (!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(value) || !Number.isFinite(Date.parse(value.replace(' ','T') + '+08:00'))) return false;
    return (!old || value >= old) && value.slice(0,10) <= marketDay(mainland);
  }
  async function download(link, json, limit, timeout = 3000) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeout);
    try {
      const res = await sourceFetch(link, {signal:abort.signal,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
        headers:{Accept:json ? 'application/json' : 'text/plain,*/*'}});
      if (!res.ok || (json && !/json/i.test(res.headers.get('content-type') || ''))) throw Error('source unavailable');
      if (Number(res.headers.get('content-length')) > limit) throw Error('oversized feed');
      const reader = res.body.getReader(), decoder = new TextDecoder();
      let total = 0, text = '';
      while (true) {
        const {value,done} = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) { await reader.cancel(); throw Error('oversized feed'); }
        text += decoder.decode(value, {stream:true});
      }
      text += decoder.decode();
      return json ? JSON.parse(text) : text;
    } finally {clearTimeout(timer);}
  }
  function quoteStamp(raw, zone) {
    let local = String(raw || '').replaceAll('/','-');
    if (/^\d{14}$/.test(local)) local = local.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/, '$1-$2-$3 $4:$5:$6');
    if (!/^\d{4}-\d\d-\d\d [0-2]\d:[0-5]\d:[0-5]\d$/.test(local)) return null;
    // Determine the NY offset at the exchange date, including daylight saving time.
    const utc = Date.parse(local.slice(0,10)+'T16:00:00Z');
    if (!Number.isFinite(utc) || local.slice(0,10)>marketDay(zone) || local.slice(0,4)<'2000') return null;
    const hour = Number(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(utc));
    const delta = zone === mainland ? 8 : hour - 16;
    const offset = (delta < 0 ? '-' : '+') + String(Math.abs(delta)).padStart(2,'0') + ':00';
    const iso = local.replace(' ','T')+offset;
    return Number.isFinite(Date.parse(iso)) && Date.parse(iso) <= Date.now()+5*60000 ? {local,iso} : null;
  }
  function symbol(code) {
    return (code.length === 5 ? 'hk' : /^(4|8|92)/.test(code) ? 'bj' : /^6/.test(code) ? 'sh' : 'sz') + code;
  }
  async function tencent(symbols) {
    const text = await download('https://qt.gtimg.cn/q=' + symbols.join(','), false, 350000);
    const expected = new Set(symbols), rows = {};
    for (const [,s,raw] of text.matchAll(/v_([a-zA-Z0-9.]+)="([^"]*)"/g)) {
      if (!expected.has(s)) continue;
      const fields = raw.split('~'), price = Number(fields[3]), previous = Number(fields[4]);
      const stamp = quoteStamp(fields[30], s.startsWith('us') ? eastern : mainland);
      if (fields[2] !== s.slice(2) || !stamp || !finite(price) || price <= 0) continue;
      const info = {price,previous,stamp,change:fields[32] ? Number(fields[32]) : NaN};
      if (fields[61]==='ETF' && fields.length>=74) {
        const number = value => typeof value==='string' && value.trim() && finite(Number(value)) ? Number(value) : null;
        const amount = number(fields[35].split('/').at(-1)), shares = number(fields[72]);
        const buy = number(fields[7]), sell = number(fields[8]);
        if (amount!==null && amount>=0) info.fund = {size_yi:number(fields[44]),amount_yi:amount/1e8,
          active_net_yi:buy!==null && sell!==null && buy+sell>0 ? amount/1e8*(buy-sell)/(buy+sell) : null,
          shares_yi:shares>0 ? shares/1e8 : null};
      }
      rows[s] = info;
    }
    return rows;
  }
  async function equity(market, previous) {
    const old = previous?.body?.rows;
    if (!old || typeof old !== 'object') return null;
    const codes = Object.keys(old).filter(c => (market === 'HK' ? /^\d{5}$/ : /^\d{6}$/).test(c));
    if (!codes.length || codes.length > 1200) return null;
    const rows = {}, batches = [];
    for (const c of codes) rows[c] = keep(old[c], 'price chg quote_time');
    for (let i=0; i<codes.length; i+=60) batches.push(codes.slice(i,i+60).map(symbol));
    // Bound total subrequests and queue time. Snapshot lists larger than this retain their unpolled prices.
    const groups = Math.min(8,batches.length), pos = Math.floor(Date.now()/20000) % batches.length;
    const jobs = Array.from({length:groups}, (_,i) => tencent(batches[(pos+i)%batches.length]));
    let received = 0;
    for (const item of await Promise.allSettled(jobs)) {
      if (item.status !== 'fulfilled') continue;
      for (const [s, row] of Object.entries(item.value)) {
        const c = s.slice(2);
        if (!finite(row.change) || row.stamp.local < (rows[c].quote_time || '')) continue;
        rows[c] = {price:row.price,chg:row.change,quote_time:row.stamp.local}; received++;
      }
    }
    if (!received) return null;
    return {rows,market,total:codes.length,received,fetched:Math.floor(Date.now()/1000)};
  }
  async function fundQuotes(entry) {
    const old = entry?.body, originals = old?.items;
    const known = new Set(('510300 510310 510050 510330 159919 512100 588080 159915 510500 159845 560010 510180 '+
      '159629 510230 159922 512500 515800 159952 588050 159901 588000 159338 512050 159339').split(' '));
    if (!Array.isArray(originals) || originals.length!==known.size ||
        new Set(originals.map(r=>r.code)).size!==known.size || originals.some(r=>!known.has(r.code))) return null;
    const symbols = originals.map(r=>(r.code.startsWith('1')?'sz':'sh')+r.code);
    const batch = await tencent(symbols);
    const oldDay = old.trade_date;
    let day;
    const items = [];
    for (const [i, row] of originals.entries()) {
      const q = batch[symbols[i]];
      if (!q?.fund || !finite(q.change) || q.stamp.local < (row.quote_time || '')) return null;
      const current = q.stamp.local.slice(0,10);
      if (day && current!==day) return null;
      day = current;
      const history = (row.amount_history || []).filter(pair=>Array.isArray(pair) && pair[0]<day && finite(pair[1])).slice(-29);
      const avg = history.length>=20 ? history.slice(-20).reduce((s,x)=>s+x[1],0)/20 :
        (day===oldDay && finite(row.avg20_yi) ? row.avg20_yi : null);
      const subscription = day===oldDay ? (q.fund.shares_yi===row.shares_yi ? row.subscription_amount_yi : null) :
        finite(row.shares_yi) && finite(q.fund.shares_yi) ? (q.fund.shares_yi-row.shares_yi)*q.price : null;
      items.push({...row,...q.fund,price:q.price,change_pct:q.change,quote_time:q.stamp.local,avg20_yi:avg,
        multiple:avg>0 ? q.fund.amount_yi/avg : null,subscription_amount_yi:subscription,
        amount_history:[...history,[day,q.fund.amount_yi]]});
    }
    const stagnant = day===oldDay ? [...(old.stale_share_markets || [])] : [];
    if (day!==oldDay) for (const [prefix,label] of [['1','深'],['5','沪']]) {
      const subset = items.filter(row=>row.code.startsWith(prefix));
      if (subset.length && subset.every(r=>finite(r.subscription_amount_yi)) &&
          subset.filter(r=>r.subscription_amount_yi===0).length>=subset.length*.7) {
        stagnant.push(label);
        subset.forEach(r=>{r.subscription_amount_yi=null;});
      }
    }
    const core = items.filter(r=>r.group==='core'), reference = core.length===20 && core.every(r=>r.avg20_yi>0)
      ? core.reduce((total,r)=>total+r.avg20_yi,0) : null;
    return {...old,trade_date:day,generated_at:items.map(r=>r.quote_time).sort().at(-1),items,
      reference_avg20:reference,baseline_day:day===oldDay ? old.baseline_day : oldDay,stale_share_markets:stagnant,state:'updated'};
  }
  async function indexQuote(market, previous) {
    const us = market === 'us', s = us ? 'us.INX' : 'sh000001', zone = us ? eastern : mainland;
    const old = previous?.body || {};
    const stored = Array.isArray(old.bars) ? old.bars : [], current = marketDay(zone);
    let history = recentBars.get(market);
    const archiveEnd = '2025-12-31';
    const start = stored.at(-4)?.[0] || stored.at(-1)?.[0] || '2026-01-01';
    const dataLink = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + [s,'day',start,current,500,'qfq'].join(',');
    const needsBars = stored.at(-1)?.[0] !== current && (!history || history.until < Date.now());
    const [quotes,kline] = await Promise.all([tencent([s]), needsBars ? download(dataLink,false,700000).catch(()=>null) : null]);
    const found = quotes[s];
    if (!found || Date.parse(found.stamp.iso) < Date.parse(old.quote?.asof || '1970-01-01')) return null;
    const date = found.stamp.local.slice(0,10);
    const clock = new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
    const weekday = new Date(current+'T12:00:00Z').getUTCDay();
    const earlyUS = ['2026-11-27','2026-12-24','2027-11-26','2028-07-03','2028-11-24'].includes(current);
    const close = us ? (earlyUS ? '13:00':'16:00') : '15:00';
    const trading = weekday > 0 && weekday < 6 && clock >= '09:30' && clock < close && (us || clock < '11:30' || clock >= '13:00');
    if (kline) {
      try {
        const rows = JSON.parse(kline)?.data?.[s]?.day;
        if (Array.isArray(rows)) {
          const bars = [];
          for (const row of rows) {
            if (!Array.isArray(row) || !dayPattern.test(row[0]) || row[0] <= archiveEnd || row[0] < start || row[0] > current) continue;
            const [last,high,low] = row.slice(2,5).map(Number);
            if (![last,high,low].every(finite) || low<=0 || low>last || high<last) continue;
            if (row[0]===current && (date!==current || clock<close || found.stamp.local.slice(11,16)<close || Math.abs(last-found.price)>=0.011)) continue;
            bars.push([row[0],last,high,low]);
          }
          if (bars.length) { history = {bars,until:Date.now()+300000}; recentBars.set(market,history); }
        }
      } catch { /* Keep packet history if Tencent temporarily omits its daily table. */ }
    }
    const merged = new Map(stored.map(row=>[row[0],row]));
    for (const row of (history?.bars || [])) merged.set(row[0],row);
    return {bars:[...merged.values()].sort((a,b)=>a[0].localeCompare(b[0])), history_state:history ? 'updated' : old.history_state || 'cached',
      quote:{price:found.price,previous_close:found.previous > 0 ? found.previous : null,
        asof:found.stamp.iso,date,source:'腾讯财经'},quote_state:'updated',offline:false,
      session:trading && date===current ? '交易时段' : date===current && clock>=close ? '收盘行情' : '最近交易报价',
      poll_interval_ms:trading ? 15000:60000};
  }
  const marketFields = 'ok date time now updated status status_label market_open market_phase data_mode snapshot_time snapshot_trade_date snapshot_source poll_interval_ms snapshot_badge offline degraded hint note';
  function marketBody(route, upstream, args, baseline) {
    const d = upstream;
    if (!d || (!d.ok && route !== 'cls') || d.need_login || d.offline || (d.replayed === true)) return null;
    const stamp = published(d);
    if (!currentStamp(stamp,published(baseline))) return null;
    const b = keep(d,marketFields);
    if (route === 'clock') {
      if (typeof d.market_open !== 'boolean' || typeof d.phase !== 'string') return null;
      return {...b,...keep(d,'phase phase_label'),snapshots:Object.fromEntries(
        Object.entries(d.snapshots || {}).filter(([k]) => /^(accounts_[123]|etf_flow|industry_(daily|intraday)|margin|north_flow|ipo_\d+|position|repurchase|sector_cap|turnover)$/.test(k))
          .map(([k,v]) => [k,keep(v,'source trade_date updated_at')]))};
    }
    if (route === 'turnover') {
      if (!finite(d.current_yi) || d.current_yi<0 || !dayPattern.test(d.date) || !Array.isArray(d.daily)) return null;
      return {...b,...keep(d,'current_yi sh_yi sz_yi prev_date prev_yi same_time_prev_yi progress curve_source projected_yi diff_yi diff_pct same_time_diff_yi same_time_diff_pct close_final last_good'),
        daily:d.daily.slice(-1500).map(x=>keep(x,'date sh_yi sz_yi total_yi'))};
    }
    if (route === 'industry-flow') {
      if (d.mode !== args || !Array.isArray(d.series) || !d.series.length || !Array.isArray(d.times)) return null;
      return {...b,...keep(d,'mode unit replayed'),times:d.times.slice(0,1500).map(t=>String(t).slice(0,20)),
        series:d.series.slice(0,150).filter(s=>typeof s?.code==='string' && typeof s?.name==='string').map(s=>({
          ...keep(s,'code name current replayed last_ok'),color:/^#[\da-f]{3,8}$/i.test(s.color) ? s.color:'#467aad',
          values:(s.values || []).slice(0,1500).map(v=>finite(v)?v:null)}))};
    }
    if (route === 'cls') {
      if (!Array.isArray(d.items) || !d.items.length) return null;
      const items = d.items.slice(0,350).filter(x => x && (x.title || x.brief || x.content) && typeof x.dt==='string')
        .map(x=>keep(x,'id dt ctime title brief content level'));
      return items.length ? {updated:d.updated,items,count:items.length} : null;
    }
    if (route === 'events') {
      if (!d.days || typeof d.days !== 'object' || Array.isArray(d.days)) return null;
      const days = {};
      for (const [day,rows] of Object.entries(d.days).slice(0,32)) {
        if (!dayPattern.test(day) || (args && !day.startsWith(args+'-')) || !Array.isArray(rows)) continue;
        days[day] = rows.slice(0,300).filter(r=>r && typeof r.event==='string')
          .map(r=>keep(r,'date t region event actual forecast prev star'));
      }
      return Object.keys(days).length ? {...keep(d,'ok month updated today tomorrow replayed'),days} : null;
    }
    return null;
  }
  function spec(url) {
    const path = url.pathname, params = url.searchParams;
    if (typeof window!=='undefined' && path==='/api/etf-whale') return {key:path,ttl:30,read:fundQuotes};
    if (typeof window!=='undefined' && path==='/api/market/observer') {
      return {key:path,ttl:60,read:async entry=>{
        if (!entry?.body?.main?.dates) return null;
        const raw = await download(source+'/api/market/turnover',true,1800000);
        const d = marketBody('turnover',raw,'',null);
        const rows = d?.daily?.filter(r=>dayPattern.test(r.date) && finite(r.total_yi) && r.total_yi>=0);
        if (!rows?.length || rows.at(-1).date<(entry.body.turnover?.at(-1)?.date || '')) return null;
        // The observer price distribution and its 850-day average remain dated to their published close.
        return {...entry.body,turnover:rows.slice(-10),turnover_state:'updated'};
      }};
    }
    if (path === '/api/atlas' || path === '/api/quotes') {
      const m = params.get('market'), index = path.endsWith('/atlas');
      if (!(index ? ['sh','us'] : ['A','HK']).includes(m)) return null;
      return {key:path+'?market='+m,ttl:20,read:entry=> index ? indexQuote(m,entry) : equity(m,entry)};
    }
    const route = path === '/api/cls' ? 'cls' : path.startsWith('/api/market/') ? path.slice(12) : '';
    if (!['cls','clock','events','turnover','industry-flow'].includes(route)) return null;
    let arg = '', search = '';
    if (route === 'industry-flow') {
      arg = params.get('mode') === 'daily' ? 'daily' : 'intraday'; search = '?mode='+arg+'&limit=100';
    }
    if (route === 'events' && params.has('month')) {
      arg = params.get('month');
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(arg) || Math.abs(Date.parse(arg+'-01')-Date.now())>735*86400000) return null;
      search = '?month='+arg;
    }
    return {key:path+search,ttl:route==='events' ? 600 : route==='cls'? 45 : 30,
      read:async entry=>marketBody(route,await download(source+path+search,true,1800000,route==='events'?5000:3000),arg,entry?.body)};
  }
  function sourceTime(record) {
    if (!record?.body) return 0;
    const b = record.body, q = b.quote?.asof;
    if (q) return Date.parse(q) || 0;
    if (b.rows) {
      let latest = '';
      for (const row of Object.values(b.rows)) if (row?.quote_time > latest) latest = row.quote_time;
      return latest ? Date.parse(latest.replace(' ','T')+'+08:00') || 0 : 0;
    }
    const stamp = published(b);
    if (dayPattern.test(stamp)) return Date.parse(stamp+'T15:00:00+08:00') || 0;
    return stamp ? Date.parse(stamp.replace(' ','T')+'+08:00') || 0 : 0;
  }
  // The packet can be replaced during an isolate's lifetime. It always owns
  // stock membership; live numbers and confirmed index bars can advance independently.
  function best(key, packet, held) {
    if (!held?.body) return packet;
    if (!packet?.body) return held;
    const a = sourceTime(packet), b = sourceTime(held);
    const win = a !== b ? (a > b ? packet : held) :
      Number(packet.fetched) > Number(held.fetched) ? packet : held;
    if (key.startsWith('/api/atlas?')) {
      const p = packet.body.bars || [], h = held.body.bars || [];
      const pd = p.at(-1)?.[0] || '', hd = h.at(-1)?.[0] || '';
      const bars = pd === hd ? (p.length >= h.length ? p : h) : (pd > hd ? p : h);
      const history = bars === p ? packet.body : held.body;
      return {...win,body:{...win.body,bars,history_state:history.history_state || 'cached'}};
    }
    if (key.startsWith('/api/quotes?')) {
      const rows = {}, cloud = packet.body.rows || {}, live = held.body.rows || {};
      for (const [code,row] of Object.entries(cloud)) {
        const q = live[code], latest = q?.quote_time && (!row?.quote_time || q.quote_time>row.quote_time) ? q : row;
        rows[code] = keep(latest,'price chg quote_time');
      }
      return {...win,body:{...win.body,rows,total:Object.keys(rows).length}};
    }
    return win;
  }
  async function liveReading(url, entry, ctx) {
    const rule = spec(url);
    if (!rule) return entry;
    const key = rule.key, now = Date.now(), held = memory.get(key);
    if (key.startsWith('/api/quotes?') && !entry?.body?.rows) return entry;
    if (held && now < held.until) {
      held.value = best(key,entry,held.value);
      return held.value;
    }
    if (pending.has(key)) return best(key,entry,await pending.get(key));
    const run = async () => {
      const baseline = best(key,entry,held?.value);
      try {
        const cache = globalThis.caches?.default;
        const cacheKey = new Request(url.origin+'/.market-edge/v1'+key);
        const hit = cache && await cache.match(cacheKey).catch(()=>null);
        if (hit) {
          const v = await hit.json();
          if (v && v.body && v.fetched*1000+rule.ttl*1000>now) {
            const selected = best(key,baseline,v);
            memory.set(key,{value:selected,until:v.fetched*1000+rule.ttl*1000}); return selected;
          }
        }
        const body = await rule.read(baseline);
        if (!body) throw Error('no new public data');
        const result = {body,state:'updated',fetched:Math.floor(Date.now()/1000)};
        if (cache && ctx?.waitUntil) ctx.waitUntil(cache.put(cacheKey,new Response(JSON.stringify(result),{
          headers:{'Content-Type':'application/json','Cache-Control':'public, max-age='+rule.ttl}})).catch(()=>{}));
        memory.set(key,{value:result,until:Date.now()+rule.ttl*1000});
        return result;
      } catch {
        const fallback = baseline ? {...baseline,state:'offline'} : null;
        memory.set(key,{value:fallback,until:Date.now()+12000});
        return fallback;
      } finally {
        if (memory.size>140) memory.delete(memory.keys().next().value);
      }
    };
    pending.set(key,run());
    try {return await pending.get(key);} finally {pending.delete(key);}
  }
  return Object.assign(liveReading,{supports:url=>Boolean(spec(url)),sourceTime});
})();

async function liveReading(url, entry, ctx) {
  return liveEdge(url instanceof URL ? url : new URL(url), entry, ctx);
}

// The build wraps this adapter together with the exact same parser as the edge worker.
const siteFetch = async (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url, location.href);
  const original = window.fetch.bind(window);
  const method = init?.method || (typeof input === 'object' && input.method) || 'GET';
  if (method.toUpperCase() !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith('/api/'))
    return original(input, init);
  const path = url.pathname, q = url.searchParams;
  const options = {};
  if (path === '/api/atlas') options.market = q.get('market') || '';
  if (path === '/api/quotes' || path === '/api/market-good-stocks') options.market = q.get('market') === 'HK' ? 'HK' : 'A';
  if (path === '/api/market/industry-flow') options.mode = q.get('mode') === 'daily' ? 'daily' : 'intraday';
  if (path === '/api/ipo/monthly' || path === '/api/market/accounts') options.years = q.get('years') || '1';
  if (path === '/api/market/events' && q.has('month')) options.month = q.get('month');
  if (path === '/api/local/insider-records') {
    options.code = q.get('code');
    options.year = q.get('year');
  }
  const suffix = Object.entries(options).map(([key, val]) => key + '-' + val).join('_');
  const reply = (body,status=200,headers={}) => new Response(JSON.stringify(body),{status,
    headers:{'Content-Type':'application/json; charset=utf-8',...headers}});
  if (!/^\/api\/[a-z0-9\/-]+$/.test(path) || (suffix && !/^[a-zA-Z0-9_-]{1,80}$/.test(suffix)))
    return reply({ok:false,message:'数据参数无效'},400);
  const target = '/feeds' + path.slice(4) + (suffix ? '/' + suffix : '') + '.json';
  const stored = await original(target,{credentials:'omit',cache:'no-cache',signal:init?.signal});
  if (!stored.ok) {
    if (stored.status === 404 && path === '/api/market/events' && q.has('month')) {
      const direct = await liveEdge(url, null, null);
      if (direct?.body) return reply(direct.body,200,{'X-Feed-State':'direct','X-Feed-Fetched':String(direct.fetched)});
    }
    return reply({ok:false,message:'暂无已发布的数据'},stored.status);
  }
  const reading = await stored.json();
  let body = reading.body;
  if (path === '/api/market-good-stocks' && Array.isArray(body.good)) {
    const sort = q.get('sort');
    const columns = new Map([['div','div'],['mkt','mktcap_yi'],['pe','pe'],
      ['pbl','pb_from_low'],['low250','pct_from_250d_low']]);
    const field = columns.get(sort) || 'centile', sign = ['mkt','div'].includes(sort) ? -1 : 1;
    body.good.sort((a,b) => {
      if (a[field] == null || b[field] == null) return Number(a[field] == null)-Number(b[field] == null);
      return sign * (a[field]-b[field]);
    });
  }
  return reply(body,200,{'X-Feed-State':reading.state || 'cached','X-Feed-Fetched':String(reading.fetched || 0)});
};

function exchangeOpen(market, date) {
  const us = market === 'us';
  const zone = us ? 'America/New_York' : 'Asia/Shanghai';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
    timeZone:zone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(date).map(p=>[p.type,p.value]));
  if (['Sat','Sun'].includes(parts.weekday)) return false;
  const hour = parts.hour + ':' + parts.minute;
  if (us) return hour >= '09:30' && hour < '16:00';
  if (market === 'HK') return hour >= '09:30' && hour < '16:00' && (hour < '12:00' || hour >= '13:00');
  return hour >= '09:30' && hour < '15:00' && (hour < '11:30' || hour >= '13:00');
}
function delayLimit(url) {
  if (url.pathname === '/api/market/industry-flow' && url.searchParams.get('mode')==='daily') return Infinity;
  if (url.pathname === '/api/market/events') return 55*60_000;
  if (url.pathname === '/api/cls' || url.pathname === '/api/market/industry-flow') return 8*60_000;
  if (url.searchParams.get('market')==='us' || url.searchParams.get('market')==='HK') return 20*60_000;
  return 150_000;
}
window.publicMarketFetch = async function publicMarketFetch(input, init) {
  const url = new URL(typeof input==='string' || input instanceof URL ? input : input.url,location.href);
  const response = await siteFetch(input,init);
  const method = init?.method || (typeof input==='object' && input.method) || 'GET';
  if (method.toUpperCase()!=='GET' || url.origin!==location.origin || !liveEdge.supports(url)) return response;
  const state = response.headers.get('X-Feed-State');
  const unavailable = state==='offline';
  const open = exchangeOpen(url.searchParams.get('market'),new Date());
  if (!response.ok || (!unavailable && !open)) return response;
  try {
    const entry = {body:await response.clone().json(),state,fetched:Number(response.headers.get('X-Feed-Fetched'))||0};
    if (!unavailable) {
      const published = liveEdge.sourceTime(entry);
      if (!published || Date.now()-published<=delayLimit(url)) return response;
    }
    // Only spec() decides the external host, path, and allowed market parameters.
    // No headers, cookies, referring URLs or caller request objects go to upstream sites.
    const direct = await liveEdge(url,entry,null);
    if (!direct || direct.state!=='updated' || direct===entry) return response;
    return new Response(JSON.stringify(direct.body),{status:200,headers:{
      'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'X-Feed-State':'direct','X-Feed-Fetched':String(direct.fetched)}});
  } catch {
    return response;
  }
};

})();

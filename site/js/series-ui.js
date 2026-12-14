(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const element = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const labels = {
    gold:['黄金','沪金','元/克','AU0'], silver:['白银','沪银','元/千克','AG0'],
    copper:['铜','沪铜','元/吨','CU0'], aluminum:['铝','沪铝','元/吨','AL0'], coal:['煤炭','焦煤','元/吨','JM0'],
    soybean:['大豆','黄大豆一号','元/吨','A0'], lithium:['碳酸锂','碳酸锂','元/吨','LC0'],
    oil:['原油（国内／国际）','上海原油','元/桶','SC0'], brent:['布伦特原油','布伦特原油','美元/桶','OIL'],
    pork:['猪肉','全国猪肉平均批发价','元/公斤']
  };
  const choices = Object.fromEntries(Object.entries(labels).map(([k,v]) => [k,{name:v[0]}]));
  choices.housing = {name:'中国房价'};
  const palette = ['#1968a5','#ac4d18','#318366','#804692'];
  const fmt = n => Number(n).toLocaleString('zh-CN',{maximumFractionDigits:n!==0 && Math.abs(n)<.001?8:4});
  const ranges = new Map(), observers = new WeakMap();
  const archiveLoads = new Map(), archiveTimes = new Map(), archives = {};
  const historyGroups = {
    volume:['volume'],yield:['yield'],commodity:['commodity'],
    hkindex:['overseas-indices'],usindex:['overseas-indices'],
    rates:['hk-rates','us-treasury'],balance:['hk-balance'],housing:['housing'],rotation:['rotation']
  };
  const chartState = new WeakMap();
  const openingDay = '1990-12-19';
  const dayMs = 86400000;
  function archive(group) {
    if (Date.now()-(archiveTimes.get(group)||0)<20*60000) return Promise.resolve();
    if (!archiveLoads.has(group)) {
      const request = fetch('/feeds/'+group+'-archive.json',{cache:'no-cache'})
        .then(async r => {
          if (!r.ok) throw Error('长历史暂未取得');
          const data = await r.json();
          if (group==='housing' ? !data.annual?.length || !data.monthly?.length : !data.series) throw Error('长历史格式错误');
          archives[group] = group==='housing' ? data : data.series;
          archiveTimes.set(group,Date.now());
        }).catch(() => {}).finally(() => { archiveLoads.delete(group); });
      archiveLoads.set(group,request);
    }
    return archiveLoads.get(group);
  }
  let packet, pending, loaded = 0;
  function load() {
    if (loaded && Date.now()-loaded < 30000) return Promise.resolve(packet);
    if (!pending) pending = fetch('/feeds/market-series.json',{cache:'no-cache'})
      .then(async r => {
        if (!r.ok) throw Error('行情快照暂未取得');
        const data = await r.json();
        if (!data.series) throw Error('行情格式错误');
        packet = data; loaded = Date.now();
        navigation(document.querySelector('#tabs .active')?.dataset.s || 's10');
        return data;
      }).finally(() => { pending = null; });
    return pending;
  }
  function line(key, name) {
    const past = Object.values(archives).find(group => group[key])?.[key]?.points || [];
    const recent = packet?.series[key]?.points || [];
    if (!past.length || !recent.length) return {name,points:past.length?past:recent};
    const merged = new Map(past);
    for (const [day,value] of recent) merged.set(day,value);
    return {name,points:[...merged].sort((a,b)=>a[0].localeCompare(b[0]))};
  }
  function selector(id, labelText, options, action, initial) {
    const select = byId(id), previous = select.value;
    select.setAttribute('aria-label',labelText);
    if (JSON.stringify(options)!==select.dataset.options) {
      select.replaceChildren(...options.map(([k,v])=>new Option(v,k)));
      if (options.some(([k])=>k===previous)) select.value = previous;
      else if (initial) select.value = initial;
      select.dataset.options=JSON.stringify(options);
    }
    select.onchange = action;
    return select.value;
  }
  function chart(host, key, title, unit, lines, note, defaultDays=90, sourceUrl, guide={}) {
    const long = Boolean(historyGroups[key]);
    const range = ranges.get(key) ?? (long ? -1 : defaultDays);
    const missing = long && historyGroups[key].some(group=>!archives[group]);
    const signature = JSON.stringify([title,unit,range,lines,note,sourceUrl,missing,guide]);
    if (signature===chartState.get(host)) return;
    chartState.set(host,signature);
    observers.get(host)?.disconnect();
    host.replaceChildren(element('h3',title));
    const valid = lines.filter(l => l.points.length);
    if (!valid.length) { host.append(element('p','暂未取得可核对的走势数据。','note')); return; }
    const end = Math.max(...valid.map(l => Date.parse(l.points.at(-1)[0])));
    const controls = element('div',null,'public-controls');
    const select = element('select');
    const options = [[30,'近一月'],[90,'近三月'],[365,'近一年']];
    if (long) options.push([1826,'近五年'],[3652,'近十年'],[-1,guide.start || key==='housing'?'1990 年以来':'A股开市以来']);
    options.push([0,'全部']);
    for (const [days,text] of options)
      select.add(new Option(text,String(days)));
    select.value = String(range);
    const label = element('label','区间 '); label.append(select); controls.append(label);
    const days = Number(select.value);
    select.onchange = () => { ranges.set(key,Number(select.value)); chart(host,key,title,unit,lines,note,defaultDays,sourceUrl,guide); };
    const legend = element('div',null,'series-legend');
    lines.forEach((l,i) => {
      const p = l.points.at(-1);
      const span = p && long ? l.points[0][0]+' 至 '+p[0] : p?.[0];
      const item = element('span', p ? l.name+'　'+fmt(p[1])+' '+unit+' · '+span : l.name+'　暂无数据');
      item.style.borderColor = palette[i]; legend.append(item);
    });
    const references = guide.references || [];
    for (const {value,color} of references) {
      const item = element('span','参考线 '+value.toFixed(2));
      item.style.borderColor = color;
      item.style.borderLeftStyle = 'dashed';
      legend.append(item);
    }
    const canvas = element('canvas'); canvas.className = 'series-plot';
    canvas.setAttribute('role','img'); canvas.setAttribute('aria-label',title+
      (references.length?'，水平参考线 '+references.map(r=>r.value.toFixed(2)).join(' 和 '):'')+'，逐日数值见下方明细');
    const cursor = element('p','点按或移动到图上查看当日数值。','note');
    const rows = new Map();
    const cutoff = days === -1 ? Date.parse(guide.start || openingDay) : days ? end-days*dayMs : -Infinity;
    const shown = lines.map(l => l.points.filter(p => Date.parse(p[0]) >= cutoff));
    shown.forEach((points,i) => points.forEach(([d,v]) => {
      if (!rows.has(d)) rows.set(d, Array(lines.length).fill(null));
      rows.get(d)[i] = v;
    }));
    const dates = [...rows.keys()].sort();
    const tableWrap = element('details'); tableWrap.append(element('summary','查看区间明细'+(dates.length?'（'+dates.length+' 个日期）':'')));
    tableWrap.ontoggle = () => {
      if (!tableWrap.open || tableWrap.querySelector('table')) return;
      const table = element('table'), head = table.createTHead().insertRow();
      ['日期', ...lines.map(l=>l.name+'（'+unit+'）')].forEach(t=>head.append(element('th',t)));
      const body = table.createTBody();
      let remaining = dates.length;
      const more = element('button','显示更早的记录');
      more.type='button';
      function appendRows() {
        const stop = Math.max(0,remaining-100);
        while (remaining>stop) {
          const d = dates[--remaining], row = body.insertRow();
          [d,...rows.get(d).map(v=>v==null?'—':fmt(v))].forEach(t=>row.insertCell().textContent=t);
        }
        more.hidden = remaining===0;
      }
      more.onclick = appendRows;
      tableWrap.append(table,more);
      appendRows();
    };
    if (!guide.noRange) host.append(controls);
    host.append(legend,canvas);
    if (key==='volume') {
      const question = element('p','顶部的成交量是底部的','volume-question');
      const ending = element('span','7-8倍');
      ending.append(element('strong','？'));
      question.append(ending);
      host.append(question);
    }
    host.append(cursor);
    if (!guide.noDetails) host.append(tableWrap);
    host.append(element('p',note+(missing?' 长期档案暂未载入，当前展示已取得的日期。':''),'note'));
    if(sourceUrl && sourceUrl.startsWith('https://')){
      const origin=element('a','查看价格来源');origin.href=sourceUrl;origin.target='_blank';origin.rel='noopener';
      host.append(origin);
    }
    const left = 62, right = 15, top = 14, bottom = 29;
    const times = dates.map(Date.parse);
    const start = guide.start && days === -1 ? cutoff : times[0], last = times.at(-1);
    if (!dates.length) {cursor.textContent='所选区间没有披露记录。';return;}
    function draw() {
      const w = canvas.clientWidth || 320, h = 210, scale = window.devicePixelRatio || 1;
      canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
      const ctx = canvas.getContext('2d'); ctx.scale(scale,scale);
      const values = [...shown.flat().map(p => p[1]),...references.map(r=>r.value)];
      if (guide.baseline===0) values.push(0);
      const min = Math.min(...values), max = Math.max(...values), pad = (max-min || Math.abs(max)*0.05 || 1)*0.1;
      const inset = guide.baseline===0 ? (w-left-right)/dates.length/2 : 0;
      const x = t => left + inset + (last===start ? 0.5 : (t-start)/(last-start))*(w-left-right-2*inset);
      const y = v => top + (max+pad-v)/(max-min+2*pad)*(h-top-bottom);
      if (start<times[0]) {
        ctx.fillStyle='#f0f4f7';
        ctx.fillRect(left,top,x(times[0])-left,h-top-bottom);
      }
      ctx.font='11px system-ui'; ctx.fillStyle='#495967'; ctx.textAlign='right';
      for (let i=0;i<=4;i++) {
        const v=min-pad+(max-min+2*pad)*i/4, yy=y(v);
        ctx.fillText(fmt(Number(v.toPrecision(4))),left-5,yy+4);
        ctx.beginPath(); ctx.strokeStyle='#dce5eb'; ctx.moveTo(left,yy); ctx.lineTo(w-right,yy); ctx.stroke();
      }
      [0,.5,1].forEach((f,i)=>{
        const tick=start+(last-start)*f;
        const text=new Date(tick).toISOString().slice(0,last-start>4*365*dayMs?4:10);
        ctx.textAlign=['left','center','right'][i];ctx.fillText(text,x(tick),h-7);
      });
      ctx.setLineDash([5,4]);
      for (const {value,color} of references) {
        const yy=y(value);
        ctx.beginPath();ctx.strokeStyle=color;ctx.moveTo(left,yy);ctx.lineTo(w-right,yy);ctx.stroke();
      }
      ctx.setLineDash([]);
      if (guide.baseline===0) {
        ctx.beginPath();ctx.strokeStyle='#7d8b98';ctx.moveTo(left,y(0));ctx.lineTo(w-right,y(0));ctx.stroke();
      }
      shown.forEach((set,i)=>{
        if (lines[i].bars) {
          ctx.fillStyle=palette[i];
          for (const [d,v] of set) {
            ctx.fillRect(x(Date.parse(d))-inset*.57,Math.min(y(0),y(v)),inset*1.14,Math.abs(y(v)-y(0)));
          }
          return;
        }
        ctx.beginPath(); ctx.strokeStyle=palette[i]; ctx.lineWidth=2;
        let previous;
        set.forEach(([d,v])=>{
          const t = Date.parse(d);
          if(previous!==undefined && t-previous<=(lines[i].gapDays||45)*dayMs)ctx.lineTo(x(t),y(v));
          else ctx.moveTo(x(t),y(v));
          previous=t;
        });
        ctx.stroke();
        if(set.length<=45 || lines[i].markers){
          ctx.fillStyle=palette[i];
          for(const [d,v] of set){ctx.beginPath();ctx.arc(x(Date.parse(d)),y(v),2,0,2*Math.PI);ctx.fill();}
        }
      });
    }
    const inspect = e => {
      const plotWidth=canvas.clientWidth-left-right;
      const inset=guide.baseline===0 ? plotWidth/dates.length/2 : 0;
      const f = (e.clientX-canvas.getBoundingClientRect().left-left-inset)/Math.max(1,plotWidth-2*inset);
      const t = start + Math.max(0,Math.min(1,f))*(last-start);
      if (t<times[0]) {
        cursor.textContent='首个共同收盘日为 '+dates[0]+'，此前无可计算比值。';
        return;
      }
      const ix = times.reduce((best,v,i)=>Math.abs(v-t)<Math.abs(times[best]-t)?i:best,0);
      cursor.textContent = dates[ix]+'　'+rows.get(dates[ix]).map((v,i)=>lines[i].name+' '+(v==null?'—':fmt(v)+' '+unit)).join('　');
    };
    canvas.onpointermove=canvas.onpointerdown=inspect; draw();
    const ro=new ResizeObserver(draw); ro.observe(canvas); observers.set(host,ro);
  }
  function commodity(key) {
    if (key==='housing') {
      renderHousing();
      return;
    }
    if (!labels[key]) return;
    const [,name,unit,symbol] = labels[key];
    const pork=key==='pork';
    const alternatives = Object.entries(archives.commodity || {}).filter(([id,row])=>row.category===key && id!==key && id!=='brentSpot');
    const primary=key+':main', benchmark=alternatives.find(([id])=>id.startsWith('wb_'));
    const firstYear=line(key==='brent'?'brentSpot':key,'').points[0]?.[0].slice(0,4);
    const description=pork?'全国猪肉批发价':key==='brent'?'欧洲现货与 CFD':'国内主力连续期货';
    const kind = selector('commodityBasis','报价口径',[
      [primary,description+(firstYear?'（'+firstYear+' 起）':'')],
      ...alternatives.map(([id,row])=>[id,row.name+' · '+row.frequency+'（'+row.points[0][0].slice(0,4)+' 起）'])],()=>commodity(key),
      key==='brent' ? primary : (benchmark || alternatives[0])?.[0] || primary);
    if (kind!==primary) {
      const row = archives.commodity[kind];
      const history=line(kind,row.name);
      if(row.frequency==='年度') Object.assign(history,{gapDays:370,markers:true});
      const tail=history.points.slice(-2);
      const delta=tail.length===2 ? '较上次记录（'+tail[0][0]+'）变化 '+fmt(tail[1][1]-tail[0][1])+' '+row.unit+'。' : '';
      chart(byId('commodityTrend'),'commodity',row.name,row.unit,[history],
        [row.source,row.frequency,row.note,row.frequency==='年度'?'每点代表一个统计年度，缺年留空。':'月均值标在对应月末。',delta].filter(Boolean).join(' · '),90,row.url);
      return;
    }
    const lines = key==='brent' ? [line('brentSpot','欧洲现货'),line('brent','CFD 报价')] : [line(key,name)];
    const price=lines[0].points;
    const change=price.length>1 ? ' 较上一报价日变化 '+fmt(price.at(-1)[1]-price.at(-2)[1])+' '+unit+'（'+fmt(100*(price.at(-1)[1]/price.at(-2)[1]-1))+'%）。' : '';
    chart(byId('commodityTrend'),'commodity',name+'走势',unit,lines,(
      pork?'农业农村部市场与信息化司每日公布的全国农产品批发市场猪肉均价。':
      key==='brent'?'欧洲布伦特现货来自美国能源信息署（EIA）；差价合约报价来自新浪财经 OIL。下列变化按现货计算。':
      '新浪财经 · '+symbol+' 主力连续期货日线，交易时段末点可变，换月可能产生跳变。')+change);
  }
  function renderHousing() {
    const mode=selector('commodityBasis','房价统计口径',[
      ['housing:annual','全国新建商品房 · 年度走势'], ['housing:ytd','全国新建商品房 · 年内累计']
    ],renderHousing);
    const data=archives.housing;
    const latest=data?.monthly.at(-1);
    const year=latest?.[0].slice(0,4);
    const months=Number(latest?.[0].slice(5,7));
    const annual=mode==='housing:annual';
    const lines=annual
      ? [{name:'全年均价',points:data?.annual || [],gapDays:370}]
      : [{name:'年内累计均价',points:data?.monthly.filter(([d])=>d.startsWith(year+'-')) || [],gapDays:65}];
    if (annual && latest && months!==12) {
      lines.push({name:year+' 年 1–'+months+' 月累计均价',points:[latest],markers:true});
    }
    chart(byId('commodityTrend'),'housing',annual?'全国新建商品房平均销售价格':'全国新建商品房年内累计均价','元/平方米',lines,
      '国家统计局《中国统计年鉴》及房地产市场月报。均价按销售额除以销售面积，包含住宅、办公楼和商业营业用房，二手房不在统计范围内。'+
      (annual?'全年数据标在年末，最新的未满年读数单独标出。':'各点均为当年 1 月至标注月份的累计均价。'),
      90,latest && data.urls[latest[0]]);
  }
  let liveVolume, lastTry=0;
  async function directVolumes() {
    const beijing = new Date(Date.now()+8*3600000);
    const minutes=beijing.getUTCHours()*60+beijing.getUTCMinutes();
    if ([0,6].includes(beijing.getUTCDay()) || minutes<570 || minutes>915 || Date.now()-lastTry<45000) return;
    lastTry=Date.now();
    const pair=await Promise.all(['sh000001','sz399106'].map(async symbol=>{
      const r=await fetch('https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param='+symbol+',day,,,3,qfq&_='+Math.floor(Date.now()/60000),
        {credentials:'omit',signal:AbortSignal.timeout(5500)});
      const body=(await r.json()).data[symbol], q=body.qt[symbol];
      const date=q[30].replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3');
      return {date, volume:Number(q[6]), stamp:q[30]};
    }));
    const today=beijing.toISOString().slice(0,10);
    if (pair.every(p=>p.date===today && p.volume>0 && Number.isFinite(p.volume))) {
      liveVolume={day:today,shvol:pair[0].volume,szvol:pair[1].volume,stamp:pair.map(p=>p.stamp).sort()[0]};
    }
  }
  async function volume() {
    await Promise.all([load(),archive('volume'),directVolumes().catch(()=>{})]);
    renderVolume();
  }
  function renderVolume() {
    const markets = [['both','沪深合计'],['shvol','沪市'],['szvol','深市']];
    const market = selector('volumeMarket','成交量市场',markets,renderVolume);
    const metric = selector('volumeMetric','成交量指标',[['qty','成交量'],['ratio','相对前60个交易日最低量']],renderVolume);
    const sz=new Map(line('szvol','').points);
    const source=market==='both'?line('shvol','').points.filter(([d])=>sz.has(d)).map(([d,v])=>[d,v+sz.get(d)]):line(market,'').points;
    const points=source.map(([d,v])=>[d,v/1e8]);
    if(liveVolume && (!points.length || liveVolume.day>=points.at(-1)[0])) {
      if(points.at(-1)?.[0]===liveVolume.day)points.pop();
      points.push([liveVolume.day,(market==='both'?liveVolume.shvol+liveVolume.szvol:liveVolume[market])/1e8]);
    }
    const prior=points.slice(-61,-1);
    let summary='需至少 60 个完整交易日计算基准。';
    if(prior.length===60) {
      const bottom=prior.reduce((a,b)=>a[1]<b[1]?a:b), ratio=points.at(-1)[1]/bottom[1];
      summary='当前为近 60 个已完成交易日最低量的 '+ratio.toFixed(2)+' 倍。基准日 '+bottom[0]+'，'+fmt(bottom[1])+' 亿手。'+
        (ratio>=8?'已达到 8 倍参考线。':ratio>=7?'已进入 7–8 倍观察区间。':'尚未达到 7 倍参考线。');
    }
    const ratioMode = metric==='ratio', displayName=markets.find(([k])=>k===market)[1];
    const data = ratioMode ? points.slice(60).flatMap(([day,value],i)=>{
      const floor=Math.min(...points.slice(i,i+60).map(p=>p[1]));
      return floor>0?[[day,value/floor]]:[];
    }):points;
    chart(byId('volumeTrend'),'volume',displayName+(ratioMode?'放量倍数':'成交量'),ratioMode?'倍':'亿手',[{name:ratioMode?'放量倍数':'成交量',points:data}],
      summary+' 沪深合计只取两市均有记录的日期。深市早期数据以万手披露至两位小数，折算精度约为 100 手。放量倍数从第 61 个有量交易日开始计算，盘中为当日累计量。'+
      (liveVolume?' 盘中行情时间 '+liveVolume.stamp.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3 $4:$5:$6')+'（北京时间）。':' 最新数据取自已发布的日线快照。'));
  }
  async function yields() {
    await Promise.all([load(),archive('yield')]);
    renderYields();
    const [equity,bond] = await Promise.all(['long-term','bond-equity'].map(async route=>{
      const r=await window.publicMarketFetch('/api/market/'+route,{cache:'no-store'});
      if(!r.ok) throw Error('历史数据暂未取得');
      return r.json();
    }));
    const prices = new Map(equity.dates.map((d,i)=>[d,equity.hs300[i]]));
    const both = bond.dates.map((d,i)=>[d,prices.get(d),bond.wind?.[i]]).filter(r=>r[1]>0 && r[2]>0);
    if(both.length>=2) chart(byId('priceBondTrend'),'priceBond','共同起点走势','点',
      ['沪深300（000300）','二级债基（原站标注 885007.WI）'].map((name,i)=>({name,points:both.map(r=>[r[0],100*r[i+1]/both[0][i+1]])})),
      '共同基日 '+both[0][0]+' = 100，仅展示两边都有读数的日期。股票线为沪深300价格指数。债基线取参考站历史序列，尚无 Wind 原始点位独立核对。',0);
  }
  function renderYields() {
    const group=archives.yield || {};
    const options=[];
    if(group.divTTM && group.lowTTM) options.push(['TTM','历史 TTM 股息率']);
    options.push(['official','中证披露 · D/P2']);
    if(group.divCashTTM && group.lowCashTTM) options.push(['CashTTM','长期参考 · 现金股息率估算（2006／2007 起）']);
    const basis=selector('yieldBasis','股息率口径',options,renderYields,group.divCashTTM && group.lowCashTTM ? 'CashTTM' : undefined);
    const estimates=basis==='CashTTM', official=basis==='official', suffix=official?'':basis;
    const lines=[line('div'+suffix,'中证红利 000922'),line('low'+suffix,'中证红利低波 H30269')];
    if(official) lines.forEach(l=>Object.assign(l,{gapDays:14,markers:true}));
    lines.push(line('cn10','中国十年国债'));
    const note=official?'股息率取中证按计算用股本披露的 D/P2。早期仅有部分月末观测，缺口留空。':
      estimates?'从中证价格指数和全收益指数反推每日现金派息点数，累积过去 365 天后除以当日价格点位。指数发布前含回溯行情。':
      (group.divTTM.method || '历史 TTM 股息率来自 Balanced Portfolio。');
    chart(byId('yieldTrend'),'yield',estimates?'估算现金股息率与十年国债':'中证红利、红利低波与十年国债','%',
      lines,note+' 国债线为中国十年期国债收益率。Wind 原始股息率序列暂缺。');
  }
  async function overseas() {
    await Promise.all([load().catch(()=>{}),...['overseas-indices','hk-rates','hk-balance','us-treasury'].map(archive)]);
    const host=byId('overseasMarkets');
    const configs=[
      ['hkindex','港股 · 恒生指数','点',[line('hsi','恒生指数')],'按香港交易日记录指数收盘点位。历史日期由腾讯行情与 Yahoo Finance 交叉核对，最新行情取自腾讯。'],
      ['usindex','美股 · 三大指数','点',['sp','nas','dow'].map((k,i)=>line(k,['标普 500','纳斯达克综合','道琼斯工业'][i])),'按美国交易日记录价格指数收盘点位。历史来自 Yahoo Finance，道指 1990–1991 年取自 stevedata 日线档案。近期行情由腾讯更新。'],
      ['rates','港美利率','%',[line('hkbase','香港基本利率'),line('hibor','一个月港元拆息定盘'),line('us10Cmt','美国十年期国债收益率'),line('hiborClose','一个月港元拆息收市中间价')],
        '香港金管局分别披露香港银行公会定盘和渣打银行收市中间价，后者的公开日表止于 2012-12-31。美国十年期为美联储 H.15 恒定期限国债收益率，近期由美国财政部收益率曲线更新。']
    ];
    for(const [key,title,unit,lines,note] of configs){
      let wrap=byId('overseas-'+key);
      if(!wrap){wrap=element('div');wrap.id='overseas-'+key;host.append(wrap);}
      chart(wrap,key,title,unit,lines,note);
    }
    let balance=byId('overseas-balance');
    if(!balance){
      balance=element('div');balance.id='overseas-balance';
      const controls=element('div',null,'public-controls'), label=element('label','结算余额口径 ');
      const select=element('select');select.id='balanceBasis';label.append(select);controls.append(label);
      const plot=element('div');plot.id='hkBalanceTrend';
      balance.append(controls,plot);host.append(balance);
    }
    renderBalance();
  }
  function renderBalance(){
    const basis=selector('balanceBasis','结算余额口径',[
      ['rtgs','银行体系总结余（日线与月末）'],['legacy','旧制结算账户（月末）']
    ],renderBalance);
    const legacy=basis==='legacy';
    const lines=legacy?[line('hkclearingMonthly','旧制结算账户月末余额')]:
      [line('hkbalance','收市总结余（日线）'),line('hkbalanceMonthly','月末总结余')];
    chart(byId('hkBalanceTrend'),'balance',legacy?'香港旧制结算账户余额':'香港银行体系总结余','百万港元',lines,
      legacy?'香港金管局公布的结算所管理银行单一账户月末余额。1996 年 12 月结算制度变更，此处截至改制前最后一个完整月。':
      '香港金管局公布的持牌银行结算账户总结余。月末线按自然月末标记，数值取该月最后一个结算日。');
  }
  let currentNav='';
  async function rotation(manual) {
    if (manual) archiveTimes.delete('rotation');
    await archive('rotation');
    const row=archives.rotation?.techDividendRatio;
    const latest=row?.latestLevels;
    const levels=latest ? ' 最新共同收盘（'+latest[0]+'）为 '+fmt(latest[1])+' 点 ÷ '+fmt(latest[2])+' 点。' : '';
    chart(byId('rotationTrend'),'rotation','创业板指 ÷ 红利低波','倍',
      [{name:'399006 ÷ H30269',points:row?.points || []}],
      '按两条价格指数的同日收盘点位直接相除。灰色区间缺少共同点位。红利低波在 2013-12-19 发布，此前采用中证发布的回溯点位。'+levels,
      90,undefined,{start:'1990-01-01',references:[{value:.19,color:'#ac4d18'},{value:.34,color:'#318366'}]});
    window.rotationReport.render(row?.levels,(annual,mode)=>{
      const lines=[mode+'轮动','单持创业板指','单持红利低波'].map((name,i)=>({
        name,points:annual.map(([day,v])=>[day,100*v[i]]),gapDays:370,bars:i===0
      }));
      chart(byId('rotationAnnual'),'rotationAnnual','按日收盘复算','%',lines,
        '柱形为所选轮动方式，折线为单独持有两条指数。当年数据截至最新共同收盘。',0,undefined,{noRange:true,noDetails:true,baseline:0});
    });
  }
  function navigation(active) {
    const nav=packet?.nav;
    if(!nav) return;
    const box=byId('marketGroups');
    const groups=new Map(nav.filter(r=>r[0].startsWith('g')).map(r=>[r[0],r[2].trim()]));
    const membership=new Map(nav.filter(r=>r[0].startsWith('s')).map(r=>[r[0],r[1]]));
    membership.set('signals','g2');membership.set('s9','g0');
    membership.set('rotation',membership.get('s10')||'g2');
    membership.set('gold',membership.get('s13')||'g3');
    for(const tab of ['canslim','jingshui','soros','investment-clock','etf-dca']) membership.set(tab,membership.get('s0')||'g0');
    const selected=membership.get(active)||'g2';
    const sig=selected+JSON.stringify(nav);
    if(sig===currentNav)return;
    currentNav=sig;
    const tabs=[...document.querySelectorAll('#tabs .tab')];
    byId('tabs').classList.toggle('framework-tabs',selected===membership.get('s0'));
    box.replaceChildren();
    for(const [key,name] of groups) {
      const b=element('button',name);
      b.type='button'; b.setAttribute('aria-pressed',String(key===selected));
      b.onclick=()=>tabs.find(t=>membership.get(t.dataset.s)===key)?.click();
      box.append(b);
    }
    for(const tab of tabs) tab.hidden=(membership.get(tab.dataset.s)||'g2')!==selected;
    for(const [s,g,title] of nav.filter(r=>r[0].startsWith('s'))) {
      if(g!==selected || tabs.some(t=>t.dataset.s===s)) continue;
      const a=element('a',title.trim()+'（原站）'); a.href='https://www.jzzglod.site/new.html?tab='+s;
      a.target='_blank';a.rel='noopener noreferrer';box.append(a);
    }
  }
  window.marketSeries={load,archive,choices,commodity,volume,yields,overseas,rotation,navigation};
  document.addEventListener('DOMContentLoaded',()=>{load().catch(()=>{});});
})();


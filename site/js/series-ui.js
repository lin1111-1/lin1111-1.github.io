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
    copper:['铜','沪铜','元/吨','CU0'], coal:['煤炭','焦煤','元/吨','JM0'],
    soybean:['大豆','黄大豆一号','元/吨','A0'], lithium:['碳酸锂','碳酸锂','元/吨','LC0'],
    oil:['国内原油','上海原油','元/桶','SC0'], brent:['布伦特原油','布伦特原油','美元/桶','OIL'],
    pork:['猪肉','全国猪肉平均批发价','元/公斤']
  };
  const choices = Object.fromEntries(Object.entries(labels).map(([k,v]) => [k,{name:v[0]}]));
  const palette = ['#1968a5','#ac4d18','#318366'];
  const fmt = n => Number(n).toLocaleString('zh-CN',{maximumFractionDigits:4});
  const ranges = new Map(), observers = new WeakMap();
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
  function line(key, name) { return {name, points:packet?.series[key]?.points || []}; }
  function chart(host, key, title, unit, lines, note, defaultDays=90) {
    observers.get(host)?.disconnect();
    host.replaceChildren(element('h3',title));
    const valid = lines.filter(l => l.points.length);
    if (!valid.length) { host.append(element('p','暂未取得可核对的走势数据。','note')); return; }
    const end = Math.max(...valid.map(l => Date.parse(l.points.at(-1)[0])));
    const controls = element('div',null,'public-controls');
    const select = element('select');
    for (const [days,text] of [[30,'近一月'],[90,'近三月'],[365,'近一年'],[0,'全部']])
      select.add(new Option(text,String(days)));
    select.value = String(ranges.get(key) ?? defaultDays);
    const label = element('label','区间 '); label.append(select); controls.append(label);
    const days = Number(select.value);
    select.onchange = () => { ranges.set(key,Number(select.value)); chart(host,key,title,unit,lines,note,defaultDays); };
    const legend = element('div',null,'series-legend');
    lines.forEach((l,i) => {
      const p = l.points.at(-1);
      const item = element('span', p ? l.name+'　'+fmt(p[1])+' '+unit+' · '+p[0] : l.name+'　暂无数据');
      item.style.borderColor = palette[i]; legend.append(item);
    });
    const canvas = element('canvas'); canvas.className = 'series-plot';
    canvas.setAttribute('role','img'); canvas.setAttribute('aria-label',title+'，逐日数值见下方明细');
    const cursor = element('p','点按或移动到图上查看当日数值。','note');
    const rows = new Map();
    const shown = lines.map(l => l.points.filter(p => !days || Date.parse(p[0]) >= end-days*86400000));
    shown.forEach((points,i) => points.forEach(([d,v]) => {
      if (!rows.has(d)) rows.set(d, Array(lines.length).fill(null));
      rows.get(d)[i] = v;
    }));
    const dates = [...rows.keys()].sort();
    const tableWrap = element('details'); tableWrap.append(element('summary','查看区间明细'));
    tableWrap.ontoggle = () => {
      if (!tableWrap.open || tableWrap.querySelector('table')) return;
      const table = element('table'), head = table.createTHead().insertRow();
      ['日期', ...lines.map(l=>l.name+'（'+unit+'）')].forEach(t=>head.append(element('th',t)));
      const body = table.createTBody();
      [...dates].reverse().forEach(d => {
        const row = body.insertRow(); [d,...rows.get(d).map(v=>v==null?'—':fmt(v))].forEach(t=>row.insertCell().textContent=t);
      });
      tableWrap.append(table);
    };
    host.append(controls,legend,canvas,cursor,tableWrap,element('p',note,'note'));
    const left = 62, right = 15, top = 14, bottom = 29;
    const times = dates.map(Date.parse), start = times[0], last = times.at(-1);
    function draw() {
      const w = canvas.clientWidth || 320, h = 210, scale = window.devicePixelRatio || 1;
      canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
      const ctx = canvas.getContext('2d'); ctx.scale(scale,scale);
      const values = shown.flat().map(p => p[1]);
      const min = Math.min(...values), max = Math.max(...values), pad = (max-min || Math.abs(max)*0.05 || 1)*0.1;
      const x = t => left + (last===start ? 0.5 : (t-start)/(last-start))*(w-left-right);
      const y = v => top + (max+pad-v)/(max-min+2*pad)*(h-top-bottom);
      ctx.font='11px system-ui'; ctx.fillStyle='#495967'; ctx.textAlign='right';
      for (let i=0;i<=4;i++) {
        const v=min-pad+(max-min+2*pad)*i/4, yy=y(v);
        ctx.fillText(fmt(Number(v.toPrecision(4))),left-5,yy+4);
        ctx.beginPath(); ctx.strokeStyle='#dce5eb'; ctx.moveTo(left,yy); ctx.lineTo(w-right,yy); ctx.stroke();
      }
      [0,.5,1].forEach((f,i)=>{
        const ix=Math.round((dates.length-1)*f);
        ctx.textAlign=['left','center','right'][i];ctx.fillText(dates[ix],x(times[ix]),h-7);
      });
      shown.forEach((set,i)=>{
        ctx.beginPath(); ctx.strokeStyle=palette[i]; ctx.lineWidth=2;
        set.forEach(([d,v],j)=>{if(j)ctx.lineTo(x(Date.parse(d)),y(v));else ctx.moveTo(x(Date.parse(d)),y(v));});
        ctx.stroke();
        if(set.length===1){ctx.fillStyle=palette[i];ctx.beginPath();ctx.arc(x(Date.parse(set[0][0])),y(set[0][1]),3,0,2*Math.PI);ctx.fill();}
      });
    }
    const inspect = e => {
      const f = (e.clientX-canvas.getBoundingClientRect().left-left)/(canvas.clientWidth-left-right);
      const t = start + Math.max(0,Math.min(1,f))*(last-start);
      const ix = times.reduce((best,v,i)=>Math.abs(v-t)<Math.abs(times[best]-t)?i:best,0);
      cursor.textContent = dates[ix]+'　'+rows.get(dates[ix]).map((v,i)=>lines[i].name+' '+(v==null?'—':fmt(v)+' '+unit)).join('　');
    };
    canvas.onpointermove=canvas.onpointerdown=inspect; draw();
    const ro=new ResizeObserver(draw); ro.observe(canvas); observers.set(host,ro);
  }
  function commodity(key) {
    if (!labels[key]) return;
    const [,name,unit,symbol] = labels[key];
    const pork=key==='pork';
    const lines = key==='brent' ? [line('brentSpot','欧洲现货'),line('brent','CFD 报价')] : [line(key,name)];
    const price=lines[0].points;
    const change=price.length>1 ? ' 较上一报价日变化 '+fmt(price.at(-1)[1]-price.at(-2)[1])+' '+unit+'（'+fmt(100*(price.at(-1)[1]/price.at(-2)[1]-1))+'%）。' : '';
    chart(byId('commodityTrend'),'commodity',name+'价格走势',unit,lines,(
      pork?'农业农村部市场与信息化司每日公布的全国农产品批发市场猪肉均价。':
      key==='brent'?'欧洲布伦特现货来自美国能源信息署（EIA）；差价合约报价来自新浪财经 OIL。下列变化按现货计算。':
      '新浪财经 · '+symbol+' 主力连续期货日线，交易时段末点可变，换月可能产生跳变。')+change);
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
      liveVolume=[today,pair.reduce((s,p)=>s+p.volume,0),pair.map(p=>p.stamp).sort()[0]];
    }
  }
  async function volume() {
    await Promise.all([load(),directVolumes().catch(()=>{})]);
    const sz=new Map(line('szvol','').points);
    const points=line('shvol','').points.filter(([d])=>sz.has(d)).map(([d,v])=>[d,(v+sz.get(d))/1e8]);
    if(liveVolume && (!points.length || liveVolume[0]>=points.at(-1)[0])) {
      if(points.at(-1)?.[0]===liveVolume[0])points.pop();
      points.push([liveVolume[0],liveVolume[1]/1e8]);
    }
    const prior=points.slice(-61,-1);
    let summary='需至少 60 个完整交易日计算基准。';
    if(prior.length===60) {
      const bottom=prior.reduce((a,b)=>a[1]<b[1]?a:b), ratio=points.at(-1)[1]/bottom[1];
      summary='当前为近 60 个已完成交易日最低量的 '+ratio.toFixed(2)+' 倍。基准日 '+bottom[0]+'，'+fmt(bottom[1])+' 亿手。'+
        (ratio>=8?'已达到 8 倍参考线。':ratio>=7?'已进入 7–8 倍观察区间。':'尚未达到 7 倍参考线。');
    }
    chart(byId('volumeTrend'),'volume','沪深两市合计成交量','亿手',[{name:'成交量',points}],
      summary+' 上证综指与深证综指成交手数相加。盘中为当日累计量，收盘后才可与完整交易日直接比较。倍数仅用于观察放量。'+
      (liveVolume?' 盘中行情时间 '+liveVolume[2].replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3 $4:$5:$6')+'（北京时间）。':' 来源为最近发布的腾讯行情日线快照。'));
  }
  async function yields() {
    await load();
    chart(byId('yieldTrend'),'yield','中证红利、红利低波与中国十年国债','%',
      [line('div','中证红利 000922'),line('low','中证红利低波 H30269'),line('cn10','中国十年国债')],
      '股息率取中证指数公司 D/P2；国债取东方财富转列的中国十年期国债收益率。Wind 股息率原始序列暂缺。',30);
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
  async function overseas() {
    await load();
    const host=byId('overseasMarkets');
    const configs=[
      ['hkindex','港股 · 恒生指数','点',[line('hsi','恒生指数')],'腾讯行情，按香港交易日。'],
      ['usindex','美股 · 三大指数','点',['sp','nas','dow'].map((k,i)=>line(k,['标普 500','纳斯达克综合','道琼斯工业'][i])),'腾讯行情，按美国当地交易日。'],
      ['rates','港美利率','%',[line('hkbase','香港基本利率'),line('hibor','一个月港元拆息'),line('us10','美国十年国债')],'香港金管局每日货币统计；美债收益率取东方财富中美债券数据。'],
      ['balance','香港银行体系总结余','百万港元',[line('hkbalance','收市总结余')],'香港金管局每日货币统计，按披露日期更新。']
    ];
    for(const [key,title,unit,lines,note] of configs){
      let wrap=byId('overseas-'+key);
      if(!wrap){wrap=element('div');wrap.id='overseas-'+key;host.append(wrap);}
      chart(wrap,key,title,unit,lines,note);
    }
  }
  let currentNav='';
  function navigation(active) {
    const nav=packet?.nav;
    if(!nav) return;
    const box=byId('marketGroups');
    const groups=new Map(nav.filter(r=>r[0].startsWith('g')).map(r=>[r[0],r[2].trim()]));
    const membership=new Map(nav.filter(r=>r[0].startsWith('s')).map(r=>[r[0],r[1]]));
    membership.set('signals','g2');membership.set('s9','g0');
    const selected=membership.get(active)||'g2';
    const sig=selected+JSON.stringify(nav);
    if(sig===currentNav)return;
    currentNav=sig;
    const tabs=[...document.querySelectorAll('#tabs .tab')];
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
  window.marketSeries={load,choices,commodity,volume,yields,overseas,navigation};
  document.addEventListener('DOMContentLoaded',()=>{load().catch(()=>{});});
})();


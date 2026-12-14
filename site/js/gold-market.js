(() => {
  'use strict';
  const root = document.querySelector('#gold');
  const box = root.querySelector('#au-charts');
  const period = root.querySelector('#au-period');
  const picker = root.querySelector('#au-turn');
  const buttons = [...root.querySelectorAll('[data-months]')];
  const day = 86400000;
  const iso = time => new Date(time).toISOString().slice(0,10);
  const number = (value, digits) => value.toLocaleString('en-US', {minimumFractionDigits:digits,maximumFractionDigits:digits});
  const lines = [
    ['gold','国际金价','美元/盎司','#ae7008',2],
    ['rate','美国10年期实际利率','%','#2863aa',2],
    ['usd','广义美元指数','点','#7254b4',2],
    ['etf','全球黄金ETF持仓','吨','#008377',0],
    ['cb','全球央行净购金','吨','#b45137',1]
  ];
  let data, turns, since, until, width, menus = [], charts = [], selected = null;
  let months = 0, signature = '', checked = 0;

  function subtractMonths(time, count) {
    const d = new Date(time), y = d.getUTCFullYear(), m = d.getUTCMonth()-count;
    return Math.min(Date.UTC(y,m,d.getUTCDate()), Date.UTC(y,m+1,0));
  }
  function pivots(rows) {
    let top = rows[0], bottom = rows[0], trend = 0;
    const found = [];
    for (const point of rows) {
      if (point.v >= top.v) top = point;
      if (point.v <= bottom.v) bottom = point;
      if (trend >= 0 && point.v <= top.v * .85) {
        found.push({...top,high:true,confirmed:point.d});
        bottom = point; trend = -1;
      } else if (trend <= 0 && point.v >= bottom.v * 1.15) {
        found.push({...bottom,high:false,confirmed:point.d});
        top = point; trend = 1;
      }
    }
    return found;
  }
  function lookup(rows, time) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = (lo+hi) >> 1;
      if (rows[mid].t <= time) lo = mid+1;
      else hi = mid;
    }
    return rows[lo-1];
  }
  const left = 57, right = 9;
  const x = t => left+(t-since)/(until-since)*(width-left-right);
  const estimated = d => d < '2016' || d === '2018-12-31' || d === '2026-03-31';
  function frequency(key) {
    if (key === 'etf') return months && months <= 12 ? '月末' : '年末 · 2025年起月末';
    if (key === 'cbQ') return '季度合计';
    if (key === 'cb') return '年度合计';
    return key.endsWith('M') ? '月均' : '日线';
  }
  function stamp(key,d) {
    if (key === 'cb') return d.slice(0,4)+'年';
    if (key === 'cbQ') return d.slice(0,4)+' Q'+Number(d.slice(5,7))/3;
    return key === 'etf' || key.endsWith('M') ? d.slice(0,7) : d;
  }
  function graph([id,title,unit,color,precision]) {
    const short = months > 0 && months <= 36;
    const key = id === 'etf' ? id : id === 'cb' ? (short ? 'cbQ' : 'cb') : id+(short?'':'M');
    const rows = data[key], visible = rows.filter(p => p.t >= since && p.t <= until);
    const log = id === 'gold' && !months;
    const height = (width < 550 ? 130 : 142)+(id === 'gold'?38:0);
    const top = id === 'gold'?22:12, base = height-(id === 'gold'?40:29);
    const transform = log ? Math.log : n => n;
    const values = visible.map(p => transform(p.v));
    let low = values.length ? Math.min(...values) : 0, high = values.length ? Math.max(...values) : 1;
    if (low === high) { low -= 1; high += 1; }
    const y = v => base-(transform(v)-low)/(high-low)*(base-top);
    const frame = document.createElement('section');
    frame.className = 'au-row';
    frame.style.setProperty('--ink',color);
    let markup = '';
    const rule = (yPos,zero) => '<path d="M'+left+' '+yPos+'H'+(width-right)+'" stroke="'+(zero?'#99aabf':'#dae3ec')+'" stroke-dasharray="'+(zero?'4 3':'2 3')+'"/>';
    const label = (pos,h,str,anchor='middle') => '<text x="'+pos+'" y="'+h+'" text-anchor="'+anchor+'">'+str+'</text>';
    const ticks = width < 520 ? 3 : width < 840 ? 5 : 7;
    for (let i=0;i<ticks;i++) {
      const t = since+(until-since)*i/(ticks-1), d = iso(t);
      const str = !months ? d.slice(0,4) : months<=3 ? d.slice(5) : d.slice(0,7);
      markup += '<path d="M'+x(t)+' '+(top-4)+'V'+(base+5)+'" stroke="#edf1f5"/>';
      markup += label(x(t),height-6,str,i===0?'start':i===ticks-1?'end':'middle');
    }
    if (visible.length >= 2) {
      for (const f of [0,.5,1]) {
        const n = low+(high-low)*f, val = log?Math.exp(n):n;
        const pos = base-(base-top)*f;
        markup += rule(pos,false)+label(left-7,pos+4,number(val,high-low<6&&!log?2:Math.abs(val)<100?1:0),'end');
      }
      if (low<0 && high>0) markup += rule(y(0),true);
      if (visible[0].t-since > .23*(until-since)) {
        markup += label((x(visible[0].t)+left)/2,top+(base-top)*.32,stamp(key,visible[0].d).slice(0,4)+'年起');
      }
      let path = '', dashed = false;
      function flush() {
        markup += '<path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="1.9" stroke-linejoin="round"'+(dashed?' stroke-dasharray="4 4"':'')+'/>';
      }
      const point = p => x(p.t).toFixed(2)+' '+y(p.v).toFixed(2);
      for (let i=1;i<visible.length;i++) {
        const a=visible[i-1], b=visible[i], dash = id==='etf' && (estimated(a.d)||estimated(b.d));
        if (!path || dash!==dashed) {
          if (path) flush();
          path='M'+point(a); dashed=dash;
        }
        path+='L'+point(b);
      }
      flush();
    }
    for (const p of visible.length <= 48 ? visible : visible.slice(-1)) {
      markup += '<circle cx="'+x(p.t)+'" cy="'+y(p.v)+'" r="2.6" fill="'+color+'"/>';
    }
    if (visible.length<2) {
      const msg = visible.length ? '区间内仅 1 期，暂不连线' : '区间内暂无新数据';
      markup += label((width+left-right)/2,top+(base-top)*.27,msg);
    }
    for (const p of menus) {
      const px=x(p.t), c=p.high?'#bd3930':'#087962';
      if (id!=='gold') {
        if (p.t>=rows[0].t && (width>620 || menus.length<10)) markup += '<path d="M'+px+' '+top+'V'+base+'" stroke="'+c+'" opacity=".18" stroke-dasharray="3 4"/>';
        continue;
      }
      const ref = lookup(rows,p.t);
      if (!ref || ref.t<since) continue;
      const py=y(ref.v), sign=p.high?-1:1;
      markup+='<g class="au-marker" data-turn="'+p.t+'" fill="'+c+'"><title>'+p.d.slice(0,7)+' 月均 '+number(p.v,2)+' 美元</title><path d="M'+px+' '+(py+sign*15)+'l-4 '+(-sign*8)+'h8Z"/><circle cx="'+px+'" cy="'+py+'" r="3"/></g>';
    }
    const lastQuarter = data.cbQ.at(-1);
    const supplement = key==='cb' && lastQuarter.t>rows.at(-1).t ? ' · '+stamp('cbQ',lastQuarter.d)+' 单季 '+number(lastQuarter.v,1)+' 吨' : '';
    frame.innerHTML = '<div class="au-caption"><h3>'+title+'</h3><small>'+frequency(key)+(log?' · 对数轴':'')+supplement+'</small><output></output></div>'+
      '<svg width="100%" height="'+height+'" viewBox="0 0 '+width+' '+height+'" tabindex="0" role="img" aria-label="'+title+'，'+unit+'，左右方向键切换日期">'+markup+
      '<path class="au-cross" stroke="#445978" stroke-dasharray="3 3" d="M0 3V'+(base+9)+'"/><circle class="au-dot" r="4.5" fill="'+color+'" stroke="white" stroke-width="1.5"/></svg>';
    box.append(frame);
    const svg = frame.querySelector('svg'), readout = frame.querySelector('output');
    const cross = svg.querySelector('.au-cross'), dot = svg.querySelector('.au-dot');
    function seek(event) {
      const rect = svg.getBoundingClientRect();
      const ratio = ((event.clientX-rect.left)*width/rect.width-left)/(width-left-right);
      const t=Number(event.target.closest('[data-turn]')?.dataset.turn);
      inspect(t || Math.round((since+Math.max(0,Math.min(1,ratio))*(until-since))/day)*day);
    }
    svg.onpointermove = event => { if (event.pointerType==='mouse' && selected===null) seek(event); };
    svg.onpointerleave = () => inspect(selected);
    svg.onclick = event => { seek(event); selected=cursor; };
    svg.onkeydown = event => {
      if (event.key==='Escape') { reset(); return; }
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const a = data[short?'gold':'goldM'].filter(p => p.t>=since && p.t<=until);
      const t = selected ?? until;
      selected = event.key==='Home'?since:event.key==='End'?until:event.key==='ArrowLeft'?
        (a.findLast(p=>p.t<t)?.t ?? since):(a.find(p=>p.t>t)?.t ?? until);
      inspect(selected);
    };
    return time => {
      const p = lookup(rows,time ?? until);
      readout.innerHTML = p ? '<span>'+stamp(key,p.d)+'</span> <strong>'+(id==='etf'&&estimated(p.d)?'约 ':'')+number(p.v,precision)+'</strong> '+unit : '尚无记录';
      cross.style.display = time===null?'none':'';
      if (time!==null) cross.setAttribute('transform','translate('+x(time)+' 0)');
      dot.style.display = !p || p.t<since?'none':'';
      if (p && p.t>=since) { dot.setAttribute('cx',x(p.t)); dot.setAttribute('cy',y(p.v)); }
    };
  }
  let cursor = null;
  function inspect(t) {
    cursor=t;
    const turn=menus.find(p=>p.t===t);
    picker.value=turn?String(t):'';
    period.textContent=t===null?iso(since)+' 至 '+iso(until):turn?
      turn.d.slice(0,7)+(turn.high?' 顶':' 底')+' · 月均 '+number(turn.v,2)+' 美元 · '+turn.confirmed.slice(0,7)+' 确认':'对照日期 '+iso(t);
    charts.forEach(update=>update(t));
  }
  function reset() { selected=null; inspect(null); }
  function render() {
    if (!data || !box.clientWidth) return;
    width=box.clientWidth;
    since=months?subtractMonths(until,months):data.goldM[0].t;
    menus=turns.filter(p=>p.t>=since && p.t<=until);
    picker.replaceChildren(new Option(menus.length?'选择历史顶底':'区间内无确认拐点',''));
    for (const p of menus.slice().reverse()) picker.add(new Option(p.d.slice(0,7)+(p.high?' 顶':' 底')+' · '+number(p.v,2),p.t));
    picker.disabled=!menus.length;
    for (const b of buttons) b.setAttribute('aria-pressed',String(Number(b.dataset.months)===months));
    box.replaceChildren();
    charts=lines.map(graph);
    if (selected!==null && (selected<since || selected>until)) selected=null;
    inspect(selected);
  }
  buttons.forEach(b=>b.onclick=()=>{months=Number(b.dataset.months);selected=null;render();});
  picker.onchange=()=>{selected=Number(picker.value)||null;inspect(selected);};
  root.querySelector('#au-reset').onclick=reset;
  new ResizeObserver(()=>{if (width!==box.clientWidth) render();}).observe(box);
  async function refresh(manual) {
    if (!manual && Date.now()-checked<60000) return;
    try {
      const response=await fetch('/feeds/gold-archive.json',{cache:'no-cache'});
      if (!response.ok) throw Error(response.status);
      const body=await response.text();
      if (body!==signature) {
        const {series}=JSON.parse(body), next={};
        for (const key of ['gold','goldM','rate','rateM','usd','usdM','etf','cb','cbQ']) {
          next[key]=series[key].points.map(([d,v])=>({d,t:Date.parse(d),v}));
          if (!next[key].length || next[key].some(p=>!Number.isFinite(p.v)||!Number.isFinite(p.t))) throw Error(key);
        }
        data=next;
        const latest=data.gold.at(-1);
        root.querySelector('#au-latest').innerHTML='现货 <strong>'+number(latest.v,2)+'</strong> 美元/盎司 · '+iso(latest.t);
        until=Math.max(...Object.values(data).map(a=>a.at(-1).t));
        turns=pivots(data.goldM);
        render();
        signature=body;
      } else inspect(selected);
      checked=Date.now();
    } catch (e) {
      period.textContent=data?'更新失败，保留上一次数据':'黄金行情暂时不可用，请点击「立即更新」重试';
      throw e;
    }
  }
  window.goldMarket={refresh};
})();

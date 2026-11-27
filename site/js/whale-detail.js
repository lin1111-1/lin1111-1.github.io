(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const fmt = (n, digits=2) => Number.isFinite(n) ? n.toFixed(digits) : '—';
  const niceDate = d => d && d.length === 8 ? d.slice(0,4)+'-'+d.slice(4,6)+'-'+d.slice(6) : d || '—';
  let data, busy = false;
  function table() {
    const frag = document.createDocumentFragment();
    for (const r of data.items) {
      if ($('whGroup').value !== 'all' && $('whGroup').value !== r.group) continue;
      const tr = document.createElement('tr');
      for (const value of [r.code,r.name,fmt(r.size_yi,1),fmt(r.amount_yi),fmt(r.multiple),'',
                           fmt(r.active_net_yi),fmt(r.change_pct),fmt(r.shares_yi,1)]) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      const label = document.createElement('small'); label.textContent = r.index;
      tr.cells[1].append(label);
      const values=(r.amount_history || []).map(pair=>pair[1]);
      if(values.length>1){
        const high=Math.max(...values, .001);
        const points=values.map((v,i)=>(i*72/(values.length-1)).toFixed(2)+','+(24-v/high*20).toFixed(2)).join(' ');
        tr.cells[5].innerHTML='<svg width="76" height="26" viewBox="0 0 76 26" role="img" aria-label="近'+values.length+'日成交额"><polyline points="'+points+'" stroke="#366894" stroke-width="1.6" fill="none"/></svg>';
      } else tr.cells[5].textContent='—';
      const change=document.createElement('small');
      change.textContent=data.stale_share_markets.includes(r.code.startsWith('1')?'深':'沪')?'份额源未日更':fmt(r.subscription_amount_yi);
      tr.cells[8].append(change); frag.append(tr);
    }
    $('whRows').replaceChildren(frag);
  }
  function stats(core) {
    const total = k => core.every(r=>Number.isFinite(r[k])) ? core.reduce((s,r)=>s+r[k],0) : null;
    const avg = data.reference_avg20 ?? total('avg20_yi'), amount = total('amount_yi'), size = total('size_yi');
    const pct = size && core.every(r=>Number.isFinite(r.change_pct)) ?
      core.reduce((s,r)=>s+r.size_yi*r.change_pct,0)/size : null;
    const stats = [['总成交额（亿元）',fmt(amount)],['20 日均额（亿元）',fmt(avg,1)],
      ['成交额 / 均额',fmt(avg && amount != null ? amount/avg : null)+'×'],
      ['主动净买入（亿元）',fmt(total('active_net_yi'))],['规模加权涨跌幅',fmt(pct)+'%']];
    $('whStats').replaceChildren(...stats.map(([k,v])=>{
      const d=document.createElement('div'), b=document.createElement('b');
      d.textContent=k; b.textContent=v; d.append(b); return d;
    }));
  }
  function plot() {
    const codes = data.items.filter(r=>r.group==='core').map(r=>r.code);
    const history = data.shares_history;
    const selected = Object.keys(history).sort().slice(-Number($('whDays').value)-1);
    const observations = selected.map(day=>{
      const row=history[day];
      const members=codes.filter(c=>Number.isFinite(row[c]));
      return {day,members:members.join(','),sum:members.reduce((a,c)=>a+row[c],0)};
    });
    if(observations.length<2){$('whPlot').textContent='尚未取得两个交易日的交易所份额。';return;}
    const base=observations[0].sum;
    const rows=observations.slice(1).map((row,i)=>{
      const prev=observations[i], ok=row.members===prev.members && prev.sum>0;
      return {day:row.day,d:ok?row.sum-prev.sum:null,v:100*row.sum/base};
    });
    const max=Math.max(1,...rows.map(r=>Math.abs(r.d||0)));
    const lo=Math.min(99,...rows.map(r=>r.v)), hi=Math.max(101,...rows.map(r=>r.v));
    const x=i=>46+720*i/Math.max(rows.length-1,1);
    const y=v=>220-190*(v-lo)/(hi-lo);
    const bars=rows.map((r,i)=>{
      if(r.d===null) return '';
      const length=88*Math.abs(r.d)/max;
      return '<rect x="'+x(i)+'" y="'+(r.d>=0?125-length:125)+'" width="'+Math.min(6,700/rows.length)+'" height="'+Math.max(.6,length)+'" fill="'+(r.d>=0?'#c34e48':'#45805a')+'"><title>'+niceDate(r.day)+'　'+fmt(r.d)+' 亿份</title></rect>';
    }).join('');
    const points=rows.map((r,i)=>x(i)+','+y(r.v)).join(' ');
    $('whPlot').innerHTML='<svg viewBox="0 0 832 255" role="img" aria-label="ETF净申赎与加仓指数"><g font-family="system-ui" font-size="12" fill="#5b6a7a"><text x="3" y="17">指数</text><text x="784" y="17">亿份</text><text x="1" y="35">'+fmt(hi,1)+'</text><text x="1" y="219">'+fmt(lo,1)+'</text><text x="778" y="43">+'+fmt(max,1)+'</text><text x="778" y="129">0</text><text x="778" y="216">−'+fmt(max,1)+'</text><text x="46" y="248">'+niceDate(rows[0].day)+'</text><text x="766" text-anchor="end" y="248">'+niceDate(rows.at(-1).day)+'</text></g><line x1="46" x2="766" y1="125" y2="125" stroke="#b6c3d0"/>'+bars+'<polyline points="'+points+'" fill="none" stroke="#265987" stroke-width="2"/></svg>';
    $('whPlotInfo').textContent=niceDate(observations[0].day)+' 至 '+niceDate(rows.at(-1).day)+' · '+rows.filter(r=>r.d!==null).length+' 个可比交易日。指数 = 当日总份额 ÷ 区间首日总份额 × 100。池中基金新上市会改变可比范围，当日净申赎留空。';
  }
  async function load(force) {
    if(busy) return;
    busy=true; $('refresh').disabled=true;
    try {
      const res=await window.publicMarketFetch('/api/etf-whale'+(force?'?refresh=1':''),{cache:'no-store'});
      if(!res.ok) throw Error('HTTP '+res.status);
      data=await res.json();
      if(!data.ok) throw Error(data.message||'暂时无法取得数据');
      $('whStatus').textContent=(data.state==='offline'?'最近保存的行情　':'行情　')+data.generated_at+'　｜　交易所份额截至 '+niceDate(data.share_asof)+(data.baseline_day?'　｜　申赎金额对比快照 '+data.baseline_day:'');
      stats(data.items.filter(r=>r.group==='core')); table(); plot();
    } catch(e){$('whStatus').textContent='更新失败，'+e.message;}
    finally {busy=false;$('refresh').disabled=false;}
  }
  $('whDays').onchange=()=>data && plot(); $('whGroup').onchange=()=>data && table();
  $('refresh').onclick=()=>load(true); load(false);
  setInterval(()=>{if(!document.hidden) load(false);},20000);
})();

const $=s=>document.querySelector(s);
const fmt=n=>Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const change=(end,start)=>(end/start-1)*100;
const pct=n=>(n>0?'+':'')+n.toFixed(2)+'%';
const days=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
const market=window.usMarket;
const byDate=new Map(INDEX_ROWS.map((r,i)=>[r[0],i]));
const events=WINDOWS.map(([start,end,peak,low],i)=>{
  const peakRow=INDEX_ROWS[byDate.get(peak)],lowRow=INDEX_ROWS[byDate.get(low)];
  const hi=peakRow[2]??peakRow[1],lo=lowRow[3]??lowRow[1];
  const [name,type,cause,result,refs]=NOTES[i];
  return {i,start,end,peak,low,hi,lo,draw:change(lo,hi),name,type,cause,result,refs,
    era:peak.slice(0,4)===low.slice(0,4)?peak.slice(0,4):peak.slice(0,4)+' — '+low.slice(0,4)};
});
const iconPaths={layers:'<path d="m3 8 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 17l9 5 9-5"/>',timeline:'<path d="M7 3v18m4-16h9m-9 7h7m-7 7h9"/><circle cx="7" cy="5" r="2"/><circle cx="7" cy="12" r="2"/><circle cx="7" cy="19" r="2"/>',pointer:'<path d="m4 3 5 17 3-7 7-3L4 3Z"/>',reset:'<path d="M4 10a8 8 0 1 1 1 8M4 4v6h6"/>'};
document.querySelectorAll('[data-icon]').forEach(n=>n.innerHTML='<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">'+iconPaths[n.dataset.icon]+'</svg>');
let selected=market?.defaultEvent??7,range='all',view=3,page='',archiveFilter='全部',stockFilter='all',onlyDouble=false;
const chart=new TerrainChart(i=>selectEvent(i),market?.chart);view=chart.mode;
function source(k){const [label,url]=SOURCES[k];return '<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+label+' ↗</a>'}
function sparking(ev){
  const rows=INDEX_ROWS.slice(byDate.get(ev.peak),byDate.get(ev.low)+1);const min=Math.min(...rows.map(r=>r[1])),max=Math.max(...rows.map(r=>r[1]));
  const pts=Array.from({length:32},(_,k)=>{const n=rows[Math.round((rows.length-1)*k/31)][1];return (k*1.65).toFixed(1)+','+(20-17*(n-min)/(max-min||1)).toFixed(1)}).join(' ');
  return '<svg class="spark" viewBox="0 0 54 23" aria-hidden="true"><polyline points="'+pts+'" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".64"/></svg>';
}
function list(){const node=$('#timelineList');node.innerHTML=events.map(e=>'<button class="event-row '+(e.i===selected?'selected':'')+'" aria-pressed="'+(e.i===selected)+'" data-evt="'+e.i+'"><span><small>'+e.era+'</small><strong>'+e.name+'</strong></span>'+sparking(e)+'<span class="draw">'+pct(e.draw)+'</span></button>').join('');}
function revealRow(center=false){const el=$('#timelineList .selected'),listEl=$('#timelineList');if(!el||!listEl.clientHeight)return;const d=el.getBoundingClientRect().top-listEl.getBoundingClientRect().top;
  if(center||d<0||d+el.offsetHeight>listEl.clientHeight)listEl.scrollTop+=d-(center?el.offsetHeight:0);}
function stat(title,value,note,cls=''){return '<div class="stat"><span>'+title+'</span><strong class="'+cls+'">'+value+'</strong><small>'+note+'</small></div>'}
function brief(){const e=events[selected];const later=chart.confirmedRows.slice(byDate.get(e.low)+1).find(r=>(market?r[1]:(r[2]??r[1]))>=e.hi);
  const basis=market?'收盘':'盘中';
  $('#brief').innerHTML='<div class="brief-top"><div><div class="kicker">'+e.era+'　/　事件档案</div><div class="event-title"><h2>'+e.name+'</h2><span class="tag">'+e.type+'</span></div></div><button class="text-btn" data-inspect>定位到曲线 ↗</button></div><div class="stats">'+
  stat(basis+'顶部',fmt(e.hi),e.peak,'amber')+stat(basis+'底部',fmt(e.lo),e.low,'mint')+stat('峰谷跌幅',pct(e.draw),'按'+basis+'极值计算','amber')+stat('下行历时',days(e.peak,e.low)+' 天','自然日')+'</div><div class="analysis"><div><h3>危机如何发生</h3><p>'+e.cause+'</p></div><div><h3>结果与影响</h3><p>'+e.result+'</p></div></div><div class="explain explainer">回到前高用了多久？ '+(later?(market&&e.peak<'1957-03-04'?'本快照中，指数于 ':'指数于 ')+later[0]+' '+basis+'首次重新触及本轮顶部，距底部 '+days(e.low,later[0])+' 天。':'截至 '+chart.lastCloseDate+'，指数'+basis+'仍未重新触及本轮顶部。')+'</div><div class="sources"><span class="source-date">选取窗口 '+e.start+' 至 '+e.end+'</span>'+[...new Set([...e.refs,...(market&&e.peak<'1957-03-04'?['history']:[]),market?.indexSource??'sse'])].map(source).join('')+'</div>';
}
function caseTable(entries,withEvent=false){
  if(!entries.length)return '<p class="empty">没有符合当前条件的个股记录。</p>';
  return '<div class="table-wrap"><table><thead><tr><th>股票 / 代码</th>'+(withEvent?'<th>所属事件</th>':'')+'<th>峰至谷个股涨跌</th><th>指数底部日收盘</th><th>观察期末收盘</th><th>期后复权涨跌</th><th>核算</th></tr></thead><tbody>'+entries.map(({i,s})=>{
    const prior=change(s.adjStart,s.top),gain=change(s.adjEnd,s.adjStart);
    return '<tr><td><strong>'+NAMES[s.c]+'</strong><small>'+s.c+'</small></td>'+(withEvent?'<td><button class="text-btn" data-open="'+i+'">'+events[i].name+'</button></td>':'')+'<td class="smallnum">'+pct(prior)+'</td><td class="smallnum">¥'+fmt(s.start)+'</td><td class="smallnum">¥'+fmt(s.end)+'</td><td class="smallnum '+(gain>=0?'mint':'amber')+'">'+pct(gain)+'</td><td><button class="text-btn" data-stock="'+i+'-'+s.c+'">明细</button></td></tr>';
  }).join('')+'</tbody></table></div>';
}
function stockRows(i){return STOCKS[i].map(s=>({s,i})).sort((a,b)=>b.s.adjEnd/b.s.adjStart-a.s.adjEnd/a.s.adjStart);}
function related(){if(market){market.related(selected);return}const e=events[selected],entries=stockRows(selected),s=entries[0]?.s;
  $('#related').innerHTML='<div class="casehead"><div><div class="kicker">STOCK CASES</div><h2>低位之后，哪些股票反弹了？</h2></div><button class="text-btn" data-nav="cases">全部案例 ↗</button></div>'+
  (s?'<p class="bodytext">'+e.low+' → '+s.date+'，从指数底部日收盘起观察 '+s.months+' 个月。价格列为当日实际收盘价，涨跌按后复权价计算。</p>':'')+(selected===0?'<p class="empty">1992 年候选股票的早期复权记录存在异常，本次只展示可核验的指数峰谷。</p>':caseTable(entries))+
  (selected===7?'<p class="explain explainer">上汽集团当时简称上海汽车。其 2009 年年报记载，整车销量达 272.5 万辆，小排量乘用车购置税优惠和新品上市共同支撑销售。同期海通证券股价仍下跌，同一个指数低点对应了截然不同的投资结果。</p><div class="sources">'+source('saic')+'</div>':'');}
function updateChart(){
  chart.set(selected,range,view);
  if(market)$('#scaleLabel').textContent=range==='all'?'日收盘 · 对数轴':'日收盘 · 线性轴';
  document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('active',+b.dataset.view===chart.mode);b.setAttribute('aria-pressed',+b.dataset.view===chart.mode);if(!chart.renderer&&b.dataset.view==='3'){b.disabled=true;b.title='当前浏览器无法启用 WebGL';}});
  document.querySelectorAll('[data-range]').forEach(b=>{const on=b.dataset.range===range;b.classList.toggle('active',on);b.setAttribute('aria-pressed',on);});
  $('#gesture').textContent=chart.mode===3?'悬停读数 · 拖动旋转':'悬停读数 · 方向键逐日查看';
}
function selectEvent(i,center=false){selected=i;list();brief();related();updateChart();revealRow(center);}
function libraryHead(eng,title,desc){return '<div class="library-intro"><div class="eyebrow"><span class="hair"></span>'+eng+'</div><h1>'+title+'</h1><p class="library-lead">'+desc+'</p></div>'}
function archive(){const types=['全部',...new Set(events.map(e=>e.type))];$('#archive').innerHTML=libraryHead('EVENT ARCHIVE','历史事件档案','按冲击类型筛选，选择事件即可查看对应的指数地形、成因与后续表现。')+'<div class="filters">'+types.map(t=>'<button class="'+(t===archiveFilter?'active':'')+'" data-filter="'+t+'">'+t+'</button>').join('')+'</div><div class="libgrid">'+events.filter(e=>archiveFilter==='全部'||e.type===archiveFilter).map(e=>'<button class="libcard" data-open="'+e.i+'"><span class="source-date">'+e.era+'</span><span class="draw">'+pct(e.draw)+'</span><h3>'+e.name+'</h3><p>'+e.peak+' → '+e.low+'</p><span class="tag">'+e.type+'</span></button>').join('')+'</div>';}
function cases(){if(market){market.cases();return}const ids=stockFilter==='all'?events.map(e=>e.i):[+stockFilter];const entries=ids.flatMap(stockRows).filter(({s})=>!onlyDouble||(s.adjStart<s.top&&s.adjEnd>=2*s.adjStart));
  $('#cases').innerHTML=libraryHead('EQUITY CASEBOOK','个股反弹案例','比较同一轮行情下的赢家与落后者。可筛选指数下跌时同步走低、随后至少翻倍的股票。')+'<div class="filters"><select aria-label="按事件筛选个股" id="caseSelect"><option value="all">全部事件</option>'+events.map(e=>'<option value="'+e.i+'">'+e.era+' · '+e.name+'</option>').join('')+'</select><button data-double class="'+(onlyDouble?'active':'')+'" aria-pressed="'+onlyDouble+'">仅看先跌后翻倍</button><span class="minor">'+entries.length+' 条观察</span></div><div class="panel library">'+caseTable(entries,true)+'</div>';$('#caseSelect').value=stockFilter;$('#caseSelect').onchange=e=>{stockFilter=e.target.value;cases()};}
function navigate(p){if(!['overview','archive','cases'].includes(p))p='overview';page=p;
  for(const id of ['overview','archive','cases'])$('#'+id).hidden=id!==p;
  document.querySelectorAll('nav [data-nav]').forEach(el=>{el.classList.toggle('active',el.dataset.nav===p);if(el.dataset.nav===p)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current')});
  if(p==='archive')archive();else if(p==='cases')cases();else selectEvent(selected,true);
  window.scrollTo(0,0);}
function go(p){if(location.hash==='#'+p)navigate(p);else location.hash=p;}
function modal(title,body){$('#dialogTitle').textContent=title;$('#dialogBody').innerHTML=body;$('#modal').showModal();}
function methods(){if(market){market.methods();return}modal('数据与选取口径',
  '<h3>历史范围</h3><p>使用 '+INDEX_ROWS.length.toLocaleString()+' 个交易日的上证综合指数（000001.SH）日线，从 '+INDEX_ROWS[0][0]+' 到 2025-12-31，按完整自然年截取。指数包含沪市 A、B 股，在本站作为 A 股市场观察指标。曲线使用价格指数日收盘，不计分红。</p>'+
  '<h3>哪些事件收录在图谱里</h3><p>人工选取 16 段影响沪市的历史窗口，包含国际金融危机、外部冲击和本土市场调整。各地与沪市无明显对应窗口的危机、以及同一轮熊市中的所有次级下跌，未逐项收录。事件归因是历史解释，各因素的贡献无法从指数曲线中单独识别。</p>'+
  '<h3>怎么看峰谷与地形</h3><p>每段先取窗口内最高的盘中高点，再取至窗口末的最低盘中低点。峰谷跌幅 = 底部 ÷ 顶部 − 1。收盘曲线与盘中标记可有距离。三维纵深重复同一价格轮廓，拖动可改变视角。全历史视图按屏幕宽度保留每段的收盘极值，悬停可查看原始交易日。</p>'+
  '<h3>个股怎么计算</h3><p>人工选择当时已上市的公司，保留指定交易日有完整价格的样本。峰至谷和期后收益均按腾讯后复权收盘价之比减一计算，未扣费税。实际每股报价另列。观察期通常为 12 个月，周年遇休市取下一交易日；2025 年事件受快照截止日期限制，取 6 个月。公司名称使用便于识别的简称。</p>'+
  '<h3>怎样理解“低价”</h3><p>“先跌后翻倍”要求个股从指数顶部日至底部日的复权收盘价下跌，且观察期末至少为底部日的两倍。股价下跌不直接说明估值便宜。样本包含事后选出的赢家，无法用来估算抄底成功率；指数低点也只能在事后确认。</p>'+
  '<div class="sources">'+source('sina')+source('sse')+'</div>');}
function stockDetails(i,c){if(market){market.details(i,c);return}const s=STOCKS[i].find(x=>x.c===c),e=events[i];
  const url=(a,b,mode)=>'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh'+c+',day,'+a+','+b+',640,'+mode;
  const ix=change(INDEX_ROWS[byDate.get(s.date)][1],INDEX_ROWS[byDate.get(e.low)][1]);
  modal(NAMES[c]+' · '+c,'<p class="bodytext">'+e.name+'　|　底部日起 '+s.months+' 个月</p><table><thead><tr><th>交易日</th><th>原始收盘 / 元</th><th>后复权收盘</th></tr></thead><tbody><tr><td>'+e.peak+' 顶部日</td><td>—</td><td>'+s.top+'</td></tr><tr><td>'+e.low+' 底部日</td><td>'+fmt(s.start)+'</td><td>'+s.adjStart+'</td></tr><tr><td>'+s.date+' 期末</td><td>'+fmt(s.end)+'</td><td>'+s.adjEnd+'</td></tr></tbody></table><h3>从指数底部日算起</h3><p>个股复权涨跌 = '+s.adjEnd+' ÷ '+s.adjStart+' − 1 = '+pct(change(s.adjEnd,s.adjStart))+'。同期上证指数收盘涨跌为 '+pct(ix)+'（价格指数）。</p><div class="sources"><a href="'+url(e.low,s.date,'')+'" target="_blank" rel="noopener">腾讯 · 原始行情 ↗</a><a href="'+url(e.low,s.date,'hfq')+'" target="_blank" rel="noopener">腾讯 · 后复权行情 ↗</a><a href="'+url(e.peak,e.peak,'hfq')+'" target="_blank" rel="noopener">腾讯 · 顶部日行情 ↗</a></div>');}
document.addEventListener('click',ev=>{const b=ev.target.closest('button');if(!b)return;const d=b.dataset;
 if(d.nav){go(d.nav);return}if(d.evt!==undefined){if(range==='recent')range='focus';selectEvent(+d.evt);return}if(d.open!==undefined){selected=+d.open;range='focus';go('overview');return}
 if(d.view){view=+d.view;updateChart();return}if(d.range){range=d.range;updateChart();return}
 if(d.filter){archiveFilter=d.filter;archive();return}if(d.double!==undefined){onlyDouble=!onlyDouble;cases();return}
 if(d.stock){const [i,c]=d.stock.split('-');stockDetails(+i,c);return}
 if(d.inspect!==undefined){range='focus';updateChart();$('.graph-panel').scrollIntoView({block:'start'});return}
 if(b.id==='reset'){chart.yaw=.74;range='all';view=chart.renderer?3:2;updateChart();}if(b.id==='method')methods();if(b.id==='close')$('#modal').close();
});
$('#modal').addEventListener('click',e=>{if(e.target===$('#modal')){const r=$('#modal').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)$('#modal').close();}});
window.addEventListener('hashchange',()=>navigate(location.hash.slice(1)));navigate(location.hash.slice(1));

// Early company archives give year-end quotes. A 1935 four-for-one split
// is reflected when comparing prices across years on a common share basis.
const KO_YEAR_END = {
  1928:171.5,1929:133.75,1930:146,1931:107,1932:75,1933:96,1934:161.5,
  1935:88.75,1936:123.75,1937:114,1938:132.25,1939:117.5,1940:105.75,
  1941:78,1942:87.5,1943:113.5,1944:136,1945:179.5,1946:140,1947:182,
  1948:134.25,1949:166,1950:116,1956:98.5,1957:98,1958:130.5,
  1961:103.5,1962:85.25,1963:115.625
};
function annualCase(i){
  const e=events[i],bottomYear=Number(e.low.slice(0,4)),nextYear=bottomYear+1;
  const price=KO_YEAR_END[bottomYear],next=KO_YEAR_END[nextYear];
  const shares=bottomYear<1935&&nextYear>=1935?4:1;
  const extra=bottomYear===1932?' 再延长一年，1934 年末为 161.50 美元，较 1932 年末累计上涨 115.33%。':'';
  return '<div class="annual"><h3>可口可乐 KO · 年末档案</h3><p class="bodytext">可核对的同期公司资料记录了年末报价。'+bottomYear+' 年末每股 '+fmt(price)+' 美元，'+nextYear+' 年末为 '+fmt(next)+' 美元。'+(shares===4?'期间每 1 股拆成 4 股。':'')+'按相同持股数量基础计算，股价变动 <strong>'+pct(change(next*shares,price))+'</strong>，未计股息。'+extra+'</p><p class="minor">两个观测时点均为年末，与上图的指数峰谷日不同。</p><div class="sources">'+source('coke')+source('split')+'</div></div>';
}
const caseGain=s=>change(s.adjEnd,s.adjStart);
function caseGrid(entries,withEvent=false){
  if(!entries.length)return '<p class="empty">当前范围内没有符合条件的逐日案例。</p>';
  return '<div class="table-wrap"><table><thead><tr><th>公司 / 代码</th>'+(withEvent?'<th>事件窗口</th>':'')+'<th>峰至谷个股涨跌</th><th>指数底部日股价¹</th><th>期末股价¹</th><th>期后复权涨跌</th><th></th></tr></thead><tbody>'+
    entries.map(({i,s})=>'<tr><td><strong>'+NAMES[s.c]+'</strong><small>'+s.c+'</small></td>'+
      (withEvent?'<td><button class="text-btn" data-open="'+i+'">'+events[i].name+'</button></td>':'')+
      '<td class="smallnum">'+pct(change(s.adjStart,s.top))+'</td><td class="caseprice">$'+priceFmt(s.start)+'</td><td class="caseprice">$'+priceFmt(s.end)+'</td><td class="smallnum '+(caseGain(s)>=0?'mint':'amber')+'">'+pct(caseGain(s))+'</td><td><button class="text-btn" data-stock="'+i+'-'+s.c+'">核算</button></td></tr>').join('')+'</tbody></table></div><p class="minor">¹ 美元，行情商按拆股等股本变动调整后的收盘价。收益采用另计分红的复权收盘价。</p>';
}
const priceFmt=n=>n<1?n.toFixed(4):fmt(n);
const usdResearch = {
  23:['福特为何能从低位反弹？信贷冻结时，汽车贷款和购车需求同时受挤压。福特向 SEC 提交的材料显示，2008 年归属净亏损 148 亿美元，2009 年转为净利润 27 亿美元。盈利修复为股价重估提供了经营背景。','ford'],
  28:['英伟达同时经历了估值和收入预期的变化。加息使远期利润折现值下降；随后生成式 AI 推动数据中心业务增长。公司披露的 2024 财年第四季度数据中心收入同比增长 409%，这份财报在本表一年观察期结束后公布。','nvidia'],
  29:['幸存者对照：FDIC 记录显示，硅谷银行和签名银行被接管，股东损失了投资。持续有交易报价的银行样本只代表幸存者。','banks']
};
function usRelated(i){
  const group=stockRows(i),e=events[i],s=group[0]?.s,extra=usdResearch[i];
  const highlights=group.length<=4?group:[...group.slice(0,3),group.at(-1)];
  $('#related').innerHTML='<div class="casehead"><div><div class="kicker">EQUITY CASEBOOK</div><h2>同一个低点，不同公司的结局</h2></div><button class="text-btn" id="eventCases">本期案例 ↗</button></div>'+
    (s?'<p class="bodytext">'+e.low+' → '+s.date+' · 底部日起 '+s.months+' 个月。列出当期 '+group.length+' 家样本中复权涨幅居前的三家及表现最弱的一家。</p>'+caseGrid(highlights):annualCase(i))+
    (extra?'<div class="explainer"><p class="explain">'+extra[0]+'</p><div class="sources">'+source(extra[1])+'</div></div>':'');
  $('#eventCases').onclick=()=>{stockFilter=String(i);onlyDouble=false;casePage=0;go('cases')};
}
let casePage=0;
function usCases(){
  const ids=stockFilter==='all'?events.map(e=>e.i):[Number(stockFilter)];
  const early=ids.filter(i=>!STOCKS[i].length);
  let entries=ids.flatMap(stockRows);
  if(onlyDouble)entries=entries.filter(({s})=>s.adjStart<s.top&&s.adjEnd>=2*s.adjStart);
  const per=20,lastPage=Math.max(0,Math.ceil(entries.length/per)-1);
  casePage=Math.min(casePage,lastPage);
  const start=casePage*per;
  $('#cases').innerHTML=libraryHead('U.S. EQUITY CASEBOOK','从低位出发的美股','用同一组公司、同一个指数低点和固定的观察期，对照哪些股票先跌后翻倍，哪些仍在下跌。')+
    '<div class="filters case-controls"><select id="caseSelect" aria-label="按事件筛选"><option value="all">全部历史事件</option>'+events.map(e=>'<option value="'+e.i+'">'+e.era+' · '+e.name+'</option>').join('')+'</select><button id="doubleUS" aria-pressed="'+onlyDouble+'" class="'+(onlyDouble?'active':'')+'">仅看先跌后翻倍</button><span class="minor">'+entries.length+' 条逐日观察</span></div>'+
    (entries.length||!early.length||onlyDouble?'<div class="panel library">'+caseGrid(entries.slice(start,start+per),stockFilter==='all')+
    (entries.length>per?'<div class="case-foot"><button class="text-btn" id="prevCases" '+(casePage===0?'disabled':'')+'>← 上一页</button><span class="minor">'+(start+1)+'–'+Math.min(entries.length,start+per)+' / '+entries.length+'</span><button class="text-btn" id="nextCases" '+(casePage===lastPage?'disabled':'')+'>下一页 →</button></div>':'')+'</div>':'')+
    (early.length&&!onlyDouble?(stockFilter==='all'?'<div class="annual"><h3>早期公司档案</h3><p class="bodytext">1929 至 1962 年事件另附可口可乐年末报价。选择一个早期事件查看对应年份；逐日样本计数及翻倍筛选仅使用三个交易日都能对齐的观测。</p></div>':annualCase(early[0])):'');
  $('#caseSelect').value=stockFilter;$('#caseSelect').onchange=e=>{stockFilter=e.target.value;casePage=0;usCases()};
  $('#doubleUS').onclick=()=>{onlyDouble=!onlyDouble;casePage=0;usCases()};
  if($('#prevCases'))$('#prevCases').onclick=()=>{casePage--;usCases()};
  if($('#nextCases'))$('#nextCases').onclick=()=>{casePage++;usCases()};
}
function usDetail(i,c){
  const s=STOCKS[i].find(r=>r.c===c),e=events[i];
  const idx=date=>INDEX_ROWS[byDate.get(date)][1], start=Date.parse(e.peak)/1000,end=Date.parse(s.date)/1000+86400;
  const url='https://finance.yahoo.com/quote/'+c+'/history/?period1='+start+'&period2='+end;
  const row=(date,label,close,adj)=>'<tr><td>'+date+' · '+label+'</td><td>'+priceFmt(close)+'</td><td>'+adj.toFixed(6)+'</td><td>'+fmt(idx(date))+'</td></tr>';
  modal(NAMES[c]+' · '+c,'<p class="bodytext">'+e.name+'　|　底部日起 '+s.months+' 个月</p><div class="dialog-table"><table><thead><tr><th>日期</th><th>股价¹ / 美元</th><th>复权收盘</th><th>标普收盘</th></tr></thead><tbody>'+row(e.peak,'顶部',s.peakClose,s.top)+row(e.low,'底部',s.start,s.adjStart)+row(s.date,'期末',s.end,s.adjEnd)+'</tbody></table></div>'+
    '<p class="minor">¹ 股价按拆股等股本变动调整；复权收盘另外考虑分红。</p><h3>先跌了多少？随后涨了多少？</h3><p>峰至谷个股复权涨跌 = '+s.adjStart+' ÷ '+s.top+' − 1 = '+pct(change(s.adjStart,s.top))+'。<br>底部至期末 = '+s.adjEnd+' ÷ '+s.adjStart+' − 1 = <strong>'+pct(caseGain(s))+'</strong>。同期标普价格指数涨跌为 '+pct(change(idx(s.date),idx(e.low)))+'。</p><div class="sources"><a href="'+url+'" target="_blank" rel="noopener noreferrer">Yahoo Finance · '+c+' 历史报价 ↗</a>'+source('quotes')+'</div>');
}
function usMethods(){modal('美股数据与计算口径',
  '<h3>指数与时间</h3><p>1928-01-03 至 2025-12-31，共 '+INDEX_ROWS.length.toLocaleString()+' 条收盘观测，按完整自然年截取，与 A 股版截止日一致。标普 500 于 1957-03-04 正式发布；此前使用标普前身综合指数历史序列。纵轴是美元价格指数点位，不含股息。全历史使用对数轴（相同百分比变化具有相同高度差），事件区间使用局部线性轴。</p>'+
  '<h3>如何界定“每一次”</h3><p>包含 Yardeni 历史表中 1928–2023 年的全部 22 段收盘跌幅至少 20% 的熊市、1 段跨越两轮下跌的大萧条总览，以及 8 段单列的美国或跨境冲击，共 31 个窗口。总览与子段重叠，事件数不能解释为独立金融危机数。20% 是行情筛选标准，金融机构挤兑等事件即使指数跌幅较小也单列。</p>'+
  '<h3>点位与复原日</h3><p>峰谷均用收盘价。美股日线来自 Yahoo Finance，早期序列缺少部分周六交易；5 个可由 Yardeni 表核实的周六极值已补入。恢复日期按本快照中底部后首次收盘达到或超过前高的日期计算。图形为日收盘按屏幕宽度保留局部极值后绘制的三维截面。</p>'+
  '<h3>可比较的个股观察</h3><p>预选 '+Object.keys(NAMES).length+' 家公司或历史报价链，涵盖科技、工业、银行、消费与能源等。每期保留在指数顶部日、底部日、观察期末有完整报价的全部样本，共 '+STOCKS.flat().length+' 条。使用数据商按拆股等股本调整的收盘价显示美元价格，使用含分红调整的收盘价之比计算收益。并购、分拆及更名沿用行情商历史链。期末取底部后满 12 个月的首个交易日；2025 年取 6 个月。不计交易成本、税费。</p>'+
  '<h3>早期报价与选择偏差</h3><p>早期事件附可口可乐公司旧版投资者资料中的年末原始报价，按拆股调整持股数量，仅比较股价变化。它们不进入逐日翻倍筛选。样本以今日可识别的公司为主，退市、破产企业覆盖不足；翻倍个数不能推算买入低价股的成功率。低位指相对过去的股价，估值还须结合盈利、现金流与债务。</p>'+
  '<div class="sources">'+['sp','history','quotes','coke','split'].map(source).join('')+'</div>');
}
window.usMarket={defaultEvent:23,indexSource:'quotes',chart:{longHistory:true,palette:[0x889db3,0x285b87,0x376c91,0x88c9ee,0x74b8e0,0xc4e9ff,0xc4f2ff],flatFill:'#22445e',flatLine:'#a8e5fb'},related:usRelated,cases:usCases,methods:usMethods,details:usDetail};

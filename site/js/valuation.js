let MARKET = {}, W = {pe:0.5,emo:0.3,cap:0.2}; const API_BASE = '';
function pctColor(p){
  if(p == null) return '#888';
  if(p < 0.3) return '#1f9d72';      // 低估(机会) 绿
  if(p < 0.7) return '#d9a300';      // 中性 黄
  return '#d2453b';                  // 高估 红
}
// 通用折线图(内联SVG,无外部依赖)。values 允许含 null
function lineChartSVG(dates, values, opts){
  opts = opts || {};
  const W = 320, H = 110, padL = 6, padR = 6, padT = 10, padB = 16;
  const nums = values.filter(v => v != null && !isNaN(v));
  if(nums.length < 2){
    return '<svg viewBox="0 0 '+W+' '+H+'" class="pe-chart"><text x="'+(W/2)+'" y="'+(H/2)+'" fill="#999" font-size="11" text-anchor="middle">数据不足</text></svg>';
  }
  const min = Math.min.apply(null, nums), max = Math.max.apply(null, nums);
  const span = (max - min) || 1;
  const n = values.length;
  const x = i => padL + (W - padL - padR) * (i / (n - 1));
  const y = v => padT + (H - padT - padB) * (1 - (v - min) / span);
  let pts = [], lastX = 0, lastY = 0, lastV = null;
  for(let i=0;i<n;i++){
    const v = values[i];
    if(v == null || isNaN(v)) continue;
    const px = x(i), py = y(v);
    pts.push(px.toFixed(1)+','+py.toFixed(1));
    lastX = px; lastY = py; lastV = v;
  }
  const color = opts.color || '#3a7bd5';
  const gid = 'g'+Math.random().toString(36).slice(2,8);
  let svg = '<svg viewBox="0 0 '+W+' '+H+'" class="pe-chart" preserveAspectRatio="none">';
  svg += '<defs><linearGradient id="'+gid+'" x1="0" y1="0" x2="0" y2="1">'+
         '<stop offset="0%" stop-color="'+color+'" stop-opacity="0.25"/>'+
         '<stop offset="100%" stop-color="'+color+'" stop-opacity="0"/></linearGradient></defs>';
  // 基线(最低值)
  svg += '<line x1="'+padL+'" y1="'+y(min).toFixed(1)+'" x2="'+(W-padR)+'" y2="'+y(min).toFixed(1)+'" stroke="#eee" stroke-dasharray="3 3"/>';
  svg += '<polygon points="'+padL+','+y(min).toFixed(1)+' '+pts.join(' ')+' '+(W-padR)+','+y(min).toFixed(1)+'" fill="url(#'+gid+')"/>';
  svg += '<polyline points="'+pts.join(' ')+'" fill="none" stroke="'+color+'" stroke-width="1.6"/>';
  svg += '<circle cx="'+lastX.toFixed(1)+'" cy="'+lastY.toFixed(1)+'" r="2.6" fill="'+color+'"/>';
  if(lastV != null) svg += '<text x="'+Math.min(lastX+4, W-30)+'" y="'+(lastY-4).toFixed(1)+'" fill="'+color+'" font-size="10">'+lastV.toFixed(1)+'</text>';
  // 最高/最低标注
  svg += '<text x="'+padL+'" y="'+(padT+8)+'" fill="#aaa" font-size="9">高'+max.toFixed(1)+'</text>';
  svg += '<text x="'+padL+'" y="'+(H-padB+12)+'" fill="#aaa" font-size="9">低'+min.toFixed(1)+'</text>';
  svg += '</svg>';
  return svg;
}

function renderPeCard(rec){
  const p = rec.percentile == null ? null : rec.percentile;
  const pTxt = p == null ? '—' : (p*100).toFixed(1) + '%';
  const color = pctColor(p);
  const chart = lineChartSVG(rec.dates, rec.ttm_pe, {color: color});
  return '<div class="pe-card">'+
    '<div class="pe-head"><b>'+rec.name+'</b><span class="pe-note">'+rec.note+'</span></div>'+
    '<div class="pe-mid"><span class="pe-num">PE '+(rec.pe_now==null?'—':rec.pe_now.toFixed(2))+'</span>'+
      '<span class="pe-badge" style="background:'+color+';color:#fff">分位 '+pTxt+'</span></div>'+
    chart+
  '</div>';
}
function renderDivCard(rec){
  if(!rec.dividend || rec.dividend.filter(v=>v!=null).length < 2){
    return '<div class="pe-card"><div class="pe-head"><b>'+rec.name+'</b></div>'+
      '<div class="pe-mid"><span class="pe-note">暂无股息率数据</span></div></div>';
  }
  const color = '#c8821e';
  const chart = lineChartSVG(rec.dividend_dates, rec.dividend, {color: color});
  const last = (rec.dividend.filter(v=>v!=null)).slice(-1)[0];
  return '<div class="pe-card">'+
    '<div class="pe-head"><b>'+rec.name+'</b><span class="pe-note">股息率(近1月)</span></div>'+
    '<div class="pe-mid"><span class="pe-num">'+ (last==null?'—':last.toFixed(2)+'%') +'</span></div>'+
    chart+
  '</div>';
}

async function loadIndexPE(){
  try{
    const r = await window.publicMarketFetch(API_BASE + '/api/index-pe', {cache:'no-store'});
    if(!r.ok) return;
    const d = await r.json();
    const upEl = document.getElementById('indexPeUpdated');
    if(upEl) upEl.textContent = (d.updated ? d.updated.slice(0,10) : '暂无（后台采集中，请稍后刷新）');
    const peGrid = document.getElementById('peGrid');
    const divGrid = document.getElementById('divGrid');
    if(!d.indices || !d.indices.length){
      if(peGrid) peGrid.innerHTML = '<span class="loading">暂无指数 PE 数据（正在后台采集，稍后刷新）</span>';
      return;
    }
    if(peGrid) peGrid.innerHTML = d.indices.map(renderPeCard).join('');
    // 港股指数（蛋卷源）无免费股息率时序，不再渲染「暂无数据」空卡片
    if(divGrid) divGrid.innerHTML = d.indices
      .filter(i => (i.dividend || []).filter(v => v != null).length >= 2)
      .map(renderDivCard).join('');
  }catch(e){ console.error('loadIndexPE', e); }
}
// ---------- 底部看板（大霄温度计）动态数据 ----------
let _lastDashDate = null;
async function loadDash(){
  try{
    const r = await window.publicMarketFetch(API_BASE + '/api/dash', {cache:'no-store'});
    if(!r.ok) return;
    const d = await r.json();
    if(d && d.ok && d.data) applyDash(d);
  }catch(e){ /* 不影响主流程 */ }
}
function applyDash(d){
  const p = d.data || {};
  MARKET = Object.assign({}, MARKET, p);   // 与页面其它潜在引用保持一致
  const set = (id, v) => {
    const el = document.getElementById(id);
    if(el && v !== undefined && v !== null) el.value = v;
  };
  set('m_pe', p.hs300PE); set('m_pc', p.peCentile); set('m_gdp', p.gdpRatio);
  set('m_cap', p.industryCap); set('m_hj', p.huijin); set('m_sb', p.social);
  set('m_na', p.newAccount); set('m_mg', p.margin); set('m_fi', p.fundIssue); set('m_to', p.turnover);
  calcDash();
  // 标注更新日期（仅日期，不含时分秒）
  const el = document.getElementById('dashUpdated');
  if(el){
    const dt = d.updated_date || (d.updated_at ? d.updated_at.slice(0,10) : '');
    el.textContent = dt ? ('数据更新日期：' + dt) : '数据更新日期：—';
  }
  _lastDashDate = d.updated_date || (d.updated_at || '').slice(0,10) || _lastDashDate;
}

const emoMap={"极度恐惧":10,"偏冷":30,"中性":50,"偏热":70,"极度贪婪":90};
const emoMap2={"萎缩":20,"平稳":50,"飙升":80};
const emoMap3={"难卖":20,"平稳":50,"秒光":80};
const emoMap4={"地量":20,"平稳":50,"天量":80};
const capMap={"增持":10,"持平":50,"减持":90,"入场":10,"不动":50,"退出":90};
function peScore(p){p=+p;if(!p)return 1;if(p<=20)return 5;if(p<=40)return 4;if(p<=60)return 3;if(p<=80)return 2;return 1;}
function tempAt(peC,emo,cap){return Math.round((W.pe*peC+W.emo*emo+W.cap*cap)*10)/10;}
function zoneOf(t){
  if(t<=25)return["钻石底区","买入·重仓播种","b-buy"];
  if(t<=45)return["婴儿底区","买入·分批接筹","b-buy"];
  if(t<=65)return["合理区","观望·持有不追","b-watch"];
  return["地球顶区","卖出·摘熟苹果止盈","b-sell"];
}

const $=s=>document.querySelector(s);
const mkOpt=(arr,sel)=>arr.map(o=>`<option${o===sel?' selected':''}>${o}</option>`).join('');


function fmtEntryNum(v){
  if(v===null || v===undefined || v==="") return "";
  const n = Number(v);
  if(!isFinite(n)) return String(v);
  return (Math.round(n * 100 + 1e-8) / 100).toFixed(2);
}
// 估值占GDP%（大霄框架参考锚，单位%）：各宽基总市值/GDP 的近似参考值
// 注：北证50 / 恒生指数 / 恒生科技 属不同市场规模与统计口径，无可靠同口径锚值，
// 这里留空由用户自行填写，避免用 A 股 GDP 口径误导港股与北交所读数。
const GDP_RATIO = {
  "上证综指": 55, "上证50（蓝筹50）": 48, "沪深300": 50,
  "中证500": 25, "中证1000": 18, "全A（中证全指）": 75,
  "创业板指": 70, "上证指数": 55
};
// 由指数自身估值分位派生「大霄对该指数的定性判断」：分位低→增持/入场/偏冷(抄底)，分位高→减持/不动/偏热(摘苹果)
function entrySignalsFromPct(c){
  if(c==null || isNaN(c)) return ["持平","不动","不动","中性"];
  const cap = c<=45 ? "增持" : (c<=65 ? "持平" : "减持");
  const hj  = c<=45 ? "入场" : "不动";
  const sb  = c<=45 ? "入场" : "不动";
  const emo = c<=25 ? "极度恐惧" : (c<=45 ? "偏冷" : (c<=65 ? "中性" : "偏热"));
  return [cap, hj, sb, emo];
}
// 离线兜底样例（实时接口不可用时整组备用）：定性信号按各自分位派生
// 创业板指兜底值取自蛋卷估值 SZ399006 快照（2026-11-25 PE≈24.71，2016年以来分位≈2.3%），
// 仅接口完全不可用时使用；正常情况下由 /api/index-pe 实时数据覆盖。
const entryOffline=[];
// 强制保留项：仅当实时接口缺失创业板指时补位（与实时数据按名称去重，避免重复行）。
// 后端 index_pe.py 已接入蛋卷 SZ399006，正常会有实时行，此兜底不会生效。
const entryForceInclude=[];
let ENTRY_ROWS = entryOffline.slice();
let ENTRY_PCT_TYPE = {};  // 各指数分位口径: "上市以来" / "近1月" / "2016年以来" / "2020年以来"
async function loadEntrySeed(){
  // 用实时指数 PE 分位预填主要宽基，使页面首屏即有内容
  try{
    const r = await window.publicMarketFetch(API_BASE + '/api/index-pe', {cache:'no-store'});
    if(r.ok){
      const d = await r.json();
      const rows = [];
      (d.indices||[]).forEach(i=>{
        const pe = i.pe_now;
        let c = i.percentile;
        if(c!=null && c<=1) c = c*100;   // 后端 percentile 为 0~1，统一转百分比口径
        if(pe==null || c==null) return;
        ENTRY_PCT_TYPE[i.name] = i.pct_type || i.note || "";
        const gdp = (i.name in GDP_RATIO) ? GDP_RATIO[i.name] : "";
        // 资本/红金/社保/情绪 = 该指数自身估值分位派生的定性判断（分位低→增持/入场，分位高→减持/不动）
        const [cap,hj,sb,emo] = entrySignalsFromPct(c);
        rows.push([i.name, "大盘", pe, c, gdp, cap, hj, sb, emo]);
      });
      if(rows.length){
        // 实时指数排前（已带 GDP 比值）；强制保留项(创业板指，无免费实时源)按名称去重后补在末尾，避免重复行
        const realNames = new Set(rows.map(rw=>String(rw[0]).trim()));
        const extra = entryForceInclude.filter(s=>!realNames.has(String(s[0]).trim()));
        ENTRY_ROWS = rows.concat(extra);
      }else{
        ENTRY_ROWS = entryOffline.slice();
      }
    }
  }catch(e){ /* 失败则用离线兜底 */ }
  buildEntry();
}
function makeEntryRow(i, s){
  const tr=document.createElement('tr');
  tr.innerHTML=`<td><input value="${s[0]||''}"></td>
    <td><select>${mkOpt(["个股","大盘"],s[1])}</select></td>
    <td><input value="${fmtEntryNum(s[2])}" style="text-align:center"></td>
    <td><input value="${fmtEntryNum(s[3])}" style="text-align:center" title="${ENTRY_PCT_TYPE[s[0]] ? 'PE分位口径：'+ENTRY_PCT_TYPE[s[0]] : ''}"></td>
    <td><input value="${s[4]||''}" style="text-align:center"></td>
    <td><select>${mkOpt(["增持","持平","减持"],s[5])}</select></td>
    <td><select>${mkOpt(["入场","不动","退出"],s[6])}</select></td>
    <td><select>${mkOpt(["入场","不动","退出"],s[7])}</select></td>
    <td><select>${mkOpt(["极度恐惧","偏冷","中性","偏热","极度贪婪"],s[8])}</select></td>
    <td class="calc" id="en_t_${i}"></td>
    <td class="calc" id="en_z_${i}"></td>
    <td class="calc" id="en_a_${i}"></td>
    <td class="calc" id="en_o_${i}" style="text-align:left"></td>`;
  tr.querySelectorAll('input,select').forEach(e=>e.addEventListener('input',()=>calcEntry(i)));
  // 手动改写当前PE / PE分位% 后，失焦时补齐两位小数并重算温度（输入过程中不打断编辑）
  [2,3].forEach(k=>{
    const el = tr.children[k] && tr.children[k].querySelector('input');
    if(el) el.addEventListener('change',()=>{
      const f = fmtEntryNum(el.value);
      if(f !== el.value) el.value = f;
      calcEntry(i);
    });
  });
  return tr;
}
function buildEntry(){
  const tb=document.getElementById('entryTbl');
  while (tb.rows.length > 1) tb.deleteRow(1);
  // 仅渲染接口/兜底数据中的行，不再提供手动新增空白行
  ENTRY_ROWS.forEach((s,i)=>{
    tb.appendChild(makeEntryRow(i,s));
    calcEntry(i);
  });
  updateEntrySummary();
}
function calcEntry(i){
  const tr=$("#entryTbl").rows[i+1];
  const g=v=>tr.children[v].querySelector('input,select').value;
  const peC=parseFloat(g(3))||0, emo=emoMap[g(8)]||50;
  const cap=(capMap[g(5)]+capMap[g(6)]+capMap[g(7)])/3;
  const t=tempAt(peC,emo,cap);
  const [z,a]=zoneOf(t);
  const cls=z==="地球顶区"?"b-sell":(z==="合理区"?"b-watch":"b-buy");
  $("#en_t_"+i).textContent=t;
  $("#en_z_"+i).innerHTML=`<span class="badge ${cls}">${z}</span>`;
  $("#en_a_"+i).textContent=a;
  $("#en_o_"+i).textContent=t<=25?"便宜了就分批买好货":(t<=45?"恐慌中收集筹码":(t<=65?"持有优质资产等兑现":"高估了，成熟果实该摘了"));
  updateEntrySummary();
}
function updateEntrySummary(){
  const tb=$("#entryTbl");
  if(!tb) return;
  const order=["钻石底区","婴儿底区","合理区","地球顶区"];
  const cnt={}; let filled=0, buy=[], sell=[], named=0;
  let mint=100, maxt=0;
  for(let i=1;i<tb.rows.length;i++){
    const tr=tb.rows[i];
    const nameEl=tr.children[0] && tr.children[0].querySelector('input');
    if(!nameEl || !nameEl.value.trim()) continue;
    named++;
    const zEl=tr.querySelector('[id^="en_z_"]');
    const tEl=tr.querySelector('[id^="en_t_"]');
    const z=zEl?zEl.textContent.trim():'';
    const t=tEl?parseFloat(tEl.textContent):NaN;
    if(z) cnt[z]=(cnt[z]||0)+1;
    if(!isNaN(t)){ filled++; if(t<mint)mint=t; if(t>maxt)maxt=t;
      if(z==="钻石底区"||z==="婴儿底区") buy.push(nameEl.value.trim());
      if(z==="地球顶区") sell.push(nameEl.value.trim());
    }
  }
  if(named===0){ $("#entrySummary").innerHTML='<span class="muted">在上方表格填写标的后，这里会汇总各区数量与操作口令。</span>'; return; }
  const bad=order.filter(z=>cnt[z]).map(z=>{
    const cls=z==="地球顶区"?"b-sell":(z==="合理区"?"b-watch":"b-buy");
    return `<span class="badge ${cls}">${z} ${cnt[z]}</span>`;
  }).join(' ');
  let concl;
  if(buy.length && !sell.length) concl=`当前 ${named} 个标的中，${buy.length} 个处于钻石底/婴儿底区，宜贪婪播种、分批接筹，未见明显地球顶。`;
  else if(sell.length && !buy.length) concl=`当前 ${named} 个标的中，${sell.length} 个进入地球顶区，宜止盈摘苹果、保护果实，暂不追高。`;
  else if(buy.length && sell.length) concl=`多空并存：${buy.length} 个可入场（${buy.slice(0,4).join('、')}…），${sell.length} 个该摘苹果（${sell.slice(0,4).join('、')}…），按温度高低区别对待。`;
  else concl=`当前 ${named} 个标的多在合理区，捂股不下轿、持有优质资产等兑现即可。`;
  const span = filled>1 ? `温度区间 ${mint.toFixed(0)}~${maxt.toFixed(0)}。` : '';
  $("#entrySummary").innerHTML =
     `<div class="es-badges">${bad}</div>`+
     `<div class="es-concl">${concl}${span}</div>`;
}

// ---------- 3 底部看板 ----------
function calcDash(){
  const pc=parseFloat($("#m_pc").value)||0;
  const emo=(emoMap[$("#m_na").value]+emoMap2[$("#m_mg").value]+emoMap3[$("#m_fi").value]+emoMap4[$("#m_to").value])/4;
  const cap=(capMap[$("#m_cap").value]+capMap[$("#m_hj").value]+capMap[$("#m_sb").value])/3;
  const t=tempAt(pc,emo,cap);
  const [z,a]=zoneOf(t);
  const cls=z==="地球顶区"?"b-sell":(z==="合理区"?"b-watch":"b-buy");
  $("#dash_vt").textContent=pc;
  $("#dash_ct").textContent=Math.round(cap);
  $("#dash_et").textContent=Math.round(emo);
  $("#dash_temp").textContent=t;
  $("#dash_needle").style.left=Math.max(0,Math.min(100,t))+"%";
  $("#dash_zone").innerHTML=`<span class="badge ${cls}">${z}</span>`;
  $("#dash_act").textContent=a;
  let concl;
  if(t<=25)concl="整体PE极低、资金与情绪双冰点，历史级钻石底区，用余钱重仓优质蓝筹。";
  else if(t<=45)concl="估值偏低、恐慌弥漫，婴儿底区，分批接好货、越跌越买。";
  else if(t<=65)concl="估值合理，捂股不下轿，持有优质资产等兑现。";
  else concl="估值偏高、情绪火热，地球顶区，摘熟苹果、保护胜利果实，绝不追高。";
  $("#dash_concl").textContent=concl;
}
["m_pc","m_na","m_mg","m_fi","m_to","m_cap","m_hj","m_sb"].forEach(id=>$("#"+id).addEventListener('input',calcDash));
["m_pe","m_gdp"].forEach(id=>$("#"+id).addEventListener('input',calcDash));


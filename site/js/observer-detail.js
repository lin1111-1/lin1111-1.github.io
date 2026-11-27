(() => {
  const get = id => document.getElementById(id);
  const percent = value => (value > 0 ? '+' : '') + value.toFixed(2) + '%';
  function bars(id, rows, field, monetary) {
    const host = get(id);
    if (!rows.length) { host.textContent = '暂无已发布的数据'; return; }
    const width = 800, height = 170, top = 16, base = 128;
    const values = rows.map(row => row[field]);
    const min = Math.min(0, ...values), max = Math.max(0, ...values);
    const y = v => base - (v - min) * (base - top) / (max - min || 1);
    const step = (width - 32) / rows.length;
    const graph = document.createElementNS('http://www.w3.org/2000/svg','svg');
    graph.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const label = document.createElement('output');
    const describe = (row) => row.date + '　' + (monetary ? row[field].toLocaleString('zh-CN') + ' 亿元' : percent(row[field]));
    label.textContent = describe(rows[rows.length - 1]);
    function add(name, attributes) {
      const node = document.createElementNS(graph.namespaceURI, name);
      for (const [k,v] of Object.entries(attributes)) node.setAttribute(k,v);
      graph.append(node); return node;
    }
    add('line',{x1:10,x2:width-10,y1:y(0),y2:y(0),stroke:'#bbc8d6'});
    rows.forEach((row,i) => {
      const x = 16 + step * (i+.5), value = row[field], barWidth = step * .64;
      const b = add('rect',{x:x-barWidth/2,y:Math.min(y(0),y(value)),width:barWidth,
        height:Math.max(.8,Math.abs(y(value)-y(0))),rx:2,tabindex:0,
        fill:monetary ? '#436989' : value >= 0 ? '#b74e47' : '#36816c','aria-label':describe(row)});
      for (const ev of ['pointerenter','click','focus']) b.addEventListener(ev,()=>{label.textContent=describe(row);});
      if (i===0 || i===rows.length-1 || (i % Math.ceil(rows.length/5)===0 && i<rows.length-2)) {
        add('text',{x,y:154,'text-anchor':'middle'}).textContent = row.date.slice(5);
      }
    });
    host.replaceChildren(graph,label);
  }
  window.addEventListener('observer-data', ({detail:d}) => {
    get('moPercentile').textContent = d.centile10y.toFixed(1) + '%';
    get('moGauge').value = d.centile10y;
    get('moPercentileNote').textContent = d.centile_zone + '中，收盘点位小于或等于当前点位的比例。';
    get('moChanges').replaceChildren(...d.changes.map(c => {
      const cell = document.createElement('span'), title = document.createElement('small'), val = document.createElement('b');
      title.textContent = c.label; val.textContent = percent(c.pct); val.className = c.pct >= 0 ? 'up':'down';
      cell.append(title,val); return cell;
    }));
    bars('moWeekly', d.weekly, 'pct', false);
    bars('moTurnover', d.turnover, 'total_yi', true);
    get('moTurnoverNote').textContent = (d.turnover_state==='offline'?'离线快照 · ':'') + '上交所与深交所两市成交额合计，单位为亿元。';
  });
  let busy = false;
  async function update(manual) {
    if (busy || (!manual && document.hidden)) return;
    busy = true; get('moRefresh').disabled = true;
    window.marketManualRefresh = manual;
    try { await window.loadMarketObserver(true); }
    finally { busy = false; window.marketManualRefresh = false; get('moRefresh').disabled = false; }
  }
  get('moRefresh').onclick = () => update(true);
  document.addEventListener('visibilitychange', () => update(false));
  update(false); setInterval(() => update(false), 60000);
})();

(() => {
  'use strict';
  const id = name => document.getElementById(name);
  const modes = [
    [1,'立即切换'], [20,'20 个交易日'], [60,'60 个交易日'],
    [120,'120 个交易日'], [250,'250 个交易日'], ['soft','连续权重']
  ];
  const lowGrid = [.16,.18,.20,.22,.24,.26];
  const highGrid = [.28,.30,.32,.34,.36,.38,.40];
  const pct = n => (100*n).toFixed(2)+'%';
  const regime = (ratio, low, high) => ratio<=low ? 1 : ratio>=high ? 0 : null;
  const allocation = target => target===1 ? '创业板指' : target===0 ? '红利低波' : '维持上一次目标';

  function simulate(sessions, low, high, execution) {
    let tech=.5, dividend=.5, target=null, queued=null, queuedDay=null;
    let peak=1, drawdown=0, previous=[1,1,1], yearStart=[1,1,1];
    const first=sessions[0], trades=[], annual=[];
    for (const [i,[day,a,b]] of sessions.entries()) {
      const ratio=a/b;
      if (i) {
        const [,prevA,prevB]=sessions[i-1];
        tech *= a/prevA;
        dividend *= b/prevB;
        const equity=tech+dividend;
        if (queued!==null) {
          if (execution!=='soft' && target!==queued) {
            trades.push({signal:queuedDay[0],day,ratio:queuedDay[1],from:target,to:queued});
          }
          target=queued;
        }
        if (target!==null) {
          const weight=tech/equity;
          const step=execution==='soft' ? 1 : 1/execution;
          const shift=Math.max(-step,Math.min(step,target-weight));
          tech=equity*(weight+shift);
          dividend=equity-tech;
        }
        peak=Math.max(peak,equity);
        drawdown=Math.min(drawdown,equity/peak-1);
        previous=[equity,a/first[1],b/first[2]];
        if (sessions[i+1]?.[0].slice(0,4)!==day.slice(0,4)) {
          annual.push([day,previous.map((v,j)=>v/yearStart[j]-1)]);
          yearStart=previous;
        }
      }
      queued=execution==='soft' ? Math.max(0,Math.min(1,(high-ratio)/(high-low))) : regime(ratio,low,high);
      queuedDay=[day,ratio];
    }
    const years=(Date.parse(sessions.at(-1)[0])-Date.parse(first[0]))/(365.2425*86400000);
    const cagr=previous.map(v=>v**(1/years)-1);
    return {annual,cagr,drawdown,trades,weight:tech/(tech+dividend),target,
      score:drawdown<0 ? cagr[0]/-drawdown : null};
  }

  function table(host, headings, rows, classes='') {
    const table=document.createElement('table');
    table.className=classes;
    const head=table.createTHead().insertRow();
    for (const name of headings) {
      const th=document.createElement('th');
      th.scope='col';
      th.textContent=name;
      head.append(th);
    }
    const body=table.createTBody();
    for (const row of rows) {
      const tr=body.insertRow();
      for (const value of row) {
        const cell=tr.insertCell();
        if (typeof value==='string') cell.textContent=value;
        else cell.append(value);
      }
    }
    host.replaceChildren(table);
  }

  let displayed;
  function render(levels, drawAnnual) {
    const status=id('rotationReportStatus');
    if (!levels?.length) {
      status.textContent='暂未取得两条指数的共同收盘数据。';
      return;
    }
    if (levels===displayed) return;
    displayed=levels;
    const firstIndex=levels.findIndex(r=>r[0]>='2014-01-01');
    if (firstIndex<1 || levels.length<=firstIndex+1) {
      status.textContent='缺少回测起点所需的共同收盘数据。';
      return;
    }
    const sessions=levels.slice(firstIndex-1);
    const lowInput=id('rotationLow'),highInput=id('rotationHigh'),bufferInput=id('rotationBuffer'),modeInput=id('rotationDays');
    const [lastDay,lastTech,lastDividend]=levels.at(-1);
    const coverage=sessions[1][0]+' 至 '+lastDay+' · '+(sessions.length-1)+' 个共同交易日 · 收盘后更新';
    let cachedBuffer, grid;
    function update() {
      const low=lowInput.valueAsNumber, high=highInput.valueAsNumber, buffer=bufferInput.valueAsNumber/100;
      const inputs=[lowInput,highInput,bufferInput];
      if (!inputs.every(e=>e.checkValidity() && Number.isFinite(e.valueAsNumber)) || low>=high) {
        status.textContent='请填有效参数。低阈值须小于高阈值。';
        return;
      }
      status.textContent=coverage;
      const selected=modeInput.value==='soft' ? 'soft' : Number(modeInput.value);
      const lowEdge=low*(1-buffer),highEdge=high*(1+buffer);
      const executions=modes.map(([mode,label])=>({mode,label,...simulate(sessions,lowEdge,highEdge,mode)}));
      const chosen=executions.find(row=>row.mode===selected);
      const modeLabel=chosen.label;
      const ratio=lastTech/lastDividend;
      const current=regime(ratio,lowEdge,highEdge);
      const target=selected==='soft' ? pct(Math.max(0,Math.min(1,(highEdge-ratio)/(highEdge-lowEdge))))+' 创业板指'
        : current===null ? '维持上一次目标' : '100% '+allocation(current);
      id('rotationSignal').textContent=lastDay+' 收盘比值 '+ratio.toFixed(4)+' · 模型目标 '+target+
        ' · '+modeLabel+'下已模拟持有创业板指 '+pct(chosen.weight);
      id('rotationEffective').textContent='比值 ≤ '+lowEdge.toFixed(4)+' 时转向创业板指，≥ '+highEdge.toFixed(4)+
        ' 时转向红利低波。分批模式在两线之间保持原目标；页面上方的 0.19 和 0.34 为固定观察线。';

      const metrics=id('rotationMetrics');
      const metricsText=[
        ['所选策略年化',pct(chosen.cagr[0])],['所选策略最大回撤',pct(chosen.drawdown)],
        ['单持创业板指年化',pct(chosen.cagr[1])],['单持红利低波年化',pct(chosen.cagr[2])]
      ];
      metrics.replaceChildren(...metricsText.map(([name,value])=>{
        const item=document.createElement('div');
        const label=document.createElement('span'), number=document.createElement('strong');
        label.textContent=name; number.textContent=value; item.append(label,number);
        return item;
      }));
      drawAnnual(chosen.annual,modeLabel);
      table(id('rotationYearTable'),['年份',modeLabel+'轮动','单持创业板指','单持红利低波'],
        chosen.annual.map(([day,values])=>[day.slice(0,4)+(day===lastDay && !day.endsWith('-12-31')?'（截至 '+lastDay.slice(5)+'）':''),...values.map(pct)]));
      table(id('rotationExecution'),['执行方式','年化收益','最大回撤','目标切换次数'],executions.map(row=>[
        row.label,pct(row.cagr[0]),pct(row.drawdown),row.mode==='soft'?'逐日调整':String(row.trades.length)
      ]));
      const trades=id('rotationTrades');
      if (chosen.trades.length) {
        table(trades,['信号日','开始执行日','信号比值','目标变化'],chosen.trades.map(change=>[
          change.signal,change.day,change.ratio.toFixed(4),
          (change.from===null?'初始各 50%':allocation(change.from))+' → '+allocation(change.to)
        ]));
      } else {
        trades.textContent=selected==='soft'?'连续权重随比值逐日调整，无离散切换记录。':'所选区间内没有目标仓位切换。';
      }

      if (cachedBuffer!==buffer) {
        cachedBuffer=buffer;
        grid=lowGrid.map(l=>highGrid.map(h=>{
          const {cagr,drawdown,trades,score}=simulate(sessions,l*(1-buffer),h*(1+buffer),1);
          return {l,h,cagr:cagr[0],drawdown,trades:trades.length,score};
        }));
        const ranks=grid.flat().sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity));
        const best=ranks[0];
        table(id('rotationGrid'),['低 / 高',...highGrid.map(h=>h.toFixed(2))],grid.map(row=>[
          row[0].l.toFixed(2),...row.map(item=>{
            const button=document.createElement('button');
            button.type='button';button.textContent=pct(item.cagr);
            button.setAttribute('aria-label','低阈值 '+item.l.toFixed(2)+'，高阈值 '+item.h.toFixed(2)+'，年化 '+pct(item.cagr));
            button.onclick=()=>{
              lowInput.value=item.l;
              highInput.value=item.h;
              update();
            };
            return button;
          })
        ]),'rotation-grid');
        id('rotationGrid').querySelectorAll('tbody tr')[lowGrid.indexOf(best.l)].cells[highGrid.indexOf(best.h)+1].classList.add('rotation-best');
        table(id('rotationRank'),['阈值组合','年化收益','最大回撤','目标切换次数','年化 / 回撤'],
          ranks.slice(0,6).map(item=>[item.l.toFixed(2)+' / '+item.h.toFixed(2),pct(item.cagr),pct(item.drawdown),
            String(item.trades),item.score===null?'—':item.score.toFixed(3)]));
      }
    }
    for (const control of [lowInput,highInput,bufferInput,modeInput]) control.onchange=update;
    id('rotationReport').hidden=false;
    update();
  }
  window.rotationReport={render};
})();

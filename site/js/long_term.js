/* 长期追踪 · 红利ETF与上证指数走势及股息率
 * 数据源：本站 /api/market/long-term（由 backend/long_term.py 生成的静态 JSON）。
 * 原生 SVG 双轴绘制：左轴价格（归一化/绝对），右轴 TTM 股息率柱状；四序列图例可显隐；
 * 快捷区间 + 自定义日期 + 模式切换 + 区间统计 + hover/触摸 tooltip + CSV 导出。
 * 不依赖任何 CDN。
 */
(function () {
  'use strict';

  var LT = {
    raw: null, view: null, mode: 'norm', scale: '1y',
    bench: 'sh_index',   // 大盘基准：sh_index(上证指数) / hs300(沪深300)，二选一
    hidden: {}, loaded: false, loading: false,
    chart: null, customRange: null, dateDraft: false
  };
  var MAXPTS = 1400;
  var KEYS = ['sh_index', 'hs300', 'div_px', 'div_tr', 'div_yield'];
  // 价格折线 = 当前基准指数 + 红利价格 + 红利全收益（基准由 LT.bench 决定）
  function priceKeys() { return [LT.bench, 'div_px', 'div_tr']; }

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function num(v, d) { return (v == null || isNaN(v)) ? '—' : Number(v).toFixed(d == null ? 2 : d); }
  function signed(v, d) {
    if (v == null || isNaN(v)) return '—';
    return (v > 0 ? '+' : '') + Number(v).toFixed(d == null ? 2 : d);
  }
  function niceCeil(v) {
    if (!(v > 0)) return 10;
    var pow = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / pow, steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) if (n <= steps[i]) return steps[i] * pow;
    return 10 * pow;
  }
  function chartClientX(ev) {
    if (ev.touches && ev.touches[0]) return ev.touches[0].clientX;
    if (ev.changedTouches && ev.changedTouches[0]) return ev.changedTouches[0].clientX;
    return ev.clientX;
  }
  function chartLocalX(ev, host, vbW) {
    var rect = host.getBoundingClientRect();
    return (chartClientX(ev) - rect.left) / (rect.width || 1) * vbW;
  }
  function placeTipSafe(tip, wrap, clientX) {
    var tw = tip.offsetWidth || 180;
    var wr = wrap.getBoundingClientRect();
    var max = wrap.clientWidth || wr.width || 320;
    var cx = clientX - wr.left;
    tip.style.left = Math.max(tw / 2 + 4, Math.min(max - tw / 2 - 4, cx)) + 'px';
  }
  function setStatus(main) {
    var bar = el('ltStatus');
    if (bar) {
      bar.className = 'data-update-bar';
      bar.innerHTML = '<span class="du-dot"></span><span>' + esc(main) + '</span>';
    }
  }
  function setStatusErr(msg) {
    var bar = el('ltStatus');
    if (bar) { bar.className = 'data-update-bar stale'; bar.innerHTML = '<span class="du-dot"></span><span class="du-warn">⚠ ' + esc(msg) + '</span>'; }
  }

  /* ---------- 数据切片 ---------- */
  function sliceByDays(d, days) {
    var n = d.dates.length;
    if (!days || days >= n) return fullView(d);
    var s = n - days;
    return pickRange(d, s, n - 1);
  }
  function sliceByDate(d, start, end) {
    var idxs = [];
    for (var i = 0; i < d.dates.length; i++) {
      if ((!start || d.dates[i] >= start) && (!end || d.dates[i] <= end)) idxs.push(i);
    }
    if (idxs.length < 2) return null;
    var out = { dates: [] };
    KEYS.forEach(function (k) { out[k] = []; });
    idxs.forEach(function (i) {
      out.dates.push(d.dates[i]);
      KEYS.forEach(function (k) { out[k].push(d[k][i]); });
    });
    return out;
  }
  function pickRange(d, s, e) {
    var out = { dates: [] };
    KEYS.forEach(function (k) { out[k] = []; });
    for (var i = s; i <= e; i++) {
      out.dates.push(d.dates[i]);
      KEYS.forEach(function (k) { out[k].push(d[k][i]); });
    }
    return out;
  }
  function fullView(d) {
    var out = { dates: d.dates.slice() };
    KEYS.forEach(function (k) { out[k] = d[k].slice(); });
    return out;
  }

  /* ---------- 区间统计（用完整切片，非降采样） ---------- */
  function renderStats(view) {
    var host = el('ltStats');
    if (!host) return;
    var dates = view.dates;
    function calc(values) {
      var pts = [];
      for (var i = 0; i < values.length; i++) if (values[i] != null && !isNaN(values[i])) pts.push({ v: values[i], d: dates[i] });
      if (pts.length < 2) return null;
      var first = pts[0].v, last = pts[pts.length - 1].v;
      var change = (last / first - 1) * 100;
      var days = (new Date(pts[pts.length - 1].d) - new Date(pts[0].d)) / 86400000;
      var years = days / 365.25;
      var annual = (years > 0 && first > 0) ? (Math.pow(last / first, 1 / years) - 1) * 100 : 0;
      var peak = pts[0].v, mdd = 0;
      pts.forEach(function (p) { if (p.v > peak) peak = p.v; if (peak > 0) mdd = Math.min(mdd, (p.v / peak - 1) * 100); });
      return { change: change, annual: annual, mdd: mdd };
    }
    var benchMeta = (LT.raw && LT.raw.series && LT.raw.series[LT.bench]) || {};
    var benchName = benchMeta.name || '大盘指数';
    var sh = calc(view[LT.bench]), dp = calc(view.div_px), dt = calc(view.div_tr);
    var dyVals = view.div_yield.filter(function (v) { return v != null && !isNaN(v); });
    var dyAvg = dyVals.length ? dyVals.reduce(function (a, b) { return a + b; }, 0) / dyVals.length : null;
    var dyMax = dyVals.length ? Math.max.apply(null, dyVals) : null;
    var dyMin = dyVals.length ? Math.min.apply(null, dyVals) : null;
    var dyLast = dyVals.length ? dyVals[dyVals.length - 1] : null;

    function stat(label, value, sub, cls) {
      return '<div class="ipo-stat' + (cls ? ' ' + cls : '') + '"><span class="k">' + label + '</span>' +
        '<span class="v">' + value + '</span><span class="s">' + (sub || '') + '</span></div>';
    }
    var up = function (v) { return '<span class="' + (v >= 0 ? 'up' : 'down') + '">' + signed(v, 2) + '%</span>'; };
    var html = '';
    html += stat(benchName, sh ? up(sh.change) : '—', sh ? '年化 ' + signed(sh.annual, 2) + '% · 回撤 ' + num(sh.mdd, 1) + '%' : '', 'stat-sh');
    html += stat('上证红利价格', dp ? up(dp.change) : '—', dp ? '年化 ' + signed(dp.annual, 2) + '% · 回撤 ' + num(dp.mdd, 1) + '%' : '', 'stat-dp');
    html += stat('红利全收益', dt ? up(dt.change) : '—', dt ? '年化 ' + signed(dt.annual, 2) + '%' : '', 'stat-dt');
    html += stat('TTM股息率', dyLast != null ? num(dyLast, 2) + '%' : '—',
      dyLast != null ? '均 ' + num(dyAvg, 2) + '% · 高 ' + num(dyMax, 2) + '% · 低 ' + num(dyMin, 2) + '%' : '', 'stat-dy');
    host.innerHTML = html;
  }

  /* ---------- 双轴 SVG 绘制 ---------- */
  function draw() {
    var view = LT.view, wrap = el('ltChartWrap'), host = el('ltChart');
    if (!view || !wrap || !host || !view.dates.length) return;
    var W = Math.max(320, Math.round(wrap.clientWidth || 900));
    var H = W < 600 ? 300 : 400;
    var padL = 52, padR = 52, padT = 20, padB = 40;
    var pw = W - padL - padR, ph = H - padT - padB, baseY = padT + ph;

    // 降采样：保证长区间流畅；保存索引映射供 tooltip 取原始点
    var n = view.dates.length, step = Math.max(1, Math.ceil(n / MAXPTS)), idxs = [];
    for (var i = 0; i < n; i += step) idxs.push(i);
    if (idxs[idxs.length - 1] !== n - 1) idxs.push(n - 1);
    var m = idxs.length;

    // 归一化（以切片首日为基准 100）
    var series = {};
    priceKeys().forEach(function (k) {
      var base = view[k][0];
      series[k] = idxs.map(function (i) {
        var v = view[k][i];
        if (v == null || isNaN(v)) return null;
        return LT.mode === 'norm' ? (base > 0 ? v / base * 100 : null) : v;
      });
    });
    var dy = idxs.map(function (i) { return view.div_yield[i]; });

    // 左轴范围（仅可见价格序列）
    var pv = [];
    priceKeys().forEach(function (k) {
      if (LT.hidden[k]) return;
      series[k].forEach(function (v) { if (v != null) pv.push(v); });
    });
    if (!pv.length) pv = [0, 100];
    var pMin = Math.min.apply(null, pv), pMax = Math.max.apply(null, pv);
    var padP = (pMax - pMin) * 0.08 || Math.max(1, pMax * 0.05);
    pMin = Math.max(LT.mode === 'norm' ? 0 : 0, pMin - padP);
    pMax = pMax + padP;
    // 右轴：股息率 0 起
    var dyVals = dy.filter(function (v) { return v != null && !isNaN(v); });
    var dMax = dyVals.length ? niceCeil(Math.max.apply(null, dyVals) * 1.1) : 6;

    var X = function (j) { return padL + pw * j / (m - 1 || 1); };
    var YP = function (v) { return baseY - ph * (v - pMin) / (pMax - pMin || 1); };
    var YD = function (v) { return baseY - ph * (v / (dMax || 1)); };

    var p = [];
    p.push('<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="红利ETF与上证指数长期走势">');
    // 网格 + 左轴刻度
    for (var g = 0; g <= 4; g++) {
      var yy = padT + ph * g / 4;
      p.push('<line x1="' + padL + '" y1="' + yy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + yy.toFixed(1) + '" class="grid-line"/>');
      var lv = pMax - (pMax - pMin) * g / 4;
      p.push('<text x="' + (padL - 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" class="axis-text">' + (LT.mode === 'norm' ? num(lv, 0) : num(lv, 0)) + '</text>');
      var dv = dMax - dMax * g / 4;
      p.push('<text x="' + (W - padR + 6) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="start" class="axis-text axis-text-r">' + num(dv, 1) + '%</text>');
    }
    // X 轴年份标签
    var xTicks = W < 600 ? 4 : 7;
    for (var t = 0; t < xTicks; t++) {
      var j = Math.round((m - 1) * t / (xTicks - 1));
      var dstr = view.dates[idxs[j]] || '';
      p.push('<text x="' + X(j).toFixed(1) + '" y="' + (baseY + 20) + '" text-anchor="middle" class="axis-text">' + esc(dstr.slice(0, 7)) + '</text>');
    }
    // 股息率柱状（右轴，蓝色半透明）
    if (!LT.hidden.div_yield) {
      var bw = Math.max(1.2, pw / m * 0.9);
      for (var b = 0; b < m; b++) {
        var vv = dy[b];
        if (vv == null || isNaN(vv)) continue;
        var yv = YD(vv);
        p.push('<rect x="' + (X(b) - bw / 2).toFixed(1) + '" y="' + yv.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + (baseY - yv).toFixed(1) + '" class="lt-bar"/>');
      }
    }
    // 三条价格折线
    var meta = LT.raw ? LT.raw.series : {};
    priceKeys().forEach(function (k) {
      if (LT.hidden[k]) return;
      var color = (meta[k] && meta[k].color) || '#6b7280';
      var dash = (meta[k] && meta[k].dash) ? ' stroke-dasharray="6 5"' : '';
      var segs = [], cur = [];
      series[k].forEach(function (v, j) {
        if (v == null) { if (cur.length) { segs.push(cur); cur = []; } return; }
        cur.push(X(j).toFixed(1) + ',' + YP(v).toFixed(1));
      });
      if (cur.length) segs.push(cur);
      segs.forEach(function (sg) {
        p.push('<polyline points="' + sg.join(' ') + '" fill="none" stroke="' + color + '" stroke-width="1.8"' + dash + ' class="lt-line"/>');
      });
    });
    // 命中区 + 光标
    p.push('<rect x="' + padL + '" y="' + padT + '" width="' + pw + '" height="' + ph + '" class="lt-hitarea"/>');
    p.push('<line x1="0" y1="' + padT + '" x2="0" y2="' + baseY + '" class="lt-cursor" visibility="hidden"/>');
    p.push('</svg>');
    host.innerHTML = p.join('');

    var svg = host.querySelector('svg');
    var cursor = svg.querySelector('.lt-cursor');
    function showAt(ev) {
      var vx = chartLocalX(ev, host, W);
      var j = Math.round((vx - padL) / (pw || 1) * (m - 1));
      j = Math.max(0, Math.min(m - 1, j));
      var i = idxs[j];
      var tip = el('ltTooltip');
      if (!tip) return;
      var rows = '<div class="tt-date">' + esc(view.dates[i]) + '</div>';
      priceKeys().forEach(function (k) {
        if (LT.hidden[k]) return;
        var nm = (meta[k] && meta[k].name) || k;
        var v = view[k][i];
        var prev = i > 0 ? view[k][i - 1] : null;
        var chg = (v != null && prev != null && prev > 0) ? ' <small class="' + (v >= prev ? 'up' : 'down') + '">' + signed((v / prev - 1) * 100, 2) + '%</small>' : '';
        rows += '<div class="tt-row"><span>' + esc(nm) + '</span><b>' + num(v, 2) + chg + '</b></div>';
      });
      if (!LT.hidden.div_yield) rows += '<div class="tt-row"><span>TTM股息率</span><b>' + num(view.div_yield[i], 2) + '%</b></div>';
      tip.innerHTML = rows;
      tip.hidden = false;
      placeTipSafe(tip, wrap, chartClientX(ev));
      tip.style.top = '8px';
      if (cursor) { cursor.setAttribute('x1', X(j).toFixed(1)); cursor.setAttribute('x2', X(j).toFixed(1)); cursor.setAttribute('visibility', 'visible'); }
    }
    function hideTip() {
      var tip = el('ltTooltip'); if (tip) tip.hidden = true;
      if (cursor) cursor.setAttribute('visibility', 'hidden');
    }
    host.onpointermove = showAt;
    host.onpointerdown = showAt;
    host.ontouchmove = function (e) { showAt(e); };
    host.ontouchstart = function (e) { showAt(e); };
    host.onpointerleave = hideTip;
    host.ontouchend = hideTip;

    LT.chart = { X: X, YP: YP, YD: YD, idxs: idxs, view: view, W: W, m: m };
  }

  /* ---------- 统计卡/图脚 ---------- */
  function renderFoot(view) {
    var foot = el('ltFoot');
    if (foot && LT.raw) {
      foot.textContent = '区间 ' + view.dates[0] + ' ~ ' + view.dates[view.dates.length - 1] +
        '（' + view.dates.length + ' 交易日）· 数据更新 ' + LT.raw.updated +
        ' · ' + (LT.raw.dy_method || '') + ' · 不构成投资建议';
    }
    var oy = el('ltOfficialYield');
    if (oy && LT.raw) {
      oy.textContent = LT.raw.official_yield_last
        ? LT.raw.official_yield_last[0] + ' 官方 ' + num(LT.raw.official_yield_last[1], 2) + '%' : '尚无官方股息率';
    }
  }

  /* ---------- 主渲染 ---------- */
  function render() {
    if (!LT.raw || !LT.view) return;
    renderStats(LT.view);
    draw();
    renderFoot(LT.view);
  }

  /* ---------- 交互绑定 ---------- */
  function bindScales() {
    var host = el('ltScale');
    if (!host || !LT.raw) return;
    var html = '';
    LT.raw.scales.forEach(function (s) {
      html += '<button type="button" data-lt-scale="' + esc(s.key) + '"' + (s.key === LT.scale ? ' class="active"' : '') + '>' + esc(s.label) + '</button>';
    });
    host.innerHTML = html;
    host.onclick = function (e) {
      var b = e.target.closest('button[data-lt-scale]');
      if (!b) return;
      applyScale(b.dataset.ltScale);
    };
  }
  function applyScale(key, preserveInputs) {
    if (!LT.raw) return;
    LT.scale = key;
    var sc = LT.raw.scales.filter(function (s) { return s.key === key; })[0];
    LT.view = sc && sc.days ? sliceByDays(LT.raw, sc.days) : fullView(LT.raw);
    // 同步日期输入框
    var st = el('ltDateStart'), en = el('ltDateEnd');
    if (!preserveInputs) {
      if (st) st.value = LT.view.dates[0];
      if (en) en.value = LT.view.dates[LT.view.dates.length - 1];
      LT.dateDraft = false;
    }
    document.querySelectorAll('#ltScale button').forEach(function (b) { b.classList.toggle('active', b.dataset.ltScale === key); });
    render();
  }
  function bindDates() {
    var btn = el('ltDateApply');
    if (!btn) return;
    el('ltDateStart').oninput = el('ltDateEnd').oninput = function () { LT.dateDraft = true; };
    btn.onclick = function () {
      if (!LT.raw) return;
      var st = el('ltDateStart').value, en = el('ltDateEnd').value;
      if (st && en && st > en) { setStatusErr('起始日期不能晚于结束日期'); return; }
      var v = sliceByDate(LT.raw, st, en);
      if (!v) { setStatusErr('所选区间交易日不足，请调整'); return; }
      LT.view = v; LT.scale = 'custom';
      LT.customRange = {start: st, end: en};
      LT.dateDraft = false;
      document.querySelectorAll('#ltScale button').forEach(function (b) { b.classList.remove('active'); });
      setStatus('自定义区间 ' + v.dates.length + ' 交易日');
      render();
    };
  }
  function bindMode() {
    var host = el('ltMode');
    if (!host) return;
    host.onclick = function (e) {
      var b = e.target.closest('button[data-mode]');
      if (!b || b.dataset.mode === LT.mode) return;
      LT.mode = b.dataset.mode;
      host.querySelectorAll('button').forEach(function (x) { x.classList.toggle('active', x === b); });
      render();
    };
  }
  function bindLegend() {
    var host = el('ltLegend');
    if (!host) return;
    host.onclick = function (e) {
      var sp = e.target.closest('span[data-series]');
      if (!sp) return;
      var k = sp.dataset.series;
      LT.hidden[k] = !LT.hidden[k];
      sp.classList.toggle('lg-off', !!LT.hidden[k]);
      draw();
    };
  }
  // 基准指数切换（上证指数 / 沪深300）：同步图例首项、统计卡首项并重绘
  function syncBenchUI() {
    var meta = (LT.raw && LT.raw.series && LT.raw.series[LT.bench]) || {};
    var color = meta.color || '#6b7280';
    var name = meta.name || '大盘指数';
    var sp = el('ltBenchLegend');
    if (sp) {
      sp.dataset.series = LT.bench;
      sp.innerHTML = '<i class="lg-line" style="background:' + color + '"></i>' + esc(name);
      sp.classList.toggle('lg-off', !!LT.hidden[LT.bench]);
    }
  }
  function bindBench() {
    var host = el('ltBench');
    if (!host) return;
    host.onclick = function (e) {
      var b = e.target.closest('button[data-bench]');
      if (!b || b.dataset.bench === LT.bench) return;
      LT.bench = b.dataset.bench;
      host.querySelectorAll('button').forEach(function (x) { x.classList.toggle('active', x === b); });
      syncBenchUI();
      render();  // 统计卡基准项 + 图表基准线一起刷新
    };
  }
  function bindResize() {
    var t = null;
    window.addEventListener('resize', function () {
      if (!LT.loaded) return;
      clearTimeout(t);
      t = setTimeout(function () {
        var wrap = el('ltChartWrap');
        if (wrap && wrap.clientWidth > 0) draw();
      }, 150);
    });
  }

  /* ---------- 加载 ---------- */
  function load(force) {
    if (LT.loading) return LT.loading;
    if (LT.loaded && !force) { if (el('ltChartWrap').clientWidth > 0) draw(); return; }
    if (!LT.loaded) setStatus('正在获取长期走势数据…');
    var state;
    LT.loading = window.publicMarketFetch('/api/market/long-term', { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        state = r.headers.get('X-Feed-State');
        return r.json();
      })
      .then(function (d) {
        if (!d.ok || !d.dates || d.dates.length < 2) throw new Error('数据为空');
        LT.raw = d;
        // 日期选择器边界
        var st = el('ltDateStart'), en = el('ltDateEnd');
        if (st) { st.min = d.base_date; st.max = d.as_of; }
        if (en) { en.min = d.base_date; en.max = d.as_of; }
        LT.loaded = true;
        bindScales(); bindDates(); bindMode(); bindLegend(); bindBench();
        syncBenchUI();
        if (LT.scale === 'custom') {
          LT.view = sliceByDate(d, LT.customRange.start, LT.customRange.end);
          if (LT.view) render(); else applyScale('1y');
        } else applyScale(LT.scale, LT.dateDraft);
        var message = '指数截至 ' + d.as_of + ' · ' + d.n_days + ' 交易日';
        if (state === 'offline') setStatusErr(message + ' · 部分来源暂不可用，已保留上次数据');
        else setStatus(message);
      })
      .catch(function (e) {
        setStatusErr(LT.view ? '更新失败，显示上次数据 · ' + e.message : '加载失败 · ' + e.message);
        var host = el('ltStats');
        if (host && !LT.view) host.innerHTML = '<span class="loading">数据加载失败，请稍后重试</span>';
      }).finally(function () { LT.loading = false; });
    return LT.loading;
  }

  function init() {
    bindMode(); bindLegend(); bindBench(); bindResize();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.loadLongTermView = load;
})();

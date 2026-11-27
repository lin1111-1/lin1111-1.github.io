/* 宏观经济 · 国家统计局 20 项核心指标
 * 数据源：本站 /api/market/macro（由 backend/macro.py 生成的静态 JSON）。
 * 每张指标一张卡片，原生 SVG 折线；全局时间区间切换（默认全部=最久）；
 * 悬浮/触摸显示当期数值；增速类正红负绿，PMI 类标 50 荣枯线。
 * 不依赖任何 CDN。
 */
(function () {
  'use strict';

  var MA = { raw: null, scale: 'all', loaded: false, loading: false };
  var SCALE_YEARS = { '1y': 1, '3y': 3, '5y': 5, '10y': 10, 'all': 0 };
  var CAT_LABEL = {
    '景气前瞻': '景气前瞻类 · 领先指标',
    '宏观基本面': '宏观基本面类 · 总量验证',
    '价格与通胀': '价格与通胀类 · 周期与政策',
    '行业细分': '行业细分景气类 · 板块轮动'
  };

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function fmt(v, d) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toFixed(d == null ? 1 : d);
  }
  function colorOf(v, base) {
    // 中国习惯：增速正=红、负=绿；PMI 以 50 为界
    var ref = base == null ? 0 : base;
    return (Number(v) >= ref) ? '#c0392b' : '#0a8f4d';
  }
  function periodNum(key) {
    // '2026-10' -> 2026*12+10 ; '2026Q3' -> 2026*12+8(季中)
    var m = /^(\d{4})-(\d{2})$/.exec(key);
    if (m) return Number(m[1]) * 12 + Number(m[2]);
    m = /^(\d{4})Q([1-4])$/.exec(key);
    if (m) return Number(m[1]) * 12 + (Number(m[2]) * 3 - 1);
    return 0;
  }

  function setStatus(txt) {
    var s = el('maStatus');
    if (s) s.innerHTML = '<span class="du-dot"></span><span>' + esc(txt) + '</span>';
  }

  /* 按全局时间区间裁剪：返回 {dates:[], values:[]} */
  function slice(ind) {
    var keys = Object.keys(ind.series).sort();
    if (!keys.length) return { dates: [], values: [] };
    var years = SCALE_YEARS[MA.scale] || 0;
    if (years > 0) {
      var last = periodNum(keys[keys.length - 1]);
      var cutoff = last - years * 12;
      keys = keys.filter(function (k) { return periodNum(k) >= cutoff; });
      if (keys.length < 3) keys = Object.keys(ind.series).sort().slice(-3);
    }
    return {
      dates: keys,
      values: keys.map(function (k) { return ind.series[k]; })
    };
  }

  function niceRange(min, max) {
    if (min === max) { min -= 1; max += 1; }
    var pad = (max - min) * 0.12;
    return { lo: min - pad, hi: max + pad };
  }

  /* 画单卡 SVG 折线；返回 SVG 元素 */
  function drawChart(ind, data, host) {
    var W = host.clientWidth || 360;
    var H = 150;
    var padL = 40, padR = 12, padT = 12, padB = 22;
    var iw = Math.max(60, W - padL - padR);
    var ih = H - padT - padB;
    var vals = data.values;
    var dates = data.dates;
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    var refLine = ind.threshold != null ? ind.threshold : 0;
    var rng = niceRange(Math.min(min, refLine), Math.max(max, refLine));
    var lo = rng.lo, hi = rng.hi;
    function X(i) { return padL + (vals.length === 1 ? iw / 2 : i * iw / (vals.length - 1)); }
    function Y(v) { return padT + ih - (v - lo) / (hi - lo) * ih; }

    var s = [];
    s.push('<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(ind.name) + '走势">');
    // 正负区间底色带（增速类：0 轴以上淡红、以下淡绿；PMI：阈值上下）
    var yRef = Y(refLine);
    s.push('<rect x="' + padL + '" y="' + padT + '" width="' + iw + '" height="' + Math.max(0, yRef - padT) + '" fill="#c0392b" opacity="0.035"/>');
    s.push('<rect x="' + padL + '" y="' + yRef + '" width="' + iw + '" height="' + Math.max(0, padT + ih - yRef) + '" fill="#0a8f4d" opacity="0.035"/>');
    // 横向网格 + Y 轴刻度
    for (var g = 0; g <= 3; g++) {
      var vy = padT + ih * g / 3;
      var vv = hi - (hi - lo) * g / 3;
      s.push('<line x1="' + padL + '" y1="' + vy + '" x2="' + (padL + iw) + '" y2="' + vy + '" stroke="#e3e9f4" stroke-width="1"/>');
      s.push('<text x="' + (padL - 5) + '" y="' + (vy + 3) + '" text-anchor="end" font-size="10" fill="#8a94a6">' + fmt(vv, 0) + '</text>');
    }
    // 阈值虚线
    if (yRef >= padT && yRef <= padT + ih) {
      s.push('<line x1="' + padL + '" y1="' + yRef + '" x2="' + (padL + iw) + '" y2="' + yRef + '" stroke="#94a3b8" stroke-width="1" stroke-dasharray="4 3"/>');
      s.push('<text x="' + (padL + iw - 2) + '" y="' + (yRef - 3) + '" text-anchor="end" font-size="9" fill="#94a3b8">' + fmt(refLine, 0) + '</text>');
    }
    // 折线
    var pts = vals.map(function (v, i) { return X(i).toFixed(1) + ',' + Y(v).toFixed(1); }).join(' ');
    s.push('<polyline points="' + pts + '" fill="none" stroke="' + ind.color + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>');
    // 末点高亮
    if (vals.length) {
      s.push('<circle cx="' + X(vals.length - 1).toFixed(1) + '" cy="' + Y(vals[vals.length - 1]).toFixed(1) + '" r="3" fill="' + colorOf(vals[vals.length - 1], refLine) + '" stroke="#fff" stroke-width="1"/>');
    }
    // X 轴首/中/末标签
    [0, Math.floor((dates.length - 1) / 2), dates.length - 1].filter(function (v, i, a) { return v >= 0 && a.indexOf(v) === i; }).forEach(function (i) {
      s.push('<text x="' + X(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10" fill="#8a94a6">' + esc(dates[i]) + '</text>');
    });
    // 命中竖线（初始隐藏）
    s.push('<line class="ma-cursor" x1="0" y1="' + padT + '" x2="0" y2="' + (padT + ih) + '" stroke="#64748b" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>');
    s.push('</svg>');
    host.innerHTML = s.join('');
    return { W: W, padL: padL, iw: iw, X: X, Y: Y, lo: lo, hi: hi };
  }

  function cardX(ev) {
    if (ev.touches && ev.touches[0]) return ev.touches[0].clientX;
    if (ev.changedTouches && ev.changedTouches[0]) return ev.changedTouches[0].clientX;
    return ev.clientX;
  }

  /* 绑定单卡悬浮/触摸详情 */
  function bindTip(ind, data, host, meta) {
    var svg = host.querySelector('svg');
    if (!svg) return;
    var tip = el('maTip-' + ind.key);
    var cursor = svg.querySelector('.ma-cursor');
    var r = host.getBoundingClientRect();
    var scaleX = meta.W / r.width;
    function show(ev) {
      var x = (cardX(ev) - r.left) * scaleX;
      var i = Math.round((x - meta.padL) / meta.iw * (data.values.length - 1));
      i = Math.max(0, Math.min(data.values.length - 1, i));
      var v = data.values[i], d = data.dates[i];
      var prev = i > 0 ? data.values[i - 1] : null;
      var diff = prev != null ? v - prev : null;
      if (cursor) {
        cursor.setAttribute('x1', meta.X(i)); cursor.setAttribute('x2', meta.X(i));
        cursor.setAttribute('visibility', 'visible');
      }
      if (tip) {
        tip.innerHTML = '<b>' + esc(d) + '</b>　' + esc(ind.name) + ' <b style="color:' + colorOf(v, ind.threshold == null ? 0 : ind.threshold) + '">' + fmt(v) + esc(ind.unit) + '</b>' +
          (diff != null ? '　<span style="color:#8a94a6">环比 ' + (diff >= 0 ? '+' : '') + fmt(diff) + '</span>' : '');
        tip.hidden = false;
        var tw = tip.offsetWidth || 220;
        var left = Math.max(0, Math.min(r.width - tw, ev.clientX != null ? (cardX(ev) - r.left - tw / 2) : 0));
        tip.style.left = left + 'px';
        tip.style.top = (host.offsetTop - 30) + 'px';
      }
    }
    function hide() {
      if (cursor) cursor.setAttribute('visibility', 'hidden');
      if (tip) tip.hidden = true;
    }
    svg.addEventListener('pointermove', show);
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('touchstart', function (e) { show(e); }, { passive: true });
    svg.addEventListener('touchmove', function (e) { show(e); }, { passive: true });
    svg.addEventListener('touchend', hide);
  }

  /* 渲染全部卡片 */
  function render() {
    if (!MA.raw) return;
    var wrap = el('macroWrap');
    if (!wrap) return;
    var cats = MA.raw.cats || [];
    var html = [];
    cats.forEach(function (cat) {
      var inds = MA.raw.indicators.filter(function (i) { return i.cat === cat; });
      if (!inds.length) return;
      html.push('<h3 class="macro-cat">' + esc(CAT_LABEL[cat] || cat) + '</h3>');
      html.push('<div class="macro-grid">');
      inds.forEach(function (ind) {
        var d = slice(ind);
        var last = d.values.length ? d.values[d.values.length - 1] : null;
        var ref = ind.threshold == null ? 0 : ind.threshold;
        html.push('<div class="card macro-card" id="macroCard-' + ind.key + '">');
        html.push('<div class="macro-head"><span class="macro-name">' + esc(ind.name) + '</span>' +
          '<span class="macro-val" style="color:' + colorOf(last, ref) + '">' + fmt(last) + '<small>' + esc(ind.unit) + '</small></span></div>');
        html.push('<div class="macro-chart" id="maChart-' + ind.key + '"></div>');
        html.push('<div class="macro-tip" id="maTip-' + ind.key + '" hidden></div>');
        html.push('<div class="macro-foot">' + (d.dates.length ? esc(d.dates[0]) + ' ~ ' + esc(d.dates[d.dates.length - 1]) + ' · ' + d.dates.length + ' 期' : '暂无数据') + '</div>');
        html.push('<details class="macro-desc"><summary>口径与市场影响</summary><div class="macro-desc-body">' +
          '<p><b>指标说明：</b>' + esc(ind.desc) + '</p>' +
          '<p><b>市场影响：</b>' + esc(ind.impact) + '</p>' +
          (ind.note ? '<p class="macro-note"><b>口径说明：</b>' + esc(ind.note) + '</p>' : '') +
          '</div></details>');
        html.push('</div>');
      });
      html.push('</div>');
    });
    wrap.innerHTML = html.join('');

    // 逐卡绘图 + 绑定 tooltip（等一帧让 clientWidth 就绪）
    requestAnimationFrame(function () {
      MA.raw.indicators.forEach(function (ind) {
        var host = el('maChart-' + ind.key);
        if (!host || host.clientWidth < 20) return;
        var d = slice(ind);
        if (!d.values.length) { host.innerHTML = '<div class="macro-empty">暂无数据</div>'; return; }
        var meta = drawChart(ind, d, host);
        bindTip(ind, d, host, meta);
      });
    });
  }

  function applyScale(key) {
    if (!SCALE_YEARS.hasOwnProperty(key)) return;
    MA.scale = key;
    document.querySelectorAll('#maScale button').forEach(function (b) {
      b.classList.toggle('active', b.dataset.scale === key);
    });
    if (MA.raw) render();
  }

  function bindScale() {
    var host = el('maScale');
    if (!host || host.dataset.bound) return;
    host.dataset.bound = '1';
    host.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-scale]');
      if (b) applyScale(b.dataset.scale);
    });
  }

  /* 加载：公开数据，无需登录门禁 */
  function load(force) {
    if ((MA.loaded && !force) || MA.loading) {
      if (MA.raw) render();
      return;
    }
    MA.loading = true;
    setStatus('正在获取宏观经济数据…');
    return window.publicMarketFetch('/api/market/macro', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) {
        if (!d.ok || !d.indicators || !d.indicators.length) throw new Error('数据为空');
        MA.raw = d;
        MA.loaded = true; MA.loading = false;
        bindScale();
        render();
        setStatus('更新至 ' + d.updated.slice(0, 10) + ' · ' + d.indicators.length + ' 项指标 · 数据来源：国家统计局');
      })
      .catch(function (e) {
        MA.loading = false;
        setStatus('加载失败：' + e.message);
        var w = el('macroWrap');
        if (w) w.innerHTML = '<div class="card macro-empty">数据加载失败，请稍后重试</div>';
      });
  }

  window.loadMacroView = load;
})();

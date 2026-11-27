/* 市场观测 · A股 IPO 月度折线图
 * 数据来自本站 /api/ipo/monthly（后端读自己的 tzzl 库），页面不直接请求第三方。
 * 图表用原生 SVG 绘制，不依赖任何 CDN / 图表库，离线也能显示。
 */
(function () {
  var API = '/api/ipo/monthly';
  var curYears = 1;
  var cache = {};
  var loading = false;
  var pending = null;   // 快速切换范围时，记下最后一次选择，等当前请求结束后补上
  var chartData = null;

  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  }); }
  function pad2(n) { return String(n).padStart(2, '0'); }

  function niceCeil(v) {
    if (!(v > 0)) return 10;
    var pow = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / pow;
    var steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) if (n <= steps[i]) return steps[i] * pow;
    return 10 * pow;
  }

  function renderStats(d) {
    var box = el('ipoStats');
    if (!box) return;
    var c = d.current || {};
    var asOf = c.as_of || '';
    var dayPart = asOf ? asOf.slice(5).replace('-', '/') : '';
    var monthStart = (c.ym || d.end) + '-01';
    var items = [
      { k: '区间 IPO 合计', v: d.total, u: '家', s: d.start + ' ~ ' + d.end + '（' + d.months.length + ' 个月）' },
      { k: '月均上市', v: d.avg, u: '家/月', s: '按所选区间逐月算术平均' },
      { k: '峰值月', v: d.peak.count, u: '家', s: d.peak.ym + ' 为区间内最高' },
      { k: '本月截至今日', v: c.count, u: '家', s: monthStart + ' ~ ' + asOf + '（未完结）', partial: true }
    ];
    box.innerHTML = items.map(function (x) {
      return '<div class="ipo-stat' + (x.partial ? ' partial' : '') + '">' +
        '<div class="k">' + esc(x.k) + '</div>' +
        '<div class="v">' + esc(x.v) + '<small>' + esc(x.u) + '</small></div>' +
        '<div class="s">' + esc(x.s) + '</div></div>';
    }).join('');
  }

  function renderFoot(d) {
    var p = el('ipoFoot');
    if (!p) return;
    var bits = [
      '数据源：东方财富「新股申购与中签」（按上市日期统计）',
      '本站数据库 tzzl 已存 ' + (d.records || 0) + ' 条上市明细，最早 ' + (d.earliest || '-'),
      '最后同步：' + (d.last_sync || '尚未同步')
    ];
    p.textContent = bits.join(' ｜ ') + '。' + (d.note || '');
  }

  function drawChart(d) {
    var host = el('ipoChart');
    var wrap = el('ipoChartWrap');
    var tip = el('ipoTooltip');
    if (!host || !wrap) return;
    var months = d.months || [];
    var n = months.length;
    if (!n) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }

    var W = Math.max(320, Math.round(wrap.clientWidth || 900));
    var H = W < 600 ? 250 : 340;
    var padL = 46, padR = 18, padT = 26, padB = 44;
    var pw = W - padL - padR, ph = H - padT - padB;
    var baseY = padT + ph;
    var maxV = Math.max.apply(null, months.map(function (m) { return m.count; }).concat([1]));
    var yMax = niceCeil(maxV * 1.12);
    var X = function (i) { return padL + (n === 1 ? pw / 2 : pw * i / (n - 1)); };
    var Y = function (v) { return padT + ph - ph * (v / yMax); };

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="A股每月 IPO 上市家数折线图">');
    parts.push('<defs><linearGradient id="ipoAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#4472C4" stop-opacity="0.26"/>' +
      '<stop offset="100%" stop-color="#4472C4" stop-opacity="0.02"/>' +
      '</linearGradient></defs>');

    // Y 轴网格与刻度
    for (var g = 0; g <= 4; g++) {
      var v = yMax * g / 4;
      var gy = Y(v);
      parts.push('<line class="grid-line" x1="' + padL + '" y1="' + gy.toFixed(1) +
        '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '"/>');
      parts.push('<text class="axis-text" x="' + (padL - 8) + '" y="' + (gy + 4).toFixed(1) +
        '" text-anchor="end">' + Math.round(v) + '</text>');
    }
    parts.push('<line class="axis-line" x1="' + padL + '" y1="' + baseY +
      '" x2="' + (W - padR) + '" y2="' + baseY + '"/>');

    // X 轴刻度（按宽度自适应抽稀）
    var step = Math.max(1, Math.ceil(n / (W < 600 ? 7 : 12)));
    for (var i = 0; i < n; i += step) {
      var m = months[i];
      parts.push('<text class="axis-text" x="' + X(i).toFixed(1) + '" y="' + (baseY + 18) +
        '" text-anchor="middle">' + String(m.year).slice(2) + '/' + pad2(m.month) + '</text>');
      parts.push('<line class="axis-line" x1="' + X(i).toFixed(1) + '" y1="' + baseY +
        '" x2="' + X(i).toFixed(1) + '" y2="' + (baseY + 4) + '"/>');
    }

    var pts = months.map(function (m, i) { return X(i).toFixed(1) + ',' + Y(m.count).toFixed(1); });
    // 面积
    parts.push('<polygon class="ipo-area" points="' +
      X(0).toFixed(1) + ',' + baseY + ' ' + pts.join(' ') + ' ' + X(n - 1).toFixed(1) + ',' + baseY + '"/>');
    // 主折线
    parts.push('<polyline class="ipo-line" points="' + pts.join(' ') + '"/>');
    // 当月竖虚线 + 最后一段改用橙色虚线（表示「未完结」）
    var lastX = X(n - 1), lastY = Y(months[n - 1].count);
    parts.push('<line x1="' + lastX.toFixed(1) + '" y1="' + padT + '" x2="' + lastX.toFixed(1) +
      '" y2="' + baseY + '" stroke="#e5c46a" stroke-width="1" stroke-dasharray="3 4"/>');
    if (n > 1) {
      parts.push('<polyline class="ipo-line-partial" points="' +
        X(n - 2).toFixed(1) + ',' + Y(months[n - 2].count).toFixed(1) + ' ' +
        lastX.toFixed(1) + ',' + lastY.toFixed(1) + '"/>');
    }
    // 数据点（点数多时不画，避免糊成一片）
    if (n <= 36) {
      for (var j = 0; j < n - 1; j++) {
        parts.push('<circle class="ipo-dot" cx="' + X(j).toFixed(1) + '" cy="' +
          Y(months[j].count).toFixed(1) + '" r="2.8"/>');
      }
    }
    parts.push('<circle class="ipo-dot-cur" cx="' + lastX.toFixed(1) + '" cy="' +
      lastY.toFixed(1) + '" r="4.5"/>');
    // 当月标注
    var lblY = Math.max(padT + 12, lastY - 12);
    parts.push('<text class="ipo-cur-label" x="' + (lastX - 6).toFixed(1) + '" y="' +
      lblY.toFixed(1) + '" text-anchor="end">' + esc(d.current.label || '本月截至今日') + '</text>');

    // 透明命中区域：每个月一列，鼠标移入显示明细
    var colW = n > 1 ? pw / (n - 1) : pw;
    for (var k = 0; k < n; k++) {
      var cx = X(k);
      parts.push('<rect class="ipo-hit" data-i="' + k + '" x="' + (cx - colW / 2).toFixed(1) +
        '" y="' + padT + '" width="' + colW.toFixed(1) + '" height="' + ph + '"/>');
    }
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    chartData = { d: d, W: W, X: X, Y: Y };

    var svg = host.querySelector('svg');
    if (!svg) return;
    svg.addEventListener('mouseleave', function () { if (tip) tip.hidden = true; });
    host.querySelectorAll('.ipo-hit').forEach(function (rect) {
      rect.addEventListener('mouseenter', function () { showTip(+rect.dataset.i, rect); });
      rect.addEventListener('mousemove', function () { showTip(+rect.dataset.i, rect); });
    });

    function showTip(idx, rect) {
      if (!tip || !chartData) return;
      var m = chartData.d.months[idx];
      if (!m) return;
      var html = '<b>' + esc(m.ym) + '</b> · 上市 <b>' + m.count + '</b> 家<br>' +
        '募资约 ' + (m.raise_yi || 0).toFixed(1) + ' 亿元';
      if (m.partial) html += '<br><span style="color:#ffd76a">本月截至 ' +
        esc((m.as_of || '').slice(5).replace('-', '/')) + '，未完结</span>';
      tip.innerHTML = html;
      tip.hidden = false;
      var scale = wrap.clientWidth / chartData.W;
      tip.style.left = (chartData.X(idx) * scale) + 'px';
      tip.style.top = Math.max(46, chartData.Y(m.count) * scale) + 'px';
    }
  }

  function render(d) {
    renderStats(d);
    drawChart(d);
    renderFoot(d);
  }

  async function load(years, force) {
    if (loading) { pending = { years: years, force: force }; return; }
    if (cache[years] && !force) { render(cache[years]); return; }
    loading = true;
    var stats = el('ipoStats');
    if (stats && !cache[years]) stats.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch(API + '?years=' + encodeURIComponent(years), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      cache[years] = d;
      render(d);
    } catch (e) {
      if (stats) stats.innerHTML = '<span style="color:#C00000">⚠ IPO 数据加载失败：' + esc(e.message) + '</span>';
      var host = el('ipoChart');
      if (host) host.innerHTML = '';
      console.error('loadIPO', e);
    } finally {
      loading = false;
      if (pending) {
        var p = pending;
        pending = null;
        load(p.years, p.force);
      }
    }
  }

  // 供 index.html 的 tab 切换调用（懒加载：进入「市场观测」时才请求）
  window.loadMarketIPO = function (force) { return load(curYears,force); };
  // 供卡片/列表视图切换后调用：按新容器宽度重绘（宽度是绘制时算死进 viewBox 的，不重绘会被拉伸变形）
  window.redrawMarketIPO = function () { if (cache[curYears]) drawChart(cache[curYears]); };

  document.addEventListener('DOMContentLoaded', function () {
    var range = el('ipoRange');
    if (range) {
      range.querySelectorAll('button[data-years]').forEach(function (b) {
        b.addEventListener('click', function () {
          range.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          curYears = +b.dataset.years;
          load(curYears);
          // 切换范围后重新按容器宽度画图
          setTimeout(function () { if (cache[curYears]) drawChart(cache[curYears]); }, 0);
        });
      });
    }
    // 窗口尺寸变化时按新宽度重绘（SVG 用 viewBox，本身会缩放，这里主要修 x 轴抽稀）
    var timer = null;
    window.addEventListener('resize', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { if (cache[curYears]) drawChart(cache[curYears]); }, 200);
    });
  });
})();

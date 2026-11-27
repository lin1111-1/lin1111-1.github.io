/* 市场观测 · 扩展三模块
 *   1) 新增开户人数月度折线（近一年 / 近两年 / 近三年，最多 3 年）
 *   2) 两市实时成交额 + 前一日对比 + 全日预估 + 近10日柱状图
 *   3) 多行业资金实时流入多色曲线（当日分时 / 近10交易日，图例可开关）
 * 全部走本站 /api/market/* 接口，服务端加工与缓存；SVG 原生绘制，不依赖任何 CDN。
 */
(function () {
  'use strict';

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function pad2(n) { return String(n).padStart(2, '0'); }
  function num(v, digits) {
    if (v == null || isNaN(v)) return '—';
    return Number(v).toFixed(digits == null ? 2 : digits);
  }
  function niceCeil(v) {
    if (!(v > 0)) return 10;
    var pow = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / pow, steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) if (n <= steps[i]) return steps[i] * pow;
    return 10 * pow;
  }
  function signed(v, digits) {
    if (v == null || isNaN(v)) return '—';
    var s = Number(v).toFixed(digits == null ? 1 : digits);
    return (v > 0 ? '+' : '') + s;
  }
  /* 图表交互工具（手机端点选/滑动）：
     chartClientX —— 从鼠标或触摸事件里取屏幕横坐标（兼容 changedTouches）。 */
  function chartClientX(ev) {
    if (ev.touches && ev.touches[0]) return ev.touches[0].clientX;
    if (ev.changedTouches && ev.changedTouches[0]) return ev.changedTouches[0].clientX;
    return ev.clientX;
  }
  /* 把屏幕横坐标换算成 SVG viewBox 横坐标，用于反算最近的数据点索引。 */
  function chartLocalX(ev, host, vbW) {
    var rect = host.getBoundingClientRect();
    return (chartClientX(ev) - rect.left) / (rect.width || 1) * vbW;
  }
  /* tooltip 安全定位：CSS 用 translate(-50%,-110%)，style.left 是「中心点」。
     把中心点夹在 [tw/2+边距, 容器宽-tw/2-边距] 内，避免靠左/靠右时溢出屏幕看不到。
     坐标相对 wrap（tooltip 的 offsetParent），用屏幕像素 1:1，不经过 viewBox 缩放。 */
  function placeTipSafe(tip, wrap, clientX) {
    var tw = tip.offsetWidth || 150;
    var wr = wrap.getBoundingClientRect();
    var max = wrap.clientWidth || wr.width || 320;
    var cx = clientX - wr.left;
    tip.style.left = Math.max(tw / 2 + 4, Math.min(max - tw / 2 - 4, cx)) + 'px';
  }
  /* 状态条工具：北向/两融/ETF/回购/减持等卡片顶部的 data-update-bar。
     此前 4 张资金卡片只更新卡体与 foot，状态条永远停在「正在获取…」，误导用户以为在加载。 */
  function setBar(id, main, rule) {
    var bar = el(id);
    if (!bar) return;
    bar.className = 'data-update-bar';
    bar.innerHTML = '<span class="du-dot"></span><span>● ' + main + '</span>' +
      (rule ? '<span class="du-rule">' + rule + '</span>' : '');
  }
  function setBarError(id, msg) {
    var bar = el(id);
    if (!bar) return;
    bar.className = 'data-update-bar stale';
    bar.innerHTML = '<span class="du-dot"></span><span class="du-warn">⚠ 数据加载失败：' + esc(msg) + '</span>';
  }
  function simpleChartBox(wrapId) {
    var wrap = el(wrapId);
    var W = Math.max(320, Math.round((wrap && wrap.clientWidth) || 900));
    var H = W < 600 ? 250 : 340;
    return { W: W, H: H, padL: 52, padR: 18, padT: 26, padB: 44,
             pw: W - 52 - 18, ph: H - 26 - 44, baseY: H - 44 };
  }
  function axisText(parts, x, y, txt, anchor) {
    parts.push('<text class="axis-text" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) +
      '" text-anchor="' + (anchor || 'middle') + '">' + esc(txt) + '</text>');
  }

  /* =======================================================================
   * 模块 1：新增开户人数（月度）
   * ===================================================================== */
  var A = { years: 1, cache: {}, loading: false, pending: null, chart: null };

  function renderAcctStats(d) {
    var box = el('acctStats');
    if (!box) return;
    var latest = d.latest || {};
    var yoy = latest.yoy;
    var items = [
      { k: '区间新开户合计', v: num(d.total, 1), u: '万户', s: d.start + ' ~ ' + d.end + '（已披露 ' + d.months.filter(function (m) { return m.count != null; }).length + ' 个月）' },
      { k: '月均新开户', v: num(d.avg, 1), u: '万户/月', s: '仅按已披露月份计算' },
      { k: '峰值月', v: d.peak ? num(d.peak.count, 1) : '—', u: '万户', s: d.peak ? d.peak.ym + ' 为区间内最高' : '暂无数据' },
      { k: '最新披露月', v: num(latest.count, 1), u: '万户', s: (latest.ym || '-') + (yoy == null ? '' : ' · 同比 ' + signed(yoy, 1) + '%') },
      { k: '本月', v: d.current.published ? num(d.current.count, 1) : '待披露', u: d.current.published ? '万户' : '', s: d.current.published ? '上交所已发布' : '月末后才会发布，不计 0', partial: true }
    ];
    box.innerHTML = items.map(function (x) {
      return '<div class="ipo-stat' + (x.partial ? ' partial' : '') + '">' +
        '<div class="k">' + esc(x.k) + '</div>' +
        '<div class="v">' + esc(x.v) + (x.u ? '<small>' + esc(x.u) + '</small>' : '') + '</div>' +
        '<div class="s">' + esc(x.s) + '</div></div>';
    }).join('');
  }

  function renderAcctFoot(d) {
    var p = el('acctFoot');
    if (p) p.textContent = '数据源：上交所《上证统计月报 · 账户新开户状况表》｜本站 tzzl 已存 ' +
      (d.records || 0) + ' 个月，最早 ' + (d.earliest || '-') + '｜最后同步：' +
      (d.last_sync || '尚未同步') + '。' + (d.note || '');
  }

  function drawAcctChart(d) {
    var host = el('acctChart'), wrap = el('acctChartWrap'), tip = el('acctTooltip');
    if (!host || !wrap) return;
    var months = d.months || [], n = months.length;
    if (!n) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }
    var B = simpleChartBox('acctChartWrap');
    var maxV = 1;
    months.forEach(function (m) { if (m.count != null && m.count > maxV) maxV = m.count; });
    var yMax = niceCeil(maxV * 1.12);
    var X = function (i) { return B.padL + (n === 1 ? B.pw / 2 : B.pw * i / (n - 1)); };
    var Y = function (v) { return B.padT + B.ph - B.ph * (v / yMax); };

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + B.W + ' ' + B.H + '" role="img" aria-label="每月 A 股新开户数折线图">');
    parts.push('<defs><linearGradient id="acctAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#2E7D32" stop-opacity="0.22"/>' +
      '<stop offset="100%" stop-color="#2E7D32" stop-opacity="0.02"/>' +
      '</linearGradient></defs>');
    for (var g = 0; g <= 4; g++) {
      var v = yMax * g / 4, gy = Y(v);
      parts.push('<line class="grid-line" x1="' + B.padL + '" y1="' + gy.toFixed(1) +
        '" x2="' + (B.W - B.padR) + '" y2="' + gy.toFixed(1) + '"/>');
      axisText(parts, B.padL - 8, gy + 4, Math.round(v), 'end');
    }
    parts.push('<line class="axis-line" x1="' + B.padL + '" y1="' + B.baseY +
      '" x2="' + (B.W - B.padR) + '" y2="' + B.baseY + '"/>');
    var step = Math.max(1, Math.ceil(n / (B.W < 600 ? 7 : 12)));
    for (var i = 0; i < n; i += step) {
      axisText(parts, X(i), B.baseY + 18, String(months[i].year).slice(2) + '/' + pad2(months[i].month));
      parts.push('<line class="axis-line" x1="' + X(i).toFixed(1) + '" y1="' + B.baseY +
        '" x2="' + X(i).toFixed(1) + '" y2="' + (B.baseY + 4) + '"/>');
    }

    // 未披露月份留空：把折线拆成若干连续段，避免把 null 当作 0 画到底部
    var segs = [], cur = [];
    for (var j = 0; j < n; j++) {
      if (months[j].count == null) { if (cur.length) segs.push(cur); cur = []; }
      else cur.push({ x: X(j), y: Y(months[j].count), i: j });
    }
    if (cur.length) segs.push(cur);
    segs.forEach(function (seg) {
      var pts = seg.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); });
      parts.push('<polygon class="acct-area" points="' + seg[0].x.toFixed(1) + ',' + B.baseY +
        ' ' + pts.join(' ') + ' ' + seg[seg.length - 1].x.toFixed(1) + ',' + B.baseY + '"/>');
      parts.push('<polyline class="acct-line" points="' + pts.join(' ') + '"/>');
      if (n <= 36) seg.forEach(function (p) {
        parts.push('<circle class="acct-dot" cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="2.8"/>');
      });
    });

    // 当月未披露：竖虚线 + 空心标记 + 文案
    var last = months[n - 1];
    if (last.count == null) {
      var lx = X(n - 1);
      parts.push('<line x1="' + lx.toFixed(1) + '" y1="' + B.padT + '" x2="' + lx.toFixed(1) +
        '" y2="' + B.baseY + '" stroke="#e5c46a" stroke-width="1" stroke-dasharray="3 4"/>');
      parts.push('<circle class="acct-pending" cx="' + lx.toFixed(1) + '" cy="' +
        (B.padT + 10) + '" r="4.5"/>');
      parts.push('<text class="acct-pending-label" x="' + (lx - 6).toFixed(1) + '" y="' +
        (B.padT + 14) + '" text-anchor="end">本月待披露</text>');
    }
    var colW = n > 1 ? B.pw / (n - 1) : B.pw;
    for (var k = 0; k < n; k++) {
      parts.push('<rect class="acct-hit" data-i="' + k + '" x="' + (X(k) - colW / 2).toFixed(1) +
        '" y="' + B.padT + '" width="' + colW.toFixed(1) + '" height="' + B.ph + '"/>');
    }
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    A.chart = { d: d, B: B, X: X, Y: Y };

    var svg = host.querySelector('svg');
    if (svg) svg.addEventListener('mouseleave', function () { if (tip) tip.hidden = true; });
    host.querySelectorAll('.acct-hit').forEach(function (rect) {
      rect.addEventListener('mouseenter', function () { showAcctTip(+rect.dataset.i); });
      rect.addEventListener('mousemove', function () { showAcctTip(+rect.dataset.i); });
    });
    function showAcctTip(idx) {
      if (!tip || !A.chart) return;
      var m = A.chart.d.months[idx];
      if (!m) return;
      var html = '<b>' + esc(m.ym) + '</b> · ';
      if (m.count == null) html += '<span style="color:#ffd76a">待上交所披露</span>';
      else html += 'A 股新开户 <b>' + num(m.count, 2) + '</b> 万户<br>含基金等合计 ' +
        num(m.total_new, 2) + ' 万户 · 基金 ' + num(m.fund_new, 2) + ' 万户';
      tip.innerHTML = html;
      tip.hidden = false;
      var scale = wrap.clientWidth / A.chart.B.W;
      tip.style.left = (A.chart.X(idx) * scale) + 'px';
      tip.style.top = Math.max(46, (m.count == null ? A.chart.B.padT : A.chart.Y(m.count)) * scale) + 'px';
    }
  }

  async function loadAccounts(years, force) {
    if (A.loading) { A.pending = { years: years, force: force }; return; }
    if (A.cache[years] && !force) {
      renderAcctStats(A.cache[years]); drawAcctChart(A.cache[years]); renderAcctFoot(A.cache[years]);
      return;
    }
    A.loading = true;
    var box = el('acctStats');
    if (box && !A.cache[years]) box.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/accounts?years=' + encodeURIComponent(years), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      A.cache[years] = d;
      renderAcctStats(d); drawAcctChart(d); renderAcctFoot(d);
    } catch (e) {
      if (box) box.innerHTML = '<span style="color:#C00000">⚠ 新增开户数据加载失败：' + esc(e.message) + '</span>';
      if (el('acctChart')) el('acctChart').innerHTML = '';
      console.error('loadAccounts', e);
    } finally {
      A.loading = false;
      if (A.pending) { var p = A.pending; A.pending = null; loadAccounts(p.years, p.force); }
    }
  }
  window.loadMarketAccounts = function (force) { return loadAccounts(A.years,force); };

  /* =======================================================================
   * 模块 2：两市实时成交额
   * ===================================================================== */
  function statCard(x) {
    return '<div class="ipo-stat mkt-stat ' + (x.cls || '') + '">' +
      '<div class="k">' + esc(x.k) + '</div>' +
      '<div class="v">' + esc(x.v) + (x.u ? '<small>' + esc(x.u) + '</small>' : '') + '</div>' +
      '<div class="s">' + esc(x.s) + '</div></div>';
  }

  function renderTurnover(d) {
    var box = el('turnoverStats');
    // 历史分钟曲线缺失时后端会返回 null，页面必须显示「—」而不是 0，也不折算预估
    var noCurve = d.progress == null && d.status !== 'closed' && d.status !== 'preopen';
    if (box) {
      var diffCls = d.diff_yi == null ? '' : (d.diff_yi > 0 ? 'up' : (d.diff_yi < 0 ? 'down' : ''));
      var sameCls = d.same_time_diff_yi == null ? '' : (d.same_time_diff_yi > 0 ? 'up' : (d.same_time_diff_yi < 0 ? 'down' : ''));
      var cards = [
        { k: '当前两市成交额', v: num(d.current_yi, 0), u: '亿元', s: '沪 ' + num(d.sh_yi, 0) + ' ＋ 深 ' + num(d.sz_yi, 0) },
        { k: '上一交易日全日', v: num(d.prev_yi, 0), u: '亿元', s: d.prev_date || '-' },
        { k: '昨日同一时刻', v: num(d.same_time_prev_yi, 0), u: d.same_time_prev_yi == null ? '' : '亿元', s: d.status === 'closed' ? '收盘后即昨日全日' : (noCurve ? '暂无历史分钟曲线' : '本站库内真实分钟累计额') },
        { k: '今日全日预估', v: d.projected_yi == null ? '—' : num(d.projected_yi, 0), u: d.projected_yi == null ? '' : '亿元', s: d.projected_yi == null ? (d.status === 'preopen' ? '开盘前暂不预估' : '暂无历史分钟曲线，暂停预估') : (d.status === 'closed' ? '已收盘，等于实际值' : '按上一交易日真实节奏折算') },
        { k: '预估较前日', v: d.diff_yi == null ? '—' : signed(d.diff_yi, 0), u: d.diff_yi == null ? '' : '亿元', s: d.diff_pct == null ? '—' : signed(d.diff_pct, 2) + '%', cls: diffCls },
        { k: '较昨日同期', v: d.same_time_diff_yi == null ? '—' : signed(d.same_time_diff_yi, 0), u: d.same_time_diff_yi == null ? '' : '亿元', s: d.same_time_diff_pct == null ? '—' : signed(d.same_time_diff_pct, 2) + '%', cls: sameCls }
      ];
      box.innerHTML = cards.map(statCard).join('');
    }
    var bar = el('turnoverStatus');
    if (bar) {
      var isSnap = d.data_mode === 'snapshot';
      bar.className = 'data-update-bar' + (d.offline ? ' stale' : '');
      bar.innerHTML = '<span class="du-dot"></span><span>' +
        (d.offline ? (d.last_good ? '<span class="du-warn">⚠ 实时源暂不可用 · 回放最近成功数据</span> · ' : '<span class="du-warn">⚠ 实时源暂不可用</span> · ') : '● ') +
        (isSnap ? '<span class="du-snap">收盘快照</span> · ' : '') +
        esc(d.date) + ' ' + esc((isSnap && d.snapshot_time ? d.snapshot_time : (d.time || '')).slice(11)) + ' · ' + esc(d.status_label) +
        '</span><span class="du-rule">' +
        (isSnap ? esc(d.hint || '休市期间不刷新 · 数据已入库') : '盘中每 60 秒自动刷新 · 单位：亿元') +
        '</span>';
    }
    var pct = d.progress == null ? null : Math.round(d.progress * 100);
    var fill = el('turnoverProgressFill');
    if (fill) fill.style.width = (pct == null ? 0 : Math.max(0, Math.min(100, pct))) + '%';
    var pp = el('turnoverProgressPct');
    if (pp) pp.textContent = pct == null ? '—' : pct + '%';
    var isClosed = d.status === 'closed';
    var pl = el('turnoverProgressLabel');
    if (pl) pl.textContent = d.status === 'preopen' ? '开盘前，尚无成交进度' :
      (pct == null ? '暂无真实日内节奏 · 成交进度暂不可用' :
        (isClosed ? '今日交易已结束 · 成交进度已定格 100%' : '按上一交易日真实成交节奏推算的今日进度'));
    var pn = el('turnoverProgressNote');
    if (pn) pn.textContent = isClosed
      ? '全日实际成交 ' + num(d.current_yi, 0) + ' 亿（折算进度 100%，全日预估等于实际值）；上一交易日全日 ' + num(d.prev_yi, 0) + ' 亿。'
      : (pct == null
        ? '本站尚未采集到上一交易日的分钟成交曲线，为避免按交易时间线性外推造成失真，暂不折算成交进度与全日预估；上一交易日全日 ' + num(d.prev_yi, 0) + ' 亿。'
        : '当前 ' + num(d.current_yi, 0) + ' 亿 ÷ 上一交易日同期占比 ' + pct +
          '%' + (d.projected_yi == null ? '' : ' ≈ 全日 ' + num(d.projected_yi, 0) + ' 亿') +
          '；上一交易日全日 ' + num(d.prev_yi, 0) + ' 亿。');
    drawTurnoverBars(d);
    var foot = el('turnoverFoot');
    if (foot) foot.textContent = (d.note || '') +
      (d.data_mode === 'snapshot'
        ? ' 收盘后数据已存入 tzzl 库，休市期间页面只读库内快照，不再抓取数据源。'
        : ' 历史日线已存本站 tzzl 库，开市时段每 60 秒采集一次并入库。');
  }

  function drawTurnoverBars(d) {
    var host = el('turnoverBars');
    if (!host) return;
    var rows = d.daily || [];
    if (!rows.length) { host.innerHTML = '<span class="loading">暂无历史成交额</span>'; return; }
    var isSnap = d.data_mode === 'snapshot';
    var max = Math.max.apply(null, rows.map(function (x) { return x.total_yi; }).concat([1]));
    host.innerHTML = rows.map(function (x) {
      var h = Math.max(2, Math.round(x.total_yi / max * 92));
      var isToday = x.date === d.date;
      return '<div class="tb-col' + (isToday ? ' today' : '') + '">' +
        '<div class="tb-val">' + num(x.total_yi, 0) + '</div>' +
        '<div class="tb-bar" style="height:' + h + 'px"></div>' +
        '<div class="tb-label">' + esc(x.date.slice(5)) + (isToday ? (isSnap ? ' 收' : ' 今') : '') + '</div></div>';
    }).join('');
  }

  var T = { loading: false };
  async function loadTurnover(force) {
    if (T.loading) return;
    T.loading = true;
    try {
      // force 只在用户点「立即刷新」时传：开市强制采一次，休市由后端忽略并回库内快照
      var r = await window.publicMarketFetch('/api/market/turnover' + (force ? '?force=1&t=' + Date.now() : ''), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (d.ok === false && !d.daily) throw new Error(d.error || '接口返回失败');
      renderTurnover(d);
    } catch (e) {
      var box = el('turnoverStats');
      if (box) box.innerHTML = '<span style="color:#C00000">⚠ 成交额加载失败：' + esc(e.message) + '</span>';
      console.error('loadTurnover', e);
    } finally { T.loading = false; }
  }
  window.loadMarketTurnover = function (force) { return loadTurnover(force); };

  /* =======================================================================
   * 模块 3：多行业资金实时流入曲线
   * ===================================================================== */
  var F = { mode: 'intraday', cache: {}, hidden: {}, loading: false, pending: null, chart: null,
            prefScope: null, prefVisible: null, prefApplied: false };

  function renderFlowLegend(d) {
    var host = el('flowLegend');
    if (!host) return;
    host.innerHTML = (d.series || []).map(function (s) {
      // 当日排名条形图用红/绿表达净流入方向，图例色点同步；近10交易日折线仍用行业色。
      var dot = d.mode === 'intraday'
        ? (Number(s.current) >= 0 ? FLOW_UP : FLOW_DOWN)
        : s.color;
      return '<span class="flow-chip' + (F.hidden[s.code] ? ' off' : '') + '" data-code="' + esc(s.code) + '">' +
        '<i style="background:' + esc(dot) + '"></i>' + esc(s.name) +
        (s.replayed ? ' <em class="replay-tag" title="本次未取到实时数据，已回放最近一次成功取值">↺</em>' : '') +
        ' <b>' + signed(s.current, 1) + '</b> 亿</span>';
    }).join('');
    host.querySelectorAll('.flow-chip').forEach(function (chip) {
      chip.addEventListener('click', function () {
        var code = chip.dataset.code;
        F.hidden[code] = !F.hidden[code];
        chip.classList.toggle('off', !!F.hidden[code]);
        focusFlowSeries(null);
        if (F.cache[F.mode]) { drawFlowChart(F.cache[F.mode]); }
      });
      chip.addEventListener('mouseenter', function () {
        if (F.hidden[chip.dataset.code]) return;   // 已隐藏行业不参与聚焦
        focusFlowSeries(chip.dataset.code);
      });
      chip.addEventListener('mouseleave', function () { focusFlowSeries(null); });
    });
  }

  /* hover 聚焦某行业：其它折线/圆点/图例淡化，当前加粗突出；传 null 全部恢复。
   * 纯 class 切换，不重绘、不发请求，不影响已有 tooltip 与显隐逻辑。 */
  function focusFlowSeries(code) {
    var host = el('flowChart'), legend = el('flowLegend');
    function apply(nodes) {
      (nodes || []).forEach(function (node) {
        var hit = !!code && node.getAttribute('data-code') === code;
        if (!code) { node.classList.remove('dimmed'); node.classList.remove('focus'); }
        else { node.classList.toggle('dimmed', !hit); node.classList.toggle('focus', hit); }
      });
    }
    if (host) {
      apply(host.querySelectorAll('.mkt-line[data-code]'));
      apply(host.querySelectorAll('.mkt-dot[data-code]'));
      apply(host.querySelectorAll('.flow-bar[data-code]'));   // 当日分时条形排名行
    }
    if (legend) apply(legend.querySelectorAll('.flow-chip[data-code]'));
  }

  function renderFlowFoot(d) {
    var p = el('flowFoot');
    if (!p) return;
    var isSnap = d.data_mode === 'snapshot';
    var isIntraday = d.mode === 'intraday';
    // 后端 note 是「分时折线」口径，与当日排名条形图冲突：
    // intraday 用前端自写的排名说明替换，daily 折线才保留原 note。
    var shape = isIntraday
      ? '共 ' + (d.series || []).length + ' 个行业，按当日累计净流入排名（红=净流入 / 绿=净流出，单位亿元）；' +
        '数据源东方财富/同花顺公开行业资金流，约 5 分钟更新一轮，页面只读本站快照、不会触发外部请求。'
      : '共 ' + (d.series || []).length + ' 个行业、' + (d.times || []).length + ' 个交易日的逐日净流入折线。' + (d.note || '');
    p.textContent = (isSnap ? '收盘快照（已入库，休市不刷新）｜' : '') +
      '数据日期：' + (d.date || d.snapshot_trade_date || '-') +
      '｜' + (isSnap ? '入库时间：' : '更新时间：') + (d.updated || d.snapshot_time || '-') +
      '｜' + shape;
  }

  /* 当日分时 · 行业「累计净流入」横向排行榜条形图
   * 背景：盘中免费分钟历史不稳定，原分时折线是「0 占位 + 5 分钟平台」拼接的台阶方波，
   *   且少数已补历史的行业是真实曲线、其余是方波，口径与量级混杂，误导性强。
   * 改为只呈现确定事实——每个行业「当前累计净流入」这一个值：
   *   - 按净流入降序排名；0 轴居中对称刻度；净流入向右红、净流出向左绿（主站红涨绿跌）；
   *   - 左列行业名、右列数值，整齐可比；点击图例隐藏、hover 聚焦复用既有逻辑。
   * 近10交易日数据完整，仍走下方 drawFlowChart 折线。 */
  var FLOW_UP = '#C00000', FLOW_DOWN = '#2E7D32';
  function drawFlowBars(d, host, wrap, tip) {
    var vis = (d.series || []).filter(function (s) { return !F.hidden[s.code]; }).slice();
    if (!vis.length) { host.innerHTML = '<span class="loading">暂无数据或已隐藏全部行业</span>'; F.chart = null; return; }
    var cur = function (s) { return Number(s.current) || 0; };
    vis.sort(function (a, b) { return cur(b) - cur(a); });
    var maxAbs = 1;
    vis.forEach(function (s) { var a = Math.abs(cur(s)); if (a > maxAbs) maxAbs = a; });
    maxAbs = niceCeil(maxAbs * 1.06);

    var W = Math.max(320, Math.round((wrap && wrap.clientWidth) || 900));
    var narrow = W < 560;
    var padL = 6, padR = 10;
    var labelW = narrow ? 60 : 84;      // 左列：行业名
    var valueW = narrow ? 54 : 70;      // 右列：数值
    var plotL = padL + labelW, plotR = W - padR - valueW;
    var zeroX = (plotL + plotR) / 2, half = (plotR - plotL) / 2;
    var padT = 30, padB = 10, rowH = narrow ? 24 : 27;
    var H = padT + vis.length * rowH + padB;
    var barH = Math.round(rowH * 0.56);
    var scale = function (v) { return zeroX + (v / maxAbs) * half; };

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="行业当日累计净流入排名条形图">');
    // 竖向刻度网格 + 顶部刻度文字
    [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs].forEach(function (t) {
      var x = scale(t);
      parts.push('<line ' + (t === 0 ? 'class="mkt-zero"' : 'class="grid-line"') +
        ' x1="' + x.toFixed(1) + '" y1="' + padT + '" x2="' + x.toFixed(1) + '" y2="' + (H - padB) + '"/>');
      // 首尾刻度向内对齐，避免文字溢出到左行业名/右数值列；单位见 foot 与图例
      var anchor = t === -maxAbs ? 'start' : (t === maxAbs ? 'end' : 'middle');
      axisText(parts, x, padT - 10, (t > 0 ? '+' : '') + Math.round(t), anchor);
    });

    vis.forEach(function (s, i) {
      var v = cur(s), pos = v >= 0, col = pos ? FLOW_UP : FLOW_DOWN;
      var cy = padT + i * rowH + rowH / 2;
      var x1 = scale(v), bx = Math.min(zeroX, x1), bw = Math.max(1.5, Math.abs(x1 - zeroX));
      parts.push('<g class="flow-bar" data-code="' + esc(s.code) + '">');
      parts.push('<text class="flow-bar-name" x="' + (plotL - 8) + '" y="' + (cy + 4).toFixed(1) +
        '" text-anchor="end">' + esc(s.name) + (s.replayed ? ' ↺' : '') + '</text>');
      parts.push('<rect class="flow-bar-rect" x="' + bx.toFixed(1) + '" y="' + (cy - barH / 2).toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + barH + '" rx="2" fill="' + col + '"/>');
      parts.push('<text class="flow-bar-val" x="' + (plotR + 8) + '" y="' + (cy + 4).toFixed(1) +
        '" text-anchor="start" fill="' + col + '">' + esc(signed(v, 1)) + '</text>');
      parts.push('<rect class="flow-bar-hit" x="' + padL + '" y="' + (cy - rowH / 2).toFixed(1) +
        '" width="' + (W - padL - padR) + '" height="' + rowH + '"/>');
      parts.push('</g>');
    });
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    F.chart = null;   // 条形图不使用折线的按点 tooltip

    var svg = host.querySelector('svg');
    if (svg) svg.addEventListener('mouseleave', function () {
      if (tip) tip.hidden = true;
      focusFlowSeries(null);
    });
    host.querySelectorAll('.flow-bar').forEach(function (g) {
      var code = g.getAttribute('data-code');
      g.addEventListener('mouseenter', function () { focusFlowSeries(code); });
      g.addEventListener('mousemove', function (ev) { focusFlowSeries(code); showBarTip(ev, code, vis, d, wrap, tip); });
    });
  }
  function showBarTip(ev, code, vis, d, wrap, tip) {
    if (!tip || !wrap) return;
    var s = null, rank = 0;
    for (var i = 0; i < vis.length; i++) if (vis[i].code === code) { s = vis[i]; rank = i + 1; break; }
    if (!s) return;
    var v = Number(s.current) || 0;
    tip.innerHTML = '<b>' + esc(s.name) + '</b> · 第 ' + rank + ' / ' + vis.length + ' 名<br>' +
      '当日累计净流入 <b>' + esc(signed(v, 2)) + ' 亿</b>' +
      (s.replayed ? '<br><span>↺ 本次未取到实时，回放上次值</span>' : '') +
      '<br><span style="opacity:.8">' + esc(d.updated || d.snapshot_time || '') + '</span>';
    tip.hidden = false;
    var box = wrap.getBoundingClientRect();
    tip.style.left = (ev.clientX - box.left) + 'px';
    tip.style.top = (ev.clientY - box.top) + 'px';
  }

  function drawFlowChart(d) {
    var host = el('flowChart'), wrap = el('flowChartWrap'), tip = el('flowTooltip');
    if (!host || !wrap) return;
    if (d.mode === 'intraday') { drawFlowBars(d, host, wrap, tip); return; }   // 当日分时 → 排行榜条形图
    var times = d.times || [], n = times.length;
    var vis = (d.series || []).filter(function (s) { return !F.hidden[s.code]; });
    if (!n || !vis.length) { host.innerHTML = '<span class="loading">暂无数据或已隐藏全部行业</span>'; return; }
    var B = simpleChartBox('flowChartWrap');
    var maxAbs = 1;
    vis.forEach(function (s) { (s.values || []).forEach(function (v) { if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v); }); });
    var yMax = niceCeil(maxAbs * 1.08);
    var midY = B.padT + B.ph / 2;
    var intraday = d.mode === 'intraday';
    var SESSION = 240; // 交易日连续交易分钟数（09:30-11:30 + 13:00-15:00，午休跳过）
    function timeToOffset(hm) {
      if (!intraday) return NaN;
      var p = String(hm).split(':');
      var h = parseInt(p[0], 10), m = parseInt(p[1], 10);
      if (isNaN(h)) return 0;
      if (h >= 13) return 120 + (h - 13) * 60 + m;       // 13:00 -> 120
      if (h >= 12 || (h === 11 && m >= 30)) return 120;  // 午休/11:30 收口到第120分钟
      return (h - 9) * 60 + (m - 30);                    // 09:30 -> 0
    }
    // 分时 X 轴按「已积累数据的时间范围」自适应铺满：新上线/开盘初只有少数点时，
    // 曲线也能占满整张图，不再缩在右侧一小簇；随时间推移自然向右生长，收市铺满全天。
    var oMin = 0, oMax = SESSION;
    if (intraday) {
      var offs = times.map(function (t) { var o = timeToOffset(t); return isNaN(o) ? 0 : o; });
      oMin = Math.min.apply(null, offs);
      oMax = Math.max.apply(null, offs);
      if (oMax <= oMin) { oMin -= 15; oMax += 15; }  // 单点：左右各留 15 分钟窗口
    }
    var Xo = intraday
      ? function (o) { return B.padL + (B.pw * (o - oMin)) / Math.max(1, oMax - oMin); }
      : null;
    var X = intraday
      ? function (i) { var o = timeToOffset(times[i]); return Xo(isNaN(o) ? 0 : o); }
      : function (i) { return B.padL + (n === 1 ? B.pw / 2 : B.pw * i / (n - 1)); };
    var Y = function (v) { return midY - (v / yMax) * (B.ph / 2); };

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + B.W + ' ' + B.H + '" role="img" aria-label="多行业资金净流入曲线图">');
    for (var g = -2; g <= 2; g++) {
      var v = yMax * g / 2, gy = Y(v);
      parts.push('<line ' + (g === 0 ? 'class="mkt-zero"' : 'class="grid-line"') +
        ' x1="' + B.padL + '" y1="' + gy.toFixed(1) + '" x2="' + (B.W - B.padR) +
        '" y2="' + gy.toFixed(1) + '"/>');
      axisText(parts, B.padL - 8, gy + 4, (v > 0 ? '+' : '') + Math.round(v), 'end');
    }
    parts.push('<line class="axis-line" x1="' + B.padL + '" y1="' + B.padT +
      '" x2="' + B.padL + '" y2="' + B.baseY + '"/>');

    // X 轴刻度：分时数据接近铺满全天时用固定交易时点；否则用实际数据首/中/尾，
    // 保证少量点时刻度落在图内且与曲线对齐。日线按首/中/尾。
    var labels = [];
    var fullDay = oMax - oMin >= SESSION * 0.92;   // 覆盖约 92% 交易时长才算铺满全天
    if (intraday && fullDay) {
      ['09:30', '10:30', '11:30', '13:30', '14:30', '15:00'].forEach(function (w) {
        var o = timeToOffset(w);
        labels.push({ x: Xo(o), t: w });
      });
    } else {
      var tickIdx = [0, Math.floor((n - 1) / 3), Math.floor(2 * (n - 1) / 3), n - 1];
      var seenTick = {};
      tickIdx.forEach(function (i) {
        if (i < 0 || i >= n || seenTick[i]) return;   // 去重，避免少量点时刻度重叠
        seenTick[i] = 1;
        // 日线 times 形如 2026-11-06 → 取 MM-DD；分时形如 09:31 → 原样。
        // 旧逻辑一律 slice(5)，对 5 字符的分时串会切出空标签（X 轴无刻度文字）。
        var _t = String(times[i]);
        labels.push({ x: X(i), t: /^\d{4}-\d{2}-\d{2}/.test(_t) ? _t.slice(5) : _t });
      });
    }
    labels.forEach(function (o) {
      axisText(parts, o.x, B.baseY + 18, o.t);
      parts.push('<line class="axis-line" x1="' + o.x.toFixed(1) + '" y1="' + B.baseY +
        '" x2="' + o.x.toFixed(1) + '" y2="' + (B.baseY + 4) + '"/>');
    });

    var xs = [];
    for (var j = 0; j < n; j++) xs.push(X(j));
    vis.forEach(function (s) {
      var pts = [];
      for (var i = 0; i < n; i++) {
        var v = (s.values && s.values[i] != null) ? s.values[i] : 0;
        pts.push(X(i).toFixed(1) + ',' + Y(v).toFixed(1));
      }
      var dash = s.replayed ? ' stroke-dasharray="5 3"' : '';
      parts.push('<polyline class="mkt-line" data-code="' + esc(s.code) + '" stroke="' + esc(s.color) +
        '" points="' + pts.join(' ') + '"' + dash + '/>');
      if (n > 1) parts.push('<circle class="mkt-dot" data-code="' + esc(s.code) + '" cx="' + X(n - 1).toFixed(1) +
        '" cy="' + Y((s.values && s.values[n - 1]) || 0).toFixed(1) + '" r="3.2" fill="' + esc(s.color) + '"/>');
    });
    for (var k = 0; k < n; k++) {
      var x0 = k === 0 ? B.padL : (xs[k - 1] + xs[k]) / 2;
      var x1 = k === n - 1 ? (B.padL + B.pw) : (xs[k] + xs[k + 1]) / 2;
      parts.push('<rect class="mkt-hit" data-i="' + k + '" x="' + x0.toFixed(1) +
        '" y="' + B.padT + '" width="' + Math.max(1, x1 - x0).toFixed(1) + '" height="' + B.ph + '"/>');
    }
    // 透明加宽命中线置于热区之上：鼠标移到某条折线上也能聚焦该行业
    vis.forEach(function (s) {
      var pts = [];
      for (var i = 0; i < n; i++) {
        var v = (s.values && s.values[i] != null) ? s.values[i] : 0;
        pts.push(X(i).toFixed(1) + ',' + Y(v).toFixed(1));
      }
      parts.push('<polyline class="mkt-linehit" data-code="' + esc(s.code) +
        '" data-name="' + esc(s.name) + '" points="' + pts.join(' ') + '"/>');
    });
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    F.chart = { d: d, vis: vis, B: B, X: X, xs: xs };

    var svg = host.querySelector('svg');
    if (svg) svg.addEventListener('mouseleave', function () {
      if (tip) tip.hidden = true;
      focusFlowSeries(null);
    });
    host.querySelectorAll('.mkt-hit').forEach(function (rect) {
      rect.addEventListener('mouseenter', function () { showFlowTip(+rect.dataset.i); });
      rect.addEventListener('mousemove', function () { showFlowTip(+rect.dataset.i); });
    });
    host.querySelectorAll('.mkt-linehit').forEach(function (ln) {
      var code = ln.getAttribute('data-code');
      ln.addEventListener('mouseenter', function () { if (!F.hidden[code]) focusFlowSeries(code); });
      ln.addEventListener('mousemove', function (ev) {
        if (!F.hidden[code]) focusFlowSeries(code);
        showFlowTip(idxFromEvent(ev));   // 命中线盖住热区，仍需转发 tooltip
      });
      ln.addEventListener('mouseleave', function () { focusFlowSeries(null); });
    });
    function idxFromEvent(ev) {
      var box = svg.getBoundingClientRect();
      var vx = (ev.clientX - box.left) * (F.chart.B.W / box.width);
      var best = 0, bd = Infinity;
      for (var q = 0; q < n; q++) { var d = Math.abs(F.chart.xs[q] - vx); if (d < bd) { bd = d; best = q; } }
      return best;
    }
    function showFlowTip(idx) {
      if (!tip || !F.chart) return;
      var rows = F.chart.vis.map(function (s) {
        var v = (s.values && s.values[idx] != null) ? s.values[idx] : 0;
        return '<span style="color:' + esc(s.color) + '">●</span> ' + esc(s.name) +
          ' <b>' + signed(v, 1) + '</b> 亿';
      });
      tip.innerHTML = '<b>' + esc(F.chart.d.times[idx]) + '</b><br>' + rows.join('<br>');
      tip.hidden = false;
      tip.style.left = (F.chart.X(idx) * (wrap.clientWidth / F.chart.B.W)) + 'px';
      tip.style.top = Math.max(46, F.chart.B.padT + 34) + 'px';
    }
  }

  async function loadIndustry(mode, force) {

    if (F.loading) { F.pending = { mode: mode, force: force }; return; }
    if (F.cache[mode] && !force) {
      renderFlowLegend(F.cache[mode]); drawFlowChart(F.cache[mode]); renderFlowFoot(F.cache[mode]);
      return;
    }
    F.loading = true;
    var chart = el('flowChart');
    if (chart && !F.cache[mode]) chart.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/industry-flow?mode=' + encodeURIComponent(mode) + '&limit=100',
        { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      F.cache[mode] = d;

      renderFlowLegend(d); drawFlowChart(d); renderFlowFoot(d);
    } catch (e) {
      if (chart) chart.innerHTML = '<span style="color:#C00000">⚠ 行业资金流加载失败：' + esc(e.message) + '</span>';
      console.error('loadIndustry', e);
    } finally {
      F.loading = false;
      if (F.pending) { var p = F.pending; F.pending = null; loadIndustry(p.mode, p.force); }
    }
  }
  window.loadMarketIndustry = function (mode, force) { return loadIndustry(mode || F.mode, force); };

  /* =======================================================================
   * 模块四：各行业板块总市值占比（扇形图 / 甜甜圈）
   * ===================================================================== */
  var C = { cache: null, loading: false };

  function polar(cx, cy, r, angDeg) {
    var a = (angDeg - 90) * Math.PI / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }
  function slicePath(cx, cy, rO, rI, a0, a1, color, label) {
    if (a1 - a0 >= 359.999) {  // 单一切片占满整圈：用 evenodd 双子路径画环
      return '<path d="M ' + (cx - rO) + ' ' + cy +
        ' A ' + rO + ' ' + rO + ' 0 1 1 ' + (cx + rO) + ' ' + cy +
        ' A ' + rO + ' ' + rO + ' 0 1 1 ' + (cx - rO) + ' ' + cy + ' Z' +
        ' M ' + (cx - rI) + ' ' + cy +
        ' A ' + rI + ' ' + rI + ' 0 1 0 ' + (cx + rI) + ' ' + cy +
        ' A ' + rI + ' ' + rI + ' 0 1 0 ' + (cx - rI) + ' ' + cy + ' Z" ' +
        'fill="' + esc(color) + '" fill-rule="evenodd"><title>' + esc(label) + '</title></path>';
    }
    var large = (a1 - a0 > 180) ? 1 : 0;
    var p0 = polar(cx, cy, rO, a0), p1 = polar(cx, cy, rO, a1);
    var q1 = polar(cx, cy, rI, a1), q0 = polar(cx, cy, rI, a0);
    var d = 'M ' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2) +
      ' A ' + rO + ' ' + rO + ' 0 ' + large + ' 1 ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2) +
      ' L ' + q1[0].toFixed(2) + ' ' + q1[1].toFixed(2) +
      ' A ' + rI + ' ' + rI + ' 0 ' + large + ' 0 ' + q0[0].toFixed(2) + ' ' + q0[1].toFixed(2) + ' Z';
    return '<path d="' + d + '" fill="' + esc(color) + '"><title>' + esc(label) + '</title></path>';
  }
  function drawSectorPie(d) {
    var host = el('sectorCapChart');
    if (!host) return;
    var slices = (d.top || []).concat([d.others]).filter(function (s) { return s && s.pct > 0; });
    if (!slices.length) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }
    var size = Math.max(220, Math.min(320, Math.round(host.clientWidth || 300)));
    var cx = size / 2, cy = size / 2;
    var rO = size / 2 - 4, rI = rO * 0.6;
    var parts = ['<svg viewBox="0 0 ' + size + ' ' + size + '" class="pie-svg" role="img" aria-label="各行业板块总市值占比">'];
    var a0 = 0;
    for (var i = 0; i < slices.length; i++) {
      var s = slices[i];
      var a1 = a0 + s.pct / 100 * 360;
      parts.push(slicePath(cx, cy, rO, rI, a0, a1, s.color, s.name + '：' + num(s.cap_yi, 0) + ' 亿（' + num(s.pct, 1) + '%）'));
      a0 = a1;
    }
    parts.push('<text x="' + cx + '" y="' + (cy - 4) + '" text-anchor="middle" class="pie-center-num">' + num(d.total_yi, 0) + '</text>');
    parts.push('<text x="' + cx + '" y="' + (cy + 16) + '" text-anchor="middle" class="pie-center-label">亿元 · ' + esc(d.coverage_label || 'A股总市值') + '</text>');
    parts.push('</svg>');
    host.innerHTML = parts.join('');
  }
  function renderSectorLegend(d) {
    var host = el('sectorCapLegend');
    if (!host) return;
    var items = (d.top || []).concat([d.others]).filter(function (s) { return s && s.pct > 0; });
    host.innerHTML = items.map(function (s) {
      return '<div class="cap-legend-row">' +
        '<i class="cap-swatch" style="background:' + esc(s.color) + '"></i>' +
        '<span class="cap-name">' + esc(s.name) + '</span>' +
        '<span class="cap-val">' + num(s.cap_yi, 0) + ' 亿</span>' +
        '<span class="cap-pct">' + num(s.pct, 1) + '%</span>' +
        '</div>';
    }).join('');
  }
  function setSectorStatus(d) {
    var s = el('sectorCapStatus');
    if (!s) return;
    var span = s.querySelector('span:last-child');
    if (!span) return;
    var topSum = (d.top || []).reduce(function (a, b) { return a + (b.pct || 0); }, 0);
    span.textContent = (d.coverage_label || 'A股总市值') + ' ' + num(d.total_yi, 0) + ' 亿元 · 前十大行业合计 ' + num(topSum, 1) + '%';
  }
  function renderSector(d) {
    setSectorStatus(d);
    drawSectorPie(d);
    renderSectorLegend(d);
    var f = el('sectorCapFoot');
    if (f) f.textContent = '数据更新：' + (d.updated || '-') + '｜行业板块共 ' + (d.board_count || 0) +
      ' 个，市值合计约 ' + num(d.total_yi, 0) + ' 亿元。' + (d.note || '');
  }
  async function loadSectorCap(force) {
    if (C.loading) return;
    if (C.cache && !force) { renderSector(C.cache); return; }
    C.loading = true;
    var chart = el('sectorCapChart');
    if (chart && !C.cache) chart.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/sector-cap?limit=10', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      C.cache = d;
      renderSector(d);
    } catch (e) {
      console.error('loadSectorCap', e);
      if (chart) chart.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
    } finally {
      C.loading = false;
    }
  }
  window.loadMarketSectorCap = function (force) { loadSectorCap(force); };

  /* =======================================================================
   * 北向资金 / 两融 / ETF / 股票回购 —— 四个资金面模块
   * ===================================================================== */
  var NF = { data: null }, MARGIN = { data: null, hs: null, scale: '750', showHs: true, mdScale: '242' }, ETF = { data: null }, REPU = { data: null }, REDU = { data: null };

  // ---- 沪深港通资金面（南向资金 / 北向持股）----
  // 北向净买额自 2024-08-19 起交易所不再披露，改展示仍有数据的南向资金 + 北向持股概况
  async function loadNorthFlow(force) {
    if (NF.data && !force) { renderNorth(NF.data); return; }
    var box = el('northStats');
    if (box && !NF.data) box.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      // 只绕浏览器缓存；休市一律读库，不因手动刷新去扫描外部数据源
      var url = '/api/market/north-flow' + (force ? '?t=' + Date.now() : '');
      var r = await window.publicMarketFetch(url, { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      NF.data = d; renderNorth(d);
    } catch (e) {
      console.error('loadNorthFlow', e);
      if (box) box.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      var errBar = el('northStatus');
      if (errBar) {
        errBar.className = 'data-update-bar stale';
        errBar.innerHTML = '<span class="du-dot"></span><span class="du-warn">⚠ 数据加载失败：' + esc(e.message) + '</span>';
      }
    }
  }
  window.loadMarketNorthFlow = function (force) { loadNorthFlow(force); };
  function renderNorth(d) {
    var box = el('northStats');
    var south = d.south_total_net_yi || 0;
    var sb = d.south_boards || [];
    var sh = sb.find(function (b) { return b.board.indexOf('沪') >= 0; }) || {};
    var sz = sb.find(function (b) { return b.board.indexOf('深') >= 0; }) || {};
    function cls(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : ''); }
    if (box) {
      var cards = [
        { k: '南向合计净买额', v: signed(south, 2), u: '亿元', s: '港股通(沪) + 港股通(深)', cls: cls(south) },
        { k: '港股通(沪)', v: signed(sh.net_yi || 0, 2), u: '亿元', s: (sh.index || '') + ' ' + (sh.pct != null ? signed(sh.pct, 2) + '%' : ''), cls: cls(sh.net_yi || 0) },
        { k: '港股通(深)', v: signed(sz.net_yi || 0, 2), u: '亿元', s: (sz.index || '') + ' ' + (sz.pct != null ? signed(sz.pct, 2) + '%' : ''), cls: cls(sz.net_yi || 0) },
        { k: '北向持股涨跌', v: d.up == null || d.down == null ? '—' : d.up + ' / ' + d.down,
          u: '涨/跌', s: (d.flat == null ? '当日家数待披露' : '持平 ' + d.flat) + ' · 净买额已停披露' }
      ];
      box.innerHTML = cards.map(statCard).join('');
    }
    var bar = el('northStatus');
    if (bar) {
      bar.className = 'data-update-bar';
      bar.innerHTML = '<span class="du-dot"></span><span>● ' + esc(d.trade_date || '-') +
        ' · 南向资金 ' + esc(signed(south, 2)) + ' 亿元</span>' +
        '<span class="du-rule">北向净买额自 2024-08-19 起不再披露 · 单位：亿元</span>';
    }
    drawSouthChart(d.south_hist || []);
    var foot = el('northFoot');
    if (foot) foot.textContent = '数据更新：' + (d.updated || '-') + '｜' + (d.note || '');
  }

  // 南向资金近 20 交易日净买额柱状图（正/流入=红，负/流出=绿，A 股习惯）
  function drawSouthChart(rows) {
    var host = el('northChart');
    if (!host) return;
    if (!rows.length) { host.innerHTML = '<span class="loading">暂无南向资金历史数据</span>'; return; }
    var W = 900, H = 190, padL = 46, padR = 12, padT = 14, padB = 28;
    var pw = W - padL - padR, ph = H - padT - padB, zeroY = padT + ph / 2;
    var maxAbs = Math.max.apply(null, rows.map(function (x) { return Math.abs(x.net_yi); }).concat([1]));
    var bw = Math.max(4, pw / rows.length * 0.6);
    var p = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="南向资金近20交易日净买额">'];
    p.push('<line class="grid-line" x1="' + padL + '" y1="' + zeroY + '" x2="' + (W - padR) + '" y2="' + zeroY + '"/>');
    rows.forEach(function (x, i) {
      var cx = padL + pw * (i + 0.5) / rows.length;
      var h = Math.abs(x.net_yi) / maxAbs * (ph / 2 - 8);
      var y = x.net_yi >= 0 ? zeroY - h : zeroY;
      var color = x.net_yi >= 0 ? '#C00000' : '#0a8f4d';
      p.push('<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + y.toFixed(1) +
        '" width="' + bw.toFixed(1) + '" height="' + Math.max(2, h).toFixed(1) +
        '" rx="2" fill="' + color + '" opacity="0.85"><title>' + esc(x.date) + '：' +
        esc(signed(x.net_yi, 2)) + ' 亿元</title></rect>');
      if (i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2)) {
        p.push('<text class="axis-text" x="' + cx.toFixed(1) + '" y="' + (H - 8) +
          '" text-anchor="middle">' + esc(String(x.date).slice(5)) + '</text>');
      }
    });
    p.push('<text class="axis-text" x="4" y="' + (padT + 10) + '">+' + num(maxAbs, 0) + '</text>');
    p.push('<text class="axis-text" x="4" y="' + (H - padB + 4) + '">-' + num(maxAbs, 0) + '</text>');
    p.push('</svg>');
    host.innerHTML = p.join('');
  }

  // ---- 两融余额 ----
  async function loadMargin(force) {
    if (MARGIN.data && !force) { renderMargin(MARGIN.data); return; }
    var box = el('marginStats');
    if (box && !MARGIN.data) box.innerHTML = '<span class="loading">数据加载中…</span>';
    // 沪深300日线从长期追踪静态 JSON 读取（含 hs300 全历史），按日期与两融对齐后叠加。
    // 拉取失败不影响两融主数据展示，仅省略对照线。
    if (!MARGIN.hs) {
      try {
        var lr = await window.publicMarketFetch('/api/market/long-term', { cache: 'no-store' });
        if (lr.ok) {
          var ld = await lr.json();
          if (ld.ok && Array.isArray(ld.dates) && Array.isArray(ld.hs300)) {
            MARGIN.hs = { dates: ld.dates, values: ld.hs300 };
          }
        }
      } catch (e2) { console.warn('loadMargin hs300', e2); }
    }
    try {
      var r = await window.publicMarketFetch('/api/market/margin', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      MARGIN.data = d; bindMarginRange(); renderMargin(d);
    } catch (e) {
      console.error('loadMargin', e);
      if (box) box.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      setBarError('marginStatus', e.message);
    }
  }
  window.loadMarketMargin = function (force) { loadMargin(force); };
  function bindMarginRange() {
    var box = el('marginRange');
    if (!box || box._bound) return;
    box._bound = true;
    box.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        box.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        MARGIN.scale = b.getAttribute('data-margin-scale') || 'all';
        if (MARGIN.data) renderMargin(MARGIN.data);
      });
    });
    var hsChk = el('marginHsChk');
    if (hsChk && !hsChk._bound) {
      hsChk._bound = true;
      hsChk.addEventListener('change', function () {
        MARGIN.showHs = !!hsChk.checked;
        if (MARGIN.data) renderMargin(MARGIN.data);
      });
    }
    // 每日融资余额条形图：独立时间区间切换（默认近1年）
    var mdBox = el('marginDailyRange');
    if (mdBox && !mdBox._bound) {
      mdBox._bound = true;
      mdBox.querySelectorAll('button').forEach(function (b) {
        b.addEventListener('click', function () {
          mdBox.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          MARGIN.mdScale = b.getAttribute('data-md-scale') || '242';
          if (MARGIN.data) drawMarginDailyChart(MARGIN.data);
        });
      });
    }
  }
  function renderMargin(d) {
    var box = el('marginStats');
    if (box) {
      var nb = d.fin_net_buy_yi || 0;
      var ratio = d.fin_ratio;
      var warn = d.warn_pct, danger = d.danger_pct;
      var ratioStatus = ratio == null ? '暂不可用' : (ratio >= danger ? '危险' : (ratio >= warn ? '警戒' : '安全'));
      var ratioCls = ratio == null ? '' : (ratio >= danger ? 'danger' : (ratio >= warn ? 'warn' : ''));
      var cards = [
        { k: '两融余额合计', v: num(d.total_yi, 0), u: '亿元', s: '融资 + 融券' },
        { k: '融资余额', v: num(d.fin_balance_yi, 0), u: '亿元', s: d.daxiao_exceeded ? '已超李大霄2万亿风险线' : '未超李大霄2万亿风险线', cls: d.daxiao_exceeded ? 'danger' : '' },
        { k: '融券余额', v: num(d.sg_balance_yi, 0), u: '亿元', s: '做空规模' },
        { k: '当日融资净买入', v: signed(nb, 2), u: '亿元', s: nb > 0 ? '净流入' : '净偿还', cls: nb > 0 ? 'up' : 'down' },
        { k: '融资余额/总市值', v: ratio == null ? '—' : num(ratio, 2), u: ratio == null ? '' : '%',
          s: '状态：' + ratioStatus + (ratio != null ? '｜警戒 ' + warn + '% / 危险 ' + danger + '%' : ''), cls: ratioCls }
      ];
      box.innerHTML = cards.map(statCard).join('');
    }
    drawMarginChart(d);
    drawMarginDailyChart(d);
    var foot = el('marginFoot');
    if (foot) foot.textContent = '数据更新：' + (d.updated || '-') + '｜截至 ' + (d.latest_date || '-') +
      '｜A股总市值 ' + (d.total_mcap_yi ? num(d.total_mcap_yi, 0) + ' 亿元' : '—') + '｜' + (d.note || '');
    var scaleLabel = ({ '242': '近1年', '750': '近3年', '1250': '近5年', '2420': '近10年', 'all': '全部历史' })[String(MARGIN.scale)] || '全部历史';
    setBar('marginStatus',
      esc(d.latest_date || '-') + ' · 两融余额 ' + num(d.total_yi, 0) + ' 亿元（T+1 披露）',
      '视图：' + scaleLabel + '｜融资余额/总市值 ' + (d.fin_ratio == null ? '—' : num(d.fin_ratio, 2) + '%') +
      '｜更新 ' + esc(d.updated || '-'));
  }
  /* 把沪深300日线按两融交易的日期序列前向对齐：两融日期为主时间轴，沪深300取不晚于该日的最近值。 */
  function alignByDate(hs, dates) {
    var out = new Array(dates.length).fill(null);
    var j = 0, last = null;
    for (var i = 0; i < dates.length; i++) {
      while (j < hs.dates.length && hs.dates[j] <= dates[i]) {
        var v = hs.values[j];
        if (typeof v === 'number' && isFinite(v)) last = v;
        j++;
      }
      out[i] = last;
    }
    return out;
  }
  function drawMarginChart(d) {
    var host = el('marginChart');
    if (!host) return;
    // 重绘会重建 SVG 内的光标/高亮点，浮层是外部 DOM，需同步收起避免残留旧数据
    var oldTip = el('marginTooltip');
    if (oldTip) oldTip.hidden = true;
    var allBal = d.fin_balance || [];
    if (!allBal.length) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }
    // 时间区间：按交易日截取末尾 N 天；四条序列（融资余额/占比/日期/沪深300）同步截取，横轴共用同一时间轴。
    var scale = MARGIN.scale || 'all';
    var days = scale === 'all' ? 0 : (parseInt(scale, 10) || 0);
    var start = days > 0 ? Math.max(0, allBal.length - days) : 0;
    var bal = allBal.slice(start);
    var ratio = (d.fin_ratio_series || []).slice(start);
    var dates = (d.dates || []).slice(start);
    var hsVals = null;
    if (MARGIN.hs && d.dates && d.dates.length === allBal.length) {
      hsVals = alignByDate(MARGIN.hs, d.dates).slice(start);
    }
    // hasHs 统一控制紫线/最右刻度/图例/末点标注；开关关闭时整组隐藏，只留融资余额与占比
    var hasHs = !!(MARGIN.showHs && hsVals && hsVals.some(function (v) { return typeof v === 'number'; }));
    var W = 700, H = 300, L = 58, R = hasHs ? 118 : 74, T = 32, B = 36;
    var n = bal.length, li = n - 1;
    var bMin = Math.min.apply(null, bal), bMax = Math.max.apply(null, bal);
    if (bMax - bMin < 1) { bMin -= 1; bMax += 1; }
    var danger = typeof d.danger_pct === 'number' ? d.danger_pct : 3.0;
    var warn = typeof d.warn_pct === 'number' ? d.warn_pct : 2.5;
    var rMaxData = ratio.length ? Math.max.apply(null, ratio) : 0;
    var rMax = Math.max(rMaxData, danger) * 1.15, rMin = 0;
    var hsMin = hasHs ? Math.min.apply(null, hsVals.filter(function (v) { return typeof v === 'number'; })) : 0;
    var hsMax = hasHs ? Math.max.apply(null, hsVals.filter(function (v) { return typeof v === 'number'; })) : 1;
    if (hasHs && hsMax - hsMin < 1) { hsMin -= 1; hsMax += 1; }
    function X(i) { return L + (W - L - R) * (n > 1 ? i / (n - 1) : 0); }
    function Yb(v) { return H - B - (H - T - B) * (v - bMin) / (bMax - bMin); }
    function Yr(v) { return H - B - (H - T - B) * (v - rMin) / (rMax - rMin); }
    function Yh(v) { return H - B - (H - T - B) * (v - hsMin) / (hsMax - hsMin); }
    var balPts = bal.map(function (v, i) { return X(i).toFixed(1) + ',' + Yb(v).toFixed(1); }).join(' ');
    var ratPts = ratio.map(function (v, i) { return X(i).toFixed(1) + ',' + Yr(v).toFixed(1); }).join(' ');
    // 沪深300按日期对齐后，跳过缺失点拼成折线（首段缺失不连线）
    var hsPts = '';
    if (hasHs) {
      hsPts = hsVals.map(function (v, i) {
        return typeof v === 'number' ? X(i).toFixed(1) + ',' + Yh(v).toFixed(1) : null;
      }).filter(Boolean).join(' ');
    }
    var yd = Yr(danger), yw = Yr(warn);
    var parts = [];
    // 危险区底色（右轴 danger 以上）
    parts.push('<rect x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + (yd - T).toFixed(1) + '" fill="rgba(225,64,64,.06)"/>');
    // 危险线
    parts.push('<line x1="' + L + '" y1="' + yd.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yd.toFixed(1) + '" stroke="#e14040" stroke-width="1" stroke-dasharray="5 4"/>');
    parts.push('<text x="' + (W - R - 4) + '" y="' + (yd - 4).toFixed(1) + '" text-anchor="end" font-size="10" fill="#e14040">危险 ' + danger + '%</text>');
    // 警戒线
    parts.push('<line x1="' + L + '" y1="' + yw.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yw.toFixed(1) + '" stroke="#e8830c" stroke-width="1" stroke-dasharray="5 4"/>');
    parts.push('<text x="' + (W - R - 4) + '" y="' + (yw - 4).toFixed(1) + '" text-anchor="end" font-size="10" fill="#e8830c">水皮警戒 ' + warn + '%</text>');
    // 李大霄风险线（左轴：融资余额突破 2 万亿）
    var daxiao = typeof d.daxiao_yi === 'number' ? d.daxiao_yi : 20000;
    if (bMax >= daxiao && bMin <= daxiao) {
      var yx = Yb(daxiao);
      parts.push('<line x1="' + L + '" y1="' + yx.toFixed(1) + '" x2="' + (W - R) + '" y2="' + yx.toFixed(1) + '" stroke="#b3261e" stroke-width="1.2" stroke-dasharray="2 3"/>');
      parts.push('<text x="' + (L + 4) + '" y="' + (yx - 4).toFixed(1) + '" text-anchor="start" font-size="10" fill="#b3261e">李大霄风险线 ' + num(daxiao / 10000, 1) + '万亿</text>');
    }
    // 左轴刻度（融资余额 亿）
    [bMax, (bMax + bMin) / 2, bMin].forEach(function (v) {
      var y = Yb(v);
      parts.push('<text x="' + (L - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#378ADD">' + num(v, 0) + '</text>');
    });
    // 右轴刻度（占比 %）
    [rMax, rMax / 2, rMin].forEach(function (v) {
      var y = Yr(v);
      parts.push('<text x="' + (W - R + 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="start" font-size="10" fill="#e8830c">' + num(v, 1) + '%</text>');
    });
    // 最右轴刻度（沪深300 点位），与占比轴并排但不共用标尺
    if (hasHs) {
      [hsMax, (hsMax + hsMin) / 2, hsMin].forEach(function (v) {
        var y = Yh(v);
        parts.push('<text x="' + (W - R + 48) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="start" font-size="10" fill="#7c3aed">' + num(v, 0) + '</text>');
      });
    }
    // 零线/底轴
    parts.push('<line x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '" stroke="#cdd6e6"/>');
    // 折线（沪深300置底，避免遮挡融资余额与占比）
    if (hasHs) parts.push('<polyline points="' + hsPts + '" fill="none" stroke="#7c3aed" stroke-width="1.6" opacity="0.9"/>');
    parts.push('<polyline points="' + balPts + '" fill="none" stroke="#378ADD" stroke-width="2"/>');
    if (ratio.length) parts.push('<polyline points="' + ratPts + '" fill="none" stroke="#e8830c" stroke-width="2"/>');
    // 末点
    var lyb = Yb(bal[li]);
    parts.push('<circle cx="' + X(li).toFixed(1) + '" cy="' + lyb.toFixed(1) + '" r="3.5" fill="#378ADD"/>');
    parts.push('<text x="' + (X(li) - 6).toFixed(1) + '" y="' + (lyb - 8).toFixed(1) + '" text-anchor="end" font-size="11" fill="#0c447c">' + num(bal[li], 0) + '亿</text>');
    if (ratio.length) {
      var lyr = Yr(ratio[li]);
      parts.push('<circle cx="' + X(li).toFixed(1) + '" cy="' + lyr.toFixed(1) + '" r="3.5" fill="#e8830c"/>');
      parts.push('<text x="' + (X(li) - 6).toFixed(1) + '" y="' + (lyr + 12).toFixed(1) + '" text-anchor="end" font-size="11" fill="#e8830c">' + num(ratio[li], 2) + '%</text>');
    }
    if (hasHs) {
      var hli = -1;
      for (var q = li; q >= 0; q--) { if (typeof hsVals[q] === 'number') { hli = q; break; } }
      if (hli >= 0) {
        var lyh = Yh(hsVals[hli]);
        parts.push('<circle cx="' + X(hli).toFixed(1) + '" cy="' + lyh.toFixed(1) + '" r="3.5" fill="#7c3aed"/>');
        parts.push('<text x="' + (X(hli) - 6).toFixed(1) + '" y="' + (lyh + 15).toFixed(1) + '" text-anchor="end" font-size="11" fill="#6d28d9">' + num(hsVals[hli], 0) + '点</text>');
      }
    }
    // 轴标题
    parts.push('<text x="' + L + '" y="15" font-size="11" fill="#378ADD">融资余额(亿)</text>');
    parts.push('<text x="' + (W - R) + '" y="15" text-anchor="end" font-size="11" fill="#e8830c">占比(%)</text>');
    if (hasHs) parts.push('<text x="' + (W - R + 48) + '" y="15" font-size="11" fill="#7c3aed">沪深300</text>');
    // 时间刻度：长区间按每年首交易日打年份；近1年这类短区间按月打刻度，避免整段只有一个年份
    var lastYear = null, lastMonth = null;
    var byMonth = (dates.length && dates[0]) ? dates.length <= 300 : false;
    for (var i = 0; i <= li; i++) {
      var dt = dates[i] || '';
      var key = byMonth ? dt.slice(0, 7) : dt.slice(0, 4);
      if (dt && key !== lastYear) {
        lastYear = key;
        var xv = X(i);
        parts.push('<line x1="' + xv.toFixed(1) + '" y1="' + (H - B) + '" x2="' + xv.toFixed(1) + '" y2="' + (T + 6) + '" stroke="#e3e8f0" stroke-width="1"/>');
        parts.push('<text x="' + xv.toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" font-size="10" fill="#9aa4b2">' + (byMonth ? key.slice(5) + '月' : key) + '</text>');
      }
    }
    // 图例
    parts.push('<rect x="' + (L + 8) + '" y="' + (T + 2) + '" width="10" height="3" fill="#378ADD"/><text x="' + (L + 22) + '" y="' + (T + 7) + '" font-size="10" fill="#378ADD">融资余额(左轴)</text>');
    if (ratio.length) parts.push('<rect x="' + (L + 132) + '" y="' + (T + 2) + '" width="10" height="3" fill="#e8830c"/><text x="' + (L + 146) + '" y="' + (T + 7) + '" font-size="10" fill="#e8830c">占比(右轴·水皮)</text>');
    if (hasHs) parts.push('<line x1="' + (L + 278) + '" y1="' + (T + 4) + '" x2="' + (L + 290) + '" y2="' + (T + 4) + '" stroke="#7c3aed" stroke-width="2"/><text x="' + (L + 294) + '" y="' + (T + 7) + '" font-size="10" fill="#7c3aed">沪深300(点位·同轴时间)</text>');
    parts.push('<line x1="' + (L + 440) + '" y1="' + (T + 4) + '" x2="' + (L + 452) + '" y2="' + (T + 4) + '" stroke="#b3261e" stroke-width="1.2" stroke-dasharray="2 3"/><text x="' + (L + 456) + '" y="' + (T + 8) + '" font-size="10" fill="#b3261e">李大霄2万亿</text>');
    // hover 交互层：竖向光标 + 三条线的高亮点 + 覆盖绘图区的透明命中层（放最后，位于最上层）
    parts.push('<line class="mc-cursor" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '" style="display:none"/>');
    parts.push('<circle class="mc-dot" data-k="b" cx="0" cy="0" r="4" stroke="#378ADD" style="display:none"/>');
    parts.push('<circle class="mc-dot" data-k="r" cx="0" cy="0" r="4" stroke="#e8830c" style="display:none"/>');
    if (hasHs) parts.push('<circle class="mc-dot" data-k="h" cx="0" cy="0" r="4" stroke="#7c3aed" style="display:none"/>');
    parts.push('<rect class="mc-hit" x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + (H - T - B) + '"/>');
    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet">' + parts.join('') + '</svg>';

    // 鼠标/触摸跟随：按横坐标反算最近交易日，浮层展示日期与三条线数值
    var tip = el('marginTooltip'), wrap = el('marginChartWrap');
    var cursor = host.querySelector('.mc-cursor');
    var dotB = host.querySelector('.mc-dot[data-k="b"]');
    var dotR = host.querySelector('.mc-dot[data-k="r"]');
    var dotH = host.querySelector('.mc-dot[data-k="h"]');
    function hideMarginTip() {
      if (tip) tip.hidden = true;
      if (cursor) cursor.style.display = 'none';
      [dotB, dotR, dotH].forEach(function (dot) { if (dot) dot.style.display = 'none'; });
    }
    function showMarginTipAt(ev) {
      if (!tip || !wrap || !n) return;
      var vx = chartLocalX(ev, host, W);
      var idx = Math.round((vx - L) / ((W - L - R) || 1) * (n - 1));
      if (idx < 0) idx = 0;
      if (idx >= n) idx = n - 1;
      var rv = ratio.length > idx ? ratio[idx] : null;
      var hv = hasHs ? hsVals[idx] : null;
      var html = '<div class="tt-date">' + esc(dates[idx] || '—') + '</div>' +
        '<div class="tt-row"><span>融资余额</span><b>' + num(bal[idx], 0) + ' 亿元</b></div>';
      html += '<div class="tt-row"><span>占比</span><b>' + (rv != null ? num(rv, 2) + '%' : '—') + '</b></div>';
      if (typeof hv === 'number') html += '<div class="tt-row"><span>沪深300</span><b>' + num(hv, 0) + ' 点</b></div>';
      tip.innerHTML = html;
      tip.hidden = false;
      var xx = X(idx);
      if (cursor) { cursor.setAttribute('x1', xx); cursor.setAttribute('x2', xx); cursor.style.display = ''; }
      if (dotB) { dotB.setAttribute('cx', xx); dotB.setAttribute('cy', Yb(bal[idx])); dotB.style.display = ''; }
      if (dotR) { if (rv != null) { dotR.setAttribute('cx', xx); dotR.setAttribute('cy', Yr(rv)); dotR.style.display = ''; } else dotR.style.display = 'none'; }
      if (dotH) { if (typeof hv === 'number') { dotH.setAttribute('cx', xx); dotH.setAttribute('cy', Yh(hv)); dotH.style.display = ''; } else dotH.style.display = 'none'; }
      placeTipSafe(tip, wrap, chartClientX(ev));
      tip.style.top = '8px';
    }
    host.onpointermove = showMarginTipAt;
    host.onpointerdown = showMarginTipAt;
    host.ontouchmove = showMarginTipAt;
    host.ontouchstart = showMarginTipAt;
    host.onmouseleave = hideMarginTip;
  }

  /* 每日融资余额监控：逐日柱状图，高度=当日融资余额（亿元），颜色=较前一日净买入（红涨绿跌）。
   * 时间区间独立切换（近1月21 / 近3月63 / 近半年121 / 近1年242 交易日，默认近1年）。
   * 数据源与上方折线图同源（/api/market/margin 的 dates + fin_balance），不额外请求。 */
  function drawMarginDailyChart(d) {
    var host = el('marginDailyChart');
    if (!host) return;
    var oldTip = el('marginDailyTooltip');
    if (oldTip) oldTip.hidden = true;
    var allBal = d.fin_balance || [], allDates = d.dates || [];
    if (!allBal.length) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }
    var days = parseInt(MARGIN.mdScale, 10) || 242;
    var start = Math.max(0, allBal.length - days);
    var bal = allBal.slice(start), dates = allDates.slice(start);
    var n = bal.length;
    if (!n) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }

    var W = 700, H = 300, L = 58, R = 16, T = 24, B = 42;
    var pw = W - L - R, ph = H - T - B;
    // 纵轴从 0 起（柱状图语义：柱子高度=融资余额绝对水平），顶部留白
    var vmax = Math.max.apply(null, bal);
    var ytop = Math.ceil(vmax * 1.08 / 1000) * 1000 || 1000;
    function X(i) { return L + (n === 1 ? pw / 2 : pw * (i + 0.5) / n); }
    function Y(v) { return H - B - ph * (v / ytop); }
    var parts = [];
    // 横向网格 + 纵轴刻度
    for (var g = 0; g <= 4; g++) {
      var gv = ytop * g / 4, gy = Y(gv);
      parts.push('<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="#e3e9f4" stroke-width="1"/>');
      parts.push('<text x="' + (L - 6) + '" y="' + (gy + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="#595959">' + num(gv, 0) + '</text>');
    }
    // 每根柱子：高度=当日融资余额；颜色按较前一日净买入方向（红涨绿跌，A股习惯）
    var bw = Math.max(1.5, pw / n * (n > 120 ? 0.82 : 0.66));
    var upCnt = 0, downCnt = 0, sumChg = 0;
    for (var i = 0; i < n; i++) {
      var v = bal[i], prev = i > 0 ? bal[i - 1] : v, chg = v - prev;
      if (chg > 0) upCnt++; else if (chg < 0) downCnt++;
      sumChg += chg;
      var color = chg > 0 ? '#e14040' : (chg < 0 ? '#2fa84f' : '#9aa4b2');
      var x = X(i) - bw / 2, y = Y(v), h = Math.max(0.8, (H - B) - y);
      parts.push('<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) +
        '" height="' + h.toFixed(1) + '" fill="' + color + '" opacity="0.88"/>');
    }
    // 时间刻度：按月份打点，避免密集
    var lastKey = null, tickStep = Math.max(1, Math.ceil(n / (n > 120 ? 10 : 8)));
    for (var k = 0; k < n; k++) {
      var dt = String(dates[k] || '');
      var key = dt.slice(0, 7);
      if (dt && key !== lastKey && (k % tickStep === 0 || k === 0)) {
        lastKey = key;
        parts.push('<text x="' + X(k).toFixed(1) + '" y="' + (H - B + 18) + '" text-anchor="middle" font-size="10" fill="#9aa4b2">' + esc(key.slice(2)) + '</text>');
      }
    }
    // 底轴 + 轴标题
    parts.push('<line x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '" stroke="#cdd6e6"/>');
    parts.push('<text x="' + L + '" y="15" font-size="11" fill="#378ADD">融资余额(亿元)</text>');
    parts.push('<rect x="' + (W - R - 168) + '" y="' + (T - 14) + '" width="10" height="8" fill="#e14040"/><text x="' + (W - R - 154) + '" y="' + (T - 7) + '" font-size="10" fill="#595959">净买入</text>');
    parts.push('<rect x="' + (W - R - 92) + '" y="' + (T - 14) + '" width="10" height="8" fill="#2fa84f"/><text x="' + (W - R - 78) + '" y="' + (T - 7) + '" font-size="10" fill="#595959">净偿还</text>');
    // hover 交互层：竖向光标 + 当前柱高亮框 + 覆盖绘图区的透明命中层
    parts.push('<line class="md-cursor" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '" style="display:none"/>');
    parts.push('<rect class="md-hl" x="0" y="0" width="' + bw.toFixed(1) + '" height="0" style="display:none"/>');
    parts.push('<rect class="md-hit" x="' + L + '" y="' + T + '" width="' + pw + '" height="' + ph + '"/>');
    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="每日融资余额柱状图">' + parts.join('') + '</svg>';

    // 鼠标/触摸跟随：按横坐标反算最近交易日，浮层展示日期、融资余额、较前一日净买入/净偿还
    var tip = el('marginDailyTooltip'), wrap = el('marginDailyChartWrap');
    var cursor = host.querySelector('.md-cursor'), hl = host.querySelector('.md-hl');
    function hideDailyTip() {
      if (tip) tip.hidden = true;
      if (cursor) cursor.style.display = 'none';
      if (hl) hl.style.display = 'none';
    }
    function showDailyTipAt(ev) {
      if (!tip || !wrap || !n) return;
      var vx = chartLocalX(ev, host, W);
      var idx = Math.round((vx - L) / (pw || 1) * n - 0.5);
      if (idx < 0) idx = 0;
      if (idx >= n) idx = n - 1;
      var v = bal[idx], prev = idx > 0 ? bal[idx - 1] : null;
      var chg = prev == null ? null : v - prev;
      var html = '<div class="tt-date">' + esc(dates[idx] || '—') + '</div>' +
        '<div class="tt-row"><span>融资余额</span><b>' + num(v, 0) + ' 亿元</b></div>';
      if (chg == null) {
        html += '<div class="tt-row"><span>较前一日</span><small>—</small></div>';
      } else {
        var cls = chg > 0 ? 'up' : (chg < 0 ? 'down' : '');
        var tag = chg > 0 ? '净买入' : (chg < 0 ? '净偿还' : '持平');
        html += '<div class="tt-row"><span>较前一日</span><small class="' + cls + '">' +
          signed(chg, 1) + ' 亿元（' + tag + '）</small></div>';
      }
      tip.innerHTML = html;
      tip.hidden = false;
      var xx = X(idx), yy = Y(v);
      if (cursor) { cursor.setAttribute('x1', xx); cursor.setAttribute('x2', xx); cursor.style.display = ''; }
      if (hl) {
        hl.setAttribute('x', (xx - bw / 2).toFixed(1));
        hl.setAttribute('y', yy.toFixed(1));
        hl.setAttribute('height', Math.max(0.8, (H - B) - yy).toFixed(1));
        hl.style.display = '';
      }
      placeTipSafe(tip, wrap, chartClientX(ev));
      tip.style.top = '8px';
    }
    host.onpointermove = showDailyTipAt;
    host.onpointerdown = showDailyTipAt;
    host.ontouchmove = showDailyTipAt;
    host.ontouchstart = showDailyTipAt;
    host.onmouseleave = hideDailyTip;

    var foot = el('marginDailyFoot');
    if (foot) {
      var lastBal = bal[n - 1];
      var scaleLabel = ({ '21': '近1月', '63': '近3月', '121': '近半年', '242': '近1年' })[String(MARGIN.mdScale)] || '近1年';
      foot.textContent = scaleLabel + '（' + dates[0] + ' ~ ' + dates[n - 1] + '，共 ' + n + ' 个交易日）｜最新融资余额 ' + num(lastBal, 0) +
        ' 亿元｜区间累计净买入 ' + signed(sumChg, 0) + ' 亿元｜净买入 ' + upCnt + ' 日 / 净偿还 ' + downCnt + ' 日｜数据 T+1 披露';
    }
  }

  /* =======================================================================
   * 模块：股债长期收益对照（两条归一化全收益曲线叠在同一张图里）
   *   股票线 沪深300全收益 H00300.CSI（中证指数官网，真实全收益指数，末值 6,270）
   *   债券线 默认「万得二级债基 885007.WI」（末值 5,031），
   *          可切「二级债基代理」(80/20 组合) /「纯债基准」(H11001.CSI) 对照。
   *   两线共用 2004-12-31 = 1000 纵轴，区间 2004-12-31~2026-10-16（5,290 交易日）。
   *   曲线由 backend/bond_equity.py 生成的周频静态 JSON 提供，按周取最后一个交易日绘制。
   * ===================================================================== */
  var BE = { data: null, mode: 'wind' };
  var BE_C = { eq: '#1F3864', ot: '#8C9FD8' };
  var BE_META = {
    wind:  { key: 'wind',   name: '万得二级债基(885007.WI)', short: '万得二级债基',
             legend: '万得二级债基 885007.WI',
             code: '885007.WI',     last: 'wind_last',   cagr: 'wind_cagr' },
    proxy: { key: 'proxy',  name: '二级债基代理(80/20)',     short: '二级债基代理',
             legend: '二级债基代理 80/20',
             code: '80/20 组合',     last: 'proxy_last',  cagr: 'proxy_cagr' },
    bond:  { key: 'bond',   name: '中证全债',                short: '中证全债',
             legend: '中证全债（H11001.CSI）',
             code: 'H11001.CSI',     last: 'bond_last',   cagr: 'bond_cagr' }
  };

  function beFmt(v) {
    if (v == null || isNaN(v)) return '—';
    return String(Math.round(Number(v))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function beMeta(d) {
    var m = BE_META[BE.mode] || BE_META.wind;
    return {
      key: m.key, name: m.name, short: m.short, legend: m.legend, code: m.code,
      last: d[m.last], cagr: d[m.cagr]
    };
  }

  async function loadBondEquity(force) {
    if (BE.data && !force) { renderBondEquity(BE.data); return; }
    var box = el('bondEquityStats');
    if (box && !BE.data) box.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/bond-equity', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok || !d.dates || !d.dates.length) throw new Error(d.error || '数据为空');
      BE.data = d;
      renderBondEquity(d);
    } catch (e) {
      console.error('loadBondEquity', e);
      setBarError('bondEquityStatus', e.message || String(e));
      if (box) box.innerHTML = '<span class="loading">股债曲线加载失败</span>';
    }
  }
  window.loadBondEquity = function (force) { return loadBondEquity(force); };

  function renderBondEquity(d) {
    var m = beMeta(d);
    var ot = d[m.key] || [];
    var diff = d.hs300_last - m.last;
    setBar('bondEquityStatus',
      esc(d.last_date) + ' · 股票 ' + beFmt(d.hs300_last) + ' / ' + esc(m.short) + ' ' + beFmt(m.last),
      '基期 ' + esc(d.base_date) + '=1000｜' + d.n_trading_days + ' 个交易日｜' +
      esc(m.code) + '｜更新 ' + esc(d.updated));

    var box = el('bondEquityStats');
    if (box) {
      var items = [
        { k: '沪深300全收益', v: beFmt(d.hs300_last), u: '点', s: '年化 ' + num(d.hs300_cagr, 2) + '%｜H00300.CSI' },
        { k: m.short, v: beFmt(m.last), u: '点', s: '年化 ' + num(m.cagr, 2) + '%｜' + m.code },
        { k: '两线之差', v: (diff > 0 ? '+' : '') + beFmt(diff), u: '点', s: '股票' + (diff > 0 ? '领先' : '落后') + '，' + num(d.years, 1) + ' 年累计' },
        { k: '股票 / ' + m.short, v: num(d.hs300_last / m.last, 2), u: '倍', s: '同基期 1000 的累计回报之比' }
      ];
      box.innerHTML = items.map(function (x) {
        return '<div class="ipo-stat"><div class="k">' + esc(x.k) + '</div>' +
          '<div class="v">' + esc(x.v) + (x.u ? '<small>' + esc(x.u) + '</small>' : '') + '</div>' +
          '<div class="s">' + esc(x.s) + '</div></div>';
      }).join('');
    }
    drawBondEquityChart(d);
    var foot = el('bondEquityFoot');
    if (foot) {
      foot.textContent = '数据来源：中证指数官网（H00300.CSI / H11001.CSI）、万得（885007.WI）；' +
        d.base_date + ' 至 ' + d.last_date + '，' + d.n_trading_days + ' 个交易日，周频 ' +
        d.dates.length + ' 点｜' + (d.note || '历史统计不代表未来表现，不构成投资建议。');
    }
  }

  function drawBondEquityChart(d) {
    var host = el('bondEquityChart');
    if (!host) return;
    var wrap = el('bondEquityChartWrap');
    var W = Math.max(320, Math.round((wrap && wrap.clientWidth) || 900));
    var H = W < 600 ? 270 : 370;
    var L = 58, R = 72, T = 36, B = 38;
    var dates = d.dates || [], eq = d.hs300 || [], m = beMeta(d), ot = d[m.key] || [];
    if (!dates.length || !eq.length || !ot.length) {
      host.innerHTML = '<span class="loading">暂无数据</span>'; return;
    }
    var n = Math.min(dates.length, eq.length, ot.length), li = n - 1;
    var narrow = W < 600;
    // 窄屏：年份标签改每 4 年一格、图例用短名，避免 12 个年份挤成一团 / 图例冲出右边界
    var yearStep = (W - L - R) < 520 ? 4 : 2;
    var maxV = Math.max.apply(null, eq.slice(0, n).concat(ot.slice(0, n)));
    // 纵轴与参考图同尺（1,000 起、每 1,000 一格），上限按历史峰值自适应但封顶 9,000，
    // 避免顶部大片留白把曲线压扁。
    var yMax = Math.min(9000, Math.max(7000, Math.ceil(maxV * 1.04 / 1000) * 1000));
    function X(i) { return L + (W - L - R) * (n > 1 ? i / (n - 1) : 0); }
    function Y(v) { return H - B - (H - T - B) * v / yMax; }
    var p = [];
    // 横向网格 + 左侧刻度（1,000 ~ yMax，统一刻度）
    for (var v = 1000; v <= yMax; v += 1000) {
      var y = Y(v);
      p.push('<line class="be-grid" x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R) + '" y2="' + y.toFixed(1) + '"/>');
      p.push('<text class="be-txt" x="' + (L - 8) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end">' + beFmt(v) + '</text>');
    }
    // 年份竖线 + 偶数年标签
    var lastYear = null;
    for (var i = 0; i < n; i++) {
      var yr = String(dates[i]).slice(0, 4);
      if (yr && yr !== lastYear) {
        lastYear = yr;
        var xv = X(i);
        if (+yr % yearStep === 0) {
          p.push('<line class="be-grid" x1="' + xv.toFixed(1) + '" y1="' + T + '" x2="' + xv.toFixed(1) + '" y2="' + (H - B) + '"/>');
          p.push('<text class="be-txt" x="' + xv.toFixed(1) + '" y="' + (H - 13) + '" text-anchor="middle">' + yr + '</text>');
        }
      }
    }
    p.push('<line class="be-axis" x1="' + L + '" y1="' + (H - B) + '" x2="' + (W - R) + '" y2="' + (H - B) + '"/>');
    p.push('<text class="be-txt" x="' + L + '" y="' + (H - B - 8) + '" text-anchor="start">' +
      (narrow ? '指数（基期=1000）' : '指数（' + esc(d.base_date) + ' = 1000）') + '</text>');
    // 图例（窄屏用短名，第二项起点左移，保证不冲出 viewBox 右边界）
    var legX2 = narrow ? L + 150 : L + 236;
    p.push('<line x1="' + (L + 6) + '" y1="15" x2="' + (L + 30) + '" y2="15" stroke="' + BE_C.eq + '" stroke-width="2.4"/>' +
      '<text class="be-txt" x="' + (L + 36) + '" y="19">' +
      (narrow ? '沪深300全收益' : '沪深300全收益（H00300.CSI）') + '</text>');
    p.push('<line x1="' + legX2 + '" y1="15" x2="' + (legX2 + 24) + '" y2="15" stroke="' + BE_C.ot + '" stroke-width="2.4"/>' +
      '<text class="be-txt" x="' + (legX2 + 30) + '" y="19">' +
      (narrow ? esc(m.short) : esc(m.legend)) + '</text>');
    // 两条曲线
    var eqPts = [], otPts = [];
    for (var j = 0; j < n; j++) {
      eqPts.push(X(j).toFixed(1) + ',' + Y(eq[j]).toFixed(1));
      otPts.push(X(j).toFixed(1) + ',' + Y(ot[j]).toFixed(1));
    }
    p.push('<polyline points="' + otPts.join(' ') + '" fill="none" stroke="' + BE_C.ot + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
    p.push('<polyline points="' + eqPts.join(' ') + '" fill="none" stroke="' + BE_C.eq + '" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>');
    // 末点 + 右侧末值标注
    [[eq[li], BE_C.eq, -8], [ot[li], BE_C.ot, 14]].forEach(function (z) {
      var yy = Math.max(T + 12, Math.min(H - B - 6, Y(z[0])));
      p.push('<circle cx="' + X(li).toFixed(1) + '" cy="' + Y(z[0]).toFixed(1) + '" r="3.4" fill="' + z[1] + '"/>');
      p.push('<text x="' + (W - R + 6) + '" y="' + (yy + z[2] / 2).toFixed(1) +
        '" text-anchor="start" font-size="11.5" font-weight="600" fill="' + z[1] + '">' + beFmt(z[0]) + '</text>');
    });
    // hover 竖线 + 命中区
    p.push('<line class="be-marker" x1="0" y1="' + T + '" x2="0" y2="' + (H - B) + '" style="display:none"/>');
    p.push('<rect class="be-hit" x="' + L + '" y="' + T + '" width="' + (W - L - R) + '" height="' + (H - T - B) + '"/>');
    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet">' + p.join('') + '</svg>';

    // 悬停：按最近周点显示两条线的数值与差值
    var svg = host.querySelector('svg'), hit = host.querySelector('.be-hit'),
        marker = host.querySelector('.be-marker'), tip = el('bondEquityTooltip');
    if (!svg || !hit || !tip) return;
    hit.addEventListener('mousemove', function (ev) {
      var r = svg.getBoundingClientRect();
      var vx = (ev.clientX - r.left) / r.width * W;
      var idx = Math.round((vx - L) / (W - L - R) * (n - 1));
      idx = Math.max(0, Math.min(li, idx));
      tip.hidden = false;
      tip.innerHTML = '<b>' + esc(dates[idx]) + '</b><br>沪深300全收益 ' + beFmt(eq[idx]) +
        '<br>' + esc(m.short) + ' ' + beFmt(ot[idx]) + '<br>两线之差 ' + beFmt(eq[idx] - ot[idx]);
      var wr = wrap.getBoundingClientRect();
      tip.style.left = (ev.clientX - wr.left) + 'px';
      tip.style.top = (ev.clientY - wr.top) + 'px';
      if (marker) {
        var mx = X(idx).toFixed(1);
        marker.setAttribute('x1', mx); marker.setAttribute('x2', mx);
        marker.style.display = '';
      }
    });
    hit.addEventListener('mouseleave', function () {
      tip.hidden = true;
      if (marker) marker.style.display = 'none';
    });
  }

  // ---- ETF 资金流向 ----
  async function loadEtfFlow(force) {
    if (ETF.data && !force) { renderEtf(ETF.data); return; }
    var box = el('etfStats');
    if (box && !ETF.data) box.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/etf-flow', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      ETF.data = d; renderEtf(d);
    } catch (e) {
      console.error('loadEtfFlow', e);
      if (box) box.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      setBarError('etfStatus', e.message);
    }
  }
  window.loadMarketEtfFlow = function (force) { loadEtfFlow(force); };
  function renderEtf(d) {
    var box = el('etfStats');
    if (box) {
      var wn = d.wide_net_yi || 0;
      var tn = d.total_net_est_yi || 0;
      var up = d.up_count || 0, down = d.down_count || 0;
      var cards = [
        { k: '全市场ETF成交额', v: num(d.total_amount_yi, 0), u: '亿元', s: (d.count || 0) + ' 只' },
        { k: '涨/跌家数', v: up + '/' + down, u: '只', s: '平均 ' + (d.avg_chg || 0) + '%', cls: (d.avg_chg || 0) > 0 ? 'up' : 'down' },
        { k: '宽基样本净流入估算', v: signed(wn, 2), u: '亿元', s: (d.wide_count || 0) + ' 只·均' + (d.wide_chg || 0) + '%', cls: wn > 0 ? 'up' : 'down' },
        { k: '全市场净流入估算', v: signed(tn, 2), u: '亿元', s: '涨' + up + '跌' + down + '（估算）', cls: tn > 0 ? 'up' : 'down' }
      ];
      box.innerHTML = cards.map(statCard).join('');
    }
    renderFundTop(d.top || [], 'etfTop', 'net_yi');
    var foot = el('etfFoot');
    if (foot) foot.textContent = '数据更新：' + (d.updated || '-') + '｜' + (d.note || '');
    setBar('etfStatus',
      esc(d.snapshot_trade_date || '-') + ' · 全市场ETF成交 ' + num(d.total_amount_yi, 0) + ' 亿元',
      '净流入估算 ' + signed(d.total_net_est_yi, 2) + ' 亿元｜数据更新 ' + esc(d.updated || '-'));
  }

  // ---- 股票回购 ----
  async function loadRepurchase(force) {
    if (REPU.data && !force) { renderRepurchase(REPU.data); return; }
    var box = el('repurchaseStats');
    if (box && !REPU.data) box.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/repurchase', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      REPU.data = d; renderRepurchase(d);
    } catch (e) {
      console.error('loadRepurchase', e);
      if (box) box.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      setBarError('repurchaseStatus', e.message);
    }
  }
  window.loadMarketRepurchase = function (force) { loadRepurchase(force); };
  function renderRepurchase(d) {
    var box = el('repurchaseStats');
    if (box) {
      var top0 = (d.top_done && d.top_done[0]) || {};
      var cards = [
        { k: '近7日公告的回购计划', v: num(d.recent7_plan_yi, 0), u: '亿元(上限)', s: d.recent7_count + ' 条公告' },
        { k: '累计计划回购金额', v: num(d.total_plan_yi, 0), u: '亿元', s: d.total_count + ' 条历史公告' },
        { k: '已回购金额最高', v: num(top0.amount_yi || 0, 0), u: '亿元', s: '最高：' + (top0.name || '-') }
      ];
      box.innerHTML = cards.map(statCard).join('');
    }
    renderFundTop(d.top_done || [], 'repurchaseTop', 'amount_yi');
    var foot = el('repurchaseFoot');
    if (foot) foot.textContent = '数据更新：' + (d.updated || '-') + '｜' + (d.note || '');
    setBar('repurchaseStatus',
      '近7日公告的回购计划 ' + num(d.recent7_plan_yi, 0) + ' 亿元（' + num(d.recent7_count, 0) + ' 条公告）',
      '累计计划 ' + num(d.total_plan_yi, 0) + ' 亿元｜数据更新 ' + esc(d.updated || '-'));
  }

  // ---- 股东减持榜单（前十大减持公司）----
  async function loadReduce(force) {
    if (REDU.data && !force) { renderReduce(REDU.data); return; }
    var box = el('reduceStats');
    if (box && !REDU.data) box.innerHTML = '<span class="loading">数据加载中…</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/reduce', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      REDU.data = d; renderReduce(d);
    } catch (e) {
      console.error('loadReduce', e);
      if (box) box.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      setBarError('reduceStatus', e.message);
    }
  }
  window.loadMarketReduce = function (force) { loadReduce(force); };
  function renderReduce(d) {
    var box = el('reduceStats');
    if (box) {
      var cards = [
        { k: '样本减持公告', v: num(d.sample_records, 0), u: '条', s: '涉及 ' + num(d.company_count, 0) + ' 家公司' },
        { k: '样本减持总额', v: num(d.total_reduce_amount_yi, 1), u: '亿元', s: '实际价优先 · 收盘价估算' },
        { k: '榜首减持金额', v: num((d.top_companies[0] || {}).amount_yi || 0, 1), u: '亿元', s: '最高：' + ((d.top_companies[0] || {}).name || '-') }
      ];
      box.innerHTML = cards.map(statCard).join('');
    }
    var host = el('reduceTop');
    if (host) {
      if (!d.top_companies || !d.top_companies.length) {
        host.innerHTML = '';
      } else {
        var head = '<thead><tr>'
          + '<th class="rk">#</th><th>代码</th><th>名称</th>'
          + '<th class="num">减持股数<br><small>(万股)</small></th>'
          + '<th class="num">减持金额<br><small>(亿元)</small></th>'
          + '<th class="num">其中董监高<br><small>(亿元)</small></th>'
          + '<th class="num">回购金额<br><small>(亿元·绿)</small></th>'
          + '<th>主要减持股东</th><th>最新公告</th></tr></thead>';
        var maxAmt = (d.top_companies[0] || {}).amount_yi || 1;
        var body = '<tbody>' + d.top_companies.map(function (c) {
          var rk = c.rank;
          var badge = rk <= 3 ? ' rk-' + rk : '';
          var amt = c.amount_yi || 0;
          var w = Math.max(6, amt / maxAmt * 100);
          var insAmt = c.insider_amount_yi;
          var insTitle = '仅董监高及关联人（本自然年实际成交），明细见「减持公司」页；与本列差异大说明减持以大股东/机构为主';
          var insCell;
          if (insAmt == null) insCell = '<span class="rp-none" title="董监高口径数据未就绪">—</span>';
          else insCell = '<span title="' + esc(insTitle) + '" style="cursor:help">' + num(insAmt, 2) + '</span>';
          var done = c.repurchase_done_yi || 0, plan = c.repurchase_plan_yi || 0;
          var rpTitle = '回购状态：' + (c.repurchase_status || '-');
          var rpCell;
          if (done > 0) rpCell = '<b class="rp-done" title="' + esc(rpTitle) + '">' + num(done, 2) + '</b>';
          else if (plan > 0) rpCell = '<span class="rp-plan" title="' + esc(rpTitle) + '">拟' + num(plan, 1) + '</span>';
          else rpCell = '<span class="rp-none" title="暂无回购计划/实施">—</span>';
          return '<tr>'
            + '<td class="rk"><span class="rk-badge' + badge + '">' + rk + '</span></td>'
            + '<td class="code">' + esc(c.code) + '</td>'
            + '<td class="nm">' + esc(c.name) + '</td>'
            + '<td class="num">' + num(c.shares_wan, 1) + '</td>'
            + '<td class="num amt"><span class="amt-cell"><i class="amt-bar" style="width:' + w.toFixed(1) + '%"></i><b>' + num(amt, 2) + '</b></span></td>'
            + '<td class="num">' + insCell + '</td>'
            + '<td class="num rp">' + rpCell + '</td>'
            + '<td class="holder"><span class="holder-txt" title="' + esc(c.main_holder) + '">' + esc(c.main_holder) + '</span></td>'
            + '<td class="dt">' + esc(c.notice_date || '-') + '</td>'
            + '</tr>';
        }).join('') + '</tbody>';
        host.innerHTML = head + body;
      }
    }
    var foot = el('reduceFoot');
    if (foot) foot.textContent = '数据更新：' + (d.updated || '-') + '｜' + (d.note || '');
    setBar('reduceStatus',
      '减持样本 ' + num(d.sample_records, 0) + ' 条 · 涉及 ' + num(d.company_count, 0) + ' 家公司',
      '总额(全部股东) ' + num(d.total_reduce_amount_yi, 1) + ' 亿元｜数据更新 ' + esc(d.updated || '-'));
  }

  /* ---- 年内高管（董监高）减持公司清单 ----
   * 清单一次取回，排序、搜索和分页在本站完成。逐笔明细按公司和年份读取。
   */
  var IR = { data: null, rows: [], shown: 50, key: 'amount_wan', dir: 'desc',
             q: '', open: {}, details: {} };
  var IR_PAGE = 50;
  /* 切页「零等待」：清单接口约 373KB（gzip 后约 67KB），TTFB 只有几十毫秒，等待几乎全在传输。
     ① 用户即将进入时预取并提前渲染到（可能隐藏的）表格 → 点击页签即同步可见；
     ② 同一会话用 sessionStorage 缓存（stale-while-revalidate）→ 刷新 / 重开页也秒开，
        后台静默校验一次，数据有变才重渲染。缓存只是加速手段，不写库、不新增统计埋点。 */
  var IR_CACHE_KEY = 'dy_ir_list_v2';
  var IR_CACHE_TTL = 6 * 3600 * 1000;   // 与服务端 6 小时缓存对齐
  var _irFetching = null;               // 共享 in-flight Promise：预取 / 点击 / 登录态复查 / 缓存校验不重复发请求
  var _irPrefetchDone = false;

  function irCsvCell(v) {
    var s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function irFiltered() {
    var q = IR.q.trim().toLowerCase();
    var arr = IR.rows.filter(function (c) {
      if (!q) return true;
      return (c.code || '').toLowerCase().indexOf(q) >= 0
        || (c.name || '').toLowerCase().indexOf(q) >= 0
        || (c.main_person || '').toLowerCase().indexOf(q) >= 0
        || (c.main_position || '').toLowerCase().indexOf(q) >= 0
        || (c.persons || []).join(',').toLowerCase().indexOf(q) >= 0;
    });
    var sign = IR.dir === 'asc' ? 1 : -1;
    arr.sort(function (a, b) {
      var x, y;
      if (IR.key === 'last_date') { x = a.last_date || ''; y = b.last_date || ''; }
      else { x = Number(a[IR.key]) || 0; y = Number(b[IR.key]) || 0; }
      if (x === y) return 0;
      return (x < y ? -1 : 1) * sign;
    });
    return arr;
  }
  function renderIRStats(s) {
    var box = el('irStats'); if (!box) return;
    var cards = [
      { k: '涉及公司', v: num(s.company_count, 0), u: '家', s: '年内发生过高管减持' },
      { k: '董监高人数', v: num(s.person_count, 0), u: '人', s: '按董监高本人去重' },
      { k: '减持笔数', v: num(s.record_count, 0), u: '笔', s: '逐笔变动记录' },
      { k: '合计减持金额', v: num(s.total_amount_yi, 1), u: '亿元', s: '逐笔成交金额求和' },
      { k: '统计区间', v: s.date_from || '-', u: '', s: '至 ' + (s.date_to || '-') }
    ];
    box.innerHTML = cards.map(statCard).join('');
  }
  function irDetailHTML(code, expectedCount) {
    var entry = IR.details[code];
    if (!entry) return '<div class="loading">正在读取逐笔明细…</div>';
    var note = '';
    if (entry.error) note = '<p class="note" role="status">' + esc(entry.error)
      + ' <button type="button" class="ir-more" data-ir-retry="' + esc(code) + '">重试</button></p>';
    if (!entry.records) return note || '<div class="loading">正在读取逐笔明细…</div>';
    var list = entry.records;
    if (entry.source) note += '<p class="note">' + esc(entry.source) + '</p>';
    if (!list.length) return note + '<p class="note">当前明细源未返回该公司本年度的逐笔记录。</p>';
    if (expectedCount != null && list.length !== expectedCount)
      note += '<p class="note">清单汇总 ' + esc(expectedCount) + ' 笔，本次明细源返回 ' + list.length + ' 笔。</p>';
    var h = note + '<h4>' + esc(code) + ' · 年内董监高减持逐笔记录（' + list.length + ' 笔）</h4>'
      + '<table class="ir-detail-tbl"><thead><tr>'
      + '<th>变动日期</th><th>变动人</th><th>董监高 / 职务</th><th>关系</th>'
      + '<th class="num">股数(万股)</th><th class="num">均价(元)</th>'
      + '<th class="num">金额(万元)</th><th>变动原因</th>'
      + '<th class="num">变动后持股(万股)</th></tr></thead><tbody>';
    list.forEach(function (d) {
      h += '<tr><td>' + esc(d.date) + '</td><td>' + esc(d.person || '-') + '</td>'
        + '<td>' + esc((d.dse || '-') + ' · ' + (d.position || '-')) + '</td>'
        + '<td>' + esc(d.relation || '-') + '</td>'
        + '<td class="num">' + num(d.shares_wan, 2) + '</td>'
        + '<td class="num">' + num(d.price, 2) + '</td>'
        + '<td class="num">' + num(d.amount_wan, 2) + '</td>'
        + '<td>' + esc(d.reason || '-') + '</td>'
        + '<td class="num">' + num(d.end_hold_wan, 2) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }
  function renderIR() {
    var host = el('irTable'); if (!host) return;
    var arr = irFiltered();
    var show = arr.slice(0, IR.shown);
    var head = '<thead><tr>'
      + '<th class="exp"></th><th class="rk">#</th><th>代码</th><th>名称</th>'
      + '<th class="num">笔数</th><th class="num">董监高<br><small>(人)</small></th>'
      + '<th class="num">减持股数<br><small>(万股)</small></th>'
      + '<th class="num">净减持金额<br><small>(万元)</small></th>'
      + '<th class="num">占总股本<br><small>(%)</small></th>'
      + '<th>减持区间</th><th>主要减持人 / 职务</th>'
      + '<th class="num">期末持股<br><small>(万股)</small></th></tr></thead>';
    var body = '<tbody>';
    show.forEach(function (c, i) {
      var opened = !!IR.open[c.code];
      body += '<tr class="ir-row" data-code="' + esc(c.code) + '" title="点击展开 / 收起逐笔明细">'
        + '<td class="exp"><button type="button" class="ir-toggle" aria-label="' + esc(c.name)
        + '逐笔明细" aria-expanded="' + opened + '">' + (opened ? '▾' : '▸') + '</button></td>'
        + '<td class="rk">' + (i + 1) + '</td>'
        + '<td class="code">' + esc(c.code) + '</td>'
        + '<td class="nm">' + esc(c.name) + '</td>'
        + '<td class="num">' + num(c.count, 0) + '</td>'
        + '<td class="num">' + num(c.person_count, 0) + '</td>'
        + '<td class="num">' + num(c.shares_wan, 1) + '</td>'
        + '<td class="num amt">' + num(c.amount_wan, 1) + '</td>'
        + '<td class="num">' + num(c.ratio_pct, 2) + '</td>'
        + '<td>' + esc(c.first_date || '-') + ' → ' + esc(c.last_date || '-') + '</td>'
        + '<td><span class="person" title="'
        + esc((c.main_person || '-') + ' · ' + (c.main_position || '-')) + '">'
        + esc(c.main_person || '-') + '</span><span class="pos"> · '
        + esc(c.main_position || '-') + '</span></td>'
        + '<td class="num">' + num(c.end_hold_wan, 1) + '</td></tr>';
      if (opened) {
        body += '<tr class="ir-detail-row"><td colspan="12"><div class="ir-detail-box">'
          + irDetailHTML(c.code, c.count) + '</div></td></tr>';
      }
    });
    body += '</tbody>';
    var focused = host.contains(document.activeElement) && document.activeElement.closest('.ir-row');
    host.innerHTML = head + body;
    if (focused) host.querySelector('.ir-row[data-code="' + CSS.escape(focused.dataset.code) + '"] button')?.focus({preventScroll:true});
    var info = el('irInfo');
    if (info) info.textContent = '共 ' + arr.length + ' 家 · 已显示 ' + show.length + ' 家'
      + (IR.q ? '（已筛选）' : '');
    var more = el('irMore');
    if (more) {
      more.hidden = show.length >= arr.length;
      more.textContent = '显示更多（剩余 ' + (arr.length - show.length) + ' 家）';
    }
  }
  function toggleIRDetail(code) {
    if (IR.open[code]) { delete IR.open[code]; renderIR(); return; }
    IR.open[code] = true;
    renderIR();
    return irLoadDetail(code);
  }
  async function irLoadDetail(code) {
    var entry = IR.details[code] || (IR.details[code] = {});
    if (entry.loading) return;
    entry.loading = true;
    entry.error = '';
    try {
      var query = new URLSearchParams({code: code, year: IR.data.year});
      var r = await window.publicMarketFetch('/api/local/insider-records?' + query, {cache:'no-store'});
      var d = await r.json();
      if (!r.ok || d.ok !== true || !Array.isArray(d.records)) throw new Error(d.message || '明细源暂不可用');
      entry.records = d.records;
      var info = [];
      if (d.source) info.push('来源 ' + d.source);
      if (d.as_of && d.records.length) info.push('最近一笔变动 ' + d.as_of);
      var fetched = Number(r.headers.get('X-Feed-Fetched') || d.fetched);
      if (Number.isFinite(fetched) && fetched > 0) {
        var stamp = new Date(fetched * 1000).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false});
        info.push('本站上次取得数据 ' + stamp + '（北京时间）');
      }
      if ((r.headers.get('X-Feed-State') || d.state) === 'offline') info.push('数据源连接失败，显示已保存明细');
      entry.source = info.join(' · ');
    } catch (e) {
      entry.error = (entry.records ? '更新失败，保留上次明细。' : '逐笔明细读取失败。') + e.message;
    } finally {
      entry.loading = false;
      if (IR.details[code] === entry && IR.open[code]) renderIR();
    }
  }
  function irExportCSV() {
    var arr = irFiltered();
    if (!arr.length) return;
    var cols = [
      ['code', '代码'], ['name', '名称'], ['count', '减持笔数'],
      ['person_count', '涉及董监高人数'], ['shares_wan', '净减持股数(万股)'],
      ['amount_wan', '净减持金额(万元)'], ['ratio_pct', '占总股本(%)'],
      ['first_date', '首次减持'], ['last_date', '最近减持'],
      ['main_person', '主要减持人'], ['main_position', '职务'],
      ['end_hold_wan', '期末持股(万股)'], ['top_reason', '主要变动原因']
    ];
    var lines = [cols.map(function (c) { return c[1]; }).join(',')];
    arr.forEach(function (c) {
      lines.push(cols.map(function (k) { return irCsvCell(c[k[0]]); }).join(','));
    });
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '年内高管减持公司清单_' + ((IR.data && IR.data.year) || new Date().getFullYear()) + '.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }
  function irReadCache() {
    try {
      var box = JSON.parse(sessionStorage.getItem(IR_CACHE_KEY) || 'null');
      if (!box || box.v !== 2 || !box.d || box.d.ok !== true
          || !Array.isArray(box.d.companies) || !box.d.companies.length) return null;
      if (String(box.d.year) !== String(new Date().getFullYear())) return null;
      if (!box.ts || Date.now() - box.ts > IR_CACHE_TTL) return null;
      return box.d;
    } catch (e) { return null; }        // 隐私模式 / 配额异常：直接走网络
  }
  function irWriteCache(d) {
    try { sessionStorage.setItem(IR_CACHE_KEY, JSON.stringify({ v: 2, ts: Date.now(), d: d })); }
    catch (e) { /* 缓存失败不影响功能 */ }
  }
  function irShowLoading() {
    var stats = el('irStats');
    if (stats && !IR.data) stats.innerHTML = '<span class="loading">正在读取年内清单…</span>';
    var host = el('irTable');
    if (host && !IR.data) {
      var s = '<tbody>';
      for (var i = 0; i < 6; i++) s += '<tr class="ir-skel-row"><td colspan="12"><i></i></td></tr>';
      host.innerHTML = s + '</tbody>';
    }
  }
  function irApplyData(d, persist) {
    if (IR.data && d.year !== IR.data.year) {
      IR.open = {};
      IR.details = {};
      IR.shown = IR_PAGE;
    }
    IR.data = d;
    IR.rows = d.companies || [];
    renderIRStats(d.summary || {});
    renderIR();                          // 预取时也直接渲染，切页时无需再做任何工作
    var foot = el('irFoot');
    if (foot) foot.textContent = '数据更新：' + ((d.summary || {}).updated || '-')
      + '｜' + ((d.summary || {}).note || '');
    if (persist) irWriteCache(d);
  }
  /* 一次网络请求共享给所有调用方；服务端首次构建返回 computing 时自动隔 3 秒重试。 */
  function irFetchList(force) {
    if (IR.data && !force) return Promise.resolve(IR.data);
    if (_irFetching) return _irFetching;
    var p = (async function () {
      for (var attempt = 0; attempt < 6; attempt++) {
        var r = await window.publicMarketFetch('/api/market/insider-reduce', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var d = await r.json();
        if (d.computing) {
          await new Promise(function (res) { setTimeout(res, 3000); });
          continue;
        }
        if (!d.ok || !Array.isArray(d.companies)) throw new Error(d.error || '清单数据异常');
        return d;
      }
      throw new Error('清单生成超时，请稍后刷新');
    })();
    _irFetching = p;
    var clear = function () { if (_irFetching === p) _irFetching = null; };
    p.then(clear, clear);
    return p;
  }
  async function loadInsiderReduce(force) {
    if (IR.data && !force) { renderIR(); return; }
    if (!IR.data) irShowLoading();
    try {
      var d = await irFetchList(force);
      irApplyData(d, true);
      if (force) await Promise.all(Object.keys(IR.open).map(irLoadDetail));
    } catch (e) {
      console.error('loadInsiderReduce', e);
      var stats = el('irStats');
      if (!IR.data) {
        if (stats) stats.textContent = '清单读取失败。' + e.message;
        var host = el('irTable');
        if (host) host.replaceChildren();
      } else {
        var foot = el('irFoot');
        if (foot) foot.textContent = '清单更新失败，显示上次数据。' + ((IR.data.summary || {}).updated || '');
      }
    }
  }
  /* 预取：把清单提前备好并渲染到隐藏表格，不改登录态、不触发任何统计。 */
  function irPrefetch() {
    if (_irPrefetchDone) return;
    _irPrefetchDone = true;
    var cached = irReadCache();
    if (cached) {                        // 命中会话缓存：先秒开，再后台校验新鲜度
      irApplyData(cached, false);
      irFetchList(true).then(function (d) { irApplyData(d, true); }).catch(function () {});
      return;
    }
    irFetchList(false).then(function (d) { irApplyData(d, true); }).catch(function () {});
  }
  window.prefetchInsiderReduce = function () { irPrefetch(); };
  function wireIRToolbar() {
    var host = el('irTable');
    if (host) host.addEventListener('click', function (event) {
      var retry = event.target.closest('[data-ir-retry]');
      if (retry) {
        retry.disabled = true;
        retry.textContent = '读取中…';
        irLoadDetail(retry.dataset.irRetry);
        return;
      }
      var row = event.target.closest('tr.ir-row');
      if (row) toggleIRDetail(row.dataset.code);
    });
    var s = el('irSearch');
    if (s) s.addEventListener('input', function () {
      IR.q = s.value || ''; IR.shown = IR_PAGE; renderIR();
    });
    var k = el('irSortKey');
    if (k) k.addEventListener('change', function () {
      IR.key = k.value; IR.shown = IR_PAGE; renderIR();
    });
    var dir = el('irSortDir');
    if (dir) dir.addEventListener('click', function () {
      IR.dir = IR.dir === 'desc' ? 'asc' : 'desc';
      dir.textContent = IR.dir === 'desc' ? '↓ 从高到低' : '↑ 从低到高';
      IR.shown = IR_PAGE; renderIR();
    });
    var ex = el('irExport');
    if (ex) ex.addEventListener('click', irExportCSV);
    var more = el('irMore');
    if (more) more.addEventListener('click', function () {
      IR.shown += IR_PAGE; renderIR();
    });
  }

  // 通用：主力净流入 / 已回购金额 Top 列表（bar + 数值）
  function renderFundTop(list, hostId, key) {
    var host = el(hostId);
    if (!host) return;
    if (!list.length) { host.innerHTML = '<span class="loading">暂无数据</span>'; return; }
    var max = Math.max.apply(null, list.map(function (x) { return Math.abs(x[key] || 0); }));
    if (max <= 0) max = 1;
    host.innerHTML = list.map(function (x) {
      var v = x[key] || 0;
      var w = Math.max(2, Math.abs(v) / max * 100);
      var col = v >= 0 ? '#378ADD' : '#D85A30';
      return '<div class="ft-row"><span class="ft-name" title="' + esc(x.name) + '">' + esc(x.name)
        + '</span><span class="ft-bar"><i style="width:' + w + '%;background:' + col + '"></i></span>'
        + '<span class="ft-val">' + signed(v, 2) + '</span></div>';
    }).join('');
  }

  /* =======================================================================
   * 统一入口 + 事件绑定
   * ===================================================================== */

  window.loadResearchCards = function (force) {
    var current = document.querySelector('.sect.active');
    if (!current) return;
    var loaders = current.id === 's10' ? [loadSectorCap, loadNorthFlow, loadEtfFlow, loadRepurchase]
      : current.id === 's15' ? [window.loadLongTermView, loadMargin, loadObserver, loadWhaleCard, loadFedWatch] : [];
    return Promise.allSettled(loaders.map(function (load) { return load(force === true); }));
  };
  /* 减持公司清单由预取或会话缓存提前备好。 */
  window.loadInsiderReduceView = function (force) {
    var card = el('insiderReduceCard');
    if (!card) return;
    if (IR.data && !force) { renderIR(); return; }   // 已就绪：零请求、即时可见
    return loadInsiderReduce(force);             // 冷启动：复用预取中的同一请求 + 骨架占位
  };
  /* =======================================================================
   * 模块：大事概览（全球财经数据日历，类金十「大事概览」）
   * 列表视图（今天/明天）+ 日历视图（整月格子，点某天看当天明细）
   * ===================================================================== */
  var EV = { data: null, importantOnly: true, loading: false, pending: false,
             view: 'list', month: null, selDate: null, monthData: {}, monthLoading: false,
             currentRows: [], currentDate: '', modal: null };

  function evRegionCls(region) {
    var map = { '美国': 'us', '中国': 'cn', '欧元区': 'eu', '日本': 'jp', '英国': 'uk',
                '德国': 'de', '法国': 'fr', '澳大利亚': 'au', '加拿大': 'ca',
                '韩国': 'kr', '中国香港': 'hk', '中国台湾': 'hk' };
    return map[region] || 'other';
  }
  function evStars(n) {
    var s = ''; for (var i = 1; i <= 3; i++) s += (i <= n ? '★' : '☆');
    return s;
  }
  function _evNowHM() {
    var d = new Date();
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function _evToday() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  /* 当天明细表（列表视图与日历视图选中日共用）；行可点击 → 直接生成分享图（无中间弹窗） */
  function evTableHtml(rows, date, isToday) {
    var nowHM = _evNowHM();
    EV.currentRows = rows;               // 供弹窗按 data-evi 取回行数据
    EV.currentDate = date;
    var html = ['<table class="events-table"><thead><tr>' +
      '<th>时间</th><th>地区</th><th class="ev-th-ev">事件</th><th>重要性</th>' +
      '<th class="ev-th-num">公布</th><th class="ev-th-num">预期</th><th class="ev-th-num">前值</th>' +
      '</tr></thead><tbody>'];
    rows.forEach(function (r, i) {
      var published = r.actual != null;
      var past = isToday && r.t <= nowHM;
      var soon = isToday && !published && !past && r.star >= 2;   // 今天稍后公布的重点事件
      var cls = published ? 'ev-past' : (past ? 'ev-stale' : 'ev-wait');
      if (soon) cls += ' ev-soon';
      html.push('<tr class="' + cls + '" data-evi="' + i + '" title="查看财经事件详情">' +
        '<td class="ev-time">' + esc(r.t) + '</td>' +
        '<td><span class="ev-rg ev-rg-' + evRegionCls(r.region) + '">' + esc(r.region) + '</span></td>' +
        '<td class="ev-event">' + esc(r.event) + (soon ? '<span class="ev-badge">待公布</span>' : '') + '</td>' +
        '<td class="ev-stars" title="重要性 ' + r.star + ' 星">' + evStars(r.star) + '</td>' +
        '<td class="ev-num">' + (published ? '<b>' + esc(String(r.actual)) + '</b>' : '—') + '</td>' +
        '<td class="ev-num">' + (r.forecast == null ? '—' : esc(String(r.forecast))) + '</td>' +
        '<td class="ev-num">' + (r.prev == null ? '—' : esc(String(r.prev))) + '</td>' +
        '</tr>');
    });
    html.push('</tbody></table>');
    return html.join('');
  }

  /* ---------- 事件详情弹窗 + 分享 ---------- */
  function _evSiteUrl() {
    return location.origin + '/?tab=s15&card=events';
  }

  function buildEvModal() {
    if (EV.modal) return EV.modal;
    var mask = document.createElement('div');
    mask.className = 'score-modal';
    mask.id = 'evModal';
    mask.hidden = true;
    mask.innerHTML =
      '<div class="score-modal-card ev-md-card">' +
      '<div class="score-modal-head"><span id="evMdTitle">事件详情</span>' +
      '<button class="score-modal-x" id="evMdClose" type="button">✕</button></div>' +
      '<div class="score-modal-scroll ev-md-body">' +
      '<div class="ev-md-event" id="evMdEvent"></div>' +
      '<div class="ev-md-meta" id="evMdMeta"></div>' +
      '<div class="ev-md-vals" id="evMdVals"></div>' +
      '<div class="ev-md-note">数据源：百度财经日历聚合 · 大事概览</div>' +
      '</div>' +
      '<div class="ev-md-foot">' +
      '<button type="button" class="ev-md-share" id="evMdShare">⤴ 分享</button>' +
      '<button type="button" class="ev-md-close" id="evMdClose2">关闭</button>' +
      '</div></div>';
    document.body.appendChild(mask);
    var toast = document.createElement('div');
    toast.className = 'mkshare-toast';
    document.body.appendChild(toast);
    EV.modal = { mask: mask, event: mask.querySelector('#evMdEvent'), meta: mask.querySelector('#evMdMeta'),
                 vals: mask.querySelector('#evMdVals'), share: mask.querySelector('#evMdShare'),
                 cur: null, toast: toast };
    mask.querySelector('#evMdClose').addEventListener('click', function () { mask.hidden = true; });
    mask.querySelector('#evMdClose2').addEventListener('click', function () { mask.hidden = true; });
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.hidden = true; });
    EV.modal.share.addEventListener('click', function () { if (EV.modal.cur) shareEvent(EV.modal.cur); });
    return EV.modal;
  }

  function evToast(msg) {
    var m = buildEvModal();
    m.toast.textContent = msg;
    m.toast.classList.add('on');
    clearTimeout(evToast._t);
    evToast._t = setTimeout(function () { m.toast.classList.remove('on'); }, 2300);
  }

  function openEventModal(r) {
    if (!r) return;
    var m = buildEvModal();
    m.cur = r;
    m.event.textContent = r.event || '';
    m.meta.innerHTML =
      '<span class="ev-rg ev-rg-' + evRegionCls(r.region) + '">' + esc(r.region || '—') + '</span>' +
      '<span class="ev-md-time">' + esc(r.date || '') + ' ' + esc(r.t || '') + '</span>' +
      '<span class="ev-stars">' + evStars(r.star || 1) + '</span>' +
      (r.actual != null ? '<span class="ev-md-status pub">已公布</span>'
                        : '<span class="ev-md-status wait">' + (r.date === _evToday() && r.t > _evNowHM() ? '稍后公布' : '待公布') + '</span>');
    m.vals.innerHTML =
      '<div class="ev-md-v"><i>公布值</i><b class="' + (r.actual != null ? '' : 'none') + '">' +
      esc(r.actual == null ? '待公布' : String(r.actual)) + '</b></div>' +
      '<div class="ev-md-v"><i>预期值</i><b>' + esc(r.forecast == null ? '—' : String(r.forecast)) + '</b></div>' +
      '<div class="ev-md-v"><i>前值</i><b>' + esc(r.prev == null ? '—' : String(r.prev)) + '</b></div>';
    m.mask.hidden = false;
  }

  function shareEvent(r) {
    var pub = r.actual != null ? String(r.actual) : '待公布';
    var text = '📅 财经大事｜' + (r.date || '') + ' ' + (r.t || '') + ' ' + (r.region || '') + '·' + (r.event || '') +
      '（' + (r.star || 1) + '星）\n公布 ' + pub +
      ' ｜ 预期 ' + (r.forecast == null ? '—' : String(r.forecast)) +
      ' ｜ 前值 ' + (r.prev == null ? '—' : String(r.prev)) +
      '\n详情：' + _evSiteUrl();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(function () { evToast('事件信息已复制，可粘贴到微信/朋友圈分享'); })
        .catch(function () { evToast('复制失败，请手动选择文字复制'); });
    } else {
      evToast('当前浏览器不支持一键分享，请手动复制');
    }
  }

  /* 行点击（列表 + 日历明细共用表格，事件委托一次绑定）
     用户要求：点击时间/事件行直接出分享页（长图预览），不再先弹事件详情弹窗。
     详情弹窗的版式移植进分享长图（见 market_share.js 的 evdetail 块）。 */
  function bindEventRowClick() {
    document.addEventListener('click', function (e) {
      var tr = e.target.closest ? e.target.closest('.events-table tbody tr[data-evi]') : null;
      if (!tr || !EV.currentRows) return;
      var i = +tr.dataset.evi;
      openEventModal(EV.currentRows[i]);   // 直接生成分享长图 + 预览弹窗
    });
  }

  function renderEvents(d) {
    var list = el('eventsList');
    if (!list) return;
    if (!d || !d.ok || !d.days) {
      list.innerHTML = '<span class="loading">财经日历暂不可用：' + esc((d && d.error) || '数据异常') + '</span>';
      return;
    }
    var date = d.today || Object.keys(d.days)[0];
    var rows = (d.days || {})[date] || [];
    if (!rows.length) { list.innerHTML = '<span class="loading">' + esc(date) + ' 暂无日历数据</span>'; return; }
    var shown = EV.importantOnly ? rows.filter(function (r) { return r.star >= 2; }) : rows;
    if (!shown.length) { list.innerHTML = '<span class="loading">「仅看重要」条件下暂无 ≥2 星事件，点开可看全部</span>'; return; }
    list.innerHTML = evTableHtml(shown, date, date === (d.today || ''));

    var pub = rows.filter(function (r) { return r.actual != null; }).length;
    var star2 = rows.filter(function (r) { return r.star >= 2; }).length;
    var foot = el('eventsFoot');
    if (foot) {
      foot.textContent = date + ' 共 ' + rows.length + ' 条事件（重要 ' + star2 +
        ' 条）· 已公布 ' + pub + ' 条 ｜ 数据源：百度财经日历聚合，每 30 分钟自动刷新';
    }
    setBar('eventsStatus', date + ' · ' + rows.length + ' 条事件 · 更新 ' + (d.updated || '').slice(11, 16),
      '数据源：百度财经日历' + (d.replayed ? ' · 源暂不可用，回放最近数据' : ''));
  }

  /* ---------- 日历视图 ---------- */
  function _evMonthShift(ym, delta) {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7) + delta;
    y += Math.floor((m - 1) / 12);
    m = ((m - 1) % 12 + 12) % 12 + 1;
    return y + '-' + ('0' + m).slice(-2);
  }

  function renderCalendar(md) {
    var box = el('eventsCal');
    if (!box) return;
    var ym = EV.month;
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    var days = (md && md.days) || {};
    var first = new Date(y, m - 1, 1);
    var startCol = (first.getDay() + 6) % 7;          // 周一=0
    var ndays = new Date(y, m, 0).getDate();
    var today = _evToday();
    if (!EV.selDate) EV.selDate = (EV.month === today.slice(0, 7)) ? today : ym + '-01';

    var html = ['<div class="ev-cal-grid">'];
    '一二三四五六日'.split('').forEach(function (w) {
      html.push('<div class="ev-cal-wd">' + w + '</div>');
    });
    for (var i = 0; i < startCol; i++) html.push('<div class="ev-cal-cell ev-cal-blank"></div>');
    for (var dnum = 1; dnum <= ndays; dnum++) {
      var date = ym + '-' + ('0' + dnum).slice(-2);
      var rows = days[date] || [];
      // 格子摘要与徽标：全球 ≥2 星重要事件（点击格子看当天全部明细）
      var imp = rows.filter(function (r) { return r.star >= 2; });
      var cls = 'ev-cal-cell';
      if (date === today) cls += ' ev-today';
      if (date === EV.selDate) cls += ' ev-sel';
      html.push('<div class="' + cls + '" data-date="' + date + '">' +
        '<div class="ev-cal-d">' + dnum +
        (imp.length ? '<span class="ev-cal-n" title="重要事件 ' + imp.length + ' 条">' + imp.length + '</span>' : '') +
        '</div>');
      imp.slice(0, 3).forEach(function (r) {
        html.push('<div class="ev-cal-ev' + (r.actual != null ? ' pub' : '') + '" title="' +
          esc(r.t + ' ' + r.region + ' ' + r.event) + '">' +
          '<i>' + esc(r.t) + '</i>' + esc(r.region + '·' + r.event) + '</div>');
      });
      if (imp.length > 3) html.push('<div class="ev-cal-more">+ ' + (imp.length - 3) + ' 条…</div>');
      if (!rows.length) html.push('<div class="ev-cal-none">—</div>');
      html.push('</div>');
    }
    var tail = (startCol + ndays) % 7;
    if (tail) for (var j = tail; j < 7; j++) html.push('<div class="ev-cal-cell ev-cal-blank"></div>');
    html.push('</div>');

    // 选中日明细：全部地区事件（重要过滤开关仍生效）
    var selRows = days[EV.selDate] || [];
    var shown = EV.importantOnly ? selRows.filter(function (r) { return r.star >= 2; }) : selRows;
    html.push('<div class="ev-cal-detail-head"><b>' + EV.selDate + '</b> 共 ' + selRows.length +
      ' 条事件（重要 ' + selRows.filter(function (r) { return r.star >= 2; }).length + ' 条）</div>');
    html.push(shown.length ? evTableHtml(shown, EV.selDate, EV.selDate === today)
                           : '<div class="ev-cal-empty">该日无' + (EV.importantOnly ? ' ≥2 星重要' : '') + '事件</div>');
    box.innerHTML = html.join('');

    box.querySelectorAll('.ev-cal-cell[data-date]').forEach(function (c) {
      c.addEventListener('click', function () {
        EV.selDate = c.dataset.date;
        renderCalendar(md);
      });
    });

    var label = el('evMonthLabel');
    if (label) label.textContent = ym;
    var foot = el('eventsFoot');
    if (foot) {
      foot.textContent = ym + ' 月整月日历 · 数据更新 ' + (md && md.updated ? md.updated.slice(11, 16) : '—') +
        ' ｜ 数据源：百度财经日历聚合，每 30 分钟自动刷新';
    }
    setBar('eventsStatus', ym + ' 月财经日历 · 更新 ' + ((md && md.updated) || '').slice(11, 16),
      '数据源：百度财经日历' + (md && md.replayed ? ' · 源暂不可用，回放最近数据' : ''));
  }

  function switchView(v) {
    EV.view = v;
    var isCal = v === 'cal';
    var list = el('eventsList'), cal = el('eventsCal'), head = el('evCalHead');
    if (list) list.hidden = isCal;
    if (cal) cal.hidden = !isCal;
    if (head) head.hidden = !isCal;
    if (isCal) {
      if (!EV.month) EV.month = _evToday().slice(0, 7);
      if (EV.monthData[EV.month]) renderCalendar(EV.monthData[EV.month]);
      else fetchMonth(EV.month, false);
    } else {
      renderEvents(EV.data);
    }
  }

  var _evMonthReq = 0;   // 月份请求令牌：快速翻月时只有最后一次请求允许渲染，防止旧响应覆盖新视图
  async function fetchMonth(ym, force) {
    var cal = el('eventsCal');
    var tok = ++_evMonthReq;
    if (cal && !EV.monthData[ym]) cal.innerHTML = '<span class="loading">' + esc(ym) + ' 月日历加载中…（首次整月抓取约 10 秒，之后走缓存）</span>';
    try {
      var r = await window.publicMarketFetch('/api/market/events?month=' + encodeURIComponent(ym) + (force ? '&force=1' : ''), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      EV.monthData[ym] = d;
      if (tok === _evMonthReq && EV.view === 'cal' && EV.month === ym) renderCalendar(d);
    } catch (e) {
      console.error('fetchMonth', e);
      if (tok === _evMonthReq && cal && !EV.monthData[ym]) cal.innerHTML = '<span class="loading">日历加载失败：' + esc(e.message) + '</span>';
      if (tok === _evMonthReq) setBarError('eventsStatus', e.message);
    }
  }

  async function loadEvents(force) {
    if (EV.loading) { EV.pending = true; return; }
    if (EV.data && !force) { renderEvents(EV.data); return; }
    var list = el('eventsList');
    if (list && !EV.data) list.innerHTML = '<span class="loading">数据加载中…</span>';
    EV.loading = true;
    try {
      var r = await window.publicMarketFetch('/api/market/events' + (force ? '?force=1' : ''), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      EV.data = d;
      renderEvents(d);
    } catch (e) {
      console.error('loadEvents', e);
      if (list && !EV.data) list.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      setBarError('eventsStatus', e.message);
    } finally {
      EV.loading = false;
      if (EV.pending) { EV.pending = false; loadEvents(false); }
    }
  }
  window.loadMarketEvents = function (force) { return loadEvents(force === true); };

  /* ---------- 美联储利率预期（CME FedWatch，OpenD 网关取数 + 双层缓存） ---------- */
  var FW = { data: null };
  function _fwDays(date) {
    var d = new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((d - today) / 86400000);
  }
  /* 概率配色：鲜艳红蓝系——主流预期用「民主党红」#e8112d，其余区间按排序分配「共和党蓝」梯度 */
  var FW_HOT = '#e8112d';
  var FW_COLORS = ['#1d5ef0', '#3f7df7', '#6fa3fa', '#9dbffb', '#c3d6fc', '#345bb0', '#5a7fd6'];
  function _fwColorMap(meetings) {
    var set = {};
    meetings.forEach(function (m) { m.ranges.forEach(function (r) { set[r.range] = 1; }); });
    var map = {};
    Object.keys(set).sort().forEach(function (k, i) { map[k] = FW_COLORS[i % FW_COLORS.length]; });
    return map;
  }
  function _fwColor(r, isHot, cmap) { return isHot ? FW_HOT : (cmap[r.range] || '#3f7df7'); }
  /* 环形饼图 SVG：ranges 顺序分扇区，12 点钟起始顺时针 */
  function _fwDonut(ranges, cmap) {
    var R = 40, C = 2 * Math.PI * R;
    var total = ranges.reduce(function (s, r) { return s + (r.prob || 0); }, 0) || 1;
    var acc = 0, segs = '', si = 0;
    ranges.forEach(function (r) {
      var frac = (r.prob || 0) / total;
      if (frac <= 0) return;
      var len = frac * C;
      var col = _fwColor(r, r.hot, cmap);
      segs += '<circle cx="52" cy="52" r="' + R + '" fill="none" stroke="' + col +
        '" stroke-width="15" stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) +
        '" stroke-dashoffset="' + (-acc).toFixed(2) + '" transform="rotate(-90 52 52)"><title>' +
        esc(r.range + ' ' + r.prob + '%') + '</title></circle>';
      acc += len; si++;
    });
    if (!segs) segs = '<circle cx="52" cy="52" r="' + R + '" fill="none" stroke="#eef1f6" stroke-width="15"/>';
    return '<svg viewBox="0 0 104 104" role="img" aria-label="概率分布">' + segs + '</svg>';
  }
  function renderFedWatch(d) {
    var list = el('fedList');
    if (!list) return;
    if (!d || !d.ok || !d.meetings || !d.meetings.length) {
      list.innerHTML = '<span class="loading">利率预期暂不可用：' + esc((d && d.error) || '数据异常') + '</span>';
      return;
    }
    var cmap = _fwColorMap(d.meetings);
    var firstIdx = d.meetings.findIndex(function (m) { return _fwDays(m.date) >= 0; });
    if (firstIdx < 0) firstIdx = 0;
    var firstPair = Math.floor(firstIdx / 2);
    /* 一屏两场：每场一个半区（饼图居中 + 图例居中在下），两个半区拼成一个 slide */
    var halves = d.meetings.map(function (m, i) {
      var days = _fwDays(m.date);
      var soon = days >= 0 && days <= 45;
      var top = m.ranges.reduce(function (a, b) { return (b.prob > (a.prob || -1)) ? b : a; }, {});
      var ranges = m.ranges.map(function (r) {
        return { range: r.range, prob: r.prob, hot: top.range === r.range && r.prob === top.prob };
      });
      var lis = ranges.map(function (r) {
        return '<li' + (r.hot ? ' class="hot"' : '') + '><i style="background:' + _fwColor(r, r.hot, cmap) +
          '"></i><b>' + esc(r.range) + '</b><em>' + r.prob + '%</em></li>';
      }).join('');
      return '<div class="fw-half' + (soon ? ' soon' : '') + '">' +
        '<div class="fw-head"><b>' + esc(m.date) + '</b>' +
        (days >= 0 ? '<span class="fw-days">还有 ' + days + ' 天</span>'
                   : '<span class="fw-days past">已过</span>') +
        (i === firstIdx ? '<span class="fw-next">下一次会议</span>' : '') +
        '</div>' +
        '<div class="fw-pie">' + _fwDonut(ranges, cmap) +
        '<span class="fw-pie-c">' + (top.prob != null ? top.prob + '%' : '—') +
        (top.range ? '<small>' + esc(top.range) + '</small>' : '') + '</span></div>' +
        '<ul class="fw-legend">' + lis + '</ul>' +
        '</div>';
    });
    var slides = [], dots = [];
    for (var p = 0; p < Math.ceil(halves.length / 2); p++) {
      slides.push('<div class="fw-slide"><div class="fw-pair">' +
        (halves[p * 2] || '') + (halves[p * 2 + 1] || '') + '</div></div>');
      dots.push('<i data-i="' + p + '"' + (p === firstPair ? ' class="on"' : '') + '></i>');
    }
    var nPairs = dots.length;
    list.innerHTML = '<div class="fw-carousel">' +
      '<div class="fw-track" id="fwTrack">' + slides.join('') + '</div>' +
      '<div class="fw-nav"><button type="button" class="fw-arrow" id="fwPrev" aria-label="上一组">‹</button>' +
      '<div class="fw-dots" id="fwDots">' + dots.join('') + '</div>' +
      '<button type="button" class="fw-arrow" id="fwNext" aria-label="下一组">›</button></div></div>';

    /* 轮播交互：圆点点击 / 箭头 / 滚动同步 / 桌面鼠标拖拽 */
    var track = el('fwTrack');
    var cur = firstPair;
    var sync = function () {
      var w = track.clientWidth;
      /* 卡片迁到 s15 后，首次渲染发生在页面加载时（s15 还是隐藏态），
         此时 clientWidth=0、slide.offsetHeight=0。若照常写死 height=0px，
         切到 s15 又不会自动重算（resize 不触发），轨道被 overflow-y:hidden
         裁成一片空白 —— 美联储卡「展示不出来」的根因。
         隐藏态直接跳过测量：轨道保留 CSS 自然高度，待可见时再由下方逻辑精确设置。 */
      if (!w) return;
      cur = Math.max(0, Math.min(nPairs - 1, Math.round(track.scrollLeft / w)));
      /* 轨道高度跟随当前屏内容：不用最高 slide 把矮屏撑出大片留白 */
      var curSlide = track.children[cur];
      if (curSlide) track.style.height = curSlide.offsetHeight + 'px';
      var ds = list.querySelectorAll('#fwDots i');
      ds.forEach(function (x, i) { x.classList.toggle('on', i === cur); });
      el('fwPrev').disabled = cur <= 0;
      el('fwNext').disabled = cur >= nPairs - 1;
    };
    var go = function (i) {
      track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
    };
    el('fwPrev').addEventListener('click', function () { go(cur - 1); });
    el('fwNext').addEventListener('click', function () { go(cur + 1); });
    list.querySelectorAll('#fwDots i').forEach(function (x) {
      x.addEventListener('click', function () { go(+x.dataset.i); });
    });
    track.addEventListener('scroll', sync, { passive: true });
    var drag = null;
    track.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch') return;   /* 触屏走原生滑动 */
      drag = { x: e.clientX, sl: track.scrollLeft };
      track.setPointerCapture(e.pointerId);
    });
    track.addEventListener('pointermove', function (e) {
      if (drag) track.scrollLeft = drag.sl - (e.clientX - drag.x);
    });
    var endDrag = function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x;
      drag = null;
      if (Math.abs(dx) > 40) go(cur + (dx < 0 ? 1 : -1)); else sync();
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', function () { drag = null; sync(); });
    /* 初始定位到下一场会议；窗口尺寸变化后重新对齐当前 slide */
    requestAnimationFrame(function () {
      track.scrollLeft = firstIdx * track.clientWidth;
      sync();
    });
    if (FW._onResize) window.removeEventListener('resize', FW._onResize);
    FW._onResize = function () {
      if (!track.isConnected) { window.removeEventListener('resize', FW._onResize); FW._onResize = null; return; }
      track.scrollLeft = cur * track.clientWidth;
      sync();
    };
    window.addEventListener('resize', FW._onResize);
    var foot = el('fedFoot');
    if (foot) {
      foot.textContent = '数据更新 ' + (d.updated || '—') +
        (d.replayed ? '（取数源暂不可用，展示最近一次数据）' : '') +
        '（北京时间） ｜ MarketQuill 根据延迟的联邦基金期货报价推算，各场会议分别合计约 100%。每 30 分钟检查';
    }
    var next = d.meetings.find(function (m) { return _fwDays(m.date) >= 0; });
    setBar('fedStatus',
      (next ? '下一次会议 ' + next.date : '利率预期') + (d.replayed ? ' · 回放缓存' : ' · 市场定价'),
      d.replayed ? '报价源暂不可用，展示最近一次数据' : '');
  }
  async function loadFedWatch(force) {
    var list = el('fedList');
    if (!list) return;
    if (FW.data && !force) { renderFedWatch(FW.data); return; }
    try {
      var r = await window.publicMarketFetch('/api/market/fedwatch' + (force ? '?force=1' : ''), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      d.replayed = r.headers.get('X-Feed-State') === 'offline';
      if (d.ok) FW.data = d;
      renderFedWatch(d);
    } catch (e) {
      console.error('loadFedWatch', e);
      if (list && !FW.data) list.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '</span>';
      setBarError('fedStatus', e.message);
    }
  }
  window.loadMarketFedWatch = function (force) { loadFedWatch(force === true); };

  /* =======================================================================
   * 模块：全市场行情观测（上证指数 vs MA850 中枢折线）
   * 数据源 /api/market/observer，后端离线算好；这里只画折线与偏离带，
   * 详情按钮跳转到独立页 market-observer.html。
   * ======================================================================= */
  var MO = { d: null, chart: null, loading: false, scale: 'all', view: null };
  function moColor(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : ''); }

  /* 观测数据在「全市场行情」卡与「汪汪队」卡之间共享一次请求（约 370KB），
     失败时清空缓存以便下次重试；汪汪队卡单独吞掉异常，指数线缺失仍画份额柱。 */
  var OBS_PROMISE = null, obsChecked = 0, obsLast = null;
  function fetchObserverData(force) {
    if (OBS_PROMISE) return OBS_PROMISE;
    if (!force && obsLast && Date.now() - obsChecked < 55000) return Promise.resolve(obsLast);
    var query = window.marketManualRefresh ? '?refresh=1' : '';
    OBS_PROMISE = window.publicMarketFetch('/api/market/observer' + query, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) { obsLast = d; obsChecked = Date.now(); return d; })
      .finally(function () { OBS_PROMISE = null; });
    return OBS_PROMISE;
  }

  /* 按时间尺度从全量 main 切片；days=0 为全部。长区间做降点采样（末日必留）控制渲染量 */
  function sliceMainView(d, scale) {
    var main = d && d.main || {};
    var src = main.dates || [];
    var total = src.length;
    if (!total) return { dates: [], close: [], ma850: [], upper: [], lower: [] };
    var scales = d.scales || [];
    var days = 0;
    for (var s = 0; s < scales.length; s++) {
      if (scales[s].key === scale) { days = scales[s].days || 0; break; }
    }
    var start = days > 0 ? Math.max(0, total - days) : 0;
    var idxs = [];
    for (var i = start; i < total; i++) idxs.push(i);
    var MAXPTS = 1600;                       // 图宽约千像素，1600 点已足够精细
    if (idxs.length > MAXPTS) {
      var step = Math.ceil(idxs.length / MAXPTS);
      var sampled = [];
      for (var j = 0; j < idxs.length; j += step) sampled.push(idxs[j]);
      if (sampled[sampled.length - 1] !== idxs[idxs.length - 1]) sampled.push(idxs[idxs.length - 1]);
      idxs = sampled;
    }
    function pick(field) {
      var arr = main[field] || [], out = [];
      for (var k = 0; k < idxs.length; k++) out.push(arr[idxs[k]]);
      return out;
    }
    return {
      dates: pick('dates'), close: pick('close'), ma850: pick('ma850'),
      upper: pick('upper'), lower: pick('lower')
    };
  }

  /* 渲染时间尺度按钮组（复用项目通用 .seg 样式），点击后重绘折线 */
  function renderMoScales(d) {
    var box = el('moScale');
    if (!box) return;
    var scales = d.scales || [];
    if (!scales.length) { box.style.display = 'none'; return; }
    box.innerHTML = scales.map(function (s) {
      return '<button type="button" data-scale="' + s.key + '" class="' +
        (s.key === MO.scale ? 'active' : '') + '">' + esc(s.label) + '</button>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('button'), function (btn) {
      btn.addEventListener('click', function () {
        if (btn.dataset.scale === MO.scale) return;
        MO.scale = btn.dataset.scale;
        Array.prototype.forEach.call(box.querySelectorAll('button'), function (b) {
          b.classList.toggle('active', b === btn);
        });
        if (MO.d) { MO.view = sliceMainView(MO.d, MO.scale); drawMoChart(MO.d); }
      });
    });
  }

  function renderMoStats(d) {
    var box = el('moStats');
    if (!box) return;
    var chg = d.index_chg, dev = d.dev850, cen = d.centile10y;
    function item(label, val, cls, sub) {
      return '<div class="ipo-stat"><span class="k">' + label + '</span><span class="v ' +
        (cls || '') + '">' + val + '</span>' + (sub ? '<span class="s">' + sub + '</span>' : '') + '</div>';
    }
    box.innerHTML =
      item('上证指数', num(d.index_close, 2), moColor(chg), signed(chg, 2) + '%') +
      item('MA850 偏离', signed(dev, 1) + '%', dev > 0 ? 'up' : (dev < 0 ? 'down' : ''), esc(d.dev_desc || '')) +
      item('近10年分位', num(cen, 1) + '%', '', esc(d.centile_zone || ''));
  }

  function drawMoChart(d) {
    var host = el('moChart'), wrap = el('moChartWrap'), tip = el('moTooltip');
    if (!host || !wrap || !d) return;
    var view = MO.view || d.main || {};
    var dates = view.dates || [], close = view.close || [];
    var ma = view.ma850 || [], up = view.upper || [], lo = view.lower || [];
    var n = dates.length;
    if (!n) { host.innerHTML = '<span class="loading">暂无走势数据</span>'; return; }
    var B = simpleChartBox('moChartWrap');
    var vals = [];
    for (var q = 0; q < n; q++) {
      if (close[q] != null) vals.push(close[q]);
      if (up[q] != null) vals.push(up[q]);
      if (lo[q] != null) vals.push(lo[q]);
    }
    var vMin = Math.min.apply(null, vals), vMax = Math.max.apply(null, vals);
    var pad = (vMax - vMin) * 0.08 || 100;
    vMin -= pad; vMax += pad;
    var X = function (i) { return B.padL + (n === 1 ? B.pw / 2 : B.pw * i / (n - 1)); };
    var Y = function (v) { return B.padT + B.ph - B.ph * (v - vMin) / (vMax - vMin); };

    var parts = [];
    parts.push('<svg viewBox="0 0 ' + B.W + ' ' + B.H + '" role="img" aria-label="上证指数与850日均线走势">');
    parts.push('<defs><linearGradient id="moAreaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#8BC8EA" stop-opacity="0.28"/>' +
      '<stop offset="100%" stop-color="#8BC8EA" stop-opacity="0.02"/></linearGradient></defs>');
    // 横向网格 + Y 轴刻度
    for (var g = 0; g <= 4; g++) {
      var gv = vMin + (vMax - vMin) * g / 4, gy = Y(gv);
      parts.push('<line class="grid-line" x1="' + B.padL + '" y1="' + gy.toFixed(1) +
        '" x2="' + (B.W - B.padR) + '" y2="' + gy.toFixed(1) + '"/>');
      axisText(parts, B.padL - 8, gy + 4, Math.round(gv), 'end');
    }
    // X 轴年份刻度
    var step = Math.max(1, Math.ceil(n / (B.W < 600 ? 5 : 9)));
    for (var i = 0; i < n; i += step) {
      axisText(parts, X(i), B.baseY + 18, String(dates[i]).slice(0, 7));
    }
    // ±20% 偏离带（上界与下界之间的多边形）
    var bandTop = [], bandBot = [];
    for (var b = 0; b < n; b++) {
      if (up[b] != null && lo[b] != null) {
        bandTop.push(X(b).toFixed(1) + ',' + Y(up[b]).toFixed(1));
        bandBot.unshift(X(b).toFixed(1) + ',' + Y(lo[b]).toFixed(1));
      }
    }
    if (bandTop.length) parts.push('<polygon class="mo-band" points="' + bandTop.join(' ') + ' ' + bandBot.join(' ') + '"/>');
    // 指数面积 + 折线
    var pts = [];
    for (var j = 0; j < n; j++) if (close[j] != null) pts.push(X(j).toFixed(1) + ',' + Y(close[j]).toFixed(1));
    if (pts.length) {
      parts.push('<polygon class="mo-area" points="' + X(0).toFixed(1) + ',' + B.baseY + ' ' +
        pts.join(' ') + ' ' + X(n - 1).toFixed(1) + ',' + B.baseY + '"/>');
      parts.push('<polyline class="mo-line" points="' + pts.join(' ') + '"/>');
    }
    // MA850 中枢虚线
    var mpts = [];
    for (var k = 0; k < n; k++) if (ma[k] != null) mpts.push(X(k).toFixed(1) + ',' + Y(ma[k]).toFixed(1));
    if (mpts.length) parts.push('<polyline class="mo-ma" points="' + mpts.join(' ') + '"/>');
    // 末端点
    if (close[n - 1] != null) parts.push('<circle class="mo-dot" cx="' + X(n - 1).toFixed(1) + '" cy="' + Y(close[n - 1]).toFixed(1) + '" r="3.2"/>');
    // 竖向光标线（hover/触摸时定位，初始隐藏）
    parts.push('<line class="mo-cursor" x1="0" y1="' + B.padT + '" x2="0" y2="' + (B.padT + B.ph) + '" style="display:none"/>');
    // 单块覆盖整个绘图区的命中层：手指点哪都能反算最近的点，不再依赖 1px 的逐点窄条
    parts.push('<rect class="mo-hitarea" x="' + B.padL + '" y="' + B.padT +
      '" width="' + B.pw + '" height="' + B.ph + '"/>');
    parts.push('</svg>');
    host.innerHTML = parts.join('');
    MO.chart = { d: d, B: B, X: X, Y: Y, dates: dates, close: close, ma: ma };

    var cursor = host.querySelector('.mo-cursor');
    function hideMoTip() { if (tip) tip.hidden = true; if (cursor) cursor.style.display = 'none'; }
    function showMoTipAt(ev) {
      if (!tip || !MO.chart) return;
      var c2 = MO.chart, bb = c2.B;
      var vx = chartLocalX(ev, host, bb.W);
      // 横坐标反算最近的点索引（X 在 padL..padL+pw 间线性映射到 0..n-1）
      var idx = Math.round((vx - bb.padL) / (bb.pw || 1) * (c2.dates.length - 1));
      if (idx < 0) idx = 0; if (idx >= c2.dates.length) idx = c2.dates.length - 1;
      var m = c2.ma[idx], c = c2.close[idx];
      if (c == null) { hideMoTip(); return; }
      var dev = m ? (c / m - 1) * 100 : null;
      tip.innerHTML = '<b>' + esc(c2.dates[idx]) + '</b><br>上证指数 <b>' + num(c, 2) + '</b>' +
        (m ? '<br>MA850 ' + num(m, 2) + ' · 偏离 <b>' + signed(dev, 2) + '%</b>' : '');
      tip.hidden = false;
      var scale = wrap.clientWidth / bb.W;
      if (cursor) { cursor.setAttribute('x1', c2.X(idx)); cursor.setAttribute('x2', c2.X(idx)); cursor.style.display = ''; }
      placeTipSafe(tip, wrap, chartClientX(ev));
      // tooltip 固定在绘图区内侧顶部，避免向上翻转后跑出屏幕
      tip.style.top = '8px';
    }
    // 属性赋值避免重绘时监听器累积
    host.onpointermove = showMoTipAt;
    host.onpointerdown = showMoTipAt;
    host.ontouchmove = function (ev) { showMoTipAt(ev); };
    host.ontouchstart = function (ev) { showMoTipAt(ev); };
    host.onmouseleave = hideMoTip;
  }

  async function loadObserver(force) {
    if (MO.d && !force && Date.now() - obsChecked < 55000) return;
    var box = el('moStats');
    try {
      var d = await fetchObserverData(force);
      if (!d.ok) throw new Error(d.error || '数据异常');
      MO.d = d;
      MO.view = sliceMainView(d, MO.scale);
      renderMoScales(d);
      renderMoStats(d); drawMoChart(d);
      var bar = el('moStatus');
      if (bar) {
        bar.className = 'data-update-bar';
        bar.textContent = (d.history_state === 'offline' ? '离线 · 最近收盘 ' : '收盘数据截至 ') + d.as_of;
      }
      var foot = el('moFoot');
      var md = d.main && d.main.dates || [];
      if (foot) foot.innerHTML = '数据截至 ' + esc(d.as_of) + ' · 上证指数全历史日线（' + esc(md[0] || '') + ' 起 · ' + num(md.length, 0) +
        ' 个交易日）' + (el('observerDetail') ? '' : '<br><a href="/market-observer.html" target="_blank" rel="noopener">查看分位、多周期涨跌与成交额趋势 →</a>');
      if (el('observerDetail')) window.dispatchEvent(new CustomEvent('observer-data', {detail: d}));
    } catch (e) {
      if (box) box.innerHTML = '<span style="color:#C00000">⚠ 加载失败：' + esc(e.message) + '</span>';
      setBarError('moStatus', e.message);
      console.error('loadObserver', e);
    }
  }
  window.loadMarketObserver = function (force) { return loadObserver(force === true); };

  /* ===== 上证指数 × 汪汪队加仓叠加图（市场观测卡，详情见 etf-whale.html） =====
     份额源 /api/etf-whale 的 shares_history：{date: {code: 亿份}}；
     指数源 /api/market/observer 的 main.dates/close（与两张卡共享一次请求）。
     两张卡同一坐标系：折线=上证指数（左轴），红绿柱=当日净申赎估算（右轴）。
     份额口径与详情页 etf-whale.html 的 seriesData() 一致：取 core 20 只 ETF，
     逐日 forward-fill 后加总，相邻两日总份额之差 = 当日净申赎（亿份）。 */
  var WHALE = { d: null, series: null, index: null, axisDates: null, range: 242, loading: false };

  // 返回 {dates, deltas, idx, shareStart}
  //   dates  = 横轴交易日（YYYYMMDD）；请求区间长于份额历史时用指数交易日补齐
  //   deltas = 当日净申赎（亿份）；份额数据起点之前为 null（该日不画柱）
  //   idx 保留备用；shareStart = 份额数据起点
  function whaleSeries(d, n, axisDates) {
    var H = d && d.shares_history || {};
    var shareDates = Object.keys(H).sort();
    if (shareDates.length < 2) return null;
    var items = d.items || [];
    var core = items.filter(function (i) { return i.group === 'core'; })
      .map(function (i) { return i.code; });
    if (!core.length) core = Object.keys(H[shareDates[shareDates.length - 1]] || {});
    if (!core.length) return null;
    n = Math.max(8, n || 242);
    var allDates = Array.from(new Set((axisDates || []).concat(shareDates))).sort();
    var wd = allDates.slice(-1 - n), index = 100;
    var deltas = [], idx = [];
    for (var i = 1; i < wd.length; i++) {
      var prev = H[wd[i-1]], row = H[wd[i]], change = null;
      if (prev && row) {
        var members = core.filter(function(c){ return Number.isFinite(row[c]); });
        var same = members.length && core.every(function(c){
          return Number.isFinite(prev[c]) === Number.isFinite(row[c]);
        });
        if (same) {
          var nowSum = 0, prevSum = 0;
          members.forEach(function(c){ nowSum += row[c]; prevSum += prev[c]; });
          if (prevSum > 0) { change = nowSum - prevSum; index *= nowSum / prevSum; }
        }
      }
      deltas.push({date: wd[i], d: change});
      idx.push({date: wd[i], v: change == null ? null : index});
    }
    return deltas.length ? {dates: wd, deltas: deltas, idx: idx, shareStart: shareDates[0]} : null;
  }

  // 上证指数日线：{map: YYYYMMDD->收盘价, dates: YYYYMMDD[]}，取近 1400 交易日覆盖「近5年」
  function buildIndexData(obs) {
    var map = {}, dates = [], main = obs && obs.main || {};
    var src = main.dates || [], close = main.close || [];
    var start = Math.max(0, src.length - 1400);
    for (var i = start; i < src.length; i++) {
      var key = String(src[i]).replace(/-/g, '');
      dates.push(key);
      if (close[i] != null) map[key] = close[i];
    }
    return { map: map, dates: dates };
  }

  function whaleNiceMax(v) {
    if (!(v > 0)) return 1;
    var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var cs = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < cs.length; i++) { if (cs[i] * p >= v) return cs[i] * p; }
    return 10 * p;
  }
  function whaleAxisY(v) {
    if (v === 0) return '0';
    return (Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' :
      Number(v.toFixed(Math.abs(v) < 1 ? 2 : (Math.abs(v) < 10 ? 1 : 0)))).toString();
  }

  /* 同图双轴：折线=上证指数（左轴），红绿柱=汪汪队当日净申赎（右轴，亿份），
     共用交易日横轴。hover 同日两条数据一起显示，便于直接对照涨跌与申赎方向。 */
  function drawWhaleChart() {
    var host = el('whaleChart'), tip = el('whaleTooltip'), wrap = el('whaleChartWrap');
    if (!host) return;
    var bars = WHALE.series && WHALE.series.deltas;
    if (!bars) {
      host.innerHTML = '<div style="color:var(--grey);text-align:center;padding:38px 10px;">份额快照还在积累，需要至少两个交易日的份额数据</div>';
      return;
    }
    var mob = host.clientWidth > 0 && host.clientWidth < 430;
    var W = mob ? 390 : 620, Hh = mob ? 250 : 280;
    var pl = mob ? 40 : 48, pr = mob ? 40 : 50, pt = 20, pb = 28;
    var pw = W - pl - pr, ph = Hh - pt - pb;
    var idxMap = WHALE.index || {};
    var idxVals = bars.map(function (x) { var v = idxMap[x.date]; return typeof v === 'number' ? v : null; });
    var haveIdx = idxVals.some(function (v) { return v != null; });

    // 右轴（份额柱）：零轴居中，左右同刻度可比；无份额数据的日期不参与刻度
    var vals = bars.map(function (x) { return x.d; }).filter(function (v) { return v != null; });
    var mx = whaleNiceMax(Math.max.apply(null, vals.map(Math.abs)) || 1);
    var y0 = pt + ph / 2, sx = pw / bars.length, bw = Math.max(1, Math.min(22, sx * 0.7));
    function YBar(v) { return y0 - v / mx * (ph / 2); }
    // 左轴（上证指数）：仅按区间内有值的交易日自适应，避免全历史量级压平波动
    var ilo = 0, ihi = 1;
    if (haveIdx) {
      var iv = idxVals.filter(function (v) { return v != null; });
      ilo = Math.min.apply(null, iv); ihi = Math.max.apply(null, iv);
      var pad = Math.max(1, (ihi - ilo) * 0.12); ilo -= pad; ihi += pad;
    }
    function YIdx(v) { return pt + (ihi - v) / (ihi - ilo) * ph; }
    function X(i) { return pl + (bars.length === 1 ? pw / 2 : pw * i / (bars.length - 1)); }

    var g = '';
    // 左轴刻度 + 水平网格
    for (var k = 0; k <= 4; k++) {
      var gv = ilo + (ihi - ilo) * k / 4, gy = YIdx(gv);
      g += '<line class="wh-grid" x1="' + pl + '" y1="' + gy.toFixed(1) + '" x2="' + (W - pr) + '" y2="' + gy.toFixed(1) + '"/>' +
        '<text class="wh-axis" x="' + (pl - 6) + '" y="' + (gy + 3.5).toFixed(1) + '" text-anchor="end">' + Math.round(gv) + '</text>';
    }
    // 右轴刻度（份额）：与左轴网格同高，数值自上而下为 +mx → -mx
    [mx, mx / 2, 0, -mx / 2, -mx].forEach(function (bv, j) {
      var by = pt + ph * j / 4;
      g += '<text class="wh-axis-r" x="' + (W - pr + 6) + '" y="' + (by + 3.5).toFixed(1) + '" text-anchor="start">' + whaleAxisY(bv) + '</text>';
    });
    // 份额零轴（虚线，与左轴网格区分）
    g += '<line class="wh-zero" x1="' + pl + '" y1="' + y0.toFixed(1) + '" x2="' + (W - pr) + '" y2="' + y0.toFixed(1) + '"/>';
    // 横轴日期
    var step = Math.ceil(bars.length / (mob ? 4 : 7));
    bars.forEach(function (x, i) {
      if (i % step !== 0 && i !== bars.length - 1) return;
      var lbl = x.date && x.date.length === 8 ? x.date.slice(4, 6) + '-' + x.date.slice(6, 8) : x.date;
      g += '<text class="wh-axis" x="' + X(i).toFixed(1) + '" y="' + (Hh - 8) + '" text-anchor="middle">' + lbl + '</text>';
    });
    // 份额柱（半透明，压在指数线下层；无份额数据的日期留空）
    bars.forEach(function (x, i) {
      if (x.d == null) return;
      var h = Math.max(bw >= 3 ? 1.5 : 0.8, Math.abs(x.d) / mx * (ph / 2));
      var cx = pl + sx * (i + 0.5);
      g += '<rect class="' + (x.d >= 0 ? 'wh-bar-up' : 'wh-bar-down') + '" x="' + (cx - bw / 2).toFixed(1) +
        '" y="' + (x.d >= 0 ? YBar(x.d) : y0).toFixed(1) + '" width="' + bw.toFixed(1) +
        '" height="' + h.toFixed(1) + '" fill-opacity="0.62"' + (bw >= 3 ? ' rx="1.5"' : '') + '/>';
    });
    // 上证指数折线（主视觉，画在柱之上）
    if (haveIdx) {
      var pts = [];
      for (var q = 0; q < bars.length; q++) {
        if (idxVals[q] != null) pts.push(X(q).toFixed(1) + ',' + YIdx(idxVals[q]).toFixed(1));
      }
      g += '<polyline class="wh-index-line" points="' + pts.join(' ') + '"/>';
      for (var last = bars.length - 1; last >= 0; last--) {
        if (idxVals[last] != null) {
          g += '<circle class="wh-index-dot" cx="' + X(last).toFixed(1) + '" cy="' + YIdx(idxVals[last]).toFixed(1) + '" r="3"/>';
          break;
        }
      }
    } else {
      g += '<text class="wh-axis" x="' + (pl + 8) + '" y="' + (pt + 14) + '">指数数据暂不可用，仅显示份额柱</text>';
    }
    // 竖向光标线（hover/触摸时定位，初始隐藏）
    g += '<line class="wh-cursor" x1="0" y1="' + pt + '" x2="0" y2="' + (pt + ph) + '" style="display:none"/>';
    // 单块覆盖整个绘图区的命中层：手指点哪都能反算最近的点，不再依赖 1px 的逐点窄条
    g += '<rect class="wh-hitarea" x="' + pl + '" y="' + pt + '" width="' + pw + '" height="' + ph + '"/>';
    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + Hh + '" aria-label="上证指数与汪汪队每日份额变化">' +
      '<text class="wh-axis" x="6" y="10">指数</text>' +
      '<text class="wh-axis-r" x="' + (W - 6) + '" y="10" text-anchor="end">亿份</text>' + g + '</svg>';
    // hover 明细：同日指数 + 份额。整块命中，按横坐标反算最近交易日。
    var cursor = host.querySelector('.wh-cursor');
    function hideWhTip() { if (tip) { tip.hidden = true; tip.style.display = 'none'; } if (cursor) cursor.style.display = 'none'; }
    function showWhTipAt(ev) {
      if (!tip || !bars.length) return;
      var vx = chartLocalX(ev, host, W);
      // X(i)=pl+pw*i/(n-1) 的逆运算
      var i = Math.round((vx - pl) / (pw || 1) * (bars.length - 1));
      if (i < 0) i = 0; if (i >= bars.length) i = bars.length - 1;
      var x = bars[i];
      var dt = x.date && x.date.length === 8 ? x.date.slice(0, 4) + '-' + x.date.slice(4, 6) + '-' + x.date.slice(6, 8) : x.date;
      var html = '<b>' + dt + '</b>';
      if (idxVals[i] != null) html += '<br>上证指数 <b style="color:#1F3864">' + Number(idxVals[i].toFixed(2)) + '</b>';
      if (x.d != null) {
        html += '<br>份额变化 <span style="color:' + (x.d >= 0 ? '#C00000' : '#2E7D32') + '">' +
          (x.d >= 0 ? '+' : '') + Number(x.d.toFixed(2)) + ' 亿份</span>';
      } else {
        html += '<br><span style="color:#8a8a8a">该区间无份额估算数据</span>';
      }
      tip.innerHTML = html;
      tip.hidden = false; tip.style.display = 'block';
      if (cursor) { cursor.setAttribute('x1', X(i)); cursor.setAttribute('x2', X(i)); cursor.style.display = ''; }
      placeTipSafe(tip, wrap || host, chartClientX(ev));
      tip.style.top = '8px';
    }
    // 用属性赋值而非 addEventListener：图表会随 resize / 时间切换反复重绘，属性赋值天然覆盖，避免监听器累积
    host.onpointermove = showWhTipAt;
    host.onpointerdown = showWhTipAt;
    host.ontouchmove = function (ev) { showWhTipAt(ev); };
    host.ontouchstart = function (ev) { showWhTipAt(ev); };
    host.onmouseleave = hideWhTip;
  }

  // 原「加仓指数估算」独立折线已并入 drawWhaleChart 的同图双轴展示（2026-11-21）。
  function drawWhaleBoth() { drawWhaleChart(); }

  function bindWhaleRange() {
    var box = el('whaleRange');
    if (!box || box.dataset.bound) return;
    box.dataset.bound = '1';
    box.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function () {
        box.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        WHALE.range = +b.getAttribute('data-whale') || 242;
        if (WHALE.d) {
          WHALE.series = whaleSeries(WHALE.d, WHALE.range, WHALE.axisDates);
          drawWhaleBoth(); updateWhaleFoot();
        }
      });
    });
  }

  function updateWhaleFoot() {
    var foot = el('whaleFoot');
    if (!foot) return;
    var s = WHALE.series;
    if (!s) { foot.innerHTML = ''; return; }
    var nShare = 0;
    for (var i = 0; i < s.deltas.length; i++) if (s.deltas[i].d != null) nShare++;
    var head = '区间 ' + esc(s.dates[0]) + ' ~ ' + esc(s.dates[s.dates.length - 1]) +
      ' · 指数 ' + s.deltas.length + ' 个交易日 · 份额 ' + nShare + ' 个交易日';
    var note = '';
    if (nShare < s.deltas.length) {
      note = '<br>样本变化或缺少相邻交易日份额时，当日净申赎留空。';
    }
    foot.innerHTML = head + note +
      '<br><a href="/etf-whale.html" target="_blank" rel="noopener" style="color:var(--navy);text-decoration:underline;">查看明细表格与完整口径 →</a>';
  }

  async function loadWhaleCard(force) {
    if (WHALE.loading || (!force && WHALE.d && Date.now() - WHALE.checked < 45000)) return;
    WHALE.loading = true;
    try {
      // 指数与份额两个接口并行发出；指数失败时吞掉异常，份额柱照常展示
      var obsP = fetchObserverData().catch(function () { return null; });
      var r = await window.publicMarketFetch('/api/etf-whale' + (force && window.marketManualRefresh ? '?refresh=1' : ''), { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var d = await r.json();
      if (!d.ok) throw new Error(d.error || '数据异常');
      var idxData = buildIndexData(await obsP);
      WHALE.index = idxData.map;
      WHALE.axisDates = idxData.dates;
      WHALE.d = d;
      WHALE.checked = Date.now();
      WHALE.series = whaleSeries(d, WHALE.range, WHALE.axisDates);
      drawWhaleBoth();
      bindWhaleRange();
      var bar = el('whaleStatus');
      if (bar) {
        bar.className = 'data-update-bar';
        bar.innerHTML = '<span class="du-dot"></span><span>● 数据更新：' + esc(d.share_asof || '待披露') + '（交易所份额）</span>';
      }
      updateWhaleFoot();
    } catch (e) {
      setBarError('whaleStatus', e.message);
      var host = el('whaleChart');
      if (host) host.innerHTML = '<span style="color:#C00000">⚠ 加载失败：' + esc(e.message) + '</span>';
      console.error('loadWhaleCard', e);
    } finally {
      WHALE.loading = false;
    }
  }
  window.loadMarketWhale = loadWhaleCard;

  window.loadMarketView = function () {
    if (typeof window.loadMarketIPO === 'function') window.loadMarketIPO();
    window.loadMarketAccounts();
    window.loadMarketTurnover();
    window.loadMarketIndustry(F.mode);
    window.loadMarketEvents();   // 大事概览：文件缓存接口，轻量、公开
    window.loadResearchCards();
  };

  document.addEventListener('DOMContentLoaded', function () {
    if (el('observerDetail')) {
      window.addEventListener('resize', function () { if (MO.d) drawMoChart(MO.d); });
      return;
    }
    wireIRToolbar();                 // 年内高管减持清单：搜索 / 排序 / 导出 / 显示更多

    // 支持 ?tab=s11 直接打开清单。
    var sec11 = el('s11');
    if (sec11 && sec11.classList.contains('active')) window.loadInsiderReduceView();
    /* 清单预取：把 373KB（gzip 后约 67KB）的下载挪到「点击页签之前」完成。
       只在本页存在 s11 时启用；纯跳出访客（无任何交互）不拉流量。 */
    (function initIRPrefetch() {
      if (!sec11) return;
      var armed = false;
      function arm() {
        if (armed) return;
        armed = true;
        var run = function () { irPrefetch(); };
        if (typeof window.requestIdleCallback === 'function') {
          window.requestIdleCallback(run, { timeout: 1200 });
        } else {
          setTimeout(run, 500);         // Safari 老版本无 requestIdleCallback
        }
      }
      // 意图 1：指针进入 / 聚焦 / 触摸「减持公司」页签，比点击早 100ms 以上
      var tab11 = document.querySelector('#tabs .tab[data-s="s11"]');
      if (tab11) {
        ['mouseenter', 'focusin', 'touchstart'].forEach(function (ev) {
          tab11.addEventListener(ev, arm, { passive: true });
        });
      }
      // 意图 2：首次真实交互后空闲预取（覆盖触屏直点、键盘导航）
      ['pointerdown', 'keydown'].forEach(function (ev) {
        document.addEventListener(ev, arm, { passive: true, once: true });
      });
      window.addEventListener('scroll', arm, { passive: true, once: true });
      // 意图 3：深链 ?tab=s11 / #s11 直接落在该页，立即预取
      if (sec11.classList.contains('active')) arm();
    })();
    var ar = el('acctRange');
    if (ar) ar.querySelectorAll('button[data-years]').forEach(function (b) {
      b.addEventListener('click', function () {
        ar.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        A.years = +b.dataset.years;
        loadAccounts(A.years);
        setTimeout(function () { if (A.cache[A.years]) drawAcctChart(A.cache[A.years]); }, 0);
      });
    });
    var fr = el('flowRange');
    if (fr) fr.querySelectorAll('button[data-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        fr.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        F.mode = b.dataset.mode;
        loadIndustry(F.mode);
        setTimeout(function () { if (F.cache[F.mode]) drawFlowChart(F.cache[F.mode]); }, 0);
      });
    });
    // 股债长期收益对照：债券线口径切换（万得二级债基 / 80-20 代理 / 纯债基准）
    var ber = el('bondEquityRange');
    if (ber) ber.querySelectorAll('button[data-bond]').forEach(function (b) {
      b.addEventListener('click', function () {
        ber.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
        b.classList.add('active');
        BE.mode = b.dataset.bond;
        if (BE.data) renderBondEquity(BE.data);
      });
    });
    loadBondEquity();
    // s10 未激活时容器宽度为 0，点页签显示后按真实宽度重绘一次
    var tab10 = document.querySelector('#tabs .tab[data-s="s10"]');
    if (tab10) tab10.addEventListener('click', function () {
      setTimeout(function () { if (BE.data) drawBondEquityChart(BE.data); }, 80);
    });

    /* 自动刷新由服务端市场时钟驱动（/api/market/clock 只读库，不访问外部数据源）：
     *   开市 → 每 60 秒读一次本站库内最新盘中快照；采集由后台线程统一完成，页面不扫接口
     *   休市 → 完全不请求任何数据接口，只按 clock 返回的长间隔检查是否重新开市
     */
    (function initAutoRefresh() {
      var timer = null;
      function schedule(ms) {
        window.clearTimeout(timer);
        var gap = Math.max(10000, Math.min(ms || 60000, 300000));
        timer = window.setTimeout(check, gap);
      }
      function check() {
        window.publicMarketFetch('/api/market/clock', { cache: 'no-store' })
          .then(function (r) { return r.json(); })
          .then(function (c) {
            var sec = el('s10');
            var visible = sec && sec.classList && sec.classList.contains('active');
            if (visible && c && c.market_open === true) {
              // 不带 force：只读库内最新盘中快照，采集一律交给后台线程
              loadTurnover();
              if (F.mode === 'intraday') loadIndustry('intraday', true);
            }
            schedule(c && c.poll_interval_ms);
          })
          .catch(function () { schedule(60000); });
      }
      schedule(60000);
    })();
    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        if (A.cache[A.years]) drawAcctChart(A.cache[A.years]);
        if (F.cache[F.mode]) drawFlowChart(F.cache[F.mode]);
        if (C.cache) drawSectorPie(C.cache);
        if (BE.data) drawBondEquityChart(BE.data);
        if (MO.d) drawMoChart(MO.d);
        if (WHALE.series) drawWhaleBoth();
      }, 200);
    });


    // 大事概览：列表/日历视图切换 + 「仅看重要」过滤 + 月份导航
    (function initEventsSeg() {
      var vseg = el('evViewSeg');
      if (vseg) vseg.querySelectorAll('button[data-v]').forEach(function (b) {
        b.addEventListener('click', function () {
          vseg.querySelectorAll('button').forEach(function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          switchView(b.dataset.v);
        });
      });
      var starBtn = el('eventsStarBtn');
      if (starBtn) starBtn.addEventListener('click', function () {
        EV.importantOnly = !EV.importantOnly;
        starBtn.classList.toggle('active', EV.importantOnly);
        starBtn.textContent = EV.importantOnly ? '★ 仅看重要' : '全部事件';
        if (EV.view === 'cal') renderCalendar(EV.monthData[EV.month]);
        else renderEvents(EV.data);
      });
      var prev = el('evPrevMonth'), next = el('evNextMonth');
      if (prev) prev.addEventListener('click', function () {
        EV.month = _evMonthShift(EV.month, -1);
        EV.selDate = null;
        if (EV.monthData[EV.month]) renderCalendar(EV.monthData[EV.month]);
        else fetchMonth(EV.month, false);
      });
      if (next) next.addEventListener('click', function () {
        EV.month = _evMonthShift(EV.month, 1);
        EV.selDate = null;
        if (EV.monthData[EV.month]) renderCalendar(EV.monthData[EV.month]);
        else fetchMonth(EV.month, false);
      });
      bindEventRowClick();   // 事件行点击 → 详情弹窗（document 级委托，只需绑一次）
    })();

    // 市场观测：列表（首要展示）/ 卡片（3 列网格）视图切换
    // 默认：列表（所有端统一）。KEY 用 v2：让此前存过 'grid' 偏好的老用户也回到新默认列表。
    (function initMkObserveView() {
      var sec = el('s10'), seg = el('mkViewSeg');
      if (!sec || !seg) return;
      var KEY = 'mk_observe_view_v2';
      function apply(view) {
        if (view === 'grid') sec.classList.add('mk-grid');
        else sec.classList.remove('mk-grid');
        seg.querySelectorAll('button').forEach(function (b) {
          b.classList.toggle('active', b.dataset.view === view);
        });
      }
      // 开户数 / 行业资金流 / IPO 三张图的宽度在绘制时按容器宽度算死进 viewBox，
      // 视图切换会改变容器宽度，SVG 只会整体缩放（坐标轴文字跟着放大缩小，观感「变形」），
      // 所以切换后按新宽度重绘一遍。
      function redrawCharts() {
        if (A.cache && A.cache[A.years]) drawAcctChart(A.cache[A.years]);
        if (F.cache && F.cache[F.mode]) drawFlowChart(F.cache[F.mode]);
        if (BE.data) drawBondEquityChart(BE.data);
        if (MO.d) drawMoChart(MO.d);
        if (WHALE.series) drawWhaleBoth();
        if (typeof window.redrawMarketIPO === 'function') window.redrawMarketIPO();
      }
      var saved = null;
      try { saved = localStorage.getItem(KEY); } catch (e) {}
      var view = (saved === 'grid' || saved === 'list') ? saved : 'list';   // 默认列表
      apply(view);
      seg.querySelectorAll('button').forEach(function (b) {
        b.addEventListener('click', function () {
          var v = b.dataset.view;
          apply(v);
          try { localStorage.setItem(KEY, v); } catch (e) {}
          setTimeout(redrawCharts, 100);   // 等布局生效后按新容器宽度重绘
        });
      });
    })();
  });
})();

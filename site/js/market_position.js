/* 市场位置温度 · 独立渲染模块（不依赖 app.js / market_extra.js）
 * 数据：GET /api/market/position（后端 market_position.py 生成的静态 JSON）
 * 只负责 s3 看板上方「市场位置温度」卡片，完全不碰 calcDash / tempAt，
 * 好股票表、入场点摘苹果的个股分位语义不受影响。
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var MP = { data: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v, d) {
    var x = Number(v);
    return isNaN(x) ? '--' : x.toFixed(d == null ? 1 : d);
  }

  // 因子值 → 颜色（越低越接近钻石底=绿，越高越接近地球顶=红，与主站红涨绿跌一致）
  function factorColor(v) {
    if (v <= 25) return '#2E7D32';
    if (v <= 45) return '#7CB342';
    if (v <= 65) return '#BF8F00';
    return '#C00000';
  }

  function zoneCls(zone) {
    if (zone && zone.indexOf('钻石底') >= 0) return 'b-buy';
    if (zone && zone.indexOf('婴儿底') >= 0) return 'b-buy';
    if (zone && zone.indexOf('地球顶') >= 0) return 'b-sell';
    return 'b-watch';
  }

  function render(d) {
    if (!d || d.ok === false) {
      $('mpUpdated').textContent = '数据暂不可用';
      return;
    }
    MP.data = d;
    // 顶部
    $('mpTemp').textContent = num(d.temp, 1);
    var z = $('mpZone');
    z.textContent = d.zone;
    z.className = 'badge ' + zoneCls(d.zone);
    $('mpAct').textContent = d.act;
    var delta = '';
    if (d.temp_prev != null) {
      var dv = Math.round((d.temp - d.temp_prev) * 10) / 10;
      var arrow = dv > 0 ? '↑' : (dv < 0 ? '↓' : '→');
      var cls = dv > 0 ? 'up' : (dv < 0 ? 'down' : 'flat');
      delta += '<span class="mp-d-' + cls + '">较前一日 ' + arrow + ' ' + Math.abs(dv).toFixed(1) + '</span>';
    }
    if (d.temp_20d_ago != null) {
      var d20 = Math.round((d.temp - d.temp_20d_ago) * 10) / 10;
      var a20 = d20 > 0 ? '↑' : (d20 < 0 ? '↓' : '→');
      var c20 = d20 > 0 ? 'up' : (d20 < 0 ? 'down' : 'flat');
      delta += '<span class="mp-d-' + c20 + '">近 20 交易日 ' + a20 + ' ' + Math.abs(d20).toFixed(1) + '</span>';
    }
    if (d.index_chg_20d != null) {
      var cp = d.index_chg_20d;
      delta += '<span class="mp-d-' + (cp > 0 ? 'up' : (cp < 0 ? 'down' : 'flat')) + '">指数近 20 日 ' +
        (cp > 0 ? '+' : '') + cp.toFixed(2) + '%</span>';
    }
    $('mpDelta').innerHTML = delta;
    $('mpNeedle').style.left = Math.max(0, Math.min(100, d.temp)) + '%';
    var parts = [];
    if (d.as_of) parts.push('数据日期 ' + esc(d.as_of));
    if (d.index_close != null) parts.push('沪深300 ' + num(d.index_close, 0));
    if (d.updated) parts.push('更新 ' + esc(String(d.updated).slice(5, 16)));
    $('mpUpdated').textContent = parts.join(' ｜ ');

    // 因子条
    var html = '';
    (d.factors || []).forEach(function (f) {
      html += '<div class="mp-f" title="' + esc(f.hint) + '">' +
        '<div class="mp-f-top"><span class="mp-f-name">' + esc(f.name) +
        '<span class="mp-f-w">权重 ' + f.weight + '%</span></span>' +
        '<span class="mp-f-val" style="color:' + factorColor(f.value) + '">' + num(f.value, 1) + '</span></div>' +
        '<div class="mp-f-track"><div class="mp-f-fill" style="width:' + Math.max(0, Math.min(100, f.value)) +
        '%;background:' + factorColor(f.value) + '"></div></div>' +
        '<div class="mp-f-foot"><span>' + esc(f.desc) + '</span><span>贡献 ' + num(f.contrib, 1) + '</span></div>' +
        '</div>';
    });
    $('mpFactors').innerHTML = html;

    // 说明与脚注
    var bt = d.backtest || {};
    var method = '<b>合成公式：</b>' + esc(d.method || '') + '<br>' +
      '<b>历史区分度（真实回测，非参数拟合）：</b>' +
      (bt.top_avg != null ? '历次大顶均值 <b>' + num(bt.top_avg, 1) + '</b> 分' : '') +
      (bt.bottom_avg != null ? '，历次大底均值 <b>' + num(bt.bottom_avg, 1) + '</b> 分' : '') +
      (bt.corr_20d != null ? '；近 20 日指数与温度相关系数 <b>' + num(bt.corr_20d, 2) + '</b>' : '') +
      (bt.corr_all != null ? '，全历史日收益与温度变化相关系数 <b>' + num(bt.corr_all, 2) + '</b>（越接近 1 表示跌市温度降、涨市温度升越一致）' : '') +
      '。<br><b>五个因子</b>均由沪深300 真实日线/估值数据按当日可得信息计算，逐日更新；' +
      '权重固定公开、不使用未来数据、不针对历史调参。' +
      (bt.marks && bt.marks.length ? '<br><b>历史关键点温度：</b>' + bt.marks.map(function (m) {
        return esc(m.label) + ' ' + num(m.temp, 1);
      }).join(' · ') : '');
    $('mpMethod').innerHTML = method;
    $('mpFoot').textContent = esc(d.note || '') + ' 当前：' + esc(d.concl || '');

    drawChart(d);
  }

  // 双轴 SVG：温度(左 0-100) + 指数(右自适应)，近 3 年周频点
  function drawChart(d) {
    var host = $('mpChart');
    var s = d.series || {};
    var dates = s.dates || [], temp = s.temp || [], close = s.close || [];
    var n = Math.min(dates.length, temp.length, close.length);
    if (n < 2) { host.innerHTML = '<span class="loading">曲线数据不足</span>'; return; }

    // viewBox 宽度跟随容器实际宽度（1:1 像素）：字号即真实像素，窄屏不会被整体压小
    var cw = host.getBoundingClientRect().width || 1000;
    var W = Math.max(320, Math.round(cw));
    var narrow = W < 620;
    var H = narrow ? 210 : 240;
    var L = narrow ? 34 : 46, R = narrow ? 44 : 62, T = 16, B = 30;
    var iw = W - L - R, ih = H - T - B;
    var pxMin = Math.min.apply(null, close), pxMax = Math.max.apply(null, close);
    var pad = (pxMax - pxMin) * 0.12 || 1;
    pxMin -= pad; pxMax += pad;
    var x = function (i) { return L + iw * i / (n - 1); };
    var yT = function (v) { return T + ih * (1 - v / 100); };
    var yP = function (v) { return T + ih * (1 - (v - pxMin) / (pxMax - pxMin)); };

    var p = [];
    // 网格 + 左轴刻度（温度 0/25/50/75/100）
    [0, 25, 50, 75, 100].forEach(function (v) {
      var y = yT(v);
      p.push('<line x1="' + L + '" y1="' + y + '" x2="' + (W - R) + '" y2="' + y + '" class="mp-grid"/>');
      p.push('<text x="' + (L - 8) + '" y="' + (y + 3.5) + '" text-anchor="end" class="mp-ax">' + v + '</text>');
    });
    // 右轴刻度（指数 4 档）
    [0, 0.33, 0.66, 1].forEach(function (r) {
      var v = pxMin + (pxMax - pxMin) * r;
      p.push('<text x="' + (W - R + 8) + '" y="' + (yP(v) + 3.5) + '" text-anchor="start" class="mp-ax mp-ax-p">' +
        Math.round(v) + '</text>');
    });
    // 25/65 区间分界线（钻石底/地球顶参考）
    [25, 65].forEach(function (v) {
      p.push('<line x1="' + L + '" y1="' + yT(v) + '" x2="' + (W - R) + '" y2="' + yT(v) +
        '" class="mp-ref"/>');
    });
    // X 轴年份标签：窄屏少放几个，避免挤叠
    var step = Math.max(1, Math.round(n / (narrow ? 4 : 6)));
    for (var i = 0; i < n; i += step) {
      p.push('<text x="' + x(i) + '" y="' + (H - 9) + '" text-anchor="middle" class="mp-ax">' +
        esc(String(dates[i]).slice(0, 7)) + '</text>');
    }
    // 指数线（浅灰，右轴）
    var pxPts = close.map(function (v, i) { return x(i).toFixed(1) + ',' + yP(v).toFixed(1); }).join(' ');
    p.push('<polyline points="' + pxPts + '" class="mp-line-px"/>');
    // 温度线（深蓝，左轴）+ 面积
    var tPts = temp.map(function (v, i) { return x(i).toFixed(1) + ',' + yT(v).toFixed(1); }).join(' ');
    p.push('<polyline points="' + tPts + '" class="mp-line-temp"/>');
    // hover 命中区
    for (var j = 0; j < n; j++) {
      p.push('<rect class="mp-hit" data-i="' + j + '" x="' + (x(j) - iw / (n - 1) / 2) +
        '" y="' + T + '" width="' + (iw / (n - 1)) + '" height="' + ih + '"/>');
    }
    var svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" ' +
      'aria-label="近3年市场位置温度与沪深300指数对照曲线">' + p.join('') + '</svg>';
    var tip = '<div class="mp-tip" id="mpTip" hidden></div>';
    host.innerHTML = svg + tip;

    var tipEl = $('mpTip');
    host.querySelectorAll('.mp-hit').forEach(function (r) {
      r.addEventListener('mousemove', function (e) {
        var i = +r.getAttribute('data-i');
        var rect = host.getBoundingClientRect();
        tipEl.hidden = false;
        tipEl.innerHTML = '<b>' + esc(dates[i]) + '</b><br>温度 ' + num(temp[i], 1) +
          ' 分<br>沪深300 ' + num(close[i], 0);
        var cx = e.clientX - rect.left, cy = e.clientY - rect.top;
        tipEl.style.left = Math.min(cx + 12, rect.width - 118) + 'px';
        tipEl.style.top = Math.max(4, cy - 54) + 'px';
      });
      r.addEventListener('mouseleave', function () { tipEl.hidden = true; });
    });
  }

  // 「下拉看全部」：默认收起因子明细+走势图；展开后按真实宽度重绘曲线并显露分享按钮
  function bindMore() {
    var btn = $('mpMoreToggle'), box = $('mpMore'), card = $('marketPositionCard');
    if (!btn || !box) return;
    btn.addEventListener('click', function () {
      var next = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', next ? 'true' : 'false');
      box.hidden = !next;
      if (card) card.classList.toggle('mp-open', next);
      // 展开后容器才有真实宽度，重新生成曲线（否则收起态宽度 0 会画成最小尺寸）
      if (next && MP.data && $('mpChart')) drawChart(MP.data);
    });
  }

  function load() {
    if (!$('mpCard')) return;
    bindMore();
    // 卡片迁入「市场观测」s10（非默认页签）：初次渲染时容器隐藏宽度为 0，
    // 暴露重绘钩子，供切到 s10 后按真实宽度重画曲线。
    window.redrawMarketPosition = function () {
      if (MP.data && $('mpChart') && !$('mpMore').hidden) drawChart(MP.data);
    };
    window.refreshMarketPosition = () => window.publicMarketFetch('/api/market/position', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(render)
      .catch(function (e) {
        $('mpUpdated').textContent = '数据加载失败';
        $('mpFactors').innerHTML = '<span class="loading">市场位置温度暂不可用：' + esc(e.message) + '</span>';
      });
    window.refreshMarketPosition();
    // viewBox 宽度与容器绑定，窗口尺寸变化需重新生成曲线（防抖）
    var rt = null, lastW = 0;
    window.addEventListener('resize', function () {
      if (!MP.data) return;
      var w = Math.round($('mpChart').getBoundingClientRect().width || 0);
      if (w && w === lastW) return;
      clearTimeout(rt);
      rt = setTimeout(function () {
        if (!MP.data) return;
        lastW = Math.round($('mpChart').getBoundingClientRect().width || 0);
        drawChart(MP.data);
      }, 180);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }
})();

/* 行业龙头 ETF · 大霄法则评估指标（s12）
 * 数据源：本站 /api/market/industry-etf（后端聚合沪深交易所份额 + 新浪行情）。
 * 首次构建约 10 秒，故必须做「意图预取」；切页时若数据已就绪则同步渲染、零等待。
 * 评估口径与 s2「入场点·摘苹果」/ s5「全市场好股票」一致，由后端计算，前端只负责展示。
 */
(function () {
  'use strict';

  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function num(v, d) {
    if (v == null || v === '' || isNaN(v)) return '—';
    return Number(v).toFixed(d == null ? 2 : d);
  }
  function pct(v, d) {
    if (v == null || isNaN(v)) return '—';
    return (v > 0 ? '+' : '') + Number(v).toFixed(d == null ? 2 : d) + '%';
  }
  function chgCell(v) {
    if (v == null || isNaN(v)) return '<td class="num">—</td>';
    var c = v > 0 ? 'up' : (v < 0 ? 'down' : '');
    return '<td class="num ' + c + '">' + pct(v) + '</td>';
  }

  var D = null, ROWS = [], q = '', key = 'scale_yi', dir = 'desc';
  var fetching = null, prefetchDone = false, retryN = 0;
  var RETRY_MAX = 12;

  var COLS = [
    { k: 'industry', t: '行业' }, { k: 'code', t: '代码' }, { k: 'name', t: 'ETF 名称' },
    { k: 'scale_yi', t: '规模<br><small>(亿元)</small>' }, { k: 'price', t: '最新价' },
    { k: 'chg_pct', t: '当日%' }, { k: 'nav', t: '单位净值' },
    { k: 'premium_pct', t: '折溢价%<br><small>(参考)</small>' },
    { k: 'ret_1y', t: '近1年%' }, { k: 'centile', t: '估值分位%<br><small>(近似)</small>' },
    { k: 'pct_from_low', t: '距近1年低点' }, { k: 'temp', t: '大霄温度' },
    { k: 'zone', t: '区间' }, { k: 'act', t: '操作建议' },
    { k: 'baby', t: '婴儿底信号' }, { k: 'amount20_yi', t: '20日均额<br><small>(亿元)</small>' }
  ];

  function showLoading() {
    if (D && D.ok && D.rows && D.rows.length) return;   // 刷新时保留旧数据，不闪骨架
    var box = el('ieStats');
    if (box) box.innerHTML = '<span class="loading">正在汇总沪深交易所 ETF 份额并计算大霄指标，首次约需 10 秒…</span>';
    var host = el('ieTable');
    if (host) {
      var h = '<thead><tr>' + COLS.map(function (c) { return '<th>' + c.t + '</th>'; }).join('') + '</tr></thead><tbody>';
      for (var i = 0; i < 6; i++) {
        h += '<tr class="ie-skel-row"><td colspan="' + COLS.length + '"><i></i></td></tr>';
      }
      host.innerHTML = h + '</tbody>';
    }
  }

  function filtered() {
    var s = q.trim().toLowerCase();
    var arr = ROWS.filter(function (r) {
      if (!s) return true;
      return (r.industry || '').toLowerCase().indexOf(s) >= 0
        || (r.code || '').indexOf(s) >= 0
        || (r.name || '').toLowerCase().indexOf(s) >= 0;
    });
    var sign = dir === 'asc' ? 1 : -1;
    arr.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (typeof x === 'string' || typeof y === 'string') {
        x = String(x == null ? '' : x); y = String(y == null ? '' : y);
        return x < y ? -sign : (x > y ? sign : 0);
      }
      x = Number(x); y = Number(y);
      if (isNaN(x)) x = -Infinity;
      if (isNaN(y)) y = -Infinity;
      if (x === y) return 0;
      return (x < y ? -1 : 1) * sign;
    });
    return arr;
  }

  function renderSummary(d) {
    var box = el('ieSummary'); if (!box) return;
    var z = d.zones || {};
    var items = [
      ['覆盖行业', d.industry_count || 0, '个'],
      ['龙头规模合计', num(d.total_scale_yi, 0), '亿元'],
      ['平均大霄温度', num(d.avg_temp, 1), ''],
      ['钻石底区', z['钻石底区'] || 0, '个'],
      ['婴儿底区', z['婴儿底区'] || 0, '个'],
      ['合理区', z['合理区'] || 0, '个'],
      ['地球顶区', z['地球顶区'] || 0, '个'],
      ['贴合婴儿底', d.baby_count || 0, '个']
    ];
    box.innerHTML = items.map(function (x) {
      return '<span class="pill">' + esc(x[0]) + ' <b>' + esc(x[1]) + '</b> ' + esc(x[2]) + '</span>';
    }).join('');
  }

  function renderRules(d) {
    var box = el('ieRules'); if (!box) return;
    var r = d.rules || {};
    var order = [['temp', '大霄温度'], ['centile', '估值分位（近似）'],
                 ['pct_from_low', '距近1年低点 / 婴儿底信号'], ['zone', '区间与操作建议'],
                 ['override', '好价格先决下修'], ['scale', '规模口径'], ['insurance', '保险行业说明']];
    var lis = order.filter(function (x) { return r[x[0]]; }).map(function (x) {
      return '<li><b>' + esc(x[1]) + '</b>：' + esc(r[x[0]]) + '</li>';
    }).join('');
    box.innerHTML = '<summary>📐 大霄法则评估口径与数据说明（点开查看）</summary>'
      + '<ul>' + lis + '</ul>'
      + '<p class="note">数据源：' + esc((d.sources || []).join(' · ')) + '。'
      + ' 份额统计日：' + esc(d.scale_date || '—') + '；更新时间：' + esc(d.updated || '—') + '。</p>';
  }

  function renderTable() {
    var host = el('ieTable'); if (!host) return;
    var arr = filtered();
    var h = '<thead><tr>' + COLS.map(function (c) { return '<th>' + c.t + '</th>'; }).join('') + '</tr></thead><tbody>';
    if (!arr.length) {
      h += '<tr><td colspan="' + COLS.length + '" class="ie-empty">没有匹配的行业 ETF</td></tr>';
    }
    arr.forEach(function (r) {
      h += '<tr>'
        + '<td class="ie-ind">' + esc(r.industry) + '</td>'
        + '<td class="ie-code">' + esc(r.code) + '</td>'
        + '<td class="ie-name" title="' + esc(r.name) + '">' + esc(r.name) + '</td>'
        + '<td class="num">' + num(r.scale_yi, 1) + '</td>'
        + '<td class="num">' + num(r.price, 3) + '</td>'
        + chgCell(r.chg_pct)
        + '<td class="num">' + num(r.nav, 3) + '</td>'
        + '<td class="num">' + (r.premium_pct == null ? '—' : pct(r.premium_pct)) + '</td>'
        + chgCell(r.ret_1y)
        + '<td class="num">' + num(r.centile, 1) + '</td>'
        + '<td class="num">' + (r.pct_from_low == null ? '—' : pct(r.pct_from_low, 1)) + '</td>'
        + '<td class="num ie-temp">' + num(r.temp, 1) + '</td>'
        + '<td><span class="badge ' + esc(r.zone_cls || '') + '">' + esc(r.zone || '—') + '</span></td>'
        + '<td class="ie-act">' + esc(r.act || '—') + '</td>'
        + '<td><span class="badge ' + esc(r.baby_cls || '') + '">' + esc(r.baby || '—') + '</span></td>'
        + '<td class="num">' + num(r.amount20_yi, 2) + '</td>'
        + '</tr>';
    });
    host.innerHTML = h + '</tbody>';
    var info = el('ieInfo');
    if (info) info.textContent = '共 ' + ROWS.length + ' 个行业 · 已显示 ' + arr.length + ' 个'
      + (q ? '（已筛选）' : '');
  }

  function apply(d) {
    D = d;
    ROWS = (d.rows || []).slice();
    renderSummary(d);
    renderRules(d);
    renderTable();
    var foot = el('ieFoot');
    if (foot) {
      foot.textContent = '数据更新：' + (d.updated || '—')
        + '｜份额统计日：' + (d.scale_date || '—')
        + '｜' + (d.note || '')
        + (d.stale ? '｜⚠ 实时源暂不可用，当前展示上一次成功快照' : '');
    }
    var btn = el('ieRefresh');
    if (btn) { btn.disabled = false; btn.textContent = '↻ 刷新数据'; }
  }

  function fetchList(force) {
    if (D && D.ok && !force) return Promise.resolve(D);
    if (fetching) return fetching;
    var url = '/api/market/industry-etf' + (force ? '?force=1&t=' + Date.now() : '');
    var p = window.publicMarketFetch(url, { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
    fetching = p;
    var clear = function () { if (fetching === p) fetching = null; };
    p.then(clear, clear);
    return p;
  }

  function handle(d, force) {
    if (d && d.computing) {
      if (retryN++ < RETRY_MAX) {
        showLoading();
        setTimeout(function () { fetchList(true).then(function (x) { handle(x, true); }).catch(fail); }, 3000);
        return;
      }
      fail(new Error('服务端生成超时，请稍后刷新'));
      return;
    }
    retryN = 0;
    if (d && d.ok && d.rows && d.rows.length) { apply(d); return; }
    fail(new Error((d && d.error) || '数据异常'));
  }
  function fail(e) {
    console.error('loadIndustryEtf', e);
    if (!D) {
      var box = el('ieStats');
      if (box) box.innerHTML = '<span class="loading">加载失败：' + esc(e.message) + '（点右上角刷新重试）</span>';
    }
    var btn = el('ieRefresh');
    if (btn) { btn.disabled = false; btn.textContent = '↻ 刷新数据'; }
  }

  function load(force) {
    if (D && D.ok && !force) { renderTable(); return; }
    showLoading();
    return fetchList(force).then(function (d) { handle(d, force); }).catch(fail);
  }

  /* 预取：把首次约 10s 的构建挪到「点击页签之前」，不改登录态、不加统计埋点。 */
  function prefetch() {
    if (prefetchDone) return;
    prefetchDone = true;
    fetchList(false).then(function (d) { handle(d, false); }).catch(function () { prefetchDone = false; });
  }
  window.prefetchIndustryEtf = prefetch;
  window.loadIndustryEtfView = function (force) {
    if (D && D.ok && !force) { renderTable(); return; }   // 预取已就绪：同步渲染
    return load(force);
  };

  document.addEventListener('DOMContentLoaded', function () {
    if (!el('s12')) return;
    var s = el('ieSearch'), k = el('ieSortKey'), dd = el('ieSortDir'), rf = el('ieRefresh');
    if (s) s.addEventListener('input', function () { q = s.value || ''; renderTable(); });
    if (k) k.addEventListener('change', function () { key = k.value; renderTable(); });
    if (dd) dd.addEventListener('click', function () {
      dir = dir === 'desc' ? 'asc' : 'desc';
      dd.textContent = dir === 'desc' ? '↓ 从高到低' : '↑ 从低到高';
      renderTable();
    });
    if (rf) rf.addEventListener('click', function () {
      rf.disabled = true; rf.textContent = '汇总中…';
      retryN = 0;
      load(true);
    });

    var armed = false;
    function arm() {
      if (armed) return;
      armed = true;
      var run = function () { prefetch(); };
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 1200 });
      } else {
        setTimeout(run, 500);
      }
    }
    var tab = document.querySelector('#tabs .tab[data-s="s12"]');
    if (tab) {
      ['mouseenter', 'focusin', 'touchstart'].forEach(function (ev) {
        tab.addEventListener(ev, arm, { passive: true });
      });
    }
    ['pointerdown', 'keydown'].forEach(function (ev) {
      document.addEventListener(ev, arm, { passive: true, once: true });
    });
    window.addEventListener('scroll', arm, { passive: true, once: true });
    if (el('s12').classList.contains('active')) arm();   // 深链 ?tab=s12
  });
})();

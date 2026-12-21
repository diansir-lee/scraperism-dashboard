// ══════════════════════════════════════════════════════════════════════════════
// 複委託月成交統計 (sbk_trading)
//
// 兩個視圖（券商排行／市佔走勢）用分頁切換，沒有「管理」分頁，抓資料走右上角狀態標籤。
// 券商排行以元大為主角：市佔率走勢＋摘要、投資人類型、全部券商排行，三塊都跟著月份選單。
// 元大的歷史一次拿齊（/api/sbk-trading/focus），換月份只在前端切，不再打 API。
// ══════════════════════════════════════════════════════════════════════════════

let _sbkMissing   = []
let _sbkFetching   = false
let _sbkPeriods    = []
let _sbkView       = 'rank'     // 'rank' | 'typeshare'
let _sbkInited     = false
let _sbkTableData  = null   // 選定月份的排行資料，表格重新渲染／匯出都讀這裡，不用重打 API
let _sbkLatest     = null   // 最新一期的排行資料，元大摘要、走勢、投資人類型固定看這一期
let _sbkFocus      = null   // 元大每個月的成交、名次、各類型成交（舊到新）
let _sbkFocusChart = null
let _sbkFocusRange = 12     // 12 | 24 | 36（月），到最新一期為止

// typeshare state
let _sbkTypeChart   = null
let _sbkTypeRange   = 12    // 12 | 24 | 36（月）——跟類型篩選是分開的兩個狀態
let _sbkHistoryData = null
let _sbkTypeIdx     = 0
let _sbkSelected    = []
let _sbkSlots       = new Map()   // 券商代碼 → 比較圖色號（chart-timeseries.js），移除別家不會改到


// ── Formatters ────────────────────────────────────────────────────────────────

function sbkFmtPeriod(p) { return p.slice(0, 4) + '/' + p.slice(4) }

function sbkFmtBil(n) {
  if (n == null) return '-'
  const sign = n < 0 ? '−' : ''
  return sign + (Math.abs(n) / 1e8).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 億'
}
function sbkPct(v, d = 2) { return v == null ? '-' : v.toFixed(d) + '%' }
// 增減：正紅負綠，正負號跟顏色照捨入後的數字；缺值 '-'
function sbkChg(v, unit, d = 2) {
  if (v == null || !isFinite(v)) return '<span class="sbk-nc">-</span>'
  const r = Number(v.toFixed(d))
  return `<span class="${r > 0 ? 'sbk-up' : r < 0 ? 'sbk-dn' : 'sbk-nc'}">${r > 0 ? '+' : r < 0 ? '−' : ''}${
    Math.abs(r).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })}${unit}</span>`
}
// 比率增減寫在摘要時用箭頭（▲ 0.26 百分點），持平寫「–」；表格用 sbkChg(v, ' 百分點')
function sbkChgPt(v) {
  if (v == null || !isFinite(v)) return '<span class="sbk-nc">-</span>'
  const r = Number(v.toFixed(2))
  return r === 0 ? '<span class="sbk-nc">–</span>'
    : `<span class="${r > 0 ? 'sbk-up' : 'sbk-dn'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r).toFixed(2)} 百分點</span>`
}
// 摘要卡的金額增減：箭頭寫在金額前面（▲ 99.92 億），跟在後面括號裡的百分比不再帶箭頭
// （arrow:false），一個增減只出現一次方向。表格照舊用 sbkChg 的 +／−。
function sbkChgSum(v, unit, arrow = true) {
  if (v == null || !isFinite(v)) return '<span class="sbk-nc">-</span>'
  const r = Number(v.toFixed(2))
  const n = Math.abs(r).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (r === 0) return `<span class="sbk-nc">${arrow ? '–' : n + unit}</span>`
  return `<span class="${r > 0 ? 'sbk-up' : 'sbk-dn'}">${arrow ? (r > 0 ? '▲ ' : '▼ ') : ''}${n}${unit}</span>`
}
// 升降（照台股定期定額）：沒有變動、或沒有上個月可比（資料第一期）就不顯示
function sbkMove(b) {
  if (b.rank_chg == null) return _sbkTableData.prev_period ? { text: 'NEW', cls: 'nw' } : null
  return b.rank_chg ? { text: (b.rank_chg > 0 ? '▲' : '▼') + Math.abs(b.rank_chg), cls: b.rank_chg > 0 ? 'up' : 'dn' } : null
}
function sbkDisplayName(name) {
  return name.replace(/證券$/, '').replace(/銀行$/, '').replace(/金融$/, '') || name
}

// ── State banners ────────────────────────────────────────────────────────────

function sbkShowState(which) {
  const map = {
    'sbk-state-loading': 'flex', 'sbk-state-empty': 'flex',
    'sbk-state-error': 'flex', 'sbk-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sbkCheckUpdate() {
  const d = await checkUpdateStatus('sbk-update-status', '/api/sbk-trading/check-update', sbkStartFetch)
  if (!d) return
  _sbkMissing = d.missing || []
}

async function sbkStartFetch() {
  if (_sbkFetching || _sbkMissing.length === 0) return
  _sbkFetching = true
  renderStatusBadge('sbk-update-status', 'fetching', { total: _sbkMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sbk_trading' }),
    }).then(r => r.json())
    _sbkFetching = false
    if (d.ok) {
      _sbkHistoryData = null
      _sbkFocus = null
      _sbkTypeChart?.destroy(); _sbkTypeChart = null
      await sbkCheckUpdate()
      await sbkLoadPeriods()
      if (_sbkView === 'typeshare') sbkLoadTypeHistory()
      sbkShowState('sbk-content')
    } else {
      renderStatusBadge('sbk-update-status', 'error', { onRetry: sbkStartFetch })
    }
  } catch {
    _sbkFetching = false
    renderStatusBadge('sbk-update-status', 'error', { onRetry: sbkStartFetch })
  }
}

// ── Month select ─────────────────────────────────────────────────────────────

async function sbkLoadPeriods() {
  try {
    const list = await fetch('/api/available-data?scraper=sbk_trading').then(r => r.json())
    _sbkPeriods = (list || []).map(it => it.period).filter(Boolean).sort().reverse()
  } catch { _sbkPeriods = [] }
  const sel = document.getElementById('sbk-month-select')
  if (!sel) return
  if (!_sbkPeriods.length) { sbkShowState('sbk-state-empty'); return }
  sel.innerHTML = _sbkPeriods.map(p => `<option value="${p}">${sbkFmtPeriod(p)}</option>`).join('')
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', () => sbkLoad(sel.value))
  }
  enhanceDropdownSelect('sbk-month-select')
  await sbkLoad(_sbkPeriods[0])
}

// ── View toggle ──────────────────────────────────────────────────────────────

function sbkInitViewToggle() {
  const vt = document.getElementById('sbk-view-toggle')
  if (vt && !vt.dataset.bound) {
    vt.dataset.bound = '1'
    vt.addEventListener('click', e => {
      const b = e.target.closest('.view-tab'); if (!b) return
      _sbkView = b.dataset.v
      vt.querySelectorAll('.view-tab').forEach(x => {
        x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b)
      })
      document.getElementById('sbk-view-rank').classList.toggle('active', _sbkView === 'rank')
      document.getElementById('sbk-view-typeshare').classList.toggle('active', _sbkView === 'typeshare')
      if (_sbkView === 'typeshare' && !_sbkHistoryData) sbkLoadTypeHistory()
      else if (_sbkView === 'typeshare' && _sbkTypeChart) {
        // 視圖從 display:none 切回來時容器寬度剛變動，等下一幀再量一次
        requestAnimationFrame(() => { _sbkTypeChart && _sbkTypeChart.resize() })
      }
      if (_sbkView === 'rank') requestAnimationFrame(() => _sbkFocusChart?.resize())
    })
  }
  const fr = document.getElementById('sbk-focus-range')
  if (fr && !fr.dataset.bound) {
    fr.dataset.bound = '1'
    fr.addEventListener('click', e => {
      const b = e.target.closest('.sbk-toggle-btn'); if (!b) return
      _sbkFocusRange = parseInt(b.dataset.v, 10)
      fr.querySelectorAll('.sbk-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sbkDrawFocusChart()
    })
    document.getElementById('sbk-focus-export-btn').addEventListener('click', sbkExportFocusXlsx)
  }
  const tf = document.getElementById('sbk-type-filter')
  if (tf && !tf.dataset.bound) {
    tf.dataset.bound = '1'
    tf.addEventListener('click', e => {
      const b = e.target.closest('.sbk-chip'); if (!b) return
      _sbkTypeIdx = parseInt(b.dataset.i, 10)
      tf.querySelectorAll('.sbk-chip').forEach(x => x.classList.toggle('active', x === b))
      sbkDrawTypeShareChart()
    })
  }
  const rt = document.getElementById('sbk-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.sbk-toggle-btn'); if (!b) return
      _sbkTypeRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.sbk-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sbkDrawTypeShareChart()
    })
  }
  const teb = document.getElementById('sbk-typeshare-export-btn')
  if (teb && !teb.dataset.bound) {
    teb.dataset.bound = '1'
    teb.addEventListener('click', sbkExportTypeShareXlsx)
  }
}

// ── 券商排行 ─────────────────────────────────────────────────────────────────

async function sbkLoad(period) {
  if (!period) return
  const sel = document.getElementById('sbk-month-select')
  if (sel && sel.value !== period) sel.value = period
  // 換月份時舊畫面留著，新資料到了直接換掉，不閃載入中
  if (!_sbkTableData) sbkShowState('sbk-state-loading')
  try {
    const get = url => fetch(url).then(r => r.json())
    const [d, f] = await Promise.all([
      get('/api/sbk-trading/data?period=' + period),
      _sbkFocus || get('/api/sbk-trading/focus'),
    ])
    if (sel && sel.value !== period) return   // 等待時又換了月份，讓後面那次畫
    if (!d.ok || !f.ok) {
      document.getElementById('sbk-error-text').textContent = d.error || f.error || '載入失敗'
      sbkShowState('sbk-state-error')
      return
    }
    _sbkTableData = d
    _sbkFocus = f
    sbkShowState('sbk-content')
    sbkRenderTable()
    if (period === _sbkPeriods[0]) {   // 月份選單只換券商排行，上面三塊固定看最新一期
      _sbkLatest = d
      sbkRenderSummary()
      sbkRenderTypes()
      sbkDrawFocusChart()
    }
  } catch (e) {
    document.getElementById('sbk-error-text').textContent = '載入失敗：' + e.message
    sbkShowState('sbk-state-error')
  }
}

// ── 元大：摘要、走勢、投資人類型 ─────────────────────────────────────────────

const sbkDiv = (a, b) => a == null || !b ? null : a / b * 100   // 百分比；缺值或市場是 0 就沒有
const sbkSub = (a, b) => a == null || b == null ? null : a - b

// 最新一期、上個月、去年同月在 _sbkFocus 裡的位置（沒有那個月就是 -1，取值得到 undefined → 缺值）
function sbkFocusIdx() {
  const p = _sbkLatest.period, at = (y, m) => _sbkFocus.labels.indexOf(`${y}/${String(m).padStart(2, '0')}`)
  const y = +p.slice(0, 4), m = +p.slice(4)
  return { cur: at(y, m), prev: m > 1 ? at(y, m - 1) : at(y - 1, 12), yago: at(y - 1, m) }
}
const sbkFocusShare = i => sbkDiv(_sbkFocus.amount[i], _sbkFocus.market[i])

function sbkRenderSummary() {
  const el = document.getElementById('sbk-focus-sum'), d = _sbkLatest, f = _sbkFocus
  const { cur, prev, yago } = sbkFocusIdx()
  const share = sbkFocusShare(cur), me = d.brokers.find(b => b.code === f.code)
  const chgPt = i => sbkChgPt(sbkSub(share, sbkFocusShare(i)))
  const chgYi = (a, i) => sbkChgSum(a[i] == null ? null : (a[cur] - a[i]) / 1e8, ' 億')
  const mkt = i => chgYi(f.market, i) + (f.market[i] ? `（${sbkChgSum((f.market[cur] / f.market[i] - 1) * 100, '%', false)}）` : '')
  const val = s => { const m = /^(.*) (億)$/.exec(s); return m ? `${m[1]} <small>${m[2]}</small>` : s }

  // 近 12 個月（到最新一期為止）市佔率最高的那個月
  const win = f.labels.map((_, i) => i).slice(Math.max(0, cur - 11), cur + 1).filter(i => f.amount[i] != null)
  const best = win.length ? win.reduce((a, b) => sbkFocusShare(b) > sbkFocusShare(a) ? b : a) : -1
  const ytdRank = me && 1 + d.brokers.filter(b => b.ytd_amount > me.ytd_amount).length

  const stat = (k, v, n) => `<div class="sbk-stat"><div class="sbk-stat-k">${k}</div><div class="sbk-stat-v">${v}</div><div class="sbk-stat-n">${n}</div></div>`
  const fact = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`
  el.innerHTML = `
    <div class="sbk-card-title sbk-lg">元大摘要<span class="ts-meta sbk-sum-meta">最新一期 ${sbkFmtPeriod(d.period)}</span></div>
    <div class="sbk-hero">
      <div class="sbk-stat-k"><span class="sbk-sm">元大</span>市佔率<span class="sbk-sm"> · 最新一期 ${sbkFmtPeriod(d.period)}</span></div>
      <div class="sbk-hero-v">${sbkPct(share)}${f.rank[cur] ? `<span class="sbk-hero-rank">第 ${f.rank[cur]} 名</span>` : ''}</div>
      <div class="sbk-hero-n sbk-lg"><span>較上月 ${chgPt(prev)}</span><span>較去年同月 ${chgPt(yago)}</span></div>
    </div>
    <div class="sbk-stats sbk-lg">
      ${stat('元大成交', val(sbkFmtBil(f.amount[cur])), `較上月 ${chgYi(f.amount, prev)}<br>較去年同月 ${chgYi(f.amount, yago)}`)}
      ${stat('市場成交', val(sbkFmtBil(d.total)), `較上月 ${mkt(prev)}<br>較去年同月 ${mkt(yago)}`)}
      ${stat(`${d.period.slice(0, 4)} 年市佔率`, sbkPct(me ? me.ytd_share : null), me ? `第 ${ytdRank} 名` : '-')}
      ${stat(`近 ${win.length} 個月最高市佔率`, sbkPct(best < 0 ? null : sbkFocusShare(best)), best < 0 ? '-' : `${f.labels[best]} · 第 ${f.rank[best]} 名`)}
    </div>
    <dl class="sbk-facts sbk-sm">
      ${fact('較上月', chgPt(prev))}${fact('較去年同月', chgPt(yago))}
      ${fact('元大成交', f.amount[cur] == null ? '-' : mtYi(f.amount[cur] / 1e8))}${fact('市場成交', mtYi(d.total / 1e8))}
      ${fact('市場較上月', mkt(prev))}${fact('市場較去年同月', mkt(yago))}
    </dl>`
}

// 走勢圖跟匯出共用：到最新一期為止的近 N 個月
function sbkCurrentFocusData() {
  if (!_sbkFocus || !_sbkLatest) return null
  const end = sbkFocusIdx().cur + 1, from = Math.max(0, end - _sbkFocusRange)
  return _sbkFocus.labels.slice(from, end).map((label, k) => ({
    label, share: sbkFocusShare(from + k), rank: _sbkFocus.rank[from + k], amount: _sbkFocus.amount[from + k],
  }))
}

function sbkDrawFocusChart() {
  const rows = sbkCurrentFocusData()
  if (!rows?.length) return
  _sbkFocusChart = tsDrawChart(_sbkFocusChart, {
    canvas: document.getElementById('sbk-focus-canvas'),
    labels: rows.map(r => r.label),
    series: [{ label: '元大市佔率', color: tsSeriesColor(), data: rows.map(r => r.share) }],
    unit: '%', zero: true,
    pointLabels: { fmt: v => sbkPct(v), thin: true, sub: i => rows[i].rank ? `第 ${rows[i].rank}` : '' },
    tipExtra: i => [
      { label: '名次', text: rows[i].rank ? `第 ${rows[i].rank} 名` : '-' },
      { label: '成交', text: sbkFmtBil(rows[i].amount) },
    ],
  })
}

function sbkExportFocusXlsx() {
  const rows = sbkCurrentFocusData()
  if (!rows?.length) return
  exportTableXlsx(xlsxFilename(['複委託月成交統計', '元大市佔率走勢'], rows[0].label, rows[rows.length - 1].label), '元大市佔率走勢',
    ['月份', '元大市佔率 (%)', '名次', '元大成交 (元)'],
    rows.map(r => [r.label, r.share == null ? '' : Number(r.share.toFixed(2)), r.rank ?? '', r.amount ?? '']))
}

// 近 12 個月的小折線（缺的月份跳過），最後一點加圓點
function sbkSpark(vals) {
  const pts = vals.map((v, i) => [i, v]).filter(p => p[1] != null)
  if (pts.length < 2) return ''
  const W = 120, H = 26, ys = pts.map(p => p[1]), lo = Math.min(...ys), span = Math.max(...ys) - lo || 1
  const xy = pts.map(([i, v]) => [3 + (W - 6) * i / (vals.length - 1), H - 4 - (H - 8) * (v - lo) / span].map(n => n.toFixed(1)))
  const [x, y] = xy[xy.length - 1]
  return `<svg class="sbk-spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><polyline points="${xy.map(p => p.join(',')).join(' ')}"/><circle cx="${x}" cy="${y}" r="2.6"/></svg>`
}

function sbkRenderTypes() {
  const { cur, prev, yago } = sbkFocusIdx(), total = _sbkFocus.market[cur]
  const rows = _sbkFocus.types.map(t => {
    const share = i => sbkDiv(t.amount[i], t.market[i])
    const from = Math.max(0, cur - 11)
    return {
      label: t.label, market: t.market[cur], ofMarket: sbkDiv(t.market[cur], total), amount: t.amount[cur], share: share(cur),
      mom: sbkSub(share(cur), share(prev)), yoy: sbkSub(share(cur), share(yago)),
      trend: t.market.slice(from, cur + 1).map((_, k) => share(from + k)),
    }
  })
  document.getElementById('sbk-type-spark-th').textContent = `元大近 ${rows[0]?.trend.length ?? 12} 個月`
  document.getElementById('sbk-type-tbody').innerHTML = rows.map(r => `<tr>
      <td>${r.label}</td><td>${sbkFmtBil(r.market)}</td><td class="dt-share-2">${sbkPct(r.ofMarket)}</td><td>${sbkFmtBil(r.amount)}</td>
      <td class="dt-share">${sbkPct(r.share)}</td><td>${sbkChg(r.mom, ' 百分點')}</td><td>${sbkChg(r.yoy, ' 百分點')}</td>
      <td>${sbkSpark(r.trend)}</td></tr>`).join('')

  // 小版：兩行一格，四類各一列
  const yi = n => n == null ? '-' : mtYi(n / 1e8)
  const two = (a, b) => ({ html: `<span class="sbk-two"><span>${a}</span><span>${b}</span></span>` })
  mtRender('sbk-type-mtable', ['類型', two('元大市佔率', '成交'), two('較上月', '較去年同月')], rows.map(r => [
    { name: r.label, sub: `市場 ${yi(r.market)} · ${sbkPct(r.ofMarket, 1)}` },
    two(`<span class="dt-share">${sbkPct(r.share)}</span>`, yi(r.amount)),
    two(sbkChg(r.mom, ' 百分點'), sbkChg(r.yoy, ' 百分點')),
  ]))
}

// ── 全部券商排行 ─────────────────────────────────────────────────────────────

function sbkCurrentTableRows() {
  if (!_sbkTableData) return []
  return _sbkTableData.brokers
}

function sbkRenderTable() {
  const tbody = document.getElementById('sbk-tbody')
  if (!tbody) return
  const rows = sbkCurrentTableRows(), top = rows[0]?.trade_amount || 1
  const me = b => b.code === _sbkFocus?.code
  tbody.innerHTML = rows.map(b => {
    const mv = sbkMove(b)
    return `
    <tr${me(b) ? ' class="sbk-me"' : ''}>
      <td><span class="sbk-rk"><span class="sbk-rk-n">${b.rank}</span>${mv ? `<span class="dlt-badge ${mv.cls}">${mv.text}</span>` : ''}</span></td>
      <td class="td-l"><span class="td-code-val">${b.code}</span></td>
      <td class="td-l"><span class="td-name-val" title="${b.name}">${b.name}</span></td>
      <td class="sbk-bar-cell"><div class="sbk-bar" style="width:${(b.trade_amount / top * 100).toFixed(2)}%"></div></td>
      <td class="dt-share">${b.market_share.toFixed(2)}%</td>
      <td>${sbkChg(b.share_chg, ' 百分點')}</td>
      <td>${sbkFmtBil(b.trade_amount)}</td>
      <td>${sbkFmtBil(b.ytd_amount)}</td>
      <td class="dt-share">${b.ytd_share.toFixed(2)}%</td>
    </tr>`
  }).join('')

  // 小版（mobile-table.js）：名次／升降、名稱／代號收進第一欄。「顯示」本月＝金額放代號旁邊，
  // 留市佔率跟較上月；今年以來沒有較上月，改放累計成交跟市佔率
  const ytd = _sbkMSlice === 'ytd'
  mtRender('sbk-mtable', ytd ? ['券商', '成交', '市佔率'] : ['券商', '市佔率', '較上月'], rows.map(b => {
    const mv = sbkMove(b), yi = n => n == null ? '-' : mtYi(n / 1e8)
    const name = {
      rank: b.rank, name: b.name, sub: ytd ? b.code : `${b.code} · ${yi(b.trade_amount)}`,
      ...(mv ? { move: mv.text, moveCls: mv.cls === 'nw' ? 'mt-new' : 'dlt-badge ' + mv.cls } : {}),
    }
    return ytd ? [name, yi(b.ytd_amount), { v: b.ytd_share.toFixed(2) + '%', cls: 'dt-share' }]
      : [name, { v: b.market_share.toFixed(2) + '%', cls: 'dt-share' }, { html: sbkChg(b.share_chg, ' 百分點') }]
  }), { rank: true })
  const at = rows.findIndex(me)
  if (at >= 0) document.querySelectorAll('#sbk-mtable tbody tr')[at].classList.add('sbk-me')
}
let _sbkMSlice = 'month'   // 手機表格「顯示」：month 本月／ytd 今年以來

// ── Table controls（XLSX 匯出）──────────────────────────────────────────────
// 排行表一律顯示全部券商，匯出共用 exportTableXlsx()（static/js/xlsx-export.js）。

function sbkInitTableControls() {
  mtBindSlice('sbk-mslice', v => { _sbkMSlice = v; sbkRenderTable() })
  const btn = document.getElementById('sbk-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sbkExportTableXlsx)
  }
}

function sbkExportTableXlsx() {
  const rows = sbkCurrentTableRows()
  if (!rows.length) return
  const headers = ['排名', '升降', '代號', '名稱', '月市佔率 (%)', '較上月 (百分點)', '本月成交 (億)', '今年以來成交 (億)', '年市佔率 (%)']
  const dataRows = rows.map(b => [
    b.rank, sbkMove(b)?.text ?? '', b.code, b.name, b.market_share,
    b.share_chg == null ? '' : Number(b.share_chg.toFixed(2)),
    Math.round(b.trade_amount / 1e6) / 100, Math.round(b.ytd_amount / 1e6) / 100, b.ytd_share,
  ])
  const period = document.getElementById('sbk-month-select')?.value || ''
  exportTableXlsx(xlsxFilename(['複委託月成交統計', '券商排行'], period), '券商排行', headers, dataRows)
}

// ── 市佔走勢 ─────────────────────────────────────────────────────────────────

function sbkBrokerColor(code) {
  return tsCompareColor(_sbkSlots.get(code) ?? 0)
}

async function sbkLoadTypeHistory() {
  const emptyEl = document.getElementById('sbk-ts-empty')
  const contEl = document.getElementById('sbk-ts-content')
  try {
    const d = await fetch('/api/sbk-trading/history').then(r => r.json())
    if (!d.ok) throw new Error(d.error)
    _sbkHistoryData = d
    _sbkSelected = d.brokers.slice(0, 5).map(b => b.code)
    _sbkSlots = new Map(_sbkSelected.map((c, i) => [c, i]))
    if (emptyEl) emptyEl.style.display = 'none'
    if (contEl) contEl.style.display = 'block'
    sbkDrawTypeShareChart()
    requestAnimationFrame(() => { _sbkTypeChart && _sbkTypeChart.resize() })
  } catch {
    if (emptyEl) emptyEl.style.display = 'flex'
    if (contEl) contEl.style.display = 'none'
  }
}

// 圖上方的券商標籤＋「新增」（共用的 tsComparePicker）
let _sbkPicker = null
function sbkRenderChips() {
  if (!_sbkHistoryData) return
  if (!_sbkPicker) {
    _sbkPicker = tsComparePicker(document.getElementById('sbk-ts-legend'), {
      noun: '券商',
      selected: () => _sbkSelected.map(code => {
        const b = _sbkHistoryData.brokers.find(x => x.code === code)
        return b && { key: code, name: sbkDisplayName(b.name), slot: _sbkSlots.get(code) ?? 0 }
      }).filter(Boolean),
      options: () => _sbkHistoryData.brokers.map(b => ({ key: b.code, name: sbkDisplayName(b.name), code: b.code })),
      onAdd: code => sbkAddBroker(code),
      onRemove: code => sbkRemoveBroker(code),
    })
  }
  _sbkPicker.render()
}

function sbkRemoveBroker(code) {
  _sbkSelected = _sbkSelected.filter(c => c !== code)
  _sbkSlots.delete(code)   // 其他家的色號不動
  sbkDrawTypeShareChart()
}
function sbkAddBroker(code) {
  if (_sbkSelected.includes(code)) return
  if (_sbkSelected.length >= TS_COMPARE_MAX) { showToast(`最多同時比較 ${TS_COMPARE_MAX} 家券商`); return }
  _sbkSlots.set(code, tsCompareFreeSlot([..._sbkSlots.values()]))
  _sbkSelected.push(code)
  sbkDrawTypeShareChart()
}

// 圖表跟匯出共用同一份「目前實際顯示的資料」——區間（12/24/36M）、類型
// 篩選、已選券商都算進去，避免圖表跟匯出各自重算一次、兩邊漸漸兜不起來。
function sbkCurrentTypeShareData() {
  if (!_sbkHistoryData) return null
  const d = _sbkHistoryData
  const n = _sbkTypeRange > 0 ? Math.min(_sbkTypeRange, d.labels.length) : d.labels.length
  const labels = d.labels.slice(-n)
  const visible = _sbkSelected.map(code => d.brokers.find(b => b.code === code)).filter(Boolean)
  const series = visible.map(b => ({
    code: b.code,
    name: sbkDisplayName(b.name),
    data: (_sbkTypeIdx === 0 ? b.shares_total : b.shares_type[_sbkTypeIdx - 1]).slice(-n),
  }))
  return { labels, series }
}

// 沒選券商時卡片照樣留著（「新增」在卡片裡），只把圖換成提示
function sbkDrawTypeShareChart() {
  const cur = sbkCurrentTypeShareData()
  if (!cur) return
  const empty = !cur.series.length
  document.querySelector('#sbk-ts-content .ts-cmp-body').style.display = empty ? 'none' : ''
  document.getElementById('sbk-ts-chart-empty').style.display = empty ? 'flex' : 'none'
  // 圖上方的券商標籤就是圖例，不另外畫；最新值在圖右側的清單（只有大版）
  if (!empty) _sbkTypeChart = tsDrawChart(_sbkTypeChart, {
    canvas: document.getElementById('sbk-typeshare-canvas'),
    labels: cur.labels,
    series: cur.series.map(s => ({ key: s.code, label: s.name, color: sbkBrokerColor(s.code), data: s.data })),
    unit: '%',
    compare: { legend: document.getElementById('sbk-ts-legend'), side: document.getElementById('sbk-ts-side') },
  })
  sbkRenderChips()
}

document.addEventListener('themechange', () => {
  if (_sbkTypeChart) sbkDrawTypeShareChart()
  if (_sbkFocusChart) sbkDrawFocusChart()
})

function sbkExportTypeShareXlsx() {
  const cur = sbkCurrentTypeShareData()
  if (!cur || !cur.series.length) return
  const headers = ['月份', ...cur.series.map(s => s.name)]
  const dataRows = cur.labels.map((label, i) => [
    label,
    ...cur.series.map(s => s.data[i] != null ? Number(s.data[i].toFixed(2)) : ''),
  ])
  const typeLabel = ['合計', '非專業投資人', '專業投資人', '高資產客戶', '專業機構投資人'][_sbkTypeIdx]
  exportTableXlsx(xlsxFilename(['複委託月成交統計', '市佔率走勢', typeLabel], cur.labels[0], cur.labels[cur.labels.length - 1]), '市佔率走勢', headers, dataRows)
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sbkPreloading = null
function sbkPreload() {
  sbkInitViewToggle()
  sbkInitTableControls()
  if (!_sbkPreloading) {
    _sbkInited = true
    _sbkPreloading = (() => {
      sbkShowState('sbk-state-loading')
      return sbkLoadPeriods().catch(() => sbkShowState('sbk-state-empty'))
    })()
  }
  return _sbkPreloading
}

const _sbkOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sbkOrigSelect(id)
  if (id !== 'sbk_trading') return
  sbkPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sbk_trading', sbkCheckUpdate)
  else sbkCheckUpdate()
}

window.Boot?.register('sbk_trading', {
  badge: 'sbk-update-status',
  preload: sbkPreload,
  check: sbkCheckUpdate,
  fetch: sbkStartFetch,
})

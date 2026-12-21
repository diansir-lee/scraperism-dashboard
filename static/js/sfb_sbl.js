// ══════════════════════════════════════════════════════════════════════════════
// 借券交易統計 (sfb_sbl)
//
// sfb_investor_structure 的儀表板視覺語言。純儀表板（沒有「管理」分頁），
// 抓資料走右上角狀態標籤。趨勢圖是手刻 SVG 面積圖（比照
// investor_account_openings 的「累計開戶人數」），KPI sparkline 也是手刻 SVG。
// ══════════════════════════════════════════════════════════════════════════════

function _sblVar(name) {
  const el = document.getElementById('panel-sfb_sbl')
  return getComputedStyle(el).getPropertyValue(name).trim()
}

let _sblMissing    = []
let _sblFetching   = false
let _sblTrend      = null
let _sblMetric     = 'val'   // 'val' | 'ratio'
let _sblRange      = 12      // 12 | 24 | 36（月）
let _sblTableLimit = 12
let _sblInited     = false

// ── Formatters ────────────────────────────────────────────────────────────────

function sblFmtYi(n) {
  if (n == null) return '-'
  return (n * 10).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function sblFmtN(n) {
  if (n == null) return '-'
  return Math.round(n).toLocaleString('zh-TW')
}
// 表格儲存格帶單位（`31,196.50 億`、`15,211,473 張`），缺值只顯示 `-`
function sblCellYi(n) { return n == null ? '-' : sblFmtYi(n) + ' 億' }
function sblCellN(n)  { return n == null ? '-' : sblFmtN(n) + ' 張' }
function sblFmtPct(v) {
  if (v == null) return '-'
  return (v * 100).toFixed(2) + '%'
}
// 佔比的期間增減：兩期佔比相減，寫「百分點」（全站比率增減規則）；方向由呼叫端的 ▲▼ 表示
function sblFmtPP(d) {
  if (d == null) return '-'
  return Math.abs(d * 100).toFixed(2) + ' 百分點'
}
function sblFmtYiDelta(d) {
  if (d == null) return '-'
  return (d >= 0 ? '+' : '−') + Math.abs(d * 10).toLocaleString('zh-TW', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + ' 億'
}

// ── State banners ────────────────────────────────────────────────────────────

function sblShowState(which) {
  const map = {
    'sbl-state-loading': 'flex', 'sbl-state-empty': 'flex',
    'sbl-state-error': 'flex', 'sbl-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sblCheckUpdate() {
  const d = await checkUpdateStatus('sbl-update-status', '/api/sfb-sbl/check-update', sblStartFetch)
  if (!d) return
  _sblMissing = d.missing || []
}

async function sblStartFetch() {
  if (_sblFetching || _sblMissing.length === 0) return
  _sblFetching = true
  renderStatusBadge('sbl-update-status', 'fetching', { total: _sblMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sfb_sbl' }),
    }).then(r => r.json())
    _sblFetching = false
    if (d.ok) {
      _sblTrend = null
      await sblCheckUpdate()
      await sblLoadTrend()
      sblShowState('sbl-content')
    } else {
      renderStatusBadge('sbl-update-status', 'error', { onRetry: sblStartFetch })
    }
  } catch {
    _sblFetching = false
    renderStatusBadge('sbl-update-status', 'error', { onRetry: sblStartFetch })
  }
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function sblLoadTrend() {
  try {
    const d = await fetch('/api/sfb-sbl/trend').then(r => r.json())
    if (d.ok) { _sblTrend = d; sblRenderAll() }
  } catch {}
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sblInitToggles() {
  const mt = document.getElementById('sbl-metric-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.sbl-toggle-btn'); if (!b) return
      _sblMetric = b.dataset.v
      mt.querySelectorAll('.sbl-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sblRenderArea()
    })
  }
  const rt = document.getElementById('sbl-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.sbl-toggle-btn'); if (!b) return
      _sblRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.sbl-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sblRenderArea()
    })
  }
}

function sblInitTableControls() {
  mtBindSlice('sbl-mslice', v => { _sblMSlice = v; sblRenderTable() })
  const sel = document.getElementById('sbl-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => { _sblTableLimit = parseInt(e.target.value, 10); sblRenderTable() })
  }
  const btn = document.getElementById('sbl-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sblExportTableXlsx)
  }
}

// ── KPI row ──────────────────────────────────────────────────────────────────

function sblRenderKPI() {
  const d = _sblTrend; if (!d || !d.labels.length) return
  const n = d.labels.length, i = n - 1
  const cards = [
    { cls: 'sbl-kpi-trade', label: '借券交易金額', series: d.sbl_trade_value, kind: 'yi' },
    { cls: 'sbl-kpi-trade', label: '借券交易佔比', series: d.sbl_trade_pct,   kind: 'pct' },
    { cls: 'sbl-kpi-short', label: '借券賣出金額', series: d.sbl_short_value, kind: 'yi' },
    { cls: 'sbl-kpi-short', label: '借券賣出佔比', series: d.sbl_short_pct,   kind: 'pct' },
  ]

  const el = document.getElementById('sbl-kpi-row')
  el.innerHTML = ''
  cards.forEach(c => {
    const s = c.series || []
    const v = s[i], prev = i >= 1 ? s[i - 1] : null
    const dlt = (v != null && prev != null) ? v - prev : null
    // 佔比捨入到兩位是 0 就算持平，只寫「–」
    const flatPt = c.kind === 'pct' && dlt != null && Number((dlt * 100).toFixed(2)) === 0
    const cls = dlt == null || flatPt ? 'flat' : dlt > 0 ? 'up' : dlt < 0 ? 'down' : 'flat'
    const arrow = cls === 'up' ? '▲' : cls === 'down' ? '▼' : '–'
    const color = c.cls === 'sbl-kpi-trade' ? _sblVar('--sbl-trade') : _sblVar('--sbl-short')
    const spark = s.slice(-24)
    const sparkLabels = d.labels.slice(-24)
    const valStr = c.kind === 'yi' ? `${sblFmtYi(v)} 億` : sblFmtPct(v)
    const dltStr = dlt == null ? '-' : c.kind === 'yi' ? sblFmtYiDelta(dlt) : flatPt ? '' : sblFmtPP(dlt)

    const div = document.createElement('div')
    div.className = `sbl-kpi ${c.cls}`
    div.innerHTML = `
      <div class="sbl-kpi-label">${c.label}</div>
      <div class="sbl-kpi-value-row">
        <span class="sbl-kpi-value">${valStr}</span>
        <span class="sbl-kpi-delta ${cls}">${arrow} ${dltStr}</span>
      </div>
      <div class="sbl-kpi-spark-wrap"></div>
      <div class="sbl-kpi-foot"><span>${sparkLabels[0] || ''}</span><span>${sparkLabels[sparkLabels.length - 1] || ''}</span></div>`
    div.querySelector('.sbl-kpi-spark-wrap').append(
      sblBuildSpark(spark, sparkLabels, color, c.kind))
    el.appendChild(div)
  })
}

function sblBuildSpark(vals, labels, color, kind) {
  const ns = 'http://www.w3.org/2000/svg'
  const wrap = document.createElement('div')
  wrap.style.position = 'relative'

  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'sbl-kpi-spark')
  svg.setAttribute('viewBox', '0 0 100 30')
  svg.setAttribute('preserveAspectRatio', 'none')

  const clean = vals.map(v => v == null ? 0 : v)
  const mn = Math.min(...clean), mx = Math.max(...clean), span = (mx - mn) || 1
  const pts = clean.map((v, i) => {
    const x = clean.length > 1 ? (i / (clean.length - 1)) * 100 : 50
    const y = 28 - ((v - mn) / span) * 24
    return [x, y]
  })
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')
  const fill = line + ' L100,30 L0,30 Z'

  const fillEl = document.createElementNS(ns, 'path')
  fillEl.setAttribute('class', 'sbl-fill'); fillEl.setAttribute('d', fill)
  fillEl.setAttribute('fill', color); fillEl.style.opacity = '.12'
  const lineEl = document.createElementNS(ns, 'path')
  lineEl.setAttribute('class', 'sbl-line'); lineEl.setAttribute('d', line)
  lineEl.setAttribute('stroke', color)
  svg.append(fillEl, lineEl)

  const last = pts[pts.length - 1]
  const endDot = document.createElement('div')
  endDot.className = 'sbl-kpi-dot-el sbl-kpi-dot-end'
  endDot.style.background = color
  endDot.style.left = `${last[0]}%`; endDot.style.top = `${(last[1] / 30) * 100}%`

  const dot = document.createElement('div')
  dot.className = 'sbl-kpi-dot-el'; dot.style.background = color

  const tip = document.createElement('div')
  tip.className = 'sbl-kpi-tooltip'

  svg.addEventListener('pointermove', e => {
    const rect = svg.getBoundingClientRect()
    const frac = rect.width ? (e.clientX - rect.left) / rect.width : 0
    let idx = Math.round(frac * (pts.length - 1))
    idx = Math.max(0, Math.min(pts.length - 1, idx))
    const [px, py] = pts[idx]
    dot.style.left = `${px}%`; dot.style.top = `${(py / 30) * 100}%`; dot.style.opacity = '1'
    const raw = vals[idx]
    const txt = kind === 'yi' ? `${sblFmtYi(raw)} 億` : sblFmtPct(raw)
    tip.innerHTML = `<span class="tt-m">${labels[idx]}</span><span class="tt-v">${txt}</span>`
    tip.style.left = `${(px / 100) * rect.width}px`
    tip.classList.add('show')
  })
  svg.addEventListener('pointerleave', () => { dot.style.opacity = '0'; tip.classList.remove('show') })

  wrap.append(svg, endDot, dot, tip)
  return wrap
}

// ── Trend chart (Chart.js) ───────────────────────────────────────────────────

// 畫法在 static/js/chart-timeseries.js 的 tsDrawChart()，跟全站其他時序圖同一套。
let _sblChart = null

function sblRenderArea() {
  if (!_sblTrend) return
  const d = _sblTrend
  const isVal = _sblMetric === 'val'
  // 金額模式：原始值 * 10 = 億；比率模式：* 100 = %
  const conv = isVal ? (v => v == null ? null : v * 10) : (v => v == null ? null : v * 100)
  const n = _sblRange > 0 ? _sblRange : d.labels.length
  const v = getComputedStyle(document.getElementById('panel-sfb_sbl'))
  _sblChart = tsDrawChart(_sblChart, {
    canvas: document.getElementById('sbl-chart'),
    labels: d.labels.slice(-n).map(l => String(l).includes('/') ? l : `${String(l).slice(0, 4)}/${String(l).slice(4)}`),
    series: [
      { label: '借券交易', color: v.getPropertyValue('--sbl-trade').trim(), data: (isVal ? d.sbl_trade_value : d.sbl_trade_pct).map(conv).slice(-n) },
      { label: '借券賣出', color: v.getPropertyValue('--sbl-short').trim(), data: (isVal ? d.sbl_short_value : d.sbl_short_pct).map(conv).slice(-n) },
    ],
    unit: isVal ? '億' : '%',
  })
}

document.addEventListener('themechange', () => { if (_sblTrend) sblRenderArea() })

// ── Detail table ────────────────────────────────────────────────────────────

function sblTableStartIdx(n) {
  return _sblTableLimit > 0 ? Math.max(0, n - _sblTableLimit) : 0
}

function sblRenderTable() {
  if (!_sblTrend) return
  const d = _sblTrend
  const n = d.labels.length
  const start = sblTableStartIdx(n)
  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    rows += `<tr>
      <td class="sbl-td-period">${d.labels[i]}</td>
      <td class="sbl-grp-sep">${sblCellYi(d.sbl_trade_value?.[i])}</td>
      <td class="dt-share">${sblFmtPct(d.sbl_trade_pct?.[i])}</td>
      <td>${sblCellN(d.sbl_trading_volume?.[i])}</td>
      <td class="dt-share-2">${sblFmtPct(d.sbl_trading_volume_pct?.[i])}</td>
      <td class="sbl-grp-sep">${sblCellYi(d.sbl_short_value?.[i])}</td>
      <td class="dt-share">${sblFmtPct(d.sbl_short_pct?.[i])}</td>
      <td>${sblCellN(d.sbl_short_volume?.[i])}</td>
      <td class="dt-share-2">${sblFmtPct(d.sbl_short_volume_pct?.[i])}</td>
      <td class="sbl-grp-sep">${sblCellYi(d.sbl_balance_value?.[i])}</td>
      <td>${sblCellN(d.sbl_balance_shares?.[i])}</td>
      <td class="sbl-grp-sep">${sblCellN(d.sbl_short_balance_shares?.[i])}</td>
    </tr>`
  }
  const tbody = document.getElementById('sbl-table-body')
  if (tbody) tbody.innerHTML = rows

  // 手機版（mobile-table.js）：借券交易／借券賣出／借券餘額並排，「顯示」切金額／張數／佔比（方案 A）
  const yi = v => mtYi(v == null ? null : v * 10)   // 原始單位十億元 → 整數億
  // 張數用整數萬張（電腦版「16,530,836 張」四欄放不下）。交易量跟餘額拆成兩個切面（使用者 2026-12-18 決定）：
  // 原本一個切面四欄要寫成「1,653萬張」（不留空格）才塞得下
  const wan = v => v == null ? '-' : Math.round(v / 1e4).toLocaleString('en-US') + ' 萬張'
  const T = 'sbl-uc-trade', S = 'sbl-uc-short', B = 'sbl-uc-bal'
  const cols = {
    amt: [['借券交易', T, 'sbl_trade_value', yi], ['借券賣出', S, 'sbl_short_value', yi], ['借券餘額', B, 'sbl_balance_value', yi]],
    vol: [['借券交易', T, 'sbl_trading_volume', wan], ['借券賣出', S, 'sbl_short_volume', wan]],
    bal: [['借券餘額', B, 'sbl_balance_shares', wan], ['賣出餘額', S, 'sbl_short_balance_shares', wan]],
    pct: [['交易值比', T, 'sbl_trade_pct', sblFmtPct, 'dt-share'], ['交易量比', T, 'sbl_trading_volume_pct', sblFmtPct, 'dt-share-2'],
          ['賣出值比', S, 'sbl_short_pct', sblFmtPct, 'dt-share'], ['賣出量比', S, 'sbl_short_volume_pct', sblFmtPct, 'dt-share-2']],
  }[_sblMSlice]
  const mrows = []
  for (let i = n - 1; i >= start; i--) mrows.push([d.labels[i], ...cols.map(([, , key, fmt, cls]) => ({ v: fmt(d[key]?.[i]), cls }))])
  mtRender('sbl-mtable', ['月份', ...cols.map(([v, cls]) => ({ v, cls }))], mrows)
}
let _sblMSlice = 'amt'   // 手機表格「顯示」：amt 金額／vol 張數／bal 餘額（張數）／pct 佔比

function sblExportTableXlsx() {
  if (!_sblTrend) return
  const d = _sblTrend
  const n = d.labels.length
  const start = sblTableStartIdx(n)
  const headers = [
    '月份',
    '借券交易 成交值 (十億元)', '借券交易 值佔比 (%)', '借券交易 成交量 (張)', '借券交易 量佔比 (%)',
    '借券賣出 成交值 (十億元)', '借券賣出 值佔比 (%)', '借券賣出 成交量 (張)', '借券賣出 量佔比 (%)',
    '借券餘額 市值 (十億元)', '借券餘額 張數', '借券賣出餘額 張數',
  ]
  // 匯出照金管會 t14-1 原表的數值與單位，不換算、不捨入（使用者 2026/10 決定）：
  // 金額十億元、佔比 %、張數保留零股小數（借券賣出餘額如 15,802,805.331）。
  // 佔比在 cleaner 存成 ÷100 的小數，×100 還原時用 toPrecision 只去掉浮點雜訊
  const raw = v => v != null ? v : ''
  const pc  = v => v != null ? +(v * 100).toPrecision(12) : ''
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    dataRows.push([
      d.labels[i],
      raw(d.sbl_trade_value?.[i]), pc(d.sbl_trade_pct?.[i]), raw(d.sbl_trading_volume?.[i]), pc(d.sbl_trading_volume_pct?.[i]),
      raw(d.sbl_short_value?.[i]), pc(d.sbl_short_pct?.[i]), raw(d.sbl_short_volume?.[i]), pc(d.sbl_short_volume_pct?.[i]),
      raw(d.sbl_balance_value?.[i]), raw(d.sbl_balance_shares?.[i]), raw(d.sbl_short_balance_shares?.[i]),
    ])
  }
  exportTableXlsx(xlsxFilename(['借券交易'], d.labels[start], d.labels[n - 1]), '逐期資料', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function sblRenderAll() {
  if (!_sblTrend) return
  sblRenderKPI()
  sblRenderArea()
  sblRenderTable()
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sblPreloading = null
function sblPreload() {
  sblInitToggles()
  sblInitTableControls()
  if (!_sblPreloading) {
    _sblInited = true
    _sblPreloading = (() => {
      sblShowState('sbl-state-loading')
      return fetch('/api/sfb-sbl/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sblLoadTrend()
          sblShowState('sbl-content')
        } else {
          sblShowState('sbl-state-empty')
        }
      }).catch(() => sblShowState('sbl-state-empty'))
    })()
  }
  return _sblPreloading
}

const _sblOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sblOrigSelect(id)
  if (id !== 'sfb_sbl') return
  sblPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sfb_sbl', sblCheckUpdate)
  else sblCheckUpdate()
}

window.Boot?.register('sfb_sbl', {
  badge: 'sbl-update-status',
  preload: sblPreload,
  check: sblCheckUpdate,
  fetch: sblStartFetch,
})

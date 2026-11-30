// ══════════════════════════════════════════════════════════════════════════════
// 投資人類別成交比重 (sfb_investor_structure)
//
// 路線 B — 比照 investor_account_openings / securities_deposits 的儀表板視覺
// 語言。純儀表板（沒有「管理」分頁），抓資料走右上角狀態標籤。趨勢圖／甜甜圈
// 沿用 Chart.js（跟改版前一樣），KPI 卡的 sparkline 是手刻 SVG（比照 iao）。
// ══════════════════════════════════════════════════════════════════════════════

const _SIS_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

// 固定分類順序——不循環／不換位（色盲安全的相鄰配對）
const SIS_CATS = [
  { key: 'domestic_juridical',  label: '本國法人',   tok: '--sis-cat-1' },
  { key: 'foreign_juridical',   label: '僑外法人',   tok: '--sis-cat-2' },
  { key: 'domestic_individual', label: '本國自然人', tok: '--sis-cat-3' },
  { key: 'foreign_individual',  label: '外國自然人', tok: '--sis-cat-4' },
]

function _sisPanelVar(name) {
  const el = document.getElementById('panel-sfb_investor_structure')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
function _sisCatColor(i) { return _sisPanelVar(SIS_CATS[i].tok) }

function sisThemeColors() {
  return {
    grid:      _sisPanelVar('--sis-grid'),
    ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    surface:   _sisPanelVar('--sis-surface'),
    crosshair: _sisPanelVar('--sis-text-muted'),
  }
}

let _sisMonthData  = null   // /trend
let _sisYearData   = null   // /annual-trend
let _sisChart      = null
let _sisDonut      = null
let _sisMarket     = 'combined'   // 'combined' | 'twse' | 'tpex'
let _sisPeriodType = 'month'      // 'month' | 'year'
let _sisTableLimit = 12           // 表格顯示筆數，跟市場／期間篩選是分開的狀態
let _sisTablePeriod = 'month'     // 'month' | 'year' —— 逐期資料表格自己的期間，跟圖表各自獨立（比照 iag）
let _sisMissing    = []
let _sisFetching   = false
let _sisInited     = false

function _sisCur() { return _sisPeriodType === 'month' ? _sisMonthData : _sisYearData }
function _sisTableData() { return _sisTablePeriod === 'month' ? _sisMonthData : _sisYearData }

// ── Formatters ────────────────────────────────────────────────────────────────

function sisFmtYi(n) {
  if (n == null) return '-'
  return (n * 10).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
// 表格儲存格帶單位（`1,234.56 億`），缺值只顯示 `-`
function sisCellYi(n) { return n == null ? '-' : sisFmtYi(n) + ' 億' }
function sisFmtPct(v) {
  if (v == null) return '-'
  return (v * 100).toFixed(2) + '%'
}
function sisFmtPP(d) {
  if (d == null) return '-'
  const sign = d >= 0 ? '+' : '−'
  return sign + Math.abs(d * 100).toFixed(2) + ' pp'
}

// ── State banners ────────────────────────────────────────────────────────────

function sisShowState(which) {
  const map = {
    'sis-state-loading': 'flex', 'sis-state-empty': 'flex',
    'sis-state-error': 'flex', 'sis-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sisCheckUpdate() {
  const d = await checkUpdateStatus('sis-update-status', '/api/sfb-investor-structure/check-update', sisStartFetch)
  if (!d) return
  _sisMissing = d.missing || []
}

async function sisStartFetch() {
  if (_sisFetching || _sisMissing.length === 0) return
  _sisFetching = true
  renderStatusBadge('sis-update-status', 'fetching', { total: _sisMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sfb_investor_structure' }),
    }).then(r => r.json())
    _sisFetching = false
    if (d.ok) {
      sisInvalidate()
      await sisCheckUpdate()
      await sisReload()
      sisShowState('sis-content')
    } else {
      renderStatusBadge('sis-update-status', 'error', { onRetry: sisStartFetch })
    }
  } catch {
    _sisFetching = false
    renderStatusBadge('sis-update-status', 'error', { onRetry: sisStartFetch })
  }
}

function sisInvalidate() {
  _sisMonthData = null; _sisYearData = null
  _sisChart?.destroy(); _sisChart = null
  _sisDonut?.destroy(); _sisDonut = null
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function sisLoadTrend() {
  try {
    const d = await fetch('/api/sfb-investor-structure/trend').then(r => r.json())
    if (d.ok) {
      _sisMonthData = d
      if (_sisPeriodType === 'month') sisRenderAll()
      else if (_sisTablePeriod === 'month') sisRenderTable()
    }
  } catch {}
}
async function sisLoadAnnualTrend() {
  try {
    const d = await fetch('/api/sfb-investor-structure/annual-trend').then(r => r.json())
    if (d.ok) {
      _sisYearData = d
      if (_sisPeriodType === 'year') sisRenderAll()
      else if (_sisTablePeriod === 'year') sisRenderTable()
    }
  } catch {}
}
async function sisReload() {
  if (_sisPeriodType === 'year') { if (!_sisYearData) await sisLoadAnnualTrend(); else sisRenderAll() }
  else await sisLoadTrend()
  // 表格期間跟圖表不同時，另外補載表格要用的那一份
  if (_sisTablePeriod !== _sisPeriodType && !_sisTableData()) {
    await (_sisTablePeriod === 'year' ? sisLoadAnnualTrend() : sisLoadTrend())
  }
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sisInitToggles() {
  const mkt = document.getElementById('sis-market-toggle')
  if (mkt && !mkt.dataset.bound) {
    mkt.dataset.bound = '1'
    mkt.addEventListener('click', e => {
      const b = e.target.closest('.sis-chip'); if (!b) return
      _sisMarket = b.dataset.v
      mkt.querySelectorAll('.sis-chip').forEach(x => x.classList.toggle('active', x === b))
      sisRenderAll()
    })
  }
  const per = document.getElementById('sis-period-toggle')
  if (per && !per.dataset.bound) {
    per.dataset.bound = '1'
    per.addEventListener('click', e => {
      const b = e.target.closest('.sis-chip'); if (!b) return
      _sisPeriodType = b.dataset.v
      per.querySelectorAll('.sis-chip').forEach(x => x.classList.toggle('active', x === b))
      if (_sisPeriodType === 'year' && !_sisYearData) sisLoadAnnualTrend()
      else sisRenderAll()
    })
  }
  const tp = document.getElementById('sis-table-period-toggle')
  if (tp && !tp.dataset.bound) {
    tp.dataset.bound = '1'
    tp.addEventListener('click', e => {
      const b = e.target.closest('.sis-chip'); if (!b) return
      _sisTablePeriod = b.dataset.v
      tp.querySelectorAll('.sis-chip').forEach(x => x.classList.toggle('active', x === b))
      if (_sisTablePeriod === 'year' && !_sisYearData) sisLoadAnnualTrend()
      else sisRenderTable()
    })
  }
}

// ── KPI row ──────────────────────────────────────────────────────────────────

function sisRenderKPI() {
  const d = _sisCur(); if (!d || !d.labels.length) return
  const mkt = d[_sisMarket]
  const n = d.labels.length, i = n - 1

  const el = document.getElementById('sis-kpi-row')
  el.innerHTML = ''
  SIS_CATS.forEach((cat, ci) => {
    const series = mkt[`${cat.key}_pct`] || []
    const v = series[i], prev = i >= 1 ? series[i - 1] : null
    const dlt = (v != null && prev != null) ? v - prev : null
    const cls = dlt == null ? 'flat' : dlt > 0.00005 ? 'up' : dlt < -0.00005 ? 'down' : 'flat'
    const arrow = cls === 'up' ? '▲' : cls === 'down' ? '▼' : '–'
    const color = _sisCatColor(ci)

    const spark = series.slice(-24)
    const sparkLabels = d.labels.slice(-24)

    const div = document.createElement('div')
    div.className = `sis-kpi sis-kpi-k${ci + 1}`
    div.innerHTML = `
      <div class="sis-kpi-label">${cat.label}</div>
      <div class="sis-kpi-value-row">
        <span class="sis-kpi-value">${sisFmtPct(v)}</span>
        <span class="sis-kpi-delta ${cls}">${arrow} ${dlt == null ? '-' : sisFmtPP(dlt)}</span>
      </div>
      <div class="sis-kpi-spark-wrap"></div>
      <div class="sis-kpi-range"><span>${sparkLabels[0] || ''}</span><span>${sparkLabels[sparkLabels.length - 1] || ''}</span></div>`

    div.querySelector('.sis-kpi-spark-wrap').append(sisBuildSpark(spark, sparkLabels, color))
    el.appendChild(div)
  })
}

// 手刻 SVG sparkline + hover 追蹤（比照 investor_account_openings）
function sisBuildSpark(vals, labels, color) {
  const ns = 'http://www.w3.org/2000/svg'
  const wrap = document.createElement('div')
  wrap.style.position = 'relative'

  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'sis-kpi-spark')
  svg.setAttribute('viewBox', '0 0 100 30')
  svg.setAttribute('preserveAspectRatio', 'none')

  const mn = Math.min(...vals), mx = Math.max(...vals), span = (mx - mn) || 1
  const pts = vals.map((v, i) => {
    const x = vals.length > 1 ? (i / (vals.length - 1)) * 100 : 50
    const y = 28 - ((v - mn) / span) * 24
    return [x, y]
  })
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')
  const fill = line + ' L100,30 L0,30 Z'

  const fillEl = document.createElementNS(ns, 'path')
  fillEl.setAttribute('class', 'sis-fill'); fillEl.setAttribute('d', fill)
  fillEl.setAttribute('fill', color); fillEl.style.opacity = '.12'
  const lineEl = document.createElementNS(ns, 'path')
  lineEl.setAttribute('class', 'sis-line'); lineEl.setAttribute('d', line)
  lineEl.setAttribute('stroke', color)
  svg.append(fillEl, lineEl)

  const last = pts[pts.length - 1]
  const endDot = document.createElement('div')
  endDot.className = 'sis-kpi-dot-el sis-kpi-dot-end'
  endDot.style.background = color
  endDot.style.left = `${last[0]}%`; endDot.style.top = `${(last[1] / 30) * 100}%`

  const dot = document.createElement('div')
  dot.className = 'sis-kpi-dot-el'; dot.style.background = color

  const tip = document.createElement('div')
  tip.className = 'sis-kpi-tooltip'

  svg.addEventListener('pointermove', e => {
    const rect = svg.getBoundingClientRect()
    const frac = rect.width ? (e.clientX - rect.left) / rect.width : 0
    let idx = Math.round(frac * (pts.length - 1))
    idx = Math.max(0, Math.min(pts.length - 1, idx))
    const [px, py] = pts[idx]
    dot.style.left = `${px}%`; dot.style.top = `${(py / 30) * 100}%`; dot.style.opacity = '1'
    tip.innerHTML = `<span class="tt-m">${labels[idx]}</span><span class="tt-v">${sisFmtPct(vals[idx])}</span>`
    tip.style.left = `${(px / 100) * rect.width}px`
    tip.classList.add('show')
  })
  svg.addEventListener('pointerleave', () => { dot.style.opacity = '0'; tip.classList.remove('show') })

  wrap.append(svg, endDot, dot, tip)
  return wrap
}

// ── Stacked structure trend (Chart.js) ───────────────────────────────────────

function sisRenderTrend() {
  const d = _sisCur(); if (!d) return
  const mkt = d[_sisMarket]
  const rangeEl = document.getElementById('sis-trend-range')
  if (rangeEl && d.labels.length) rangeEl.textContent = `${d.labels[0]} – ${d.labels[d.labels.length - 1]}`
  const amts = SIS_CATS.map(cat => mkt[`${cat.key}_amt`] || [])
  _sisChart = tsDrawChart(_sisChart, {
    canvas: document.getElementById('sis-chart'),
    legendEl: document.getElementById('sis-legend'),
    kind: 'stack',
    labels: d.labels,
    series: SIS_CATS.map((cat, ci) => ({
      label: cat.label, color: _sisCatColor(ci),
      data: (mkt[`${cat.key}_pct`] || []).map(v => v != null ? v * 100 : null),
    })),
    unit: '%',
    // 比重後面帶成交金額：「本國法人：10.20%（1,234.56 億）」
    fmtTip: (v, dp) => `${v != null ? tsFmtNum(v, 2) : '-'}%（${sisFmtYi(amts[dp.datasetIndex][dp.dataIndex])} 億）`,
  })
}

// ── Custom HTML tooltip ──────────────────────────────────────────────────────

function sisPositionTooltip(chart, tooltipEl, tooltip) {
  if (tooltip.opacity === 0) { tooltipEl.classList.remove('show'); return }
  tooltipEl.classList.add('show')
  const area = chart.chartArea
  const ttW = tooltipEl.offsetWidth, ttH = tooltipEl.offsetHeight
  let left = tooltip.caretX + 14
  if (left + ttW > chart.width - 4) left = tooltip.caretX - ttW - 14
  let top = tooltip.caretY - ttH / 2
  top = Math.max(area.top, Math.min(top, area.bottom - ttH))
  tooltipEl.style.left = left + 'px'
  tooltipEl.style.top = top + 'px'
}


function sisDonutExternalTooltip(context) {
  const tooltipEl = document.getElementById('sis-donut-html-tooltip')
  if (!tooltipEl) return
  const { chart, tooltip } = context
  if (tooltip.opacity !== 0 && tooltip.dataPoints) {
    tooltipEl.innerHTML = ''
    tooltip.dataPoints.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'sis-tt-row'
      const line = document.createElement('span')
      line.className = 'sis-tt-line'
      line.style.background = dp.dataset.backgroundColor[dp.dataIndex]
      const label = document.createElement('span'); label.textContent = dp.label
      const val = document.createElement('span')
      val.className = 'sis-tt-val'; val.textContent = dp.parsed.toFixed(2) + '%'
      row.append(line, label, val)
      tooltipEl.appendChild(row)
    })
  }
  sisPositionTooltip(chart, tooltipEl, tooltip)
}

// ── Latest-period snapshot donut ─────────────────────────────────────────────

function sisRenderDonut() {
  const d = _sisCur(); if (!d || !d.labels.length) return
  const mkt = d[_sisMarket]
  const i = d.labels.length - 1
  const colors = SIS_CATS.map((_, ci) => _sisCatColor(ci))
  const data = SIS_CATS.map(cat => {
    const v = mkt[`${cat.key}_pct`]?.[i]
    return v != null ? +(v * 100).toFixed(2) : 0
  })

  const periodEl = document.getElementById('sis-donut-period')
  if (periodEl) periodEl.textContent = d.labels[i]

  const canvas = document.getElementById('sis-donut')
  if (canvas) {
    if (_sisDonut) {
      _sisDonut.data.datasets[0].data = data
      _sisDonut.data.datasets[0].backgroundColor = colors
      _sisDonut.data.datasets[0].borderColor = sisThemeColors().surface
      _sisDonut.update()
    } else {
      _sisDonut = new Chart(canvas, {
        type: 'doughnut',
        data: { labels: SIS_CATS.map(c => c.label), datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: sisThemeColors().surface }] },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '62%',
          animation: { duration: 500, easing: 'easeOutQuart' },
          transitions: { resize: { animation: { duration: 0 } } },
          plugins: { legend: { display: false }, tooltip: { enabled: false, external: sisDonutExternalTooltip } },
        },
      })
    }
  }

  const legendEl = document.getElementById('sis-donut-legend')
  if (legendEl) legendEl.innerHTML = SIS_CATS.map((cat, ci) => {
    const pct = mkt[`${cat.key}_pct`]?.[i]
    return `<div class="sis-legend-item">
      <span class="sis-legend-sw" style="background:${_sisCatColor(ci)}"></span>${cat.label}
      <span class="sis-legend-val">${sisFmtPct(pct)}</span>
    </div>`
  }).join('')
}

// ── Detail table ─────────────────────────────────────────────────────────────

// 表格目前顯示的期間索引起點（依 _sisTableLimit），由 sisRenderTable() 跟
// sisExportTableXlsx() 共用，確保「畫面上看到的」跟「匯出的」筆數一致。
function sisTableStartIdx(n) {
  return _sisTableLimit > 0 ? Math.max(0, n - _sisTableLimit) : 0
}

function sisRenderTable() {
  const d = _sisTableData(); if (!d) return
  const mkt = d[_sisMarket]
  const n = d.labels.length
  const start = sisTableStartIdx(n)
  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    rows += `<tr><td class="sis-td-period">${d.labels[i]}</td>` + SIS_CATS.map(cat =>
      `<td class="sis-grp-sep">${sisCellYi(mkt[`${cat.key}_amt`]?.[i])}</td>` +
      `<td class="sis-td-pct">${sisFmtPct(mkt[`${cat.key}_pct`]?.[i])}</td>`
    ).join('') + `</tr>`
  }
  const tbody = document.getElementById('sis-table-body')
  if (tbody) tbody.innerHTML = rows
  const thEl = document.getElementById('sis-th-period')
  if (thEl) thEl.textContent = _sisTablePeriod === 'month' ? '月份' : '年度'
}

// ── Table controls（顯示筆數 + XLSX 匯出）───────────────────────────────────

function sisInitTableControls() {
  const sel = document.getElementById('sis-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => {
      _sisTableLimit = parseInt(e.target.value, 10)
      sisRenderTable()
    })
  }
  const btn = document.getElementById('sis-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sisExportTableXlsx)
  }
}

function sisExportTableXlsx() {
  const d = _sisTableData(); if (!d) return
  const mkt = d[_sisMarket]
  const n = d.labels.length
  const start = sisTableStartIdx(n)
  const periodCol = _sisTablePeriod === 'month' ? '月份' : '年度'
  const headers = [periodCol]
  SIS_CATS.forEach(c => { headers.push(`${c.label} 金額(億)`, `${c.label} 佔比(%)`) })
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    const row = [d.labels[i]]
    SIS_CATS.forEach(cat => {
      const amt = mkt[`${cat.key}_amt`]?.[i]
      const pct = mkt[`${cat.key}_pct`]?.[i]
      row.push(amt != null ? +(amt * 10).toFixed(2) : '', pct != null ? +(pct * 100).toFixed(2) : '')
    })
    dataRows.push(row)
  }
  const mktLabel = { combined: '合計', twse: '上市', tpex: '上櫃' }[_sisMarket]
  exportTableXlsx(
    xlsxFilename(['投資人類別成交比重', mktLabel], d.labels[start], d.labels[n - 1]),
    '明細', headers, dataRows,
  )
}

// ── Render all ───────────────────────────────────────────────────────────────

function sisRenderAll() {
  if (!_sisCur()) return
  sisRenderKPI()
  sisRenderTrend()
  sisRenderDonut()
  sisRenderTable()
}

document.addEventListener('themechange', () => { if (_sisCur()) sisRenderAll() })

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sisPreloading = null
function sisPreload() {
  sisInitToggles()
  sisInitTableControls()
  if (!_sisPreloading) {
    _sisInited = true
    _sisPreloading = (() => {
      sisShowState('sis-state-loading')
      return fetch('/api/sfb-investor-structure/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sisLoadTrend()
          sisShowState('sis-content')
        } else {
          sisShowState('sis-state-empty')
        }
      }).catch(() => sisShowState('sis-state-empty'))
    })()
  }
  return _sisPreloading
}

const _sisOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sisOrigSelect(id)
  if (id !== 'sfb_investor_structure') return
  sisPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sfb_investor_structure', sisCheckUpdate)
  else sisCheckUpdate()
}

window.Boot?.register('sfb_investor_structure', {
  badge: 'sis-update-status',
  preload: sisPreload,
  check: sisCheckUpdate,
  fetch: sisStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 投資人年齡分布 (investor_agegroup)
//
// 路線 B — 比照 investor_account_openings / securities_deposits /
// sfb_investor_structure / sfb_sbl 的儀表板視覺語言。純儀表板（沒有「管理」
// 分頁），抓資料走右上角狀態標籤。結構趨勢／甜甜圈用 Chart.js。沒有 KPI 列。
// ══════════════════════════════════════════════════════════════════════════════

const _IA_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function _iagVar(name) {
  const el = document.getElementById('panel-investor_agegroup')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
function iaCatColor(i) {
  // i: 0..5 = 年齡層, 6 = 法人
  return i < 6 ? _iagVar(`--iag-cat-${i + 1}`) : _iagVar('--iag-cat-corp')
}
function iaThemeColors() {
  return {
    grid: _iagVar('--iag-grid'),
    ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    surface: _iagVar('--iag-surface'),
    crosshair: _iagVar('--iag-text-muted'),
  }
}

let iaMissingList  = []
let iaFetching     = false
let _iaTrendSeries = null
let _iaYearSeries  = null
let _iaPeriodType  = 'month'   // 'month' | 'year' —— 上方圖表的期間
let _iaTablePeriod = 'month'   // 'month' | 'year' —— 逐期資料表格自己的期間，跟圖表各自獨立
let _iaTableMode   = 'values'  // 'values' | 'chg'
let _iaTableLimit  = 12
let _iaTrendChart  = null
let _iaDonut       = null
let _iaInited      = false

function _iaSeriesOf(period) { return period === 'month' ? _iaTrendSeries : _iaYearSeries }
function _iaCurData() { return _iaSeriesOf(_iaPeriodType) }
function _iaTableData() { return _iaSeriesOf(_iaTablePeriod) }

// ── Formatters ────────────────────────────────────────────────────────────────

function iaFmtAgeLabel(label) {
  return label.replace('--', '-').replace('以上', '+')
}
function iaFmtN(v) { return v != null ? v.toLocaleString('zh-TW') : '-' }
function iaFmtPct(v) { return v != null ? v.toFixed(2) + '%' : '-' }
function iaFmtChg(v) {
  if (v == null) return '<span class="iag-nc">-</span>'
  const cls = v > 0 ? 'iag-up' : v < 0 ? 'iag-dn' : 'iag-nc'
  return `<span class="${cls}">${v > 0 ? '+' : ''}${v.toLocaleString('zh-TW')}</span>`
}
function iaFmtSharePct(v) {
  if (v == null) return '<span class="iag-nc">-</span>'
  return `<span class="iag-td-pct">${v > 0 ? '+' : ''}${v.toFixed(2)}%</span>`
}
function iaDelta(arr, i) {
  return (i > 0 && arr[i] != null && arr[i - 1] != null) ? arr[i] - arr[i - 1] : null
}
function iaChgShare(numDelta, denomDelta) {
  if (numDelta == null || denomDelta == null || denomDelta === 0) return null
  return (numDelta / denomDelta) * 100
}

// ── State banners ────────────────────────────────────────────────────────────

function iaShowState(which) {
  const map = {
    'ia-state-loading': 'flex', 'ia-state-empty': 'flex',
    'ia-state-error': 'flex', 'ia-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function iaCheckUpdate() {
  const d = await checkUpdateStatus('ia-update-status', '/api/investor-agegroup/check-update', iaStartFetch)
  if (!d) return
  iaMissingList = d.missing || []
}

async function iaStartFetch() {
  if (iaFetching || iaMissingList.length === 0) return
  iaFetching = true
  renderStatusBadge('ia-update-status', 'fetching', { total: iaMissingList.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'investor_agegroup' }),
    }).then(r => r.json())
    iaFetching = false
    if (d.ok) {
      _iaTrendSeries = null; _iaYearSeries = null
      _iaTrendChart?.destroy(); _iaTrendChart = null
      _iaDonut?.destroy(); _iaDonut = null
      await iaCheckUpdate()
      await iaReload()
      iaShowState('ia-content')
    } else {
      renderStatusBadge('ia-update-status', 'error', { onRetry: iaStartFetch })
    }
  } catch {
    iaFetching = false
    renderStatusBadge('ia-update-status', 'error', { onRetry: iaStartFetch })
  }
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function iaLoadTrendSeries() {
  try {
    const d = await fetch('/api/investor-agegroup/trend?months=60').then(r => r.json())
    if (d.ok) {
      _iaTrendSeries = d
      if (_iaPeriodType === 'month') iaRenderAll()
      else if (_iaTablePeriod === 'month') iaRenderTable()
    }
  } catch {}
}
async function iaLoadAnnualSeries() {
  try {
    const d = await fetch('/api/investor-agegroup/annual-trend').then(r => r.json())
    if (d.ok) {
      _iaYearSeries = d
      if (_iaPeriodType === 'year') iaRenderAll()
      else if (_iaTablePeriod === 'year') iaRenderTable()
    }
  } catch {}
}
async function iaReload() {
  if (_iaPeriodType === 'year') { if (!_iaYearSeries) await iaLoadAnnualSeries(); else iaRenderAll() }
  else await iaLoadTrendSeries()
  // 表格期間跟圖表不同時，另外補載表格要用的那一份
  if (_iaTablePeriod !== _iaPeriodType && !_iaTableData()) {
    await (_iaTablePeriod === 'year' ? iaLoadAnnualSeries() : iaLoadTrendSeries())
  }
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function iaInitToggles() {
  const pt = document.getElementById('ia-period-toggle')
  if (pt && !pt.dataset.bound) {
    pt.dataset.bound = '1'
    pt.addEventListener('click', e => {
      const b = e.target.closest('.iag-chip'); if (!b) return
      _iaPeriodType = b.dataset.v
      pt.querySelectorAll('.iag-chip').forEach(x => x.classList.toggle('active', x === b))
      const snap = document.getElementById('ia-donut-snapshot-label')
      if (snap) snap.textContent = _iaPeriodType === 'year' ? '（年底值）' : '（月底值）'
      if (_iaPeriodType === 'year' && !_iaYearSeries) iaLoadAnnualSeries()
      else iaRenderAll()
    })
  }
  const tp = document.getElementById('ia-table-period-toggle')
  if (tp && !tp.dataset.bound) {
    tp.dataset.bound = '1'
    tp.addEventListener('click', e => {
      const b = e.target.closest('.iag-chip'); if (!b) return
      _iaTablePeriod = b.dataset.v
      tp.querySelectorAll('.iag-chip').forEach(x => x.classList.toggle('active', x === b))
      if (_iaTablePeriod === 'year' && !_iaYearSeries) iaLoadAnnualSeries()
      else iaRenderTable()
    })
  }
  const mt = document.getElementById('ia-table-mode-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.iag-chip'); if (!b) return
      _iaTableMode = b.dataset.v
      mt.querySelectorAll('.iag-chip').forEach(x => x.classList.toggle('active', x === b))
      iaRenderTable()
    })
  }
}

function iaInitTableControls() {
  const sel = document.getElementById('ia-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => { _iaTableLimit = parseInt(e.target.value, 10); iaRenderTable() })
  }
  const btn = document.getElementById('ia-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', iaExportTableXlsx)
  }
}

// ── Custom HTML tooltip ──────────────────────────────────────────────────────

function iaPositionTooltip(chart, tooltipEl, tooltip) {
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

function iaDonutExternalTooltip(context) {
  const tooltipEl = document.getElementById('ia-donut-html-tooltip')
  if (!tooltipEl) return
  const { chart, tooltip } = context
  if (tooltip.opacity !== 0 && tooltip.dataPoints) {
    tooltipEl.innerHTML = ''
    tooltip.dataPoints.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'iag-tt-row'
      const line = document.createElement('span')
      line.className = 'iag-tt-line'
      line.style.background = dp.dataset.backgroundColor[dp.dataIndex]
      const label = document.createElement('span'); label.textContent = dp.label
      const val = document.createElement('span')
      val.className = 'iag-tt-val'; val.textContent = dp.parsed.toFixed(2) + '%'
      row.append(line, label, val)
      tooltipEl.appendChild(row)
    })
  }
  iaPositionTooltip(chart, tooltipEl, tooltip)
}

// ── Structure trend chart (stacked area) ─────────────────────────────────────

function iaCats(d) {
  // 統一成 7 個「類別」：6 個年齡層 + 法人
  return [
    ...d.age_groups.map((ag, i) => ({ label: iaFmtAgeLabel(ag.label), pct: ag.pct, total: ag.total, ci: i })),
    { label: '法人', pct: d.corporate.pct, total: d.corporate.total, ci: 6 },
  ]
}

function iaDrawTrendChart() {
  const d = _iaCurData(); if (!d) return
  const cats = iaCats(d)
  const rangeEl = document.getElementById('ia-trend-range')
  if (rangeEl && d.labels.length) rangeEl.textContent = `${d.labels[0]} – ${d.labels[d.labels.length - 1]}`
  _iaTrendChart = tsDrawChart(_iaTrendChart, {
    canvas: document.getElementById('ia-trend-chart'),
    legendEl: document.getElementById('ia-legend'),
    kind: 'stack',
    labels: d.labels,
    series: cats.map(c => ({ label: c.label, color: iaCatColor(c.ci), data: c.pct })),
    unit: '%',
  })
}

// ── Latest-period snapshot donut ─────────────────────────────────────────────

function iaDrawDonut() {
  const d = _iaCurData(); if (!d || !d.labels.length) return
  const cats = iaCats(d)
  const idx = d.labels.length - 1
  const colors = cats.map(c => iaCatColor(c.ci))
  const data = cats.map(c => c.pct[idx] != null ? +c.pct[idx] : 0)

  const periodEl = document.getElementById('ia-donut-period')
  if (periodEl) periodEl.textContent = d.labels[idx]

  const canvas = document.getElementById('ia-donut')
  if (canvas) {
    if (_iaDonut) {
      _iaDonut.data.labels = cats.map(c => c.label)
      _iaDonut.data.datasets[0].data = data
      _iaDonut.data.datasets[0].backgroundColor = colors
      _iaDonut.data.datasets[0].borderColor = iaThemeColors().surface
      _iaDonut.update()
    } else {
      _iaDonut = new Chart(canvas, {
        type: 'doughnut',
        data: { labels: cats.map(c => c.label), datasets: [{ data, backgroundColor: colors, borderWidth: 2, borderColor: iaThemeColors().surface }] },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: '62%',
          animation: { duration: 500, easing: 'easeOutQuart' },
          transitions: { resize: { animation: { duration: 0 } } },
          plugins: { legend: { display: false }, tooltip: { enabled: false, external: iaDonutExternalTooltip } },
        },
      })
    }
  }

  const legendEl = document.getElementById('ia-donut-legend')
  if (legendEl) legendEl.innerHTML = cats.map(c => `
    <div class="iag-legend-item">
      <span class="iag-legend-sw" style="background:${iaCatColor(c.ci)}"></span>${c.label}
      <span class="iag-legend-val">${iaFmtPct(c.pct[idx])}</span>
    </div>`).join('')
}

document.addEventListener('themechange', () => { if (_iaCurData()) iaRenderAll() })

// ── Detail table ────────────────────────────────────────────────────────────

// 表格期間對應的文字：月度 → 月份／月底值／月增減；年度 → 年度／年底值／年增減（標題固定「逐期資料」）
function iaTableLabels() {
  return _iaTablePeriod === 'month'
    ? { period: '月份', values: '月底值', chg: '月增減' }
    : { period: '年度', values: '年底值', chg: '年增減' }
}

function iaTableStartIdx(n) {
  return _iaTableLimit > 0 ? Math.max(0, n - _iaTableLimit) : 0
}

function iaRenderTable() {
  const d = _iaTableData(); if (!d) return
  const cats = iaCats(d)
  const n = d.labels.length
  const start = iaTableStartIdx(n)
  const chg = _iaTableMode === 'chg'

  const lb = iaTableLabels()
  const thEl = document.getElementById('ia-th-period')
  if (thEl) thEl.textContent = lb.period
  document.querySelectorAll('#ia-table-mode-toggle .iag-chip').forEach(b => {
    b.textContent = lb[b.dataset.v]
  })
  // 佔比欄的意義：值模式＝佔總計比；增減模式＝佔該期淨變動比（改標成「貢獻」）
  document.querySelectorAll('#panel-investor_agegroup .iag-table thead tr:last-child th').forEach(th => {
    const t = th.textContent
    if (t === '佔比' || t === '貢獻') th.textContent = chg ? '貢獻' : '佔比'
  })

  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    const totalDelta = iaDelta(d.grand_total, i)
    const cells = cats.map(c => {
      if (!chg) {
        return `<td class="iag-grp-sep">${iaFmtN(c.total[i])}</td><td class="iag-td-pct">${iaFmtPct(c.pct[i])}</td>`
      }
      const delta = iaDelta(c.total, i)
      return `<td class="iag-grp-sep">${iaFmtChg(delta)}</td><td>${iaFmtSharePct(iaChgShare(delta, totalDelta))}</td>`
    }).join('')
    const grand = chg
      ? iaFmtChg(totalDelta)
      : iaFmtN(d.grand_total[i])
    rows += `<tr><td class="iag-td-period">${d.labels[i]}</td>${cells}<td class="iag-grp-sep">${grand}</td></tr>`
  }
  const tbody = document.getElementById('ia-tbody')
  if (tbody) tbody.innerHTML = rows
}

function iaExportTableXlsx() {
  const d = _iaTableData(); if (!d) return
  const cats = iaCats(d)
  const n = d.labels.length
  const start = iaTableStartIdx(n)
  const chg = _iaTableMode === 'chg'
  const pcol = chg ? '貢獻(%)' : '佔比(%)'
  const ncol = chg ? '淨變動' : '人數'
  const lb = iaTableLabels()
  const headers = [lb.period]
  cats.forEach(c => { headers.push(`${c.label} ${ncol}`, `${c.label} ${pcol}`) })
  headers.push(chg ? '總計淨變動' : '總計')

  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    const totalDelta = iaDelta(d.grand_total, i)
    const row = [d.labels[i]]
    cats.forEach(c => {
      if (!chg) {
        row.push(c.total[i] ?? '', c.pct[i] != null ? +c.pct[i].toFixed(2) : '')
      } else {
        const delta = iaDelta(c.total, i)
        const share = iaChgShare(delta, totalDelta)
        row.push(delta ?? '', share != null ? +share.toFixed(2) : '')
      }
    })
    row.push(chg ? (totalDelta ?? '') : (d.grand_total[i] ?? ''))
    dataRows.push(row)
  }
  const modeTag = chg ? lb.chg : lb.values
  exportTableXlsx(xlsxFilename(['投資人年齡分布', modeTag], d.labels[start], d.labels[n - 1]), '明細', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function iaRenderAll() {
  if (!_iaCurData()) return
  iaDrawTrendChart()
  iaDrawDonut()
  iaRenderTable()
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _iaPreloading = null
function iaPreload() {
  iaInitToggles()
  iaInitTableControls()
  if (!_iaPreloading) {
    _iaInited = true
    _iaPreloading = (() => {
      iaShowState('ia-state-loading')
      return fetch('/api/investor-agegroup/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await iaLoadTrendSeries()
          iaShowState('ia-content')
        } else {
          iaShowState('ia-state-empty')
        }
      }).catch(() => iaShowState('ia-state-empty'))
    })()
  }
  return _iaPreloading
}

const _iaOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _iaOrigSelect(id)
  if (id !== 'investor_agegroup') return
  iaPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('investor_agegroup', iaCheckUpdate)
  else iaCheckUpdate()
}

window.Boot?.register('investor_agegroup', {
  badge: 'ia-update-status',
  preload: iaPreload,
  check: iaCheckUpdate,
  fetch: iaStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 不限用途融通餘額 (unrestricted_margin)
// ══════════════════════════════════════════════════════════════════════════════

function umThemeColors() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return {
    balance : dark ? '#38BDF8' : '#0369A1',
    rate    : dark ? '#2dd4bf' : '#0d9488',
    ratio   : dark ? '#a78bfa' : '#7c3aed',
    fill    : dark ? 'rgba(56,189,248,.18)' : 'rgba(3,105,161,.12)',
    grid: dark ? '#212A3A'   : '#E9EEF4',
    gridMajor: dark ? '#3a4258' : '#CDD2DA',   // X 軸月交界線，比一般格線深一階
    ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    crosshair: dark ? 'rgba(124,132,148,.55)' : 'rgba(124,136,160,.5)',
    ttBg    : dark ? '#1E293B' : '#fff',
    ttBorder: dark ? '#334155' : '#E2E8F0',
  }
}

const _UM_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

const _UM_METRICS = {
  balance : { field: 'any_bal_amt',      label: '不限用途融通餘額', unit: '億',  digits: 2, scale: n => n == null ? null : n / 1e8 },
  keepRate: { field: 'keep_rate',        label: '不限用途擔保維持率', unit: '%', digits: 2, scale: n => n },
  ratio   : { field: 'market_cap_ratio', label: '不限用途融通餘額占市值比重', unit: '%', digits: 3, scale: n => n },
}

const _umCrosshairPlugin = {
  id: 'umCrosshair',
  afterDatasetsDraw(chart) {
    const active = chart.getActiveElements ? chart.getActiveElements() : []
    if (!active.length) return
    const x = active[0].element.x
    const { top, bottom } = chart.chartArea
    const clr = umThemeColors()
    const ctx = chart.ctx
    ctx.save()
    ctx.beginPath()
    ctx.setLineDash([4, 4])
    ctx.lineWidth = 1
    ctx.strokeStyle = clr.crosshair
    ctx.moveTo(x, top)
    ctx.lineTo(x, bottom)
    ctx.stroke()
    ctx.restore()
  }
}

function umPositionTooltip(chart, tooltipEl, tooltip) {
  if (tooltip.opacity === 0) { tooltipEl.classList.remove('show'); return }
  tooltipEl.classList.add('show')
  const area = chart.chartArea
  const ttW  = tooltipEl.offsetWidth
  const ttH  = tooltipEl.offsetHeight
  let left = tooltip.caretX + 14
  if (left + ttW > chart.width - 4) left = tooltip.caretX - ttW - 14
  let top = tooltip.caretY - ttH / 2
  top = Math.max(area.top, Math.min(top, area.bottom - ttH))
  tooltipEl.style.left = left + 'px'
  tooltipEl.style.top  = top + 'px'
}

function umChartExternalTooltip(context) {
  const tooltipEl = document.getElementById('um-html-tooltip')
  if (!tooltipEl) return
  const { chart, tooltip } = context
  if (tooltip.opacity !== 0 && tooltip.dataPoints) {
    const m = _UM_METRICS[_umMetric]
    tooltipEl.innerHTML = ''
    const titleEl = document.createElement('div')
    titleEl.className = 'um-tt-title'
    titleEl.textContent = (tooltip.title && tooltip.title[0]) || ''
    tooltipEl.appendChild(titleEl)
    tooltip.dataPoints.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'um-tt-row'
      const line = document.createElement('span')
      line.className = 'um-tt-line'
      line.style.background = dp.dataset.borderColor
      const label = document.createElement('span')
      label.textContent = dp.dataset.label
      const val = document.createElement('span')
      val.className = 'um-tt-val'
      val.textContent = `${umFmtNum(dp.parsed.y, m.digits)}${m.unit}`
      row.append(line, label, val)
      tooltipEl.appendChild(row)
    })
    umPositionTooltip(chart, tooltipEl, tooltip)
  } else {
    umPositionTooltip(chart, tooltipEl, tooltip)
  }
}

let _umMaxAvail   = null
let _umMissing    = []
let _umFetching   = false
let _umTrendData  = null
let _umChart      = null
let _umMetric      = 'balance'  // balance | keepRate | ratio — 圖表目前顯示的指標
let _umRange       = '3m'       // '3m'（近三月）| '1y'（近一年）| 'ytd'（今年以來）—— 日曆區間，跟 margin_balance／market_amount 同一套
let _umDetailScope = 'daily'    // daily | monthly — 逐期資料表格的時間粒度
let _umTableLimit  = 60         // 表格顯示筆數，daily／monthly 各自的預設值見 _UM_TABLE_LIMIT_DEFAULT

// 月/日兩種粒度各自的「近 N 筆」選項跟預設值——不是同一份，月份資料本來
// 就少很多筆，套用日資料的 30/60/90 沒有意義。
const _UM_TABLE_LIMIT_OPTIONS = {
  daily  : [[30, '近 30 筆'], [60, '近 60 筆'], [90, '近 90 筆'], [0, '全部']],
  monthly: [[6, '近 6 筆'], [12, '近 12 筆'], [24, '近 24 筆'], [0, '全部']],
}
const _UM_TABLE_LIMIT_DEFAULT = { daily: 30, monthly: 12 }

// ── Formatters ────────────────────────────────────────────────────────────────

function umFmtNum(n, digits = 1) {
  if (n == null) return '-'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
function umFmtPct(n, digits = 2) {
  if (n == null) return '-'
  return umFmtNum(n, digits) + '%'
}
function umFmtBal(n, digits = 2) {
  if (n == null) return '-'
  return umFmtNum(n, digits) + ' 億'
}

// ── State banners ────────────────────────────────────────────────────────────

function umShowState(which) {
  const map = { 'um-state-loading': 'flex', 'um-state-error': 'flex', 'um-content': 'block', 'um-state-empty': 'flex' }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Check update ──────────────────────────────────────────────────────────────

async function umCheckUpdate() {
  const d = await checkUpdateStatus('um-update-status', '/api/unrestricted-margin/check-update', umStartFetch)
  if (!d) return
  _umMaxAvail = d.latest_cached || d.latest_available
  _umMissing  = d.missing || []
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function umLoadTrend() {
  try {
    const r = await fetch('/api/unrestricted-margin/trend')
    const d = await r.json()
    if (d.ok) { _umTrendData = d; umDrawChart(); umRenderTable() }
    return d.ok
  } catch { return false }
}

// ── Chart ─────────────────────────────────────────────────────────────────────

function umInitToggles() {
  const mt = document.getElementById('um-metric-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.um-toggle-btn'); if (!b) return
      _umMetric = b.dataset.v
      mt.querySelectorAll('.um-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      umDrawChart()
    })
  }
  const rt = document.getElementById('um-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.um-toggle-btn'); if (!b) return
      _umRange = b.dataset.v
      rt.querySelectorAll('.um-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      umDrawChart()
    })
  }
}

function umCurrentSeries() {
  if (!_umTrendData) return { labels: [], data: [] }
  const m = _UM_METRICS[_umMetric]
  let labels = [..._umTrendData.labels]
  let data   = _umTrendData[m.field].map(m.scale)
  // 近三月／近一年／今年以來的起點，見 static/js/chart-axis.js 的 dateRangeStart()
  const start = dateRangeStart(labels, _umRange)
  labels = labels.slice(start); data = data.slice(start)
  return { labels, data }
}

function umDrawChart() {
  if (!_umTrendData) return
  const clr = umThemeColors()
  const m   = _UM_METRICS[_umMetric]
  const seriesColor = clr[_umMetric === 'balance' ? 'balance' : _umMetric === 'keepRate' ? 'rate' : 'ratio']
  const { labels, data } = umCurrentSeries()
  const axis = buildMonthAxis(labels)  // 月份置中、月交界格線，見 static/js/chart-axis.js
  const xGridColor = ctx => axis.isBoundary(ctx.index) ? clr.gridMajor : 'transparent'

  const datasets = [{
    type: 'line', label: m.label, data, yAxisID: 'y',
    borderColor: seriesColor, backgroundColor: clr.fill,
    pointBackgroundColor: seriesColor, pointBorderColor: seriesColor,
    borderWidth: 2, borderCapStyle: 'round', borderJoinStyle: 'round',
    pointRadius: tsDailyPointRadius(data.length),  // 點不多時每天畫圓點，太密不畫，見 chart-timeseries.js
    pointHoverRadius: 5, pointHoverBorderWidth: 2,
    tension: .3, fill: true,
  }]

  const opts = {
    responsive: true, maintainAspectRatio: false,
    animation: { duration: 500, easing: 'easeOutQuart' },
    transitions: { resize: { animation: { duration: 0 } } },
    interaction: { mode: 'index', intersect: false },
    // 手機看近一年，一個月只剩二十幾 px：依實際寬度改寫成只寫數字／隔月標（共用的 tsFitDailyAxis）
    onResize: ch => requestAnimationFrame(() => tsFitDailyAxis(ch)),
    layout: { padding: { top: 8 } },
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false, external: umChartExternalTooltip },
    },
    scales: {
      x: {
        ticks: { color: clr.tickX, font: { family: _UM_FF, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false, callback: v => (_umChart?.$tsAxis || axis).label(v) },
        grid: { color: xGridColor, drawTicks: false },
        offset: labels.length === 1,  // 只有一點時置中，不然會貼在最左邊
      },
      y: {
        position: 'left',
        afterFit: yAxisFlushLeft,  // 最寬的刻度貼齊左緣、跟卡片標題對齊（chart-axis.js）
        grace: '8%',  // 上下各留空間，曲線不貼頂/底
        ticks: {
          color: clr.tickY, font: { family: _UM_FF, ...MONTH_AXIS_Y_FONT },
          // 餘額：整數＋單位（「4,900 億」）；維持率、占市值比重的數值很小（0.1xx%），保留小數才分得出刻度
          callback: v => m.unit === '%' ? umFmtNum(v, m.digits) + '%' : `${umFmtNum(v, 0)} ${m.unit}`,
        },
        grid: { color: clr.grid },
      },
    }
  }

  const canvas = document.getElementById('um-chart')
  if (!canvas) return

  if (_umChart) {
    _umChart.data.labels = labels
    _umChart.data.datasets = datasets
    _umChart.options.scales.x.ticks.color = clr.tickX
    _umChart.options.scales.x.ticks.callback = opts.scales.x.ticks.callback
    _umChart.options.scales.x.grid.color  = xGridColor
    _umChart.options.scales.x.offset      = opts.scales.x.offset
    _umChart.options.scales.y.ticks.color = clr.tickY
    _umChart.options.scales.y.ticks.callback = opts.scales.y.ticks.callback
    _umChart.options.scales.y.grid.color  = clr.grid
    // 先換上這次的軸再 update：不然會用上一個區間的軸畫出錯的標籤
    _umChart.$tsAxis = axis
    _umChart.$tsDaily = { labels }
    _umChart.update()
  } else {
    _umChart = new Chart(canvas, { data: { labels, datasets }, options: opts, plugins: [_umCrosshairPlugin, monthAxisYearPlugin] })
    _umChart.$tsAxis = axis
    _umChart.$tsDaily = { labels }
  }
  tsFitDailyAxis(_umChart)  // static/js/chart-timeseries.js：寬度不夠時換成較疏的標籤

  const legend = document.getElementById('um-legend')
  if (legend) {
    legend.innerHTML = `
      <div class="um-legend-item">
        <div class="um-legend-line" style="background:${seriesColor}"></div>
        <div class="um-legend-dot"  style="background:${seriesColor}"></div>
        ${m.label}
      </div>`
  }
}

document.addEventListener('themechange', () => { if (_umChart) umDrawChart() })

// ── 逐期資料（每日／每月）───────────────────────────────────────────────────

// 每月列——同一個月裡取最後一個交易日的值當「月底值」，是真實觀測到的
// 一筆資料，不是用整月平均之類的方式現算出來的衍生數字（呼應 scaffold.md
// 「現算 vs 存原始值」那條：能不重新發明數字就不要發明）。_umTrendData.labels
// 本來就是遞增排序，同一個月重複 set 只會留下最後一天，天生就是月底值。
function umMonthlyRows() {
  if (!_umTrendData) return []
  const d = _umTrendData
  const byMonth = new Map()
  d.labels.forEach((label, i) => {
    byMonth.set(label.slice(0, 7), {
      label   : label.slice(0, 7),
      balance : d.any_bal_amt[i],
      keepRate: d.keep_rate[i],
      ratio   : d.market_cap_ratio[i],
    })
  })
  return [...byMonth.values()]
}

function umDailyRows() {
  if (!_umTrendData) return []
  const d = _umTrendData
  return d.labels.map((label, i) => ({
    label, balance: d.any_bal_amt[i], keepRate: d.keep_rate[i], ratio: d.market_cap_ratio[i],
  }))
}

function umCurrentTableRows() {
  return _umDetailScope === 'monthly' ? umMonthlyRows() : umDailyRows()
}

function umTableStartIdx(rows) {
  const n = rows.length
  return _umTableLimit > 0 ? Math.max(0, n - _umTableLimit) : 0
}

function umRenderTable() {
  const rows = umCurrentTableRows()
  const startIdx = umTableStartIdx(rows)
  let html = ''
  for (let i = rows.length - 1; i >= startIdx; i--) {
    const r = rows[i]
    html += `<tr>
      <td class="um-td-date">${r.label}</td>
      <td>${umFmtBal(r.balance == null ? null : r.balance / 1e8)}</td>
      <td>${umFmtPct(r.keepRate)}</td>
      <td>${umFmtPct(r.ratio, 3)}</td>
    </tr>`
  }
  const tbody = document.getElementById('um-table-body')
  if (tbody) tbody.innerHTML = html
  dtSetMeta('um-tbl-meta', rows, startIdx)  // 標題旁的區間＋筆數（data-table.js）

  // 手機版（mobile-table.js）：同樣 4 欄，借貸餘額整數億、維持率／比重照電腦版
  const daily = _umDetailScope !== 'monthly'
  const mrows = []
  for (let i = rows.length - 1; i >= startIdx; i--) {
    const r = rows[i]
    mrows.push([r.label,   // 日期寫完整 YYYY/MM/DD（4 欄放得下，使用者 2026-12-19）
      mtYi(r.balance == null ? null : r.balance / 1e8), umFmtPct(r.keepRate), umFmtPct(r.ratio, 3)])
  }
  mtRender('um-mtable', [daily ? '日期' : '月份', '借貸餘額', '維持率', '占市值比重'], mrows)
}

// ── Table controls（切換每日/每月 + 顯示筆數 + XLSX 匯出）──────────────────

function umPopulateTableLimitOptions() {
  const sel = document.getElementById('um-table-limit')
  if (!sel) return
  const opts = _UM_TABLE_LIMIT_OPTIONS[_umDetailScope]
  sel.innerHTML = opts.map(([v, label]) => `<option value="${v}">${label}</option>`).join('')
  _umTableLimit = _UM_TABLE_LIMIT_DEFAULT[_umDetailScope]
  sel.value = String(_umTableLimit)
}

function umInitDetailScope() {
  const st = document.getElementById('um-detail-scope')
  if (st && !st.dataset.bound) {
    st.dataset.bound = '1'
    st.addEventListener('click', e => {
      const b = e.target.closest('.um-toggle-btn'); if (!b) return
      _umDetailScope = b.dataset.v
      st.querySelectorAll('.um-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      const th = document.getElementById('um-th-period')
      if (th) th.textContent = _umDetailScope === 'monthly' ? '月份' : '日期'
      umPopulateTableLimitOptions()
      umRenderTable()
    })
  }
}

function umInitTableControls() {
  umPopulateTableLimitOptions()
  const sel = document.getElementById('um-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', (e) => {
      _umTableLimit = parseInt(e.target.value, 10)
      umRenderTable()
    })
  }
  const btn = document.getElementById('um-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', umExportTableXlsx)
  }
}

function umExportTableXlsx() {
  const rows = umCurrentTableRows()
  if (!rows.length) return
  const startIdx = umTableStartIdx(rows)
  const periodHeader = _umDetailScope === 'monthly' ? '月份' : '日期'
  const headers = [periodHeader, '餘額(億)', '維持率(%)', '占市值比重(%)']
  const dataRows = []
  for (let i = rows.length - 1; i >= startIdx; i--) {
    const r = rows[i]
    dataRows.push([r.label, r.balance == null ? '' : r.balance / 1e8, r.keepRate ?? '', r.ratio ?? ''])
  }
  const scopeLabel = _umDetailScope === 'monthly' ? '每月' : '每日'
  exportTableXlsx(xlsxFilename(['不限用途款項借貸餘額', scopeLabel], rows[startIdx].label, rows[rows.length - 1].label), '逐期資料', headers, dataRows)
}

// ── Start fetch (status badge entry point) ────────────────────────────────────

async function umStartFetch() {
  if (_umFetching || _umMissing.length === 0) return
  _umFetching = true
  renderStatusBadge('um-update-status', 'fetching', { text: '補抓中，請稍候…' })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'unrestricted_margin' }),
    }).then(r => r.json())
    _umFetching = false
    // 來源失敗時後端照樣回 ok=true、失敗原因放在 results 裡，只看 d.ok 會把
    // 「沒存到任何東西」當成功——重新檢查後 badge 又變回「有新資料」，使用者
    // 只會看到每次都要重抓同一天，看不到真正的錯誤。
    if (d.ok && d.saved > 0) {
      await umCheckUpdate()
      const ok = await umLoadTrend()
      umShowState(ok ? 'um-content' : 'um-state-empty')
    } else {
      const reason = d.results?.find(r => r.error)?.error || d.error
      renderStatusBadge('um-update-status', 'error', {
        onRetry: umStartFetch,
        text: reason ? `更新失敗（${reason}）· 點擊重試` : undefined,
      })
    }
  } catch {
    _umFetching = false
    renderStatusBadge('um-update-status', 'error', { onRetry: umStartFetch })
  }
}

// ── selectScraper hook ────────────────────────────────────────────────────────

let _umInited = false
// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _umPreloading = null
function umPreload() {
  umInitToggles()
  umInitDetailScope()
  umInitTableControls()
  if (!_umPreloading) {
    _umInited = true
    _umPreloading = (() => {
      umShowState('um-state-loading')
      return fetch('/api/unrestricted-margin/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          const ok = await umLoadTrend()
          umShowState(ok ? 'um-content' : 'um-state-empty')
        } else {
          umShowState('um-state-empty')
        }
      }).catch(() => umShowState('um-state-empty'))
    })()
  }
  return _umPreloading
}

const _umOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _umOrigSelect(id)
  if (id !== 'unrestricted_margin') return
  umPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('unrestricted_margin', umCheckUpdate)
  else umCheckUpdate()
}

window.Boot?.register('unrestricted_margin', {
  badge: 'um-update-status',
  preload: umPreload,
  check: umCheckUpdate,
  fetch: umStartFetch,
})

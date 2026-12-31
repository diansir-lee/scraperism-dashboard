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
    surface : dark ? '#111827' : '#ffffff',
    // 20 日均餘額：跟 market_amount 的 20 日均量、margin_balance 同一色（8 色盤第 2 色）
    ma      : dark ? '#d95926' : '#eb6834',
    maGhost : dark ? 'rgba(217,89,38,.4)' : 'rgba(235,104,52,.4)',
    // 「今年以來」剛跨年時的去年對照、右邊空位（跟 market_amount／margin_balance 同一組）
    ghost     : dark ? '#4a5165' : '#c3c8d2',
    futureFill: dark ? 'rgba(255,255,255,.025)' : 'rgba(17,21,33,.025)',
    futureLine: dark ? '#CBD5E1' : '#334155',
    futureText: dark ? '#94A3B8' : '#556275',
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
  ratio   : { field: 'market_cap_ratio', label: '不限用途融通餘額佔市值比重', unit: '%', digits: 3, scale: n => n },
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
  // 餘額在前、均線在後（datasets 裡均線排第一只是為了畫在最上層）；右邊空位沒有資料不顯示
  const points = (tooltip.dataPoints || []).filter(dp => dp.parsed.y != null)
    .sort((a, b) => (a.dataset.type === 'bar' ? 0 : 1) - (b.dataset.type === 'bar' ? 0 : 1))
  if (tooltip.opacity !== 0 && points.length) {
    const m = _UM_METRICS[_umMetric]
    tooltipEl.innerHTML = ''
    const titleEl = document.createElement('div')
    titleEl.className = 'um-tt-title'
    titleEl.textContent = ((tooltip.title && tooltip.title[0]) || '') + (points[0].dataIndex < (chart.$umGhost || 0) ? '（去年）' : '')
    tooltipEl.appendChild(titleEl)
    points.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'um-tt-row'
      // 兩個序列（餘額＋均線）才放圖例同款的色塊；維持率、佔比只有一條線，不放（panel-ui-system「外部 HTML tooltip」）
      if (points.length > 1) {
        const bar = dp.dataset.type === 'bar'
        const sw = document.createElement('span')
        sw.className = bar ? 'um-tt-sq' : 'um-tt-line'
        sw.style.background = bar ? dp.dataset.backgroundColor[dp.dataIndex] : dp.dataset.borderColor
        row.appendChild(sw)
      }
      // 「標籤：數值 單位」包在同一個 span，避免 flex gap 把冒號跟數值撐開
      const label = document.createElement('span')
      label.textContent = `${dp.dataset.label}：`
      const val = document.createElement('span')
      val.className = 'um-tt-val'
      val.textContent = `${umFmtNum(dp.parsed.y, m.digits)}${m.unit === '%' ? '%' : ` ${m.unit}`}`
      label.appendChild(val)
      row.append(label)
      tooltipEl.appendChild(row)
    })
    umPositionTooltip(chart, tooltipEl, tooltip)
  } else {
    tooltipEl.classList.remove('show')  // 移開圖表，或停在右邊沒有資料的空位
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
  daily  : [[30, '近 30 筆'], [60, '近 60 筆'], [90, '近 90 筆']],
  monthly: [[6, '近 6 筆'], [12, '近 12 筆'], [24, '近 24 筆']],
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

// 「今年以來」剛跨年只有幾天時，比照 market_amount／margin_balance：圖固定 _UM_YTD_SLOTS 格，今天停在正中間——
// 左半邊是最近 _UM_YTD_SLOTS/2 個交易日（去年的畫灰色當對照），右半邊留給接下來的交易日。
const _UM_YTD_SLOTS = 40

// 回傳 { labels, data, ma, ghost, pad }：labels／data／ma（20 日均，只有餘額用）是真的有的交易日；
// ghost＝開頭幾筆是去年（灰色對照，只在「今年以來」剛跨年時 > 0）；pad＝右邊留幾格空位
function umCurrentSeries() {
  const empty = { labels: [], data: [], ma: [], ghost: 0, pad: 0 }
  if (!_umTrendData) return empty
  const m = _UM_METRICS[_umMetric]
  const allLabels = _umTrendData.labels
  const allData = _umTrendData[m.field].map(m.scale)
  if (!allLabels.length) return empty
  const allMa = tsMovingAvg(allData)  // 整段歷史算好再切，區間第一天就有值（chart-timeseries.js）

  // 近三月／近一年／今年以來的起點，見 static/js/chart-axis.js 的 dateRangeStart()
  let start = dateRangeStart(allLabels, _umRange), pad = 0
  if (_umRange === 'ytd') {
    const n = allLabels.length, ytd = n - start, half = _UM_YTD_SLOTS / 2
    if (ytd <= half) { start = Math.max(0, n - half); pad = _UM_YTD_SLOTS - half }
    else if (ytd < _UM_YTD_SLOTS) pad = _UM_YTD_SLOTS - ytd
  }
  const labels = allLabels.slice(start)
  const year = labels[labels.length - 1].slice(0, 4)
  const ghost = _umRange === 'ytd' ? labels.filter(l => l.slice(0, 4) < year).length : 0
  return { labels, data: allData.slice(start), ma: allMa.slice(start), ghost, pad }
}

// 「今年以來」右邊留給接下來交易日的空位：淡底＋今天右緣一條虛線，夠寬時寫「接下來的交易日」
const _umFuturePlugin = {
  id: 'umFuture',
  beforeDatasetsDraw(chart) {
    const pad = chart.$umPad || 0, real = chart.$umReal || 0
    if (!pad || !real) return
    const x = chart.scales.x, { top, bottom, right } = chart.chartArea
    const left = real > 1 || chart.options.scales.x.offset
      ? (x.getPixelForValue(real - 1) + x.getPixelForValue(real)) / 2
      : x.getPixelForValue(real - 1)
    const clr = umThemeColors(), ctx = chart.ctx
    ctx.save()
    ctx.fillStyle = clr.futureFill
    ctx.fillRect(left, top, right - left, bottom - top)
    ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.strokeStyle = clr.futureLine
    ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, bottom); ctx.stroke()
    if (pad >= 8 && right - left >= 64) {
      const cx = (left + right) / 2, cy = (top + bottom) / 2
      ctx.fillStyle = clr.futureText
      ctx.font = `11px ${_UM_FF}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText('接下來的', cx, cy - 8); ctx.fillText('交易日', cx, cy + 8)
    }
    ctx.restore()
  },
}

function umDrawChart() {
  if (!_umTrendData) return
  const clr = umThemeColors()
  const m   = _UM_METRICS[_umMetric]
  const seriesColor = clr[_umMetric === 'balance' ? 'balance' : _umMetric === 'keepRate' ? 'rate' : 'ratio']
  const { labels, data, ma, ghost, pad } = umCurrentSeries()
  // 月份置中、月交界格線，見 static/js/chart-axis.js；有灰色去年對照時強制標出新年度第一個月
  const axis = buildMonthAxis(labels, 1, false, ghost > 0)
  // 灰（去年）藍（今年）交界不畫線：顏色已經分開了（同 market_amount）
  const xGridColor = ctx => axis.isBoundary(ctx.index) && !(ghost && ctx.index === ghost) ? clr.gridMajor : 'transparent'
  const blank = Array(pad).fill(null)
  const chartLabels = labels.concat(Array(pad).fill(''))

  // 餘額：柱狀＋20 日均餘額（使用者 2026-12-19 指定，跟 margin_balance、market_amount 同一套）。
  // 維持率、佔市值比重是比率，數值本身很小、起伏才是重點：維持折線，Y 軸不從 0 起算。
  const isBar = _umMetric === 'balance'
  const datasets = isBar ? [{
    // 均線放第一個：Chart.js 第一個 dataset 畫在最上層，線才會疊在柱子上
    type: 'line', label: `${TS_MA_DAYS} 日均餘額`, data: ma.concat(blank), yAxisID: 'y',
    borderColor: clr.ma, backgroundColor: clr.ma,
    segment: { borderColor: c => ghost && c.p1DataIndex < ghost ? clr.maGhost : clr.ma },  // 去年那段淡一點
    borderWidth: 2, borderCapStyle: 'round', borderJoinStyle: 'round',
    pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
    pointHoverBackgroundColor: clr.ma, pointHoverBorderColor: clr.surface,
    tension: .3, fill: false,
    clip: false,  // hover 圓點落在最右/最左一點時不被繪圖區裁掉一半
  }, {
    type: 'bar', label: m.label, data: data.concat(blank), yAxisID: 'y',
    backgroundColor: labels.map((_, i) => i < ghost ? clr.ghost : seriesColor),
    // 跟 chart-timeseries.js 日資料柱狀圖同一組
    borderRadius: 1, maxBarThickness: 22, categoryPercentage: .9, barPercentage: .85,
  }] : [{
    type: 'line', label: m.label, data: data.concat(blank), yAxisID: 'y',
    borderColor: seriesColor, backgroundColor: clr.fill,
    segment: { borderColor: c => ghost && c.p1DataIndex < ghost ? clr.ghost : seriesColor },
    pointBackgroundColor: labels.map((_, i) => i < ghost ? clr.ghost : seriesColor),
    pointBorderColor: labels.map((_, i) => i < ghost ? clr.ghost : seriesColor),
    borderWidth: 2, borderCapStyle: 'round', borderJoinStyle: 'round',
    pointRadius: tsDailyPointRadius(labels.length),  // 點不多時每天畫圓點，太密不畫，見 chart-timeseries.js
    pointHoverRadius: 5, pointHoverBorderWidth: 2,
    tension: .3, fill: !ghost,  // 有去年對照時不填色，灰藍才分得開
    clip: false,
  }]

  const opts = {
    responsive: true, maintainAspectRatio: false,
    animation: { duration: 500, easing: 'easeOutQuart' },
    transitions: { resize: { animation: { duration: 0 } } },
    interaction: { mode: 'index', intersect: false },
    // 手機看近一年，一個月只剩二十幾 px：依實際寬度改寫成只寫數字／隔月標（共用的 tsFitDailyAxis）
    onResize: ch => requestAnimationFrame(() => tsFitDailyAxis(ch)),
    layout: { padding: { top: 8, right: 8 } },  // 右側留位置給最後一點的 hover 圓點
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false, external: umChartExternalTooltip },
    },
    scales: {
      x: {
        ticks: { color: clr.tickX, font: { family: _UM_FF, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false, callback: v => (_umChart?.$tsAxis || axis).label(v) },
        grid: { color: xGridColor, drawTicks: false },
        // 柱狀：每根柱子置中在自己的格子裡；折線只有一點時置中，不然會貼在最左邊
        offset: isBar || labels.length === 1,
      },
      y: {
        position: 'left',
        afterFit: yAxisFlushLeft,  // 最寬的刻度貼齊左緣、跟卡片標題對齊（chart-axis.js）
        min: isBar ? 0 : undefined,  // 柱狀一律從 0 開始，高低才是真實比例
        grace: '8%',  // 上方留空間，最高的柱子／曲線不貼頂
        ticks: {
          color: clr.tickY, font: { family: _UM_FF, ...MONTH_AXIS_Y_FONT },
          // 餘額：整數＋單位（「4,900 億」）；維持率、佔市值比重的數值很小（0.1xx%），保留小數才分得出刻度
          callback: v => m.unit === '%' ? umFmtNum(v, m.digits) + '%' : `${umFmtNum(v, 0)} ${m.unit}`,
        },
        grid: { color: clr.grid },
      },
    }
  }

  const canvas = document.getElementById('um-chart')
  if (!canvas) return

  if (_umChart) {
    _umChart.data.labels = chartLabels
    _umChart.data.datasets = datasets
    _umChart.options = opts
  } else {
    _umChart = new Chart(canvas, { data: { labels: chartLabels, datasets }, options: opts,
      plugins: [_umFuturePlugin, _umCrosshairPlugin, monthAxisYearPlugin] })
  }
  // 先換上這次的軸再 update：不然會用上一個區間的軸畫出錯的標籤。
  // labels 尾端有空白格，monthAxisYearPlugin／tsFitDailyAxis 用真的交易日那份
  _umChart.$tsAxis = axis
  _umChart.$tsDaily = { labels, keepNewYear: ghost > 0 }
  _umChart.$umReal = labels.length; _umChart.$umPad = pad; _umChart.$umGhost = ghost
  _umChart.update()
  tsFitDailyAxis(_umChart)  // static/js/chart-timeseries.js：寬度不夠時換成較疏的標籤
  umRenderSummary()

  const legend = document.getElementById('um-legend')
  if (legend) {
    const item = (cls, color, text) =>
      `<div class="um-legend-item"><div class="${cls}" style="background:${color}"></div>${text}</div>`
    legend.innerHTML = isBar
      ? item('um-legend-sq', seriesColor, m.label) + item('um-legend-line', clr.ma, `${TS_MA_DAYS} 日均餘額`)
      : `<div class="um-legend-item"><div class="um-legend-line" style="background:${seriesColor}"></div>`
        + `<div class="um-legend-dot" style="background:${seriesColor}"></div>${m.label}</div>`
    if (ghost) legend.innerHTML += item(isBar ? 'um-legend-sq' : 'um-legend-line', clr.ghost, '去年（對照）')
  }
}

document.addEventListener('themechange', () => { if (_umChart) umDrawChart() })

// ── 摘要卡（走勢圖右邊，比照 market_amount）────────────────────────────────
// 跟著走勢圖目前的指標（餘額／維持率／佔市值比重）跟區間走。內容由共用的
// tsLevelSummaryHtml()（chart-timeseries.js）產生；比率類（%）的增減用百分點。
function umRenderSummary() {
  const box = document.getElementById('um-summary')
  if (!box || !_umTrendData) return
  const m = _UM_METRICS[_umMetric]
  const all = _umTrendData[m.field].map(m.scale)
  const daily = _umTrendData.labels.map((label, i) => ({ label, v: all[i] })).filter(r => r.v != null)
  const { labels, data, ghost } = umCurrentSeries()
  const shown = labels.map((label, i) => ({ label, v: data[i] })).slice(ghost).filter(r => r.v != null)
  const isPt = m.unit === '%'
  document.getElementById('um-summary-meta').textContent = tsSummaryMeta(daily.at(-1)?.label)
  box.innerHTML = tsLevelSummaryHtml({ p: 'um', name: m.label, daily, shown, unit: m.unit, digits: m.digits,
    rangeDigits: isPt ? m.digits : 0, maName: isPt ? '均值' : '均餘額' })
}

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

function umRowsOf(scope) { return scope === 'monthly' ? umMonthlyRows() : umDailyRows() }
function umCurrentTableRows() { return umRowsOf(_umDetailScope) }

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
      <td class="dt-share">${umFmtPct(r.ratio, 3)}</td>
    </tr>`
  }
  const tbody = document.getElementById('um-table-body')
  if (tbody) tbody.innerHTML = html

  // 手機版（mobile-table.js）：同樣 4 欄，借貸餘額整數億、維持率／比重照電腦版
  const daily = _umDetailScope !== 'monthly'
  const mrows = []
  for (let i = rows.length - 1; i >= startIdx; i--) {
    const r = rows[i]
    mrows.push([r.label,   // 日期寫完整 YYYY/MM/DD（4 欄放得下，使用者 2026-12-19）
      mtYi(r.balance == null ? null : r.balance / 1e8), umFmtPct(r.keepRate), { v: umFmtPct(r.ratio, 3), cls: 'dt-share' }])
  }
  mtRender('um-mtable', [daily ? '日期' : '月份', '借貸餘額', '維持率', '佔市值比重'], mrows)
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
  downloadMenu('um-export-btn', {
    periods: { daily: '每日', monthly: '每月' }, period: () => _umDetailScope,
    labels: q => umRowsOf(q).map(r => r.label),
    shown: () => { const R = umCurrentTableRows(); return [umTableStartIdx(R), R.length - 1] },
    save: umExportTableXlsx,
  })
}

function umExportTableXlsx(i0, i1, scope) {
  const rows = umRowsOf(scope)
  const periodHeader = scope === 'monthly' ? '月份' : '日期'
  const headers = [periodHeader, '餘額(億)', '維持率(%)', '佔市值比重(%)']
  const dataRows = []
  for (let i = i1; i >= i0; i--) {
    const r = rows[i]
    dataRows.push([r.label, r.balance == null ? '' : r.balance / 1e8, r.keepRate ?? '', r.ratio ?? ''])
  }
  const scopeLabel = scope === 'monthly' ? '每月' : '每日'
  exportTableXlsx(xlsxFilename(['不限用途款項借貸餘額', scopeLabel], rows[i0].label, rows[i1].label), '逐期資料', headers, dataRows)
}

// ── Start fetch (status badge entry point) ────────────────────────────────────

async function umStartFetch() {
  if (_umFetching || _umMissing.length === 0) return
  _umFetching = true
  renderStatusBadge('um-update-status', 'fetching', { text: '補抓中，請稍候' })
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

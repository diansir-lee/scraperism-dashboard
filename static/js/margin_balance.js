// ══════════════════════════════════════════════════════════════════════════════
// 融資餘額 (margin_balance) — 上市（TWSE）＋上櫃（TPEx），逐日累積，
// 比照 unrestricted_margin.js 的結構，多一層「市場範圍」（合計／上市／上櫃）
// 同時影響圖表跟表格。
// ══════════════════════════════════════════════════════════════════════════════

function mbThemeColors() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return {
    margin : dark ? '#38BDF8' : '#0369A1',
    short  : dark ? '#e0a94a' : '#c2790a',
    amt    : dark ? '#2dd4bf' : '#0d9488',
    ratio  : dark ? '#a78bfa' : '#7c3aed',
    surface: dark ? '#111827' : '#ffffff',
    // 20 日均餘額：跟 market_amount 的 20 日均量同一色（8 色盤第 2 色）
    ma     : dark ? '#d95926' : '#eb6834',
    maGhost: dark ? 'rgba(217,89,38,.4)' : 'rgba(235,104,52,.4)',
    // 「今年以來」剛跨年時的去年對照柱、右邊空位（跟 market_amount 同一組）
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

const _MB_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

// metric -> 對應 trend API 回傳的欄位名稱（ratio 是特例，直接讀
// short_margin_ratio[market]，不是 market 物件底下的欄位）
const _MB_METRICS = {
  margin: { field: 'margin_amt_today_balance', label: '融資餘額', unit: '億', digits: 2, colorKey: 'margin', scale: n => n == null ? null : n / 1e8 },
  short : { field: 'short_today_balance_shares',  label: '融券餘額', unit: '張', digits: 0, colorKey: 'short',  scale: n => n },
  amt   : { field: 'margin_amt_today_balance',    label: '融資金額', unit: '億', digits: 2, colorKey: 'amt',    scale: n => n == null ? null : n / 1e8 },
  ratio : { field: null,                          label: '券資比',   unit: '%', digits: 2, colorKey: 'ratio',  scale: n => n },
}
const _MB_MARKET_LABEL = { total: '合計', twse: '上市', tpex: '上櫃' }

const _mbCrosshairPlugin = {
  id: 'mbCrosshair',
  afterDatasetsDraw(chart) {
    const active = chart.getActiveElements ? chart.getActiveElements() : []
    if (!active.length) return
    const x = active[0].element.x
    const { top, bottom } = chart.chartArea
    const clr = mbThemeColors()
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

function mbPositionTooltip(chart, tooltipEl, tooltip) {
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

function mbChartExternalTooltip(context) {
  const tooltipEl = document.getElementById('mb-html-tooltip')
  if (!tooltipEl) return
  const { chart, tooltip } = context
  // 餘額在前、均線在後（datasets 裡均線排第一只是為了畫在最上層）；右邊空位沒有資料不顯示
  const points = (tooltip.dataPoints || []).filter(dp => dp.parsed.y != null)
    .sort((a, b) => (a.dataset.type === 'bar' ? 0 : 1) - (b.dataset.type === 'bar' ? 0 : 1))
  if (tooltip.opacity !== 0 && points.length) {
    const m = _MB_METRICS[_mbMetric]
    tooltipEl.innerHTML = ''
    const titleEl = document.createElement('div')
    titleEl.className = 'mb-tt-title'
    titleEl.textContent = ((tooltip.title && tooltip.title[0]) || '') + (points[0].dataIndex < (chart.$mbGhost || 0) ? '（去年）' : '')
    tooltipEl.appendChild(titleEl)
    points.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'mb-tt-row'
      // 兩個序列：每列前面放圖例同款的色塊（柱＝方塊、均線＝線），同 market_amount
      const bar = dp.dataset.type === 'bar'
      const sw = document.createElement('span')
      sw.className = bar ? 'mb-tt-sq' : 'mb-tt-line'
      sw.style.background = bar ? dp.dataset.backgroundColor[dp.dataIndex] : dp.dataset.borderColor
      row.appendChild(sw)
      // 「標籤：數值 單位」包在同一個 span，避免 flex gap 把冒號跟數值撐開
      const label = document.createElement('span')
      label.textContent = `${dp.dataset.label}：`
      const val = document.createElement('span')
      val.className = 'mb-tt-val'
      val.textContent = `${mbFmtNum(dp.parsed.y, m.digits)}${m.unit === '%' ? '%' : ` ${m.unit}`}`
      label.appendChild(val)
      row.append(label)
      tooltipEl.appendChild(row)
    })
    mbPositionTooltip(chart, tooltipEl, tooltip)
  } else {
    mbPositionTooltip(chart, tooltipEl, tooltip)
  }
}

let _mbMaxAvail   = null
let _mbMissing    = []
let _mbFetching   = false
let _mbTrendData  = null
let _mbChart      = null
let _mbMetric     = 'margin'  // margin | short | amt | ratio
let _mbRange      = '3m'      // '3m'（近三月）| '1y'（近一年）| 'ytd'（今年以來）——
                               // 都是日曆日期區間，不是交易日筆數，基準日用資料裡最新的一天
let _mbMarket     = 'total'   // total | twse | tpex —— 同時影響圖表跟表格
let _mbDetailScope = 'daily'  // daily | monthly —— 逐期資料表格的時間粒度
let _mbTableLimit = 90

// 每日／每月兩種粒度各自的「近 N 筆」選項跟預設值——月資料本來就少很多筆，
// 套用日資料的 30/90/365 沒有意義（比照 unrestricted_margin 的做法）。
const _MB_TABLE_LIMIT_OPTIONS = {
  daily  : [[30, '近 30 筆'], [60, '近 60 筆'], [90, '近 90 筆']],
  monthly: [[12, '近 12 筆'], [24, '近 24 筆'], [36, '近 36 筆']],
}
const _MB_TABLE_LIMIT_DEFAULT = { daily: 30, monthly: 12 }

// ── Formatters ────────────────────────────────────────────────────────────────

function mbFmtNum(n, digits = 0) {
  if (n == null) return '-'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
function mbFmtPct(n, digits = 2) {
  if (n == null) return '-'
  return mbFmtNum(n, digits) + '%'
}

// ── State banners ────────────────────────────────────────────────────────────

function mbShowState(which) {
  const map = { 'mb-state-loading': 'flex', 'mb-state-error': 'flex', 'mb-content': 'block', 'mb-state-empty': 'flex' }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Check update ──────────────────────────────────────────────────────────────

async function mbCheckUpdate() {
  const d = await checkUpdateStatus('mb-update-status', '/api/margin-balance/check-update', mbStartFetch)
  if (!d) return
  _mbMaxAvail = d.latest_cached || d.latest_available
  _mbMissing  = d.missing || []
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function mbLoadTrend() {
  try {
    const r = await fetch('/api/margin-balance/trend')
    const d = await r.json()
    if (d.ok) { _mbTrendData = d; mbDrawChart(); mbRenderTable() }
    return d.ok
  } catch { return false }
}

// ── Chart ─────────────────────────────────────────────────────────────────────
// 圖表固定顯示融資餘額（合計，不分上市上櫃），只保留區間切換。

function mbInitToggles() {
  const rt = document.getElementById('mb-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.mb-toggle-btn'); if (!b) return
      _mbRange = b.dataset.v
      rt.querySelectorAll('.mb-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      mbDrawChart()
    })
  }
}

// 「今年以來」剛跨年只有幾根柱子時，比照 market_amount：圖固定 _MB_YTD_SLOTS 格，今天停在正中間——
// 左半邊是最近 _MB_YTD_SLOTS/2 個交易日（去年的畫灰色當對照），右半邊留給接下來的交易日。
// 每天多一根今年、左邊退一根去年；去年退完後今年往右長，填滿全部格數後就是一般的今年以來。
const _MB_YTD_SLOTS = 40

// 回傳 { labels, data, ma, ghost, pad }：labels／data／ma（20 日均餘額）是真的有的交易日；
// ghost＝開頭幾筆是去年（灰色對照，只在「今年以來」剛跨年時 > 0）；pad＝右邊留幾格空位
function mbCurrentSeries() {
  const empty = { labels: [], data: [], ma: [], ghost: 0, pad: 0 }
  if (!_mbTrendData) return empty
  const m = _MB_METRICS[_mbMetric]
  const allLabels = _mbTrendData.labels
  const allData = _mbTrendData[_mbMarket][m.field].map(m.scale)
  if (!allLabels.length) return empty
  const allMa = tsMovingAvg(allData)  // 20 日均餘額：整段歷史算好再切，區間第一天就有值（chart-timeseries.js）

  // 近三月／近一年／今年以來的起點，見 static/js/chart-axis.js 的 dateRangeStart()
  let start = dateRangeStart(allLabels, _mbRange), pad = 0
  if (_mbRange === 'ytd') {
    const n = allLabels.length, ytd = n - start, half = _MB_YTD_SLOTS / 2
    if (ytd <= half) { start = Math.max(0, n - half); pad = _MB_YTD_SLOTS - half }
    else if (ytd < _MB_YTD_SLOTS) pad = _MB_YTD_SLOTS - ytd
  }
  const labels = allLabels.slice(start)
  const year = labels[labels.length - 1].slice(0, 4)
  const ghost = _mbRange === 'ytd' ? labels.filter(l => l.slice(0, 4) < year).length : 0
  return { labels, data: allData.slice(start), ma: allMa.slice(start), ghost, pad }
}

// 「今年以來」右邊留給接下來交易日的空位：淡底＋今天右緣一條虛線，夠寬時寫「接下來的交易日」
const _mbFuturePlugin = {
  id: 'mbFuture',
  beforeDatasetsDraw(chart) {
    const pad = chart.$mbPad || 0, real = chart.$mbReal || 0
    if (!pad || !real) return
    const x = chart.scales.x, { top, bottom, right } = chart.chartArea
    const left = (x.getPixelForValue(real - 1) + x.getPixelForValue(real)) / 2
    const clr = mbThemeColors(), ctx = chart.ctx
    ctx.save()
    ctx.fillStyle = clr.futureFill
    ctx.fillRect(left, top, right - left, bottom - top)
    ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.strokeStyle = clr.futureLine
    ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, bottom); ctx.stroke()
    if (pad >= 8 && right - left >= 64) {
      const cx = (left + right) / 2, cy = (top + bottom) / 2
      ctx.fillStyle = clr.futureText
      ctx.font = `11px ${_MB_FF}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText('接下來的', cx, cy - 8); ctx.fillText('交易日', cx, cy + 8)
    }
    ctx.restore()
  },
}

function mbDrawChart() {
  if (!_mbTrendData) return
  const clr = mbThemeColors()
  const m   = _MB_METRICS[_mbMetric]
  const seriesColor = clr[m.colorKey]
  const { labels, data, ma, ghost, pad } = mbCurrentSeries()
  // 月份置中、月交界格線，見 static/js/chart-axis.js；有灰色去年對照時強制標出新年度第一個月
  const axis = buildMonthAxis(labels, 1, false, ghost > 0)
  // 灰（去年）藍（今年）交界不畫線：顏色已經分開了（同 market_amount）
  const xGridColor = ctx => axis.isBoundary(ctx.index) && !(ghost && ctx.index === ghost) ? clr.gridMajor : 'transparent'
  const chartLabels = labels.concat(Array(pad).fill(''))

  // 柱狀＋20 日均餘額（使用者 2026-12-19 指定，原本折線＋填色；畫法跟 market_amount 的成交金額同一套）：
  // Y 軸從 0 起算，高低是真實比例；柱子規格跟 chart-timeseries.js 的日資料柱狀圖同一組。
  // 均線放第一個：Chart.js 第一個 dataset 畫在最上層，線才會疊在柱子上
  const blank = Array(pad).fill(null)
  const datasets = [{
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
    borderRadius: 1, maxBarThickness: 22, categoryPercentage: .9, barPercentage: .85,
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
      tooltip: { enabled: false, external: mbChartExternalTooltip },
    },
    scales: {
      x: {
        ticks: { color: clr.tickX, font: { family: _MB_FF, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false, callback: v => (_mbChart?.$tsAxis || axis).label(v) },
        grid: { color: xGridColor, drawTicks: false },
        offset: true,  // 柱狀圖：每根柱子置中在自己的格子裡，月交界線落在兩個月之間
      },
      y: {
        position: 'left',
        afterFit: yAxisFlushLeft,  // 最寬的刻度貼齊左緣、跟卡片標題對齊（chart-axis.js）
        min: 0,       // 柱狀一律從 0 開始，高低才是真實比例（不從 0 開始會把起伏放大）
        grace: '8%',  // 上方留空間，最高的柱子不貼頂
        ticks: {
          color: clr.tickY, font: { family: _MB_FF, ...MONTH_AXIS_Y_FONT },
          callback: v => mbFmtNum(v, 0) + (m.unit === '%' ? '%' : ` ${m.unit}`),
        },
        grid: { color: clr.grid },
      },
    }
  }

  const canvas = document.getElementById('mb-chart')
  if (!canvas) return

  if (_mbChart) {
    _mbChart.data.labels = chartLabels
    _mbChart.data.datasets = datasets
    _mbChart.options = opts
  } else {
    _mbChart = new Chart(canvas, { data: { labels: chartLabels, datasets }, options: opts,
      plugins: [_mbFuturePlugin, _mbCrosshairPlugin, monthAxisYearPlugin] })
  }
  // 先換上這次的軸再 update：不然會用上一個區間的軸畫出錯的標籤。
  // labels 尾端有空白格，monthAxisYearPlugin／tsFitDailyAxis 用真的交易日那份
  _mbChart.$tsAxis = axis
  _mbChart.$tsDaily = { labels, keepNewYear: ghost > 0 }
  _mbChart.$mbReal = labels.length; _mbChart.$mbPad = pad; _mbChart.$mbGhost = ghost
  _mbChart.update()
  tsFitDailyAxis(_mbChart)  // static/js/chart-timeseries.js：寬度不夠時換成較疏的標籤
  mbRenderSummary()

  const legend = document.getElementById('mb-legend')
  if (legend) {
    const item = (cls, color, text) =>
      `<div class="mb-legend-item"><div class="${cls}" style="background:${color}"></div>${text}</div>`
    legend.innerHTML = item('mb-legend-sq', seriesColor, m.label)
      + item('mb-legend-line', clr.ma, `${TS_MA_DAYS} 日均餘額`)
      + (ghost ? item('mb-legend-sq', clr.ghost, '去年（對照）') : '')
  }
}

document.addEventListener('themechange', () => { if (_mbChart) mbDrawChart() })

// ── 摘要卡（走勢圖右邊，比照 market_amount）────────────────────────────────
// 內容由共用的 tsLevelSummaryHtml()（chart-timeseries.js）產生：最新一日、跟著走勢圖
// 區間走的區間條、今年以來增減｜去年底的值。數字跟圖上同一條序列（融資餘額，億）。
function mbRenderSummary() {
  const box = document.getElementById('mb-summary')
  if (!box || !_mbTrendData) return
  const m = _MB_METRICS[_mbMetric]
  const all = _mbTrendData[_mbMarket][m.field].map(m.scale)
  const daily = _mbTrendData.labels.map((label, i) => ({ label, v: all[i] })).filter(r => r.v != null)
  const { labels, data, ghost } = mbCurrentSeries()
  const shown = labels.map((label, i) => ({ label, v: data[i] })).slice(ghost).filter(r => r.v != null)
  box.innerHTML = tsLevelSummaryHtml({ p: 'mb', name: m.label, daily, shown, unit: m.unit, digits: m.digits, maName: '均餘額' })
  document.getElementById('mb-summary-meta').textContent = tsSummaryMeta(daily.at(-1)?.label)
}

// ── 明細表格（每日／每月，固定顯示目前市場範圍的四個指標）──────────────────

function mbDailyRows() {
  if (!_mbTrendData) return []
  const d = _mbTrendData
  const mk = d[_mbMarket]
  const ratio = d.short_margin_ratio[_mbMarket]
  const monthlyAvg = d.monthly_avg_amt[_mbMarket]  // 跟 labels 等長的陣列，當月累計平均、逐日滾動
  return d.labels.map((label, i) => ({
    label,
    margin  : mk.margin_today_balance_shares[i],
    short   : mk.short_today_balance_shares[i],
    amt     : mk.margin_amt_today_balance[i] == null ? null : mk.margin_amt_today_balance[i] / 1e8,
    amtYuan : mk.margin_amt_today_balance[i],  // 原始元，匯出用——畫面顯示億，匯出照你的要求顯示元
    ratio   : ratio[i],
    avg     : monthlyAvg[i] ?? null,  // 當月平均餘額（億，累計至當天），後端已無條件捨去至小數第四位
    avgYuan : monthlyAvg[i] == null ? null : Math.round(monthlyAvg[i] * 1e8),
  }))
}

// 每月列——同一個月裡取最後一個交易日的值當「月底值」，是真實觀測到的
// 一筆資料，不是用整月平均之類的方式現算出來的衍生數字（呼應
// unrestricted_margin 的做法）。mbDailyRows() 本來就依日期遞增排序，
// 同一個月重複 set 只會留下最後一天，天生就是月底值。r.avg 是當月累計
// 平均、逐日滾動，取最後一天的 r.avg 自然就等於整個月的平均，不用另外算。
function mbMonthlyRows() {
  const byMonth = new Map()
  mbDailyRows().forEach(r => byMonth.set(r.label.slice(0, 7), { ...r, label: r.label.slice(0, 7) }))
  return [...byMonth.values()]
}

function mbRowsOf(scope) { return scope === 'monthly' ? mbMonthlyRows() : mbDailyRows() }
function mbCurrentTableRows() { return mbRowsOf(_mbDetailScope) }

function mbTableStartIdx(rows) {
  const n = rows.length
  return _mbTableLimit > 0 ? Math.max(0, n - _mbTableLimit) : 0
}

function mbRenderTable() {
  const th = document.getElementById('mb-th-period')
  if (th) th.textContent = _mbDetailScope === 'monthly' ? '月份' : '日期'

  const rows = mbCurrentTableRows()
  const startIdx = mbTableStartIdx(rows)
  let html = ''
  for (let i = rows.length - 1; i >= startIdx; i--) {
    const r = rows[i]
    html += `<tr>
      <td class="mb-td-date">${r.label}</td>
      <td>${mbFmtNum(r.amt, 2)} 億</td>
      <td>${mbFmtNum(r.avg, 2)} 億</td>
    </tr>`
  }
  const tbody = document.getElementById('mb-table-body')
  if (tbody) tbody.innerHTML = html

  // 手機版（mobile-table.js）：同樣 3 欄，金額整數億；日期寫完整 YYYY/MM/DD（3 欄放得下，使用者 2026-12-19）
  const daily = _mbDetailScope !== 'monthly'
  const mrows = []
  for (let i = rows.length - 1; i >= startIdx; i--) {
    const r = rows[i]
    mrows.push([r.label, mtYi(r.amt), mtYi(r.avg)])
  }
  mtRender('mb-mtable', [daily ? '日期' : '月份', '融資餘額（前日）', '當月平均餘額'], mrows)
}

// ── Table controls（每日／每月 + 顯示筆數 + XLSX 匯出）────────────────────

function mbPopulateTableLimitOptions() {
  const sel = document.getElementById('mb-table-limit')
  if (!sel) return
  const opts = _MB_TABLE_LIMIT_OPTIONS[_mbDetailScope]
  sel.innerHTML = opts.map(([v, label]) => `<option value="${v}">${label}</option>`).join('')
  _mbTableLimit = _MB_TABLE_LIMIT_DEFAULT[_mbDetailScope]
  sel.value = String(_mbTableLimit)
}

function mbInitDetailScope() {
  const st = document.getElementById('mb-detail-scope')
  if (st && !st.dataset.bound) {
    st.dataset.bound = '1'
    st.addEventListener('click', e => {
      const b = e.target.closest('.mb-toggle-btn'); if (!b) return
      _mbDetailScope = b.dataset.v
      st.querySelectorAll('.mb-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      mbPopulateTableLimitOptions()
      mbRenderTable()
    })
  }
}

function mbInitTableControls() {
  mbPopulateTableLimitOptions()
  const sel = document.getElementById('mb-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', (e) => {
      _mbTableLimit = parseInt(e.target.value, 10)
      mbRenderTable()
    })
  }
  downloadMenu('mb-export-btn', {
    periods: { daily: '每日', monthly: '每月' }, period: () => _mbDetailScope,
    labels: q => mbRowsOf(q).map(r => r.label),
    shown: () => { const R = mbCurrentTableRows(); return [mbTableStartIdx(R), R.length - 1] },
    meta: () => _MB_MARKET_LABEL[_mbMarket], save: mbExportTableXlsx,
  })
}

function mbExportTableXlsx(i0, i1, scope) {
  const rows = mbRowsOf(scope)
  const periodHeader = scope === 'monthly' ? '月份' : '日期'
  const headers = [periodHeader, '融資餘額 (元)', '當月平均餘額 (元)']
  const dataRows = []
  for (let i = i1; i >= i0; i--) {
    const r = rows[i]
    dataRows.push([r.label, r.amtYuan ?? '', r.avgYuan ?? ''])
  }
  const marketLabel = _MB_MARKET_LABEL[_mbMarket]
  const grainLabel = scope === 'monthly' ? '每月' : '每日'
  exportTableXlsx(xlsxFilename(['融資餘額', marketLabel, grainLabel], rows[i0].label, rows[i1].label), '逐期資料', headers, dataRows)
}

// ── Start fetch (status badge entry point) ────────────────────────────────────

async function mbStartFetch() {
  if (_mbFetching || _mbMissing.length === 0) return
  _mbFetching = true
  renderStatusBadge('mb-update-status', 'fetching', { text: '補抓中，請稍候' })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'margin_balance' }),
    }).then(r => r.json())
    _mbFetching = false
    if (d.ok) {
      window.Boot?.fetchTried('mb-update-status', d.results)
      await mbCheckUpdate()
      const ok = await mbLoadTrend()
      mbShowState(ok ? 'mb-content' : 'mb-state-empty')
    } else {
      renderStatusBadge('mb-update-status', 'error', { onRetry: mbStartFetch })
    }
  } catch {
    _mbFetching = false
    renderStatusBadge('mb-update-status', 'error', { onRetry: mbStartFetch })
  }
}

// ── selectScraper hook ────────────────────────────────────────────────────────

let _mbInited = false
// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _mbPreloading = null
function mbPreload() {
  mbInitToggles()
  mbInitDetailScope()
  mbInitTableControls()
  if (!_mbPreloading) {
    _mbInited = true
    _mbPreloading = (() => {
      mbShowState('mb-state-loading')
      return fetch('/api/margin-balance/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          const ok = await mbLoadTrend()
          mbShowState(ok ? 'mb-content' : 'mb-state-empty')
        } else {
          mbShowState('mb-state-empty')
        }
      }).catch(() => mbShowState('mb-state-empty'))
    })()
  }
  return _mbPreloading
}

const _mbOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _mbOrigSelect(id)
  if (id !== 'margin_balance') return
  mbPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('margin_balance', mbCheckUpdate)
  else mbCheckUpdate()
}

window.Boot?.register('margin_balance', {
  badge: 'mb-update-status',
  preload: mbPreload,
  check: mbCheckUpdate,
  fetch: mbStartFetch,
})

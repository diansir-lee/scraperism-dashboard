// ══════════════════════════════════════════════════════════════════════════════
// 上市上櫃成交金額 (market_amount) — 比照 margin_balance.js 的結構，
// 只有一個指標（成交金額），沒有市場範圍切換。
// ══════════════════════════════════════════════════════════════════════════════

function maThemeColors() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return {
    series: dark ? '#38BDF8' : '#0369A1',
    surface: dark ? '#111827' : '#ffffff',
    // 20 日均線：全站 8 色盤的第 2 色（chart-timeseries.css 的 --ts-cmp-2），跟第 1 色藍已驗證過色盲可分
    ma     : dark ? '#d95926' : '#eb6834',
    maGhost: dark ? 'rgba(217,89,38,.4)' : 'rgba(235,104,52,.4)',
    // 「今年以來」剛跨年時的去年對照柱、右邊空位（設計稿定案的顏色）
    ghost     : dark ? '#4a5165' : '#c3c8d2',
    futureFill: dark ? 'rgba(255,255,255,.025)' : 'rgba(17,21,33,.025)',
    futureLine: dark ? '#CBD5E1' : '#334155',
    futureText: dark ? '#94A3B8' : '#556275',
    grid: dark ? '#212A3A'   : '#E9EEF4',
    gridMajor: dark ? '#3a4258' : '#CDD2DA',   // X 軸月交界線，比一般格線深一階
    ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    crosshair: dark ? 'rgba(124,132,148,.55)' : 'rgba(124,136,160,.5)',
    heatRgb   : dark ? [57, 135, 229] : [42, 120, 214],
    surfaceRgb: dark ? [20, 22, 31]   : [255, 255, 255],
    // 熱度格最深的不透明度：深色上限 .78，最深那格的文字對比才 ≥ 4.5:1（.88 只有 4.1）
    heatMaxAlpha: dark ? .78 : .88,
  }
}

const _MA_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

const _maCrosshairPlugin = {
  id: 'maCrosshair',
  afterDatasetsDraw(chart) {
    const active = chart.getActiveElements ? chart.getActiveElements() : []
    if (!active.length) return
    // 「今年以來」右邊的空位沒有資料，不畫十字線
    if (chart.data.datasets.every(ds => ds.data[active[0].index] == null)) return
    const x = active[0].element.x
    const { top, bottom } = chart.chartArea
    const clr = maThemeColors()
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

function maPositionTooltip(chart, tooltipEl, tooltip) {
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

function maChartExternalTooltip(context) {
  const tooltipEl = document.getElementById('ma-html-tooltip')
  if (!tooltipEl) return
  const { chart, tooltip } = context
  // 成交金額在前、均線在後（datasets 裡均線排第一只是為了畫在最上層）；右邊空位沒有資料不顯示
  const points = (tooltip.dataPoints || []).filter(dp => dp.parsed.y != null)
    .sort((a, b) => (a.dataset.type === 'bar' ? 0 : 1) - (b.dataset.type === 'bar' ? 0 : 1))
  if (tooltip.opacity !== 0 && points.length) {
    tooltipEl.innerHTML = ''
    const idx = points[0].dataIndex
    const titleEl = document.createElement('div')
    titleEl.className = 'ma-tt-title'
    titleEl.textContent = ((tooltip.title && tooltip.title[0]) || '') + (idx < (chart.$maGhost || 0) ? '（去年）' : '')
    tooltipEl.appendChild(titleEl)
    points.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'ma-tt-row'
      // 兩個序列：每列前面放圖例同款的色塊（柱＝方塊、均線＝線）
      const bar = dp.dataset.type === 'bar'
      const sw = document.createElement('span')
      sw.className = bar ? 'ma-tt-sq' : 'ma-tt-line'
      sw.style.background = bar ? dp.dataset.backgroundColor[dp.dataIndex] : dp.dataset.borderColor
      row.appendChild(sw)
      // 「標籤：數值 單位」包在同一個 span，避免 flex gap 把冒號跟數值撐開
      const label = document.createElement('span')
      label.textContent = `${dp.dataset.label}：`
      const val = document.createElement('span')
      val.className = 'ma-tt-val'
      val.textContent = `${maFmtNum(dp.parsed.y, 2)} 億`
      label.appendChild(val)
      row.append(label)
      tooltipEl.appendChild(row)
    })
    maPositionTooltip(chart, tooltipEl, tooltip)
  } else {
    tooltipEl.classList.remove('show')  // 移開圖表，或停在右邊沒有資料的空位
  }
}

let _maMissing     = []
let _maFetching    = false
let _maTrendData   = null
let _maChart       = null
let _maRange       = '3m'       // '3m' | '1y' | 'ytd' —— 日曆區間，基準日用資料裡最新的一天
let _maHeatSpan    = 3          // 3（近三月＝選定年份的最後三個月）| 12（選定年份全年）
let _maHeatYear    = null       // 'YYYY'，預設資料裡最新的年份


// ── Formatters ────────────────────────────────────────────────────────────────

function maFmtNum(n, digits = 0) {
  if (n == null) return '-'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

// ── State banners ────────────────────────────────────────────────────────────

function maShowState(which) {
  const map = { 'ma-state-loading': 'flex', 'ma-state-error': 'flex', 'ma-content': 'block', 'ma-state-empty': 'flex' }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Check update ──────────────────────────────────────────────────────────────

async function maCheckUpdate() {
  const d = await checkUpdateStatus('ma-update-status', '/api/market-amount/check-update', maStartFetch)
  if (!d) return
  _maMissing = d.missing || []
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function maLoadTrend() {
  try {
    const r = await fetch('/api/market-amount/trend')
    const d = await r.json()
    if (d.ok) { _maTrendData = d; maDrawChart(); maPopulateHeatYears(); maRenderHeat() }
    return d.ok
  } catch { return false }
}

// ── Chart ─────────────────────────────────────────────────────────────────────

function maInitToggles() {
  const rt = document.getElementById('ma-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.ma-toggle-btn'); if (!b) return
      _maRange = b.dataset.v
      rt.querySelectorAll('.ma-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      maDrawChart()
    })
  }
}

// "YYYY/MM/DD" → Date，純比較大小用
function maParseLabel(label) {
  const [y, m, d] = label.split('/').map(Number)
  return new Date(y, m - 1, d)
}

// 走勢圖＝每日成交金額柱狀＋20 日均線（2026-12 使用者在設計稿選定，原本是折線＋填色）。
// 均線用整段歷史算好再切區間，區間第一天就有值，不會開頭空一段。
const MA_MA_DAYS   = 20
// 「今年以來」剛跨年只有幾根柱子時：圖固定 MA_YTD_SLOTS 格，今天停在正中間——
// 左半邊是最近 MA_YTD_SLOTS/2 個交易日（去年的畫灰色當對照），右半邊留給接下來的交易日。
// 每天多一根今年、左邊退一根去年；去年退完後今年往右長，填滿全部格數後就是一般的今年以來。
const MA_YTD_SLOTS = 40

function maMovingAvg(data, n) {
  // 第 i 天＝含當天往前 n 個有值的交易日平均；不滿 n 天回 null
  const out = [], win = []
  let sum = 0
  data.forEach(v => {
    if (v != null) { win.push(v); sum += v; if (win.length > n) sum -= win.shift() }
    out.push(v != null && win.length === n ? sum / n : null)
  })
  return out
}

// 回傳 { labels, data, ma, ghost, pad }：labels／data／ma 是真的有的交易日；
// ghost＝開頭幾筆是去年（灰色對照，只在「今年以來」剛跨年時 > 0，摘要的區間統計不算它們）；
// pad＝右邊要留幾格空位給接下來的交易日。
function maCurrentSeries() {
  const empty = { labels: [], data: [], ma: [], ghost: 0, pad: 0 }
  if (!_maTrendData) return empty
  const allLabels = _maTrendData.labels
  const allData = _maTrendData.amount.map(n => n == null ? null : n / 1e8)
  if (!allLabels.length) return empty
  const allMa = maMovingAvg(allData, MA_MA_DAYS)

  // 近三月／近一年／今年以來的起點，見 static/js/chart-axis.js 的 dateRangeStart()
  let start = dateRangeStart(allLabels, _maRange), pad = 0
  if (_maRange === 'ytd') {
    const n = allLabels.length, ytd = n - start, half = MA_YTD_SLOTS / 2
    if (ytd <= half) { start = Math.max(0, n - half); pad = MA_YTD_SLOTS - half }
    else if (ytd < MA_YTD_SLOTS) pad = MA_YTD_SLOTS - ytd
  }
  const labels = allLabels.slice(start)
  const year = labels[labels.length - 1].slice(0, 4)
  const ghost = _maRange === 'ytd' ? labels.filter(l => l.slice(0, 4) < year).length : 0
  return { labels, data: allData.slice(start), ma: allMa.slice(start), ghost, pad }
}

// X 軸：月份名稱放在該月中間、垂直格線只畫在月與月的交界（一個交易日一格，
// 所以交易日少的月份——例如春節的 2 月——在圖上就比較窄）。建軸邏輯是全站
// 共用的 buildMonthAxis()（static/js/chart-axis.js）。
let _maAxis = { label: () => '', isBoundary: () => false }

// 「今年以來」右邊留給接下來交易日的空位：淡底＋今天右緣一條虛線，夠寬時寫「接下來的交易日」
const _maFuturePlugin = {
  id: 'maFuture',
  beforeDatasetsDraw(chart) {
    const pad = chart.$maPad || 0, real = chart.$maReal || 0
    if (!pad || !real) return
    const x = chart.scales.x, { top, bottom, right } = chart.chartArea
    const left = (x.getPixelForValue(real - 1) + x.getPixelForValue(real)) / 2
    const clr = maThemeColors(), ctx = chart.ctx
    ctx.save()
    ctx.fillStyle = clr.futureFill
    ctx.fillRect(left, top, right - left, bottom - top)
    ctx.setLineDash([2, 3]); ctx.lineWidth = 1; ctx.strokeStyle = clr.futureLine
    ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, bottom); ctx.stroke()
    if (pad >= 8 && right - left >= 64) {
      const cx = (left + right) / 2, cy = (top + bottom) / 2
      ctx.fillStyle = clr.futureText
      ctx.font = `11px ${_MA_FF}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText('接下來的', cx, cy - 8); ctx.fillText('交易日', cx, cy + 8)
    }
    ctx.restore()
  },
}

function maDrawChart() {
  if (!_maTrendData) return
  const clr = maThemeColors()
  const { labels, data, ma, ghost, pad } = maCurrentSeries()
  // 剛跨年時今年只有一兩天，buildMonthAxis 預設不標不滿 4 天的月份——有灰色去年對照時
  // 強制標出新年度第一個月（「1 月／2026 年」），不然看不出藍色那幾根是今年
  _maAxis = buildMonthAxis(labels, 1, false, ghost > 0)  // static/js/chart-axis.js
  // 灰（去年）藍（今年）交界不畫線：顏色已經分開了（使用者 2026-12 決定）
  const xGridColor = ctx => _maAxis.isBoundary(ctx.index) && !(ghost && ctx.index === ghost) ? clr.gridMajor : 'transparent'
  const blank = Array(pad).fill(null)
  const chartLabels = labels.concat(Array(pad).fill(''))

  // 均線放第一個：Chart.js 第一個 dataset 畫在最上層，線才會疊在柱子上
  const datasets = [{
    type: 'line', label: `${MA_MA_DAYS} 日均量`, data: ma.concat(blank), yAxisID: 'y',
    borderColor: clr.ma, backgroundColor: clr.ma,
    // 灰色去年那段的均線也淡一點，跟柱子一致
    segment: { borderColor: c => ghost && c.p1DataIndex < ghost ? clr.maGhost : clr.ma },
    borderWidth: 2, borderCapStyle: 'round', borderJoinStyle: 'round',
    pointRadius: 0, pointHoverRadius: 4, pointHoverBorderWidth: 2,
    pointHoverBackgroundColor: clr.ma, pointHoverBorderColor: clr.surface,
    tension: .3, fill: false,
    clip: false,  // hover 圓點落在最右/最左一點時不被繪圖區裁掉一半
  }, {
    type: 'bar', label: '成交金額', data: data.concat(blank), yAxisID: 'y',
    backgroundColor: labels.map((_, i) => i < ghost ? clr.ghost : clr.series),
    // 跟 chart-timeseries.js 日資料柱狀圖同一組（institutional_trading）
    borderRadius: 1, maxBarThickness: 22, categoryPercentage: .9, barPercentage: .85,
  }]

  const opts = {
    responsive: true, maintainAspectRatio: false,
    animation: { duration: 500, easing: 'easeOutQuart' },
    transitions: { resize: { animation: { duration: 0 } } },
    interaction: { mode: 'index', intersect: false },
    layout: { padding: { top: 8, right: 8 } },  // 右側留位置給最後一點的 hover 圓點
    // 手機看近一年，一個月只剩二十幾 px：依實際寬度改寫成只寫數字／隔月標（共用的 tsFitDailyAxis）
    onResize: ch => requestAnimationFrame(() => tsFitDailyAxis(ch)),
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false, external: maChartExternalTooltip },
    },
    scales: {
      x: {
        ticks: { color: clr.tickX, font: { family: _MA_FF, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false, callback: v => (_maChart?.$tsAxis || _maAxis).label(v) },
        grid: { color: xGridColor, drawTicks: false },
        offset: true,  // 柱狀圖：每根柱子置中在自己的格子裡，月交界線落在兩個月之間
      },
      y: {
        position: 'left',
        afterFit: yAxisFlushLeft,  // 最寬的刻度貼齊左緣、跟卡片標題對齊（chart-axis.js）
        min: 0,       // 柱狀一律從 0 開始，高低才是真實比例（不從 0 開始會把起伏放大）
        grace: '8%',  // 上方留空間，最高的柱子不貼頂
        ticks: { color: clr.tickY, font: { family: _MA_FF, ...MONTH_AXIS_Y_FONT }, callback: v => `${maFmtNum(v, 0)} 億` },
        grid: { color: clr.grid },
      },
    }
  }

  const canvas = document.getElementById('ma-chart')
  if (!canvas) return

  if (_maChart) {
    _maChart.data.labels = chartLabels
    _maChart.data.datasets = datasets
    _maChart.options = opts
  } else {
    _maChart = new Chart(canvas, { data: { labels: chartLabels, datasets }, options: opts,
      plugins: [_maFuturePlugin, _maCrosshairPlugin, monthAxisYearPlugin] })
  }
  // 年份那行由 monthAxisYearPlugin 補畫；labels 尾端有空白格，給它同一份軸，不要讓它重建
  _maChart.$tsAxis = _maAxis
  _maChart.$tsDaily = { labels, keepNewYear: ghost > 0 }
  _maChart.$maReal = labels.length; _maChart.$maPad = pad; _maChart.$maGhost = ghost
  _maChart.update()
  tsFitDailyAxis(_maChart)  // static/js/chart-timeseries.js：寬度不夠時換成較疏的標籤
  maRenderSummary()

  const legend = document.getElementById('ma-legend')
  if (legend) {
    const item = (cls, color, text) =>
      `<div class="ma-legend-item"><div class="${cls}" style="background:${color}"></div>${text}</div>`
    legend.innerHTML = item('ma-legend-sq', clr.series, '成交金額')
      + item('ma-legend-line', clr.ma, `${MA_MA_DAYS} 日均量`)
      + (ghost ? item('ma-legend-sq', clr.ghost, '去年（對照）') : '')
  }
}

document.addEventListener('themechange', () => { if (_maChart) maDrawChart(); if (_maTrendData) maRenderHeat() })

// ── 每日資料（熱度圖、摘要卡共用）──────────────────────────────────────────

function maDailyRows() {
  if (!_maTrendData) return []
  const d = _maTrendData
  return d.labels.map((label, i) => ({
    label,
    amountYuan: d.amount[i],
    amount: d.amount[i] == null ? null : d.amount[i] / 1e8,
  }))
}

// ── 摘要卡（放在走勢圖右邊）──────────────────────────────────────────────
// 最新一日（較前日、近 20 日均量）跟年日均是固定的；區間最高／最低／平均跟著
// 走勢圖目前的區間（近三月／近一年／今年以來）走，跟圖上看到的峰谷對得起來。

function maMonthStats() {
  // { 'YYYY/MM': { total(億), days } }，只算有資料的交易日
  const stats = {}
  maDailyRows().forEach(r => {
    if (r.amount == null) return
    const k = r.label.slice(0, 7)
    const m = stats[k] || (stats[k] = { total: 0, days: 0 })
    m.total += r.amount; m.days++
  })
  return stats
}

function maFmtChg(pct) {
  if (pct == null || !isFinite(pct)) return '-'
  const cls = pct > 0 ? 'ma-up' : pct < 0 ? 'ma-down' : ''
  const arrow = pct > 0 ? '▲ ' : pct < 0 ? '▼ ' : ''
  return `<span class="${cls}">${arrow}${maFmtNum(Math.abs(pct), 2)}%</span>`
}

function maStatHtml(k, v, unit, note = '', cls = '', wide = false) {
  return `<div class="ma-stat${wide ? ' wide' : ''}">
    <div class="ma-stat-k">${k}</div>
    <div class="ma-stat-v ${cls}">${v}<small>${unit}</small></div>
    ${note ? `<div class="ma-stat-n">${note}</div>` : ''}
  </div>`
}

function maRenderSummary() {
  const box = document.getElementById('ma-summary')
  if (!box || !_maTrendData) return
  const daily = maDailyRows().filter(r => r.amount != null)
  const { labels, data, ghost } = maCurrentSeries()
  // 灰色的去年對照柱不算進區間最高／最低／平均（不然「今年以來最高」會是去年的數字）
  const shown = labels.map((label, i) => ({ label, amount: data[i] })).slice(ghost).filter(r => r.amount != null)
  if (!daily.length || !shown.length) { box.innerHTML = ''; return }

  const last = daily[daily.length - 1], prev = daily[daily.length - 2]
  const chg = prev ? (last.amount / prev.amount - 1) * 100 : null
  const win = daily.slice(-21, -1)
  const ma20 = win.length === 20 ? win.reduce((s, r) => s + r.amount, 0) / 20 : null
  // 跟均量比改用百分比、跟「較前日」同一種寫法：原本寫「今日為 1.45 倍」，
  // 使用者看不出是誰跟誰比。均量是今天以前的 20 個交易日（不含今天），
  // 所以寫「前 20 日」不寫「近 20 日」。
  const note = `較前日 ${maFmtChg(chg)}`
    + (ma20 ? `<br>較前 20 日均量 ${maFmtChg((last.amount / ma20 - 1) * 100)}（均量 ${maFmtNum(ma20, 0)} 億）` : '')
  const head = maStatHtml(`最新一日（${last.label}）`, maFmtNum(last.amount, 2), '億', note, '', true)

  const hi = shown.reduce((a, b) => b.amount > a.amount ? b : a)
  const lo = shown.reduce((a, b) => b.amount < a.amount ? b : a)
  const avg = shown.reduce((s, r) => s + r.amount, 0) / shown.length
  // 區間平均註明是哪段時間（使用者 2026-12-19：要看得出區間，起訖都帶西元年）；
  // 卡片窄時在「–」後面換行，不在日期中間斷開
  const span = `<span class="ma-nowrap">${shown[0].label} –</span> <span class="ma-nowrap">${shown[shown.length - 1].label}</span>`
    + `<br>${shown.length} 個交易日`
  const range = maStatHtml('區間最高', maFmtNum(hi.amount, 0), '億', hi.label, 'ma-up')
              + maStatHtml('區間最低', maFmtNum(lo.amount, 0), '億', lo.label, 'ma-down')
              + maStatHtml('區間平均', maFmtNum(avg, 0), '億', span)

  const year = last.label.slice(0, 4)
  const ytd = daily.filter(r => r.label.startsWith(year))
  const ytdSum = ytd.reduce((s, r) => s + r.amount, 0)
  const ytdStat = maStatHtml(`${year} 年日均`, maFmtNum(ytdSum / ytd.length, 0), '億', `累計 ${maFmtNum(ytdSum / 1e4, 2)} 兆`)

  box.innerHTML = head + range + ytdStat
}

// ── 成交熱度（每日月曆熱度圖）─────────────────────────────────────────────
// 年份選單決定看哪一年：「近三月」＝該年最後三個有資料的月份（不跨年，年初時
// 可能不滿三個月）；「全年」＝該年所有有資料的月份。單一藍色色階，
// 深淺＝目前顯示區間內的相對高低（區間最低～最高），切換區間時重算。

function maMonthKeys() {
  return [...new Set((_maTrendData?.labels || []).map(l => l.slice(0, 7)))]
}

function maHeatMonths() {
  const keys = maMonthKeys()
  // 全年一律排滿 1～12 月（還沒到的月份畫空白月曆）；近三月取該年最後三個有資料的月份
  if (_maHeatSpan === 12) return Array.from({ length: 12 }, (_, i) => `${_maHeatYear}/${String(i + 1).padStart(2, '0')}`)
  return keys.filter(k => k.startsWith(_maHeatYear)).slice(-3)
}

function maPopulateHeatYears() {
  const sel = document.getElementById('ma-heat-year')
  if (!sel) return
  const years = [...new Set(maMonthKeys().map(k => k.slice(0, 4)))].reverse()
  if (!_maHeatYear || !years.includes(_maHeatYear)) _maHeatYear = years[0]
  sel.innerHTML = years.map(y => `<option value="${y}">${y} 年</option>`).join('')
  sel.value = _maHeatYear
}

// WCAG 相對亮度，用來替每一格挑對比較高的文字色
function maLum([r, g, b]) {
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

// 熱度色預先混成實色（卡面底色 → 序列色），文字色在深／淺兩色之間挑對比高的那個
function maHeatCellStyle(v, lo, hi, clr) {
  const t = hi > lo ? Math.max(0, Math.min(1, (v - lo) / (hi - lo))) : 0.5
  const a = 0.10 + t * (clr.heatMaxAlpha - 0.10)
  const bg = clr.surfaceRgb.map((s, i) => Math.round(s + (clr.heatRgb[i] - s) * a))
  const lb = maLum(bg)
  const light = [242, 244, 248], dark = [11, 18, 32]
  const cLight = (Math.max(lb, maLum(light)) + .05) / (Math.min(lb, maLum(light)) + .05)
  const cDark  = (Math.max(lb, maLum(dark))  + .05) / (Math.min(lb, maLum(dark))  + .05)
  const fg = cLight >= cDark ? light : dark
  return `background:rgb(${bg.join(',')});color:rgb(${fg.join(',')})`
}

function maCalMonthHtml(monthKey, byDate, lo, hi, clr, firstDate, lastDate, mstat, idx = 0) {
  const [y, mo] = monthKey.split('/').map(Number)
  const nDays = new Date(y, mo, 0).getDate()
  let cells = ''
  let started = false
  for (let d = 1; d <= nDays; d++) {
    const date = new Date(y, mo - 1, d)
    const dow = (date.getDay() + 6) % 7   // 0＝週一
    if (dow > 4) continue                  // 只排週一～週五
    if (!started) { cells += '<div></div>'.repeat(dow); started = true }
    const label = `${monthKey}/${String(d).padStart(2, '0')}`
    const r = byDate.get(label)
    if (date < firstDate || date > lastDate) {
      // 資料範圍外（還沒到的日子）：週一～週五照樣排滿到月底，只標日期
      cells += `<div class="ma-cell future"><span class="d">${d}</span></div>`
    } else if (!r || r.amount == null) {
      cells += `<div class="ma-cell closed"><span class="d">${d}</span><span class="a">休市</span></div>`
    } else {
      cells += `<div class="ma-cell data" style="${maHeatCellStyle(r.amount, lo, hi, clr)}" title="${label}：${maFmtNum(r.amount, 2)} 億">`
             + `<span class="d">${d}</span><span class="a">${maFmtNum(r.amount, 0)}<span class="u">億</span></span></div>`
    }
  }
  // 右上角：交易日數＋合計＋日均；還沒有資料的月份留白
  const stat = mstat
    ? `<strong>${mstat.days}</strong> 個交易日 · 合計 <strong>${maFmtNum(mstat.total, 0)}</strong> 億 · 日均 <strong>${maFmtNum(mstat.total / mstat.days, 0)}</strong> 億`
    : ''
  // --rev：窄版（一排放不下 3 個月）時用 CSS order 倒過來排、近月在上，見 market_amount.css
  return `<div style="--rev:${-idx}">
    <div class="ma-cal-h">
      <b>${mo} 月</b>
      <span>${stat}</span>
    </div>
    <div class="ma-cal-grid">${['一', '二', '三', '四', '五'].map(x => `<div class="ma-cal-dow">${x}</div>`).join('')}${cells}</div>
  </div>`
}

function maRenderHeat() {
  const body = document.getElementById('ma-heat-body')
  if (!body || !_maTrendData || !_maTrendData.labels.length) return
  const clr = maThemeColors()
  const months = maHeatMonths()
  const rows = maDailyRows().filter(r => r.amount != null && months.includes(r.label.slice(0, 7)))
  const vals = rows.map(r => r.amount)
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const byDate = new Map(rows.map(r => [r.label, r]))
  const labels = _maTrendData.labels
  const firstDate = maParseLabel(labels[0]), lastDate = maParseLabel(labels[labels.length - 1])
  const mstats = maMonthStats()

  body.innerHTML = months.map((k, i) => maCalMonthHtml(k, byDate, lo, hi, clr, firstDate, lastDate, mstats[k], i)).join('')

  const range = document.getElementById('ma-heat-range')
  if (range && months.length) {
    // 全年：只標年份；近三月：標實際涵蓋的月份區間
    range.textContent = _maHeatSpan === 12
      ? `${_maHeatYear} 年`
      : `${months[0]} – ${months[months.length - 1]}`
  }
  const legend = document.getElementById('ma-heat-legend')
  if (legend) {
    const lowC  = maHeatCellStyle(lo, lo, hi, clr).match(/background:([^;]+)/)[1]
    const highC = maHeatCellStyle(hi, lo, hi, clr).match(/background:([^;]+)/)[1]
    legend.innerHTML = `<span>低</span><span class="ma-heat-ramp" style="background:linear-gradient(90deg,${lowC},${highC})"></span><span>高</span>
      <span class="ma-heat-legend-range">（<b>${maFmtNum(lo, 0)}</b> – <b>${maFmtNum(hi, 0)}</b> 億）</span>`
  }
}

// 匯出＝成交熱度目前顯示區間內的所有每日資料（所見即所得），舊到新，金額用原始「元」
function maExportHeatXlsx() {
  const months = maHeatMonths()
  const rows = maDailyRows().filter(r => r.amountYuan != null && months.includes(r.label.slice(0, 7)))
  if (!rows.length) return
  const dataRows = rows.map(r => [r.label, r.amountYuan])
  exportTableXlsx(xlsxFilename(['上市上櫃成交金額', '成交熱度'], rows[0].label, rows[rows.length - 1].label),
    '成交熱度', ['日期', '成交金額 (元)'], dataRows)
}

function maInitHeatControls() {
  const yearSel = document.getElementById('ma-heat-year')
  if (yearSel && !yearSel.dataset.bound) {
    yearSel.dataset.bound = '1'
    yearSel.addEventListener('change', e => { _maHeatYear = e.target.value; maRenderHeat() })
  }
  const spanSel = document.getElementById('ma-heat-span')
  if (spanSel && !spanSel.dataset.bound) {
    spanSel.dataset.bound = '1'
    spanSel.addEventListener('change', e => { _maHeatSpan = parseInt(e.target.value, 10); maRenderHeat() })
  }
  const btn = document.getElementById('ma-heat-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', maExportHeatXlsx)
  }
}

// ── Start fetch (status badge entry point) ────────────────────────────────────

async function maStartFetch() {
  if (_maFetching || _maMissing.length === 0) return
  _maFetching = true
  renderStatusBadge('ma-update-status', 'fetching', { text: '補抓中，請稍候…' })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'market_amount' }),
    }).then(r => r.json())
    _maFetching = false
    if (d.ok) {
      await maCheckUpdate()
      const ok = await maLoadTrend()
      maShowState(ok ? 'ma-content' : 'ma-state-empty')
    } else {
      renderStatusBadge('ma-update-status', 'error', { onRetry: maStartFetch })
    }
  } catch {
    _maFetching = false
    renderStatusBadge('ma-update-status', 'error', { onRetry: maStartFetch })
  }
}

// ── selectScraper hook ────────────────────────────────────────────────────────

let _maInited = false
// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _maPreloading = null
function maPreload() {
  maInitToggles()
  maInitHeatControls()
  if (!_maPreloading) {
    _maInited = true
    _maPreloading = (() => {
      maShowState('ma-state-loading')
      return fetch('/api/market-amount/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          const ok = await maLoadTrend()
          maShowState(ok ? 'ma-content' : 'ma-state-empty')
        } else {
          maShowState('ma-state-empty')
        }
      }).catch(() => maShowState('ma-state-empty'))
    })()
  }
  return _maPreloading
}

const _maOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _maOrigSelect(id)
  if (id !== 'market_amount') return
  maPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('market_amount', maCheckUpdate)
  else maCheckUpdate()
}

window.Boot?.register('market_amount', {
  badge: 'ma-update-status',
  preload: maPreload,
  check: maCheckUpdate,
  fetch: maStartFetch,
})

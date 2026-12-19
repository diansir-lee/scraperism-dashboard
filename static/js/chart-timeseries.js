// ══════════════════════════════════════════════════════════════════════════════
// 全站時序圖模板（2026/10 定案，以 market_amount 的成交趨勢圖為準）
//
// 各模組只準備資料，畫法全部在這裡：
//   _xxChart = tsDrawChart(_xxChart, {
//     canvas, kind: 'line'|'bar'|'stack'|'stackbar', axis: 'month'|'day',
//     labels, series: [{ label, color, data, colors? }], unit: '億'|'%'|'萬'|'戶'|'',
//                         colors：柱狀圖每根柱子各自的顏色（可省略）
//     stacked,             // 可省略：kind:'bar' 時改成堆疊柱狀圖
//     legendEl,            // 可省略：有券商／ETF 選取標籤的圖，標籤就是圖例
//     fmtTick, fmtTip,     // 可省略：預設「整數千分位＋空格＋單位」／「兩位小數＋單位」；fmtTip(v, dataPoint)
//     tipExtra,            // 可省略：i => [{ label, text, color }]，tooltip 多加的列
//     connect,             // 可省略，只用在 stackbar：同一類別的上緣用淡虛線連到下一根（年度那種根數少的）
//     xSub,                // 可省略，只用在年資料：i => X 軸第二行小字（例如最新一年「至 11 月」）
//     surface,             // 可省略，只用在 stackbar：段與段之間縫隙的顏色＝卡片底色
//   })
// 規則（panel-ui-system.md「時序圖模板」）：
//   - 線 2px、tension .3；月資料每期 3px 圓點，日資料點太密不畫；hover 5px 圓點＋垂直虛線
//   - 只有一條線時填 20% 同色，兩條以上不填；stack＝百分比堆疊面積；stackbar＝百分比堆疊柱
//     （每期一根、段與段之間留卡片底色的縫、整根上下圓角，tooltip 由上而下列）
//   - Y 軸整數＋單位、上下留 8%，資料全是正數時下界不低於 0；月資料刻度跟繪圖區多留 14px
//   - X 軸：日資料用 buildMonthAxis（月份置中、月交界畫線）；月資料用 buildMonthlyAxis
//     （每個月都寫，放不下「10 月」就只寫數字，年份在第二行，1 月畫線）
//   - HTML tooltip、圖例在圖下方靠左，不寫單位
// 樣式在 static/css/chart-timeseries.css（.ts-*）。
// ══════════════════════════════════════════════════════════════════════════════

const TS_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function tsThemeColors() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return {
    grid     : dark ? '#212A3A' : '#E9EEF4',
    gridMajor: dark ? '#334155' : '#CBD5E1',   // 月／年交界線，比一般格線深一階
    crosshair: dark ? 'rgba(124,132,148,.55)' : 'rgba(124,136,160,.5)',
    fillAlpha: dark ? .20 : .18,
    ...axisTickColors(),
  }
}

// 單一序列的主藍（跟 market_amount 的 series 同值）
function tsSeriesColor() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? '#38BDF8' : '#0369A1'
}

function tsAlpha(color, a) {
  const h = color.trim().replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(h)) return color
  const n = parseInt(h, 16)
  return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`
}

function tsFmtNum(n, d = 0) {
  if (n == null || !isFinite(n)) return '-'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })
}
// 日資料走勢圖（market_amount／margin_balance／unrestricted_margin）的圓點半徑：
// 點數不多時（近三月約 60 點、每點相隔約 15px）每天畫 3px 圓點，跟月資料一致；
// 點太密時（近一年約 240 點、每點只隔 4px）不畫，畫了會黏成一條粗線，只留 hover。
// 只有一點（剛跨年的「今年以來」）一定要畫，不然整張圖空白。
const TS_DAILY_DOT_MAX = 90
function tsDailyPointRadius(n) {
  return n === 1 ? 4 : (n <= TS_DAILY_DOT_MAX ? 3 : 0)
}

// 日資料柱狀圖的 N 日均線（market_amount 均量、margin_balance／unrestricted_margin 均餘額）：
// 第 i 天＝含當天往前 n 個有值的交易日平均，不滿 n 天回 null。用整段歷史算好再切區間，
// 區間第一天就有值。
const TS_MA_DAYS = 20
function tsMovingAvg(data, n = TS_MA_DAYS) {
  const out = [], win = []
  let sum = 0
  data.forEach(v => {
    if (v != null) { win.push(v); sum += v; if (win.length > n) sum -= win.shift() }
    out.push(v != null && win.length === n ? sum / n : null)
  })
  return out
}

// 比較圖（可勾選多個對象）的配色。顏色定義在 chart-timeseries.css 的 --ts-cmp-1..10
// （淺／深各一組），這裡只管「色號」：每個對象記住自己的色號，畫圖當下才依主題換成顏色。
const TS_COMPARE_MAX = 10
function tsCompareColor(slot) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--ts-cmp-${slot + 1}`).trim()
}
// 最前面沒人用的色號；滿了回 -1
function tsCompareFreeSlot(usedSlots) {
  const used = new Set(usedSlots)
  for (let i = 0; i < TS_COMPARE_MAX; i++) if (!used.has(i)) return i
  return -1
}
// 標籤外框／底色跟著對象顏色（CSS 變數，切主題自動換），文字維持一般文字色
function tsCompareChipStyle(slot) {
  const v = `var(--ts-cmp-${slot + 1})`
  return `border-color:color-mix(in srgb,${v} 32%,transparent);background:color-mix(in srgb,${v} 9%,transparent)`
}
const tsCompareSwatch = slot => `<i class="ts-cmp-sw" style="background:var(--ts-cmp-${slot + 1})" aria-hidden="true"></i>`

const tsFmtTick = unit => v => unit === '%' ? `${tsFmtNum(v, 0)}%` : unit ? `${tsFmtNum(v, 0)} ${unit}` : tsFmtNum(v, 0)
const tsFmtTip  = unit => v => v == null ? '-' : unit === '%' ? `${tsFmtNum(v, 2)}%` : unit ? `${tsFmtNum(v, 2)} ${unit}` : tsFmtNum(v, 2)

// ── 月資料 X 軸 ──────────────────────────────────────────────────────────────
// labels 是 'YYYY/MM'。從第一期起算每 step 期標一次（起點一定有標籤）；
// short＝只寫數字不寫「月」。年份標在第一個標籤跟每年第一個有標的月份下面。
// 超過 40 期（投資人結構那種幾年的堆疊圖）改成每年標一次「2024 年」，置中在該年；
// 這時 short＝只寫「2024」，step＝每幾年標一次（手機寬度放不下才會用到）。
// yearGap（tsFitMonthlyAxis 依寬度算）：一個年份字要占幾個標籤的寬度，第一個標籤的年份
// 跟這幾個標籤內的下一個年份會疊在一起時就不標第一個
function buildMonthlyAxis(labels, step = 1, short = false, yearGap = 1) {
  const n = labels.length
  const mo = i => +labels[i].slice(5, 7)
  const boundary = new Set(labels.map((_, i) => i).filter(i => i > 0 && mo(i) === 1))
  const names = new Map()
  if (n > 40) {
    let s = 0, k = 0
    for (let i = 1; i <= n; i++) {
      if (i === n || labels[i].slice(0, 4) !== labels[s].slice(0, 4)) {
        if (i - s >= 4) {
          if (k % step === 0) names.set(Math.floor((s + i - 1) / 2), { m: short ? labels[s].slice(0, 4) : `${labels[s].slice(0, 4)} 年`, y: '' })
          k++
        }
        s = i
      }
    }
  } else {
    // 年份標在每一年第一個有標的月份下面。例外：第一個標籤後面 yearGap 個標籤內就換年了
    //（區間從 11、12 月開始），第一個的年份會跟下一年疊在一起，就不標
    //（手機看 12M、寬螢幕看 24M、744 寬看 36M 都會碰到，2026-12-18）
    const shown = labels.map((_, i) => i).filter(i => i % step === 0)
    const yrOf = i => labels[i].slice(0, 4)
    let lastYear = null
    shown.forEach((i, k) => {
      const yr = yrOf(i)
      const skipFirst = k === 0 && shown.slice(1, 1 + yearGap).some(j => yrOf(j) !== yr)
      names.set(i, { m: short ? `${mo(i)}` : `${mo(i)} 月`, y: yr !== lastYear && !skipFirst ? `${yr} 年` : '' })
      lastYear = yr
    })
  }
  return {
    step, short, yearGap, yearly: n > 40,
    label: i => { const x = names.get(i); return !x ? '' : x.y ? [x.m, ''] : x.m },
    year: i => names.get(i)?.y ?? '',
    isBoundary: i => boundary.has(i),
  }
}

// 年資料（labels 是 'YYYY'，例如投資人結構切到「年度」）：每期都標「2024 年」，不畫分隔線
// sub（可省略）：i => 第二行小字，例如最新一年還沒結束時寫「至 11 月」；第二行由 monthAxisYearPlugin 補畫
// short／step（tsFitYearlyAxis 依寬度決定）：放不下「2024 年」就只寫「2024」，再放不下隔年標（最後一年一定標）
function buildYearlyAxis(labels, sub, step = 1, short = false) {
  const n = labels.length
  const shown = i => (n - 1 - i) % step === 0
  const main = i => !labels[i] || !shown(i) ? '' : short ? String(labels[i]).slice(0, 4) : `${String(labels[i]).slice(0, 4)} 年`
  const sb = i => (shown(i) && sub && sub(i)) || ''
  return { step, short, yearly: true, label: i => sb(i) ? [main(i), ''] : main(i), year: sb, isBoundary: () => false }
}

// 每個月都要寫出來：放得下「12 月」＋8px 就寫「10 月」，放不下就只寫數字（＋4px），
// 連數字都放不下（36 期、繪圖區 < 約 670px）才退回隔月。依繪圖區實際寬度算，不斜放。
function tsFitMonthlyAxis(chart) {
  const m = chart.$tsMonthly
  if (!m || !chart.chartArea) return
  const slots = m.kind === 'bar' || m.kind === 'stackbar' ? m.labels.length : Math.max(1, m.labels.length - 1)
  const per = chart.chartArea.width / slots
  let step = 1, short = false
  if (m.labels.length > 40) {
    // 每年標一次：一年寬度放得下「2024 年」＋8px 就照寫，放不下改「2024」（＋6px），再放不下才隔年
    const perYear = per * 12
    const wFull = measureAxisText('2024 年', AXIS_X_FONT, TS_FF)
    const wNum = measureAxisText('2024', AXIS_X_FONT, TS_FF)
    if (perYear < wFull + 8) { short = true; step = [1, 2, 3, 5].find(k => perYear * k >= wNum + 6) || 5 }
  } else {
    const wFull = measureAxisText('12 月', AXIS_X_FONT, TS_FF)
    const wNum = measureAxisText('12', AXIS_X_FONT, TS_FF)
    if (per < wFull + 8) { short = true; step = [1, 2, 3, 4, 6, 12].find(k => per * k >= wNum + 4) || 12 }
  }
  // 年份字（第二行）要幾個標籤寬才放得下
  const wYear = measureAxisText('2024 年', MONTH_AXIS_YEAR_FONT, TS_FF)
  const yearGap = Math.max(1, Math.ceil((wYear + 6) / (per * step)))
  const ax = chart.$tsAxis
  if (ax && ax.step === step && ax.short === short && ax.yearGap === yearGap) return
  chart.$tsAxis = buildMonthlyAxis(m.labels, step, short, yearGap)
  chart.update('none')
}

// 年資料（labels 是 'YYYY'）：手機上 7 年（投資人類別成交比重）「2020 年」會互相疊在一起
function tsFitYearlyAxis(chart) {
  const m = chart.$tsYearly
  if (!m || !chart.chartArea || !m.labels.length) return
  const per = chart.chartArea.width / m.labels.length
  let step = 1, short = false
  const wFull = measureAxisText('2024 年', AXIS_X_FONT, TS_FF)
  const wNum = measureAxisText('2024', AXIS_X_FONT, TS_FF)
  if (per < wFull + 8) { short = true; step = [1, 2, 3, 5].find(k => per * k >= wNum + 6) || 5 }
  const ax = chart.$tsAxis
  if (ax && ax.step === step && ax.short === short) return
  chart.$tsAxis = buildYearlyAxis(m.labels, m.sub, step, short)
  chart.update('none')
}

// 日資料（axis:'day'）：月份標在該月中間。每個月的寬度放得下「12 月」＋8px 就照寫，
// 放不下只寫數字（年份只標 1 月），連數字＋4px 都放不下才隔月——手機看近一年時
// 一個月只有 27px，「12 月」會互相疊在一起（2026-12-01 institutional_trading）
function tsFitDailyAxis(chart) {
  const m = chart.$tsDaily
  if (!m || !chart.chartArea || !m.labels.length) return
  const months = new Set(m.labels.map(l => l.slice(0, 7))).size
  const per = chart.chartArea.width / Math.max(1, months)
  let step = 1, short = false
  const wFull = measureAxisText('12 月', AXIS_X_FONT, TS_FF)
  const wNum = measureAxisText('12', AXIS_X_FONT, TS_FF)
  if (per < wFull + 8) { short = true; step = [1, 2, 3, 4, 6, 12].find(k => per * k >= wNum + 4) || 12 }
  const ax = chart.$tsAxis
  if (ax && ax.step === step && ax.short === short) return
  // m.keepNewYear（可省略）：跨年後第一個月不滿 4 天也照標，見 buildMonthAxis
  chart.$tsAxis = buildMonthAxis(m.labels, step, short, !!m.keepNewYear)
  chart.update('none')
}

// ── 外掛：hover 垂直虛線 ────────────────────────────────────────────────────
const tsCrosshairPlugin = {
  id: 'tsCrosshair',
  afterDatasetsDraw(chart) {
    if (chart.config.type === 'bar') return
    const active = chart.getActiveElements ? chart.getActiveElements() : []
    if (!active.length) return
    const x = active[0].element.x
    const { top, bottom } = chart.chartArea
    const ctx = chart.ctx
    ctx.save()
    ctx.beginPath(); ctx.setLineDash([4, 4]); ctx.lineWidth = 1
    ctx.strokeStyle = tsThemeColors().crosshair
    ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke()
    ctx.restore()
  },
}

// ── 外掛：堆疊柱的類別連線（cfg.connect）──────────────────────────────────
// 每一類的上緣從這一根的右邊連到下一根的左邊，看得出逐期變厚變薄。
const tsStackConnectPlugin = {
  id: 'tsStackConnect',
  beforeDatasetsDraw(chart) {
    if (!chart.$tsConnect) return
    const ds = chart.data.datasets, ctx = chart.ctx
    ctx.save()
    ctx.setLineDash([2, 3]); ctx.lineWidth = 1
    ctx.strokeStyle = tsThemeColors().crosshair
    for (let k = 0; k < ds.length - 1; k++) {
      const bars = chart.getDatasetMeta(k).data
      for (let i = 0; i < bars.length - 1; i++) {
        const a = bars[i], b = bars[i + 1]
        if (!a || !b) continue
        ctx.beginPath(); ctx.moveTo(a.x + a.width / 2, a.y); ctx.lineTo(b.x - b.width / 2, b.y); ctx.stroke()
      }
    }
    ctx.restore()
  },
}

// ── HTML tooltip ────────────────────────────────────────────────────────────
// 「標籤：數值 單位」包在同一個 span，冒號跟數值不會被 flex gap 撐開；
// 只有一條序列時不放色線圖示。
function tsTooltipEl(canvas) {
  const wrap = canvas.parentElement
  let el = wrap.querySelector(':scope > .ts-tt')
  if (!el) {
    if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative'
    el = document.createElement('div')
    el.className = 'ts-tt'
    wrap.appendChild(el)
  }
  return el
}

function tsExternalTooltip(canvas, kind, fmtTip, tipExtra) {
  const el = tsTooltipEl(canvas)
  return ({ chart, tooltip }) => {
    if (tooltip.opacity === 0 || !tooltip.dataPoints) { el.classList.remove('show'); return }
    const multi = chart.data.datasets.length > 1
    const mark = kind === 'line' ? 'ts-tt-line' : 'ts-tt-sq'
    el.innerHTML = ''
    const title = document.createElement('div')
    title.className = 'ts-tt-title'
    title.textContent = (tooltip.title && tooltip.title[0]) || ''
    el.appendChild(title)
    tooltip.dataPoints.forEach(dp => {
      const row = document.createElement('div')
      row.className = 'ts-tt-row'
      if (multi) {
        const sw = document.createElement('span')
        sw.className = mark
        // stackbar 的 borderColor 是縫隙的卡片底色，色塊要用填色
        sw.style.background = kind === 'stackbar' ? dp.dataset.backgroundColor : dp.dataset.borderColor
        row.appendChild(sw)
      }
      const label = document.createElement('span')
      label.textContent = `${dp.dataset.label}：`
      const val = document.createElement('span')
      val.className = 'ts-tt-val'
      val.textContent = fmtTip(dp.parsed.y, dp)
      label.appendChild(val)
      row.appendChild(label)
      el.appendChild(row)
    })
    // 不是序列、但同一期要一起看的數字（例如開戶趨勢的「淨變動」）
    if (tipExtra) tipExtra(tooltip.dataPoints[0].dataIndex).forEach(x => {
      const row = document.createElement('div')
      row.className = 'ts-tt-row'
      if (x.color) {   // 沒給顏色（例如同一根柱子的買進／賣出）就不畫色塊
        const sw = document.createElement('span')
        sw.className = mark
        sw.style.background = x.color
        row.appendChild(sw)
      }
      const label = document.createElement('span')
      label.textContent = `${x.label}：`
      const val = document.createElement('span')
      val.className = 'ts-tt-val'
      val.textContent = x.text
      label.appendChild(val)
      row.appendChild(label)
      el.appendChild(row)
    })
    el.classList.add('show')
    const area = chart.chartArea, w = el.offsetWidth, h = el.offsetHeight
    let left = tooltip.caretX + 14
    if (left + w > chart.width - 4) left = tooltip.caretX - w - 14
    const top = Math.max(area.top, Math.min(tooltip.caretY - h / 2, area.bottom - h))
    el.style.left = left + 'px'
    el.style.top = top + 'px'
  }
}

// ── 圖例 ─────────────────────────────────────────────────────────────────────
function tsRenderLegend(el, kind, series) {
  if (!el) return
  el.classList.add('ts-legend')
  el.innerHTML = series.map(s => kind === 'line'
    ? `<span class="ts-lg"><span class="ts-lg-line" style="background:${s.color}"></span><span class="ts-lg-dot" style="background:${s.color}"></span>${s.label}</span>`
    : `<span class="ts-lg"><span class="ts-lg-sq" style="background:${s.color}"></span>${s.label}</span>`).join('')
}

// ── 主函式 ───────────────────────────────────────────────────────────────────
function tsDrawChart(chart, cfg) {
  const { canvas, kind = 'line', axis = 'month', labels, series, unit = '' } = cfg
  if (!canvas) return chart
  const clr = tsThemeColors()
  const fmtTick = cfg.fmtTick || tsFmtTick(unit)
  const fmtTip = cfg.fmtTip || tsFmtTip(unit)
  const monthly = axis === 'month'
  const single = series.length === 1
  const one = labels.length === 1

  const yearly = monthly && labels.length > 0 && /^\d{4}$/.test(String(labels[0]))
  const surface = cfg.surface || (document.documentElement.getAttribute('data-theme') === 'dark' ? '#111827' : '#FFFFFF')
  const datasets = series.map((s, i) => {
    if (kind === 'stackbar') {
      // 根數多（36M）時柱子排密一點、縫細一點；borderRadius 在堆疊時只套在整根的頭尾
      const dense = labels.length > 24
      return { type: 'bar', label: s.label, data: s.data, backgroundColor: s.color, hoverBackgroundColor: s.color,
               borderColor: surface, hoverBorderColor: surface, borderWidth: dense ? 1 : 1.5, borderSkipped: false,
               borderRadius: dense ? 2 : 4, maxBarThickness: 44,
               categoryPercentage: yearly ? .45 : dense ? .8 : .66, barPercentage: 1 }
    }
    if (kind === 'bar') {
      // s.colors（可省略）：每根柱子各自的顏色，例如買超紅／賣超綠（institutional_trading）
      // 日資料一年兩百多根，月資料的 .62 間距會細到看不見，日資料改密排
      const c = s.colors || s.color
      return { type: 'bar', label: s.label, data: s.data, backgroundColor: c, borderColor: c,
               borderRadius: monthly ? 3 : 1, maxBarThickness: 22,
               categoryPercentage: monthly ? .62 : .9, barPercentage: .85 }
    }
    const stack = kind === 'stack'
    return {
      type: 'line', label: s.label, data: s.data,
      borderColor: s.color, pointBackgroundColor: s.color, pointBorderColor: s.color,
      backgroundColor: stack ? tsAlpha(s.color, .82) : single ? tsAlpha(s.color, clr.fillAlpha) : s.color,
      fill: stack ? (i === 0 ? 'origin' : '-1') : single,
      borderWidth: stack ? 1 : 2, borderCapStyle: 'round', borderJoinStyle: 'round',
      // 只有一點（如剛跨年的「今年以來」）時一定要畫出來，不然整張圖空白
      pointRadius: one ? 4 : (monthly && !stack ? 3 : 0),
      pointHoverRadius: stack ? 0 : 5, pointHoverBorderWidth: 2,
      tension: .3, spanGaps: true,
      clip: false,  // hover 圓點落在最左／最右一點時不被繪圖區裁掉一半
    }
  })

  // cfg.stacked（可省略，只用在 kind:'bar'）：堆疊柱狀圖，正值往上、負值往下各自疊
  //（institutional_trading 的外資＋投信＋自營商）
  const barStacked = (kind === 'bar' && !!cfg.stacked) || kind === 'stackbar'
  const y = {
    position: 'left', stacked: kind === 'stack' || barStacked,
    ticks: {
      color: clr.tickY, font: { family: TS_FF, ...AXIS_Y_FONT }, callback: fmtTick, precision: 0,
      // 月資料：刻度文字跟繪圖區之間多留 14px，第一個點不貼 Y 軸；固定 px，切換區間不會跳
      padding: monthly && kind === 'line' ? 14 : 3,
    },
    grid: { color: clr.grid }, border: { display: false },
    afterFit: yAxisFlushLeft,  // 最寬的刻度貼齊左緣、跟卡片標題對齊（chart-axis.js）
  }
  if (kind === 'stack' || kind === 'stackbar') { y.min = 0; y.max = 100; y.ticks.stepSize = 20 }
  else {
    y.grace = '8%'
    if (kind === 'bar') y.beginAtZero = true
    // grace 不可以把全是正數的資料推到 0 以下（不然會出現「-10 億」）
    const vals = series.flatMap(s => s.data).filter(v => v != null && isFinite(v))
    if (vals.length) {
      const lo = Math.min(...vals), hi = Math.max(...vals)
      if (lo >= 0 && lo - (hi - lo) * .08 < 0) y.min = 0
    }
  }

  const opts = {
    responsive: true, maintainAspectRatio: false,
    animation: { duration: 500, easing: 'easeOutQuart' },
    transitions: { resize: { animation: { duration: 0 } } },
    interaction: { mode: 'index', intersect: false },
    layout: { padding: { top: 8, right: 8 } },
    onResize: ch => requestAnimationFrame(() => { tsFitMonthlyAxis(ch); tsFitDailyAxis(ch); tsFitYearlyAxis(ch) }),
    plugins: {
      legend: { display: false },
      tooltip: { enabled: false, external: tsExternalTooltip(canvas, kind, fmtTip, cfg.tipExtra),
                 // 堆疊柱由上而下列，跟柱子的順序一致
                 ...(kind === 'stackbar' ? { itemSort: (a, b) => b.datasetIndex - a.datasetIndex } : {}) },
      filler: { propagate: false },
    },
    scales: {
      x: {
        ticks: {
          color: clr.tickX, font: { family: TS_FF, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false,
          callback(v) { const ax = this.chart.$tsAxis; return ax ? ax.label(v) : '' },
        },
        grid: { color: g => g.chart.$tsAxis?.isBoundary(g.index) ? clr.gridMajor : 'transparent', drawTicks: false },
        border: { display: false },
        offset: kind === 'bar' || kind === 'stackbar' || one,
        stacked: barStacked,
      },
      y,
    },
  }

  const ax = yearly ? buildYearlyAxis(labels, cfg.xSub) : monthly ? buildMonthlyAxis(labels) : buildMonthAxis(labels)
  const type = kind === 'bar' || kind === 'stackbar' ? 'bar' : 'line'
  if (chart && chart.config.type !== type) { chart.destroy(); chart = null }
  if (chart) {
    chart.$tsAxis = ax
    chart.$tsConnect = kind === 'stackbar' && !!cfg.connect
    chart.$tsMonthly = monthly && !yearly ? { labels, kind } : null
    chart.$tsYearly = yearly ? { labels, sub: cfg.xSub } : null
    chart.$tsDaily = monthly ? null : { labels }
    chart.data.labels = labels
    chart.data.datasets = datasets
    chart.options = opts
    chart.update()
  } else {
    chart = new Chart(canvas, { type, data: { labels, datasets }, options: opts, plugins: [tsCrosshairPlugin, monthAxisYearPlugin, tsStackConnectPlugin] })
    chart.$tsAxis = ax
    chart.$tsConnect = kind === 'stackbar' && !!cfg.connect
    chart.$tsMonthly = monthly && !yearly ? { labels, kind } : null
    chart.$tsYearly = yearly ? { labels, sub: cfg.xSub } : null
    chart.$tsDaily = monthly ? null : { labels }
    chart.update('none')
    // 在隱藏視圖裡建立時寬度是 0，等顯示出來再量一次
    requestAnimationFrame(() => chart.resize())
  }
  tsFitMonthlyAxis(chart)
  tsFitDailyAxis(chart)
  tsFitYearlyAxis(chart)
  if (cfg.legendEl) tsRenderLegend(cfg.legendEl, kind === 'line' ? 'line' : 'sq', series)
  return chart
}

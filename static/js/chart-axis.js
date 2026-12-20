// 日資料走勢圖共用的 X 軸與區間切換。
//
// X 軸：月份名稱放在該月中間、垂直格線只畫在月交界，
// 不要逐日斜放日期（panel-ui-system.md「日資料的 X 軸」）。原本寫在
// market_amount.js 裡，不限用途款項借貸餘額、融資餘額也要同一套，抽成共用。
//
// labels 是 'YYYY/MM/DD' 字串陣列。回傳：
//   label(i)      → 第 i 格要顯示的刻度文字（月中那格才有字，其餘 ''）
//   isBoundary(i) → 第 i 格是不是新月份的第一天（畫月交界線）
// 不足 4 個交易日的月份不標名稱（通常是區間頭尾被截斷的月份，字會擠在一起），
// 但整段都不足 4 天時例外，見函式內；
// 第一個標出的月份跟每年 1 月多帶一行年份。數字跟「月」「年」之間空一格（「7 月」「2026 年」）。
// 年份那行的顏色比月份淡一階，Chart.js 的多行刻度只能整組一個顏色，所以
// label() 第二行先回傳空字串占住高度，年份由 monthAxisYearPlugin 補畫。
//
// 用法（Chart.js）：
//   const axis = buildMonthAxis(labels)
//   x: { ticks: { color: clr.tickX, font: { family, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false, callback: v => axis.label(v) },
//        grid:  { color: ctx => axis.isBoundary(ctx.index) ? gridMajor : 'transparent', drawTicks: false } }
//   y: { ticks: { color: clr.tickY, font: { family, ...MONTH_AXIS_Y_FONT } } }
//   new Chart(canvas, { ..., plugins: [monthAxisYearPlugin] })
// clr 的 tickX／tickYear／tickY 來自 axisTickColors()；
// gridMajor 比一般格線深一階（淺 #CDD2DA／深 #3a4258）。
function buildMonthAxis(labels, step = 1, short = false, keepNewYear = false) {
  // step／short（可省略，tsFitDailyAxis 依實際寬度決定）：窄的時候（手機看近一年）
  // short＝只寫數字「12」、年份只標在 1 月（第一個標籤的年份會跟 1 月的疊在一起）；
  // 數字也放不下時 step＞1 隔幾個月才標一次。不傳就跟原本一樣。
  // keepNewYear（可省略）：跨年後的第一個月不滿 4 天也照標——market_amount 的「今年以來」
  // 剛跨年時，左邊是灰色的去年對照、今年只有一兩根柱子，不標就看不出哪幾根是今年。
  const starts = []
  labels.forEach((l, i) => { if (i === 0 || l.slice(0, 7) !== labels[i - 1].slice(0, 7)) starts.push(i) })
  const months = []
  starts.forEach((s, k) => {
    const e = (starts[k + 1] ?? labels.length) - 1
    const newYear = keepNewYear && k > 0 && labels[s].slice(0, 4) !== labels[starts[k - 1]].slice(0, 4)
    if (e - s >= 3 || newYear) months.push({ s, e })
  })
  // 每個月都不足 4 個交易日（例如「今年以來」剛跨年，只有 1 月頭幾天）時，
  // 上面一個都不會標，X 軸會整條空白——這時改成每個月都標，天數再少也標。
  if (!months.length) starts.forEach((s, k) => months.push({ s, e: (starts[k + 1] ?? labels.length) - 1 }))
  const shown = months.filter((_, k) => k % step === 0)
  const hasJan = shown.some(m => +labels[m.s].slice(5, 7) === 1)
  const names = new Map()
  shown.forEach((m, k) => {
    const mo = +labels[m.s].slice(5, 7), y = labels[m.s].slice(0, 4)
    const showYear = short ? (mo === 1 || (k === 0 && !hasJan)) : (k === 0 || mo === 1)
    names.set(Math.floor((m.s + m.e) / 2), { month: short ? `${mo}` : `${mo} 月`, year: showYear ? (short ? y : `${y} 年`) : '' })
  })
  const boundary = new Set(starts.filter(i => i > 0))
  return {
    step, short,
    label: i => { const n = names.get(i); return !n ? '' : n.year ? [n.month, ''] : n.month },
    year: i => names.get(i)?.year ?? '',
    isBoundary: i => boundary.has(i),
  }
}

// 軸文字規格（2026/10 定案，panel-ui-system.md「軸文字規格」），全站所有圖表共用：
// X 軸標籤（月份、期別）是讀圖的錨點，最亮、12px 半粗；年份退一階當註記；
// Y 軸介於兩者之間。手刻 SVG 的圖表用各面板 CSS 的 --<p>-axis-x／--<p>-axis-y，值相同。
const AXIS_X_FONT = { size: 12, weight: 600 }
const AXIS_Y_FONT = { size: 11 }
const MONTH_AXIS_X_FONT = { ...AXIS_X_FONT, lineHeight: 1.7 }  // lineHeight 拉開月份／年份兩行
const MONTH_AXIS_Y_FONT = AXIS_Y_FONT
const MONTH_AXIS_YEAR_FONT = { size: 11, weight: 400 }

// Y 軸最寬的刻度文字貼齊畫布左緣，跟卡片標題同一條垂直線（使用者 2026-12-19）。
// Chart.js 算 Y 軸寬度時把 ticks.padding 算了兩次（文字左右各一份），實際只用在文字跟
// 繪圖區之間，左邊那份變成空白：月資料折線 padding 14 就空 14px。全站 Chart.js 的 y 軸
// 一律加 `afterFit: yAxisFlushLeft`，padding 照舊只決定文字到繪圖區的距離。
function yAxisFlushLeft(scale) {
  if (!scale.options.ticks.mirror) scale.width = Math.max(0, scale.width - (scale.options.ticks.padding || 0))
}

function axisTickColors() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark'
  return {
    // 2026/10 加深版（使用者 2026-12-18 決定維持：新設計準則的淡灰 #94A3B8 在手機小圖上太吃力）
    tickX   : dark ? '#e6e9ef' : '#111521',
    tickYear: dark ? '#a7b0c0' : '#4A5263',
    tickY   : dark ? '#b9c0cc' : '#4A5263',
  }
}

// 補畫年份：位置照 Chart.js 自己畫多行刻度的算法（renderText 每行往下
// 加一個 font.lineHeight），所以跟月份的行距、置中完全一致。
const monthAxisYearPlugin = {
  id: 'monthAxisYear',
  afterDraw(chart) {
    const x = chart.scales.x
    if (!x || !x.options.ticks.display) return
    // 月資料（chart-timeseries.js 的 tsDrawChart）把自己的軸掛在 chart.$tsAxis；日資料沿用 buildMonthAxis
    const axis = chart.$tsAxis || buildMonthAxis(chart.data.labels || [])
    const items = x.getLabelItems()
    const { ctx } = chart
    ctx.save()
    ctx.fillStyle = axisTickColors().tickYear
    x.ticks.forEach((t, k) => {
      const item = items[k], year = axis.year(t.value)
      if (!item || !year) return
      const o = item.options
      ctx.save()
      ctx.translate(o.translation[0], o.translation[1])
      ctx.font = `${MONTH_AXIS_YEAR_FONT.weight} ${MONTH_AXIS_YEAR_FONT.size}px ${item.font.family}`
      ctx.textAlign = o.textAlign; ctx.textBaseline = o.textBaseline
      ctx.fillText(year, 0, item.textOffset + Number(item.font.lineHeight))
      ctx.restore()
    })
    ctx.restore()
  },
}

// 日資料走勢圖的區間切換（近三月／近一年／今年以來）：回傳 labels 裡第一個
// 落在區間內的索引。三個選項都是日曆區間，不是交易日筆數；基準日用資料裡
// 最新的一天，不是今天——假日或資料還沒補到今天時，範圍才不會跟著亂跑。
// 「今年以來」從最新一天所在年份的 1/1 起算，所以剛跨年時只會有新年度的
// 頭幾天（這支函式不會往前補去年；market_amount 的柱狀圖另外用灰色補去年當對照，
// 見 market_amount.js 的 maCurrentSeries）。range 不是這三個時回傳 0（全部）。
function dateRangeStart(labels, range) {
  if (!labels.length) return 0
  const parse = l => { const [y, m, d] = l.split('/').map(Number); return new Date(y, m - 1, d) }
  const ref = parse(labels[labels.length - 1])
  const cutoff = range === '3m'  ? new Date(ref.getFullYear(), ref.getMonth() - 3, ref.getDate())
               : range === '1y'  ? new Date(ref.getFullYear() - 1, ref.getMonth(), ref.getDate())
               : range === 'ytd' ? new Date(ref.getFullYear(), 0, 1)
               : null
  if (!cutoff) return 0
  const i = labels.findIndex(l => parse(l) >= cutoff)
  return i >= 0 ? i : 0
}

// ── 手刻 SVG 圖表 ─────────────────────────────────────────────────────────────
// SVG 如果用固定的 viewBox 再讓 width:100% 縮放，字也會跟著縮放：同一張圖
// 在 1280px 視窗只剩 6.6px、1920px 又變 15px，軸文字規格的 12／11px 就沒意義。
// 所以手刻 SVG 一律讓 viewBox 等於實際像素寬（svgPixelSize），CSS 的 px 字級
// 才是畫面上的 px；高度維持原本的寬高比，版面高度跟以前一樣。寬度一變就要
// 重畫（observeSvgWidth），左側留白、X 軸標籤密度依實際文字寬度
// （measureAxisText）算，不要寫死。範本：investor_account_openings、sfb_sbl。

// W0／H0 是設計時的寬高比；容器還沒顯示（寬度 0）時退回 W0×H0，
// 等顯示出來 observeSvgWidth 會再重畫一次。
function svgPixelSize(wrap, W0, H0) {
  const w = Math.round(wrap?.clientWidth || 0)
  if (!w) return { W: W0, H: H0 }
  return { W: w, H: Math.round(w * H0 / W0) }
}

// 容器寬度改變時呼叫 redraw（同一個 wrap 只會掛一次，可以放在 render 函式裡）。
function observeSvgWidth(wrap, redraw) {
  if (!wrap || wrap._svgWidthObserved || typeof ResizeObserver === 'undefined') return
  wrap._svgWidthObserved = true
  let last = Math.round(wrap.clientWidth), raf = 0
  const changed = () => {
    const w = Math.round(wrap.clientWidth)
    if (!w || w === last) return false
    last = w
    cancelAnimationFrame(raf)
    return true
  }
  new ResizeObserver(() => { if (changed()) raf = requestAnimationFrame(redraw) }).observe(wrap)
  _svgSyncs.push(() => { if (changed()) redraw() })
}
const _svgSyncs = []

// 版面寬度一次改變很多時（側欄開合），圖表在同一格就跟著換寬度。平常靠 ResizeObserver，
// 會晚一、兩格，那幾格圖表超出卡片或留白，看起來閃一下。
function syncChartWidths() {
  for (const c of Object.values(window.Chart?.instances || {})) if (c.canvas?.offsetParent) c.resize()
  _svgSyncs.forEach(sync => sync())
}

// 文字寬度（px）。font 傳 AXIS_X_FONT／AXIS_Y_FONT，family 傳 SVG 實際套用的
// 字型（getComputedStyle(svg).fontFamily），量出來才跟畫面一致。
const _axisMeasureCtx = document.createElement('canvas').getContext('2d')
function measureAxisText(text, font, family) {
  _axisMeasureCtx.font = `${font.weight || 400} ${font.size}px ${family}`
  return _axisMeasureCtx.measureText(String(text)).width
}

// 縮窗時圖表立刻跟上（全站 Chart.js 圖表共用）：動畫播放中收到縮放，Chart.js 只把新尺寸記下來、
// 等下一次重畫才套用；動畫剛好結束或被取消就沒有下一次，圖表停在舊寬度、超出卡片。
// 尺寸真的有變才停掉動畫再量；沒變就不停，不然切換區間後的補量（requestAnimationFrame → resize）
// 會把進場動畫切掉。
if (window.Chart) {
  const resize = Chart.prototype.resize
  Chart.prototype.resize = function (w, h) {
    const box = this.canvas?.parentNode
    if (box && this.width && (Math.abs((w ?? box.clientWidth) - this.width) > 1 || Math.abs((h ?? box.clientHeight) - this.height) > 1)) this.stop()
    return resize.call(this, w, h)
  }
}

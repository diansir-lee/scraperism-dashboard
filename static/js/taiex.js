// ── 加權指數（taiex）────────────────────────────────────────────────────
// 版面（使用者在設計稿 https://claude.ai/artifact/SMC6ywX8qWvSSevWNiuggg 選定）：
//   左：K 線＋成交量、下面一張拉桿＋起訖日；右：摘要卡（漲跌總覽）；最下面逐期資料。
// 後端只給日資料，週／月／年 K、均線、漲跌幅、振幅都在這裡由日資料現算。
// 整支包在函式裡，不佔全域名稱；對外只有最下面的 Boot.register 跟 selectScraper。
(() => {
const $ = id => document.getElementById(id)
const css = n => getComputedStyle($('panel-taiex')).getPropertyValue(n).trim()
const fmt = (n, d = 2) => n == null ? '-' : n.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })

// ── 資料 ──
let DAYS = [], LAST = null, BARS = { day: [], week: [], month: [], year: [] }
const toDate = l => { const [y, m, d] = l.split('/').map(Number); return new Date(y, m - 1, d) }
const monday = l => { const t = toDate(l); t.setDate(t.getDate() - (t.getDay() + 6) % 7); return t.getTime() }
// 一根週／月／年 K：開＝第一個交易日開盤、高低＝期間極值、收＝最後交易日收盤、成交量＝加總。
// 週固定週一到週日，有幾個交易日算幾天（使用者定案）
function group(rows, key) {
  const out = []
  rows.forEach(r => {
    const k = key(r.to), g = out[out.length - 1]
    if (g && g.k === k) { g.h = Math.max(g.h, r.h); g.l = Math.min(g.l, r.l); g.c = r.c; g.to = r.to; g.yuan += r.yuan }
    else out.push({ ...r, k })
  })
  return out
}
// 漲跌跟前一根收盤比，第一根跟 base 比（沒有就不算）；均線＝同一種 K 棒的 20 根
function finish(rows, base) {
  const ma = tsMovingAvg(rows.map(r => r.c))
  return rows.map((r, i) => ({ ...r, v: r.yuan / 1e8, prev: i ? rows[i - 1].c : base, pv: i ? rows[i - 1].yuan / 1e8 : null, ma: ma[i] }))
}
function setData(d) {
  DAYS = d.days.map(([x, o, h, l, c, yuan]) => { const t = `${x.slice(0, 4)}/${x.slice(4, 6)}/${x.slice(6)}`; return { from: t, to: t, o, h, l, c, yuan } })
  const by = (key, base) => finish(group(DAYS, key), base)
  // 資料第一週跨到前一年，前一週的收盤不在資料裡，不能拿 base_close（前一日收盤）代替
  BARS = { day: finish(DAYS, d.base_close), week: by(monday, null), month: by(l => l.slice(0, 7), d.base_close), year: by(l => l.slice(0, 4), d.base_close) }
  DAYS = BARS.day
  LAST = DAYS[DAYS.length - 1]
}
const NAME = { day: ['日 K', '20 日均線'], week: ['週 K', '20 週均線'], month: ['月 K', '20 月均線'] }
const chg = r => r.prev == null ? null : r.c - r.prev
const pct = r => r.prev == null ? null : (r.c / r.prev - 1) * 100
const cls = v => v > 0 ? 'tx-up' : v < 0 ? 'tx-down' : ''
const signed = (v, u) => v == null ? '-' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}${u}`
const arrow = (v, t) => v == null ? '-' : v === 0 ? '–' : `<span class="${cls(v)}">${v > 0 ? '▲' : '▼'} ${t}</span>`

// ── 區間：拉桿、起訖日共用同一個 i0／i1（目前這種 K 棒的索引）──
let P = 'day', TP = 'day', i0 = 0, i1 = 0, chart = null
const MIN_BARS = 5
const bars = () => BARS[P]
function defaultRange() {   // 日 K 近三個月、週 K 近一年、月 K 近五年
  const B = bars(), t = toDate(LAST.to), y = t.getFullYear(), m = t.getMonth(), d = t.getDate()
  const cut = { day: new Date(y, m - 3, d), week: new Date(y - 1, m, d), month: new Date(y - 5, m + 1, 1) }[P]
  i1 = B.length - 1
  i0 = Math.max(0, B.findIndex(r => toDate(r.to) >= cut))
}
function setRange(a, b, live) {
  const n = bars().length, min = Math.min(MIN_BARS, n) - 1
  i0 = Math.max(0, Math.min(a, n - 1 - min)); i1 = Math.min(n - 1, Math.max(b, i0 + min)); render(live)
}

// ── 走勢圖：上面 K 棒＋均線，下面成交量（同一條 X 軸）──
const maColor = () => getComputedStyle(document.documentElement).getPropertyValue('--ts-cmp-4').trim()
function axisFor(labels, width) {
  const months = new Set(labels.map(l => l.slice(0, 7))).size, per = width / months, W = t => measureAxisText(t, AXIS_X_FONT, TS_FF)
  if (per >= W('12') + 4) { return buildMonthAxis(labels, 1, per < W('12 月') + 8, false, P === 'day' ? 3 : 0) }
  // 放不下月份就只標年份，置中在那一年
  const seg = []; labels.forEach((l, i) => { const y = l.slice(0, 4), s = seg[seg.length - 1]; s && s.y === y ? s.e = i : seg.push({ y, s: i, e: i }) })
  const names = new Map(), edge = new Set(seg.slice(1).map(s => s.s)), px = width / labels.length
  seg.forEach(s => { const w = (s.e - s.s + 1) * px, t = w >= W(`${s.y} 年`) + 8 ? `${s.y} 年` : w >= W(s.y) + 4 ? s.y : ''; if (t) names.set(Math.floor((s.s + s.e) / 2), t) })
  return { label: i => names.get(i) || '', year: () => '', isBoundary: i => edge.has(i) }
}
const shape = r => r.from === r.to ? r.to : r.from.slice(0, 4) === r.to.slice(0, 4) ? `${r.from} – ${r.to.slice(5)}` : `${r.from} – ${r.to}`
function tip({ chart: ch, tooltip }) {
  const el = $('tx-html-tooltip'), p = tooltip.dataPoints?.[0]
  if (!tooltip.opacity || !p) { el.classList.remove('show'); return }
  const r = ch.$rows[p.dataIndex]
  const row = (n, v, sw = '') => `<div class="tx-tt-row">${sw}<span>${n}：<span class="tx-tt-val">${v}</span></span></div>`
  el.innerHTML = `<div class="tx-tt-title">${shape(r)}</div>` + row('開盤', fmt(r.o)) + row('最高', fmt(r.h)) + row('最低', fmt(r.l)) + row('收盤', fmt(r.c))
    + row('漲跌', `<span class="${cls(chg(r))}">${signed(chg(r), '')}（${signed(pct(r), '%')}）</span>`)
    + row(NAME[P][1], fmt(r.ma), `<span class="tx-tt-line" style="background:${maColor()}"></span>`) + row('成交量', r.v == null ? '-' : `${fmt(r.v)} 億`)
  el.classList.add('show')
  const w = el.offsetWidth, h = el.offsetHeight; let left = tooltip.caretX + 14
  if (left + w > ch.width - 4) left = Math.max(0, tooltip.caretX - w - 14)
  el.style.left = left + 'px'; el.style.top = Math.max(0, Math.min(tooltip.caretY - h / 2, ch.chartArea.bottom - h)) + 'px'
}
const overlay = { id: 'overlay', afterDatasetsDraw(ch) {
  const { ctx, chartArea: A } = ch, a = ch.getActiveElements(), c = tsThemeColors()
  ctx.save()
  if (a.length) { ctx.beginPath(); ctx.setLineDash([4, 4]); ctx.strokeStyle = c.crosshair; ctx.moveTo(a[0].element.x, A.top); ctx.lineTo(a[0].element.x, A.bottom); ctx.stroke() }
  ctx.restore()
} }
function create() {
  const c = tsThemeColors(), font = { family: TS_FF }
  // 三個疊起來的 Y 軸同寬、最寬的刻度貼齊卡片標題（不靠 Chart.js 估，切月 K 時會估窄而裁字）
  const fit = s => { s.width = Math.ceil(measureAxisText('55,000', AXIS_Y_FONT, TS_FF)) + 11 }
  const y = weight => ({ position: 'left', stack: 'y', stackWeight: weight, afterFit: fit, grid: { color: c.grid },
    ticks: { color: c.tickY, font: { ...font, ...MONTH_AXIS_Y_FONT }, precision: 0, callback: x => fmt(x, 0) } })
  chart = new Chart($('tx-chart'), { data: { labels: [], datasets: [] }, plugins: [overlay, monthAxisYearPlugin], options: {
    responsive: true, maintainAspectRatio: false, animation: { duration: 500, easing: 'easeOutQuart' }, transitions: { resize: { animation: { duration: 0 } } },
    interaction: { mode: 'index', intersect: false }, layout: { padding: { top: 8, right: 8 } }, onResize: () => requestAnimationFrame(() => draw(true)),
    plugins: { legend: { display: false }, tooltip: { enabled: false, external: tip } },
    scales: {
      x: { offset: true, ticks: { color: c.tickX, font: { ...font, ...MONTH_AXIS_X_FONT }, maxRotation: 0, autoSkip: false, callback: i => chart?.$tsAxis?.label(i) ?? '' }, grid: { color: g => chart?.$tsAxis?.isBoundary(g.index) ? c.gridMajor : 'transparent', drawTicks: false } },
      v: (() => { const o = y(1); o.min = 0; o.ticks.maxTicksLimit = 3; o.ticks.precision = undefined; o.ticks.callback = x => `${+(x / 1e4).toFixed(2)} 兆`; o.grace = '8%'; return o })(),
      gap: { position: 'left', stack: 'y', stackWeight: .55, afterFit: fit, ticks: { display: false }, grid: { display: false }, border: { display: false } },   // 兩格之間留空，指數最低一格跟成交量最高一格的刻度才不會擠在一起
      y: { ...y(3), beginAtZero: false, grace: '6%' },
    } } })
}
function draw(live) {
  if (!chart || !bars().length) return
  const rows = bars().slice(i0, i1 + 1), up = css('--tx-up-bar'), dn = css('--tx-down-bar'), mc = maColor()
  const width = (chart.chartArea?.width || $('tx-chart').parentNode.clientWidth - 70), per = width / rows.length
  const kc = rows.map(r => r.c >= r.o ? up : dn), bar = (data, x) => ({ type: 'bar', data, backgroundColor: kc, hoverBackgroundColor: kc, grouped: false, borderSkipped: false, ...x })
  chart.$rows = rows
  chart.data.labels = rows.map(r => r.to)
  chart.$tsAxis = axisFor(chart.data.labels, width)
  chart.data.datasets = [
    { type: 'line', yAxisID: 'y', label: NAME[P][1], data: rows.map(r => r.ma), borderColor: mc, backgroundColor: mc, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: .3, clip: false },
    // 每根不到 2.5px 時實體畫不出來，只留高低線，仍看得出紅綠
    bar(rows.map(r => per < 2.5 ? null : [r.o, r.c]), { label: 'K 棒', yAxisID: 'y', categoryPercentage: .9, barPercentage: .8, maxBarThickness: 14, minBarLength: 1 }),
    bar(rows.map(r => [r.l, r.h]), { label: '高低', yAxisID: 'y', barThickness: 1 }),
    bar(rows.map(r => r.v), { label: '成交量', yAxisID: 'v', categoryPercentage: .9, barPercentage: .8, maxBarThickness: 14 }),
  ]
  chart.update(live ? 'none' : undefined)
  const it = (k, color, t) => `<div class="tx-legend-item"><div class="tx-legend-${k}" style="background:${color}"></div>${t}</div>`
  $('tx-legend').innerHTML = it('line', mc, NAME[P][1])
}

// ── 拉桿：底圖是全部歷史的收盤走勢，框住的那段就是上面的圖 ──
function brushBase() {
  const B = bars(), hi = Math.max(...B.map(r => r.c)), lo = Math.min(...B.map(r => r.c)), n = B.length
  const pts = B.map((r, i) => `${((i + .5) / n * 1000).toFixed(1)},${(38 - (r.c - lo) / (hi - lo) * 34).toFixed(1)}`).join(' ')
  $('tx-brush-svg').innerHTML = `<polygon points="0,40 ${pts} 1000,40"/><polyline points="${pts}"/>`
  const ys = [...new Set(B.map(r => r.to.slice(0, 4)))]
  $('tx-brush-years').innerHTML = ys.map(y => `<span style="left:${B.findIndex(r => r.to.startsWith(y)) / n * 100}%">${y}</span>`).join('')
}
function brushSync() {
  const n = bars().length, a = i0 / n * 100, b = (i1 + 1) / n * 100, w = $('tx-win')
  w.style.left = a + '%'; w.style.width = b - a + '%'; $('tx-ml').style.width = a + '%'; $('tx-mr').style.width = 100 - b + '%'
  ;[['tx-h0', i0, bars()[i0].from], ['tx-h1', i1, bars()[i1].to]].forEach(([id, v, t]) => { const h = $(id); h.setAttribute('aria-valuemax', n - 1); h.setAttribute('aria-valuenow', v); h.setAttribute('aria-valuetext', t) })
}
function brushBind() {
  const box = $('tx-brush'); let drag = null
  box.addEventListener('pointerdown', e => {
    const n = bars().length, x = (e.clientX - box.getBoundingClientRect().left) / box.clientWidth * n
    let m = e.target.closest('#tx-h0') ? 'l' : e.target.closest('#tx-h1') ? 'r' : e.target.closest('#tx-win') ? 'm' : null
    if (!m) { const w = i1 - i0, s = Math.round(x - w / 2), a = Math.max(0, Math.min(s, n - 1 - w)); setRange(a, a + w); m = 'm' }   // 點框外＝把框移過來
    drag = { m, x, a: i0, b: i1 }; box.setPointerCapture(e.pointerId)
  })
  box.addEventListener('pointermove', e => {
    if (!drag) return
    const n = bars().length, d = Math.round((e.clientX - box.getBoundingClientRect().left) / box.clientWidth * n - drag.x)
    if (drag.m === 'l') setRange(Math.min(drag.a + d, i1 - MIN_BARS + 1), i1, true)
    else if (drag.m === 'r') setRange(i0, Math.max(drag.b + d, i0 + MIN_BARS - 1), true)
    else { const w = drag.b - drag.a, a = Math.max(0, Math.min(drag.a + d, n - 1 - w)); setRange(a, a + w, true) }
  })
  ;['pointerup', 'pointercancel'].forEach(t => box.addEventListener(t, () => { drag = null }))
  ;[['tx-h0', 0], ['tx-h1', 1]].forEach(([id, k]) => $(id).addEventListener('keydown', e => {
    const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: 20, PageDown: -20 }[e.key]; if (!d) return
    e.preventDefault(); k ? setRange(i0, Math.max(i1 + d, i0 + MIN_BARS - 1), true) : setRange(Math.min(i0 + d, i1 - MIN_BARS + 1), i1, true)
  }))
}
const iso = l => l.replaceAll('/', '-')
function dateSync() { $('tx-d0').value = iso(bars()[i0].from); $('tx-d1').value = iso(bars()[i1].to) }
function dateBind() {
  ;['tx-d0', 'tx-d1'].forEach(id => { $(id).addEventListener('change', () => {
      const a = $('tx-d0').value.replaceAll('-', '/'), b = $('tx-d1').value.replaceAll('-', '/'), B = bars()
      if (!a || !b || a > b) return dateSync()
      const s = B.findIndex(r => r.to >= a); let e = B.length - 1; while (e > 0 && B[e].from > b) e--
      setRange(s < 0 ? B.length - 1 : s, e)
    }) })
}


// ── 摘要卡：漲跌總覽（固定看最新一日，不跟著圖的區間）──
const stat = (k, v, note, wide) => `<div class="tx-stat${wide ? ' wide' : ''}"><div class="tx-stat-k">${k}</div><div class="tx-stat-v">${v}</div>${note ? `<div class="tx-stat-n">${note}</div>` : ''}</div>`
const block = (k, body) => `<div class="tx-stat wide"><div class="tx-stat-k">${k}</div>${body}</div>`
function summary() {
  const T = LAST, Y = T.to.slice(0, 4), away = r => r ? (T.c / r.c - 1) * 100 : null
  const vp = T.pv == null ? null : (T.v / T.pv - 1) * 100
  // 往回 dm 個月、dd 天的那一天，休市就用前一個交易日；月底沒有那一天（2/30）用月底
  const back = (dm, dd) => {
    const t = toDate(T.to), x = new Date(t.getFullYear(), t.getMonth() - dm, 1)
    x.setDate(Math.min(t.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()) - dd)
    return DAYS.filter(r => toDate(r.to) <= x).pop()
  }
  const items = [['近一週', back(0, 7)], ['近一月', back(1, 0)], ['近三月', back(3, 0)], ['今年以來', DAYS.filter(r => r.to < Y).pop()], ['近一年', back(12, 0)]]
  const perf = `<div class="tx-perf">${items.map(([n, r]) => `<div${r ? ` title="較 ${r.to} 收盤 ${fmt(r.c)}"` : ''}><span>${n}</span><b class="${cls(away(r))}">${signed(away(r), '%')}</b></div>`).join('')}</div>`
  // 今年各月漲跌幅：正負小柱
  const M = BARS.month.filter(r => r.to.startsWith(Y)).map(r => ({ m: +r.to.slice(5, 7), v: pct(r), ym: r.to.slice(0, 7) }))
  const H = 46, up = Math.max(0, ...M.map(x => x.v)), dn = Math.max(0, ...M.map(x => -x.v)), u = H / ((up + dn) || 1)
  const cols = M.map(x => `<div title="${x.ym} ${signed(x.v, '%')}"><div class="tx-bar" style="height:${H}px"><i class="${x.v >= 0 ? 'u' : 'd'}" style="top:${(x.v >= 0 ? up - x.v : up) * u}px;height:${Math.max(1, Math.abs(x.v) * u)}px"></i></div><span>${x.m}</span></div>`).join('')
  const a = M.reduce((p, x) => x.v > p.v ? x : p), z = M.reduce((p, x) => x.v < p.v ? x : p)
  const ends = `<div class="tx-stat-n"><span>最大 ${a.m} 月 <span class="${cls(a.v)}">${signed(a.v, '%')}</span></span><span class="tx-gap">最小 ${z.m} 月 <span class="${cls(z.v)}">${signed(z.v, '%')}</span></span></div>`
  const YD = DAYS.filter(r => r.to.startsWith(Y)), hi = YD.reduce((p, r) => r.c > p.c ? r : p), lo = YD.reduce((p, r) => r.c < p.c ? r : p)
  $('tx-summary').innerHTML = stat('收盤指數', fmt(T.c),
      `較前日 ${arrow(chg(T), `${fmt(Math.abs(chg(T)))}（${fmt(Math.abs(pct(T)))}%）`)}<div class="tx-ohlc"><span>開 <b>${fmt(T.o)}</b></span><span>高 <b>${fmt(T.h)}</b></span><span>低 <b>${fmt(T.l)}</b></span></div>`
      + `成交量 ${fmt(T.v, 0)} 億<span class="tx-gap">較前日 ${vp == null ? '-' : arrow(vp, `${fmt(Math.abs(vp))}%`)}</span>`, true)
    + block('各期間漲跌幅', perf) + block(`${Y} 年各月漲跌幅`, `<div class="tx-bars">${cols}</div>${ends}`)
    + stat(`${Y} 年最高收盤`, fmt(hi.c), `${hi.to}<br>目前較最高 ${signed(away(hi), '%')}`)
    + stat(`${Y} 年最低收盤`, fmt(lo.c), `${lo.to}<br>目前較最低 ${signed(away(lo), '%')}`)
  $('tx-summary-meta').textContent = tsSummaryMeta(T.to)
}

// ── 逐期資料：期間自己選，不跟圖連動 ──
let slice = 'chg'
const PERIODS = { day: '每日', week: '每週', month: '每月', year: '每年' }
const FIRST = { day: '日期', week: '週別', month: '月份', year: '年份' }
const LIMITS = { day: [30, 60, 90], week: [26, 52, 104], month: [12, 24, 36], year: [] }
const partYear = r => r.to.slice(0, 4) === LAST.to.slice(0, 4) && +LAST.to.slice(5, 7) < 12   // 還沒過完的年份註明到幾月
const amp = r => r.prev == null ? null : (r.h - r.l) / r.prev * 100
const label = (r, p) => p === 'year' ? r.to.slice(0, 4) : p === 'month' ? r.to.slice(0, 7) : shape(r)
function limits() {
  $('tx-table-limit').innerHTML = LIMITS[TP].map(n => `<option value="${n}">近 ${n} 筆</option>`).join('')
  $('tx-table-limit').value = String(LIMITS[TP][0] ?? '')
  $('tx-table-limit').closest('.tx-table-controls-row').classList.toggle('no-limit', !LIMITS[TP].length)   // 每年只有幾列，全部列出、不放選單
}
const startIdx = () => { const n = +$('tx-table-limit').value; return n ? Math.max(0, BARS[TP].length - n) : 0 }
function table() {
  const rows = BARS[TP].slice(startIdx()).reverse(), c = r => cls(chg(r)), pc = v => v == null ? '-' : `${fmt(v)}%`
  const till = r => TP === 'year' && partYear(r) ? `至 ${+LAST.to.slice(5, 7)} 月` : ''
  $('tx-th-period').textContent = FIRST[TP]
  $('tx-table-body').innerHTML = rows.map(r => `<tr><td>${label(r, TP)}${till(r) ? `（${till(r)}）` : ''}</td>${[r.o, r.h, r.l, r.c].map(x => `<td>${fmt(x)}</td>`).join('')}<td class="tx-grp-sep ${c(r)}">${signed(chg(r), '')}</td><td class="${c(r)}">${signed(pct(r), '%')}</td><td>${pc(amp(r))}</td><td class="tx-grp-sep">${fmt(r.v)} 億</td></tr>`).join('')
  // 小版：一次看一個切面
  const cross = r => r.from.slice(0, 4) !== r.to.slice(0, 4)   // 跨年那週歸在訖日的年份，起日要補年份
  const key = r => TP === 'day' ? r.to : TP === 'week'
    ? { html: r.from === r.to ? r.to.slice(5) : `${r.from.slice(cross(r) ? 0 : 5)}<span class="mt-sub"${cross(r) ? ' style="display:block"' : ''}>至 ${r.to.slice(5)}</span>` }
    : till(r) ? { html: `${label(r, TP)}<span class="mt-sub">${till(r)}</span>` } : label(r, TP)
  const vc = r => r.pv == null ? null : (r.v / r.pv - 1) * 100
  const [head, cells] = {
    chg: [['收盤', '漲跌', '漲跌幅'], r => [fmt(r.c), { v: signed(chg(r), ''), cls: c(r) }, { v: signed(pct(r), '%'), cls: c(r) }]],
    ohl: [['開盤', '最高', '最低'], r => [r.o, r.h, r.l].map(x => fmt(x))],
    vol: [['成交量', { day: '較前日', week: '較上週', month: '較上月', year: '較前一年' }[TP], '振幅'], r => [mtYi(r.v), { v: signed(vc(r), '%'), cls: cls(vc(r)) }, pc(amp(r))]],
  }[slice]
  let out = rows.map(r => [key(r), ...cells(r)])
  if (TP === 'day') out = mtYearGroups(out)
  if (TP === 'week') {   // 週別只寫月日，年度開頭插一列分組
    let y; out = out.flatMap((x, i) => { const k = rows[i].to.slice(0, 4); return k === y ? [x] : [{ group: `${y = k} 年` }, x] })
  }
  mtRender('tx-mtable', [FIRST[TP], ...head], out)
}
function exportXlsx(a, b, p) {
  const R = BARS[p].slice(a, b + 1), r2 = v => v == null ? '' : Math.round(v * 100) / 100
  exportTableXlsx(xlsxFilename(['加權指數', '逐期資料', PERIODS[p]], p === 'week' ? R[0].from : label(R[0], p), label({ from: R[R.length - 1].to, to: R[R.length - 1].to }, p)), '逐期資料',
    [FIRST[p], '開盤', '最高', '最低', '收盤', '漲跌', '漲跌幅 (%)', '振幅 (%)', '成交量 (元)'],
    // 週別頭尾都寫完整年月日：檔案會離開畫面單獨看，不省略年份
    R.reverse().map(r => [p === 'week' ? `${r.from} – ${r.to}` : label(r, p), r.o, r.h, r.l, r.c, r2(chg(r)), r2(pct(r)), r2(amp(r)), r.yuan]))
}

// ── 組畫面 ──
function render(live) { draw(live); brushSync(); dateSync() }
const pick = (id, fn) => $(id).addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b) return
  $(id).querySelectorAll('[data-v]').forEach(x => x.classList.toggle('active', x === b)); fn(b.dataset.v)
})
let bound = false
function bind() {
  if (bound) return
  bound = true
  pick('tx-range', v => { P = v; defaultRange(); brushBase(); render() })
  pick('tx-period', v => { TP = v; limits(); table() })
  pick('tx-slice', v => { slice = v; table() })
  $('tx-table-limit').addEventListener('change', table)
  brushBind(); dateBind(); limits()
  downloadMenu('tx-export-btn', {
    periods: PERIODS, period: () => TP, meta: () => '開高低收與成交量',
    labels: p => BARS[p].map(r => p === 'week' ? r.to : label(r, p)),
    shown: () => [startIdx(), BARS[TP].length - 1], save: exportXlsx,
  })
}
const STATES = ['tx-state-loading', 'tx-state-empty', 'tx-state-error', 'tx-content']
function txShowState(id) {
  STATES.forEach(s => { $(s).style.display = s === id ? '' : 'none' })
}
async function txLoad() {
  const d = await fetch('/api/taiex/trend').then(r => r.json())
  if (!d.ok) return txShowState('tx-state-empty')
  const tail = !LAST || i1 === bars().length - 1, span = i1 - i0
  const first = !LAST
  setData(d)
  ;['tx-d0', 'tx-d1'].forEach(id => { $(id).min = iso(DAYS[0].to); $(id).max = iso(LAST.to) })
  txShowState('tx-content')
  if (!chart) create()
  if (first) defaultRange()
  else if (tail) { i1 = bars().length - 1; i0 = Math.max(0, i1 - span) }   // 補抓新資料後，看到最新的那一段跟著往後
  brushBase(); render(); summary(); table()
}

let missing = [], fetching = false
async function txCheckUpdate() {
  const d = await checkUpdateStatus('tx-update-status', '/api/taiex/check-update', txStartFetch)
  if (d) missing = d.missing || []
}

async function txStartFetch() {
  if (fetching || !missing.length) return
  fetching = true
  renderStatusBadge('tx-update-status', 'fetching', { text: '補抓中，請稍候' })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scraper_id: 'taiex' }),
    }).then(r => r.json())
    if (!d.ok) throw new Error(d.error)
    await txCheckUpdate()
    await txLoad()
  } catch {
    renderStatusBadge('tx-update-status', 'error', { onRetry: txStartFetch })
  } finally {
    fetching = false
  }
}

// 第一個畫面：開場預載（boot.js）跟第一次切到這個面板共用，只跑一次；畫完才 resolve
let _txPreloading = null
function txPreload() {
  if (!_txPreloading) {
    bind()
    txShowState('tx-state-loading')
    _txPreloading = txLoad().catch(e => { $('tx-error-text').textContent = '讀取失敗：' + e.message; txShowState('tx-state-error') })
  }
  return _txPreloading
}

const origSelect = window.selectScraper
window.selectScraper = function (id) {
  origSelect(id)
  if (id !== 'taiex') return
  txPreload()
  if (window.Boot) Boot.panelShown('taiex', txCheckUpdate)
  else txCheckUpdate()
}
window.Boot?.register('taiex', { badge: 'tx-update-status', preload: txPreload, check: txCheckUpdate, fetch: txStartFetch })
document.fonts?.ready.then(() => draw(true))   // 字型載入前量的標籤寬度不準
})()

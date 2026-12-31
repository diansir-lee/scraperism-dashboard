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
//     connect,             // 可省略，只用在 stackbar：同一類別的上緣用淡虛線連到下一根（每年那種根數少的）
//     xSub,                // 可省略，只用在年資料：i => X 軸第二行小字（例如最新一年「至 11 月」）
//     surface,             // 可省略，只用在 stackbar：段與段之間縫隙的顏色＝卡片底色
//     absolute,            // 可省略，只用在 stackbar：堆金額、不是百分比（Y 軸從 0 自動、不固定 100）
//     pointLabels,         // 可省略：{ values?, fmt, sub?, thin? }，在每一期上方寫數值（線＝點上方；堆疊柱＝柱頂，values 給合計）；
//                          //   sub: i => 第二行小字（名次，只有大版畫）。寬度放不下每一期時只標最高跟最新一期；
//                          //   thin:true 時大版改成每隔幾期寫一次（從最新往回數，最高一定寫）
//     zero,                // 可省略，只用在 line：Y 軸從 0 起算
//     compare,             // 可省略，只用在 line：{ legend, side }，比較圖——series 帶 key（跟標籤同一個）、short?（清單用的短名稱）；
//                          //   side 填最新值清單、滑過標籤或清單只強調那條線、小版不畫圓點
//     gaps,                // 可省略，只用在 line：缺的期別斷開，不連過去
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

// ── 摘要卡（走勢圖右邊）─────────────────────────────────────────────────────
// 卡片固定三列（使用者定案）：最新一期（整排）／區間（整排的區間條）／兩格。
// 卡片標題「摘要」右邊寫「最新一日 日期」或「最新一期 月份」（tsSummaryMeta()），
// 第一格寫指標名稱，不再寫「最新一期（月份）」。

// 卡片標題右邊那行字：daily 的最後一期 → 「最新一日 2026/12/18」／「最新一期 2026/11」
function tsSummaryMeta(label, period = 'day') {
  return label ? `${period === 'month' ? '最新一期' : '最新一日'} ${label}` : ''
}

// 區間條：區間最高／最低／平均合成一格整排（使用者在設計稿選定）。最低在左、最高在右，
// 刻度是平均（沒有平均就不畫，借券），圓點是最新一期。字級沿用面板的 -stat-k／-stat-n。
//   p       面板 class 前綴；upCls／dnCls 最高、最低數字的漲跌色 class（預設 <p>-up／<p>-down）
//   lo, hi  { v, label }；avg 數值或 null；latest 最新一期的值（圓點位置）
//   fmt     數字格式（區間的小數位）；unit '億'｜'萬張'｜'%'…，% 不寫在標題、由 fmt 帶
//   span    起訖「2025/12 – 2026/11」；color 圓點顏色（跟圖上的序列同色）
function tsRangeStatHtml({ p, lo, hi, avg = null, latest, fmt, unit = '', span, color = tsSeriesColor(), upCls, dnCls }) {
  const pos = x => Math.max(0, Math.min(100, (x - lo.v) / ((hi.v - lo.v) || 1) * 100))
  const pa = avg == null ? null : pos(avg)
  const avgHtml = avg == null ? ''
    : `<i class="ts-rb-avg" style="left:${pa}%"></i><span class="ts-rb-avg-l" style="left:${Math.max(10, Math.min(90, pa))}%">平均 ${fmt(avg)}</span>`
  return `<div class="${p}-stat wide ts-rb">
    <div class="${p}-stat-k ts-rb-k"><span>區間${unit && unit !== '%' ? `（${unit}）` : ''}<span class="ts-rb-span">${span}</span></span><span class="ts-rb-lg"><i style="border-color:${color}"></i>最新</span></div>
    <div class="${p}-stat-n ts-rb-bar${avg == null ? ' ts-rb-noavg' : ''}"><i class="ts-rb-track"></i>${avgHtml}<i class="ts-rb-dot" style="left:${latest == null ? 0 : pos(latest)}%;border-color:${color}"></i></div>
    <div class="${p}-stat-n ts-rb-ends"><div>最低 <b class="${dnCls || `${p}-down`}">${fmt(lo.v)}</b><span class="ts-rb-d">${lo.label}</span></div><div>最高 <b class="${upCls || `${p}-up`}">${fmt(hi.v)}</b><span class="ts-rb-d">${hi.label}</span></div></div>
  </div>`
}

// 餘額型走勢圖的摘要卡內容：日資料（margin_balance、unrestricted_margin）、
// 月資料（securities_deposits，period:'month'）：
//   第一列（整排）：指標名稱＋最新值，較前日、較前 20 日均值；月資料較上月、不算均值
//   第二列（整排）：區間條，跟著走勢圖目前的區間，去年灰色對照柱不算
//   第三列：「YYYY 年以來」增減（較 YYYY 年底）｜「YYYY 年底」的值；沒有去年資料時跟資料第一期比
//          （「<第一期> 以來」｜「首日」）
// 餘額用增減百分比；單位是 % 的比率（維持率、佔市值比重）用「百分點」差，比率的百分比變化沒意義。
//   p      面板 class 前綴（'mb'）；name 第一格的指標名稱（跟圖上的序列同名）；color 區間條圓點色
//   daily  全部有值的期別 [{ label:'YYYY/MM/DD'（月資料 'YYYY/MM'）, v }]，遞增
//   shown  走勢圖目前區間內、不含去年對照的期別 [{ label, v }]
//   unit   '億'｜'%'；digits 最新一日的小數位；rangeDigits 區間數字的小數位
//   maName 均值的名稱（'均餘額'），maDays 預設 TS_MA_DAYS（月資料不算均值）
//   period 'day'（預設）｜'month'：決定「前日／首日」這些詞
function tsLevelSummaryHtml({ p, name, color, daily, shown, unit, digits = 2, rangeDigits = 0, maName = '均值', maDays = TS_MA_DAYS, period = 'day' }) {
  if (!daily.length || !shown.length) return ''
  const W = period === 'month' ? { prev: '上月', first: '首月' } : { prev: '前日', first: '首日' }
  if (period === 'month') maDays = 0
  const isPt = unit === '%'
  const num = (v, d) => `${tsFmtNum(v, d)}${isPt ? '%' : ` ${unit}`}`
  const chg = (a, b) => {
    if (a == null || b == null || (!isPt && !b)) return '-'
    // 百分點跟數值本身同樣小數位（佔市值比重是 0.3xx%，兩位小數會變成 0.00）
    const dd = isPt ? digits : 2
    const d = Number((isPt ? a - b : (a / b - 1) * 100).toFixed(dd))
    if (isPt && d === 0) return '–'   // 比率持平：摘要只寫「–」（全站比率增減規則）
    const cls = d > 0 ? `${p}-up` : d < 0 ? `${p}-down` : ''
    const arrow = d > 0 ? '▲ ' : d < 0 ? '▼ ' : ''
    return `<span class="${cls}">${arrow}${tsFmtNum(Math.abs(d), dd)}${isPt ? ' 百分點' : '%'}</span>`
  }
  const stat = (k, v, small, note = '', cls = '', wide = false) => `<div class="${p}-stat${wide ? ' wide' : ''}">
    <div class="${p}-stat-k">${k}</div>
    <div class="${p}-stat-v ${cls}">${v}${small ? `<small>${small}</small>` : ''}</div>
    ${note ? `<div class="${p}-stat-n">${note}</div>` : ''}
  </div>`
  const big = (v, d) => isPt ? [`${tsFmtNum(v, d)}%`, ''] : [tsFmtNum(v, d), unit]

  const last = daily[daily.length - 1], prev = daily[daily.length - 2]
  // 均值是今天以前的 maDays 個交易日（不含今天），所以寫「前 20 日」
  const win = maDays > 0 ? daily.slice(-maDays - 1, -1) : []
  const ma = maDays > 0 && win.length === maDays ? win.reduce((s, r) => s + r.v, 0) / maDays : null
  const note = `較${W.prev} ${chg(last.v, prev?.v)}`
    + (ma != null ? `<br>較前 ${maDays} 日${maName} ${chg(last.v, ma)}（${maName} ${num(ma, isPt ? digits : 0)}）` : '')
  const head = stat(name, ...big(last.v, digits), note, '', true)

  const hi = shown.reduce((a, b) => b.v > a.v ? b : a)
  const lo = shown.reduce((a, b) => b.v < a.v ? b : a)
  const avg = shown.reduce((s, r) => s + r.v, 0) / shown.length
  const range = tsRangeStatHtml({ p, lo, hi, avg, latest: last.v, unit, color,
    fmt: v => isPt ? `${tsFmtNum(v, rangeDigits)}%` : tsFmtNum(v, rangeDigits),
    span: `${shown[0].label} – ${shown[shown.length - 1].label}` })

  const year = last.label.slice(0, 4)
  const base = daily.filter(r => r.label.slice(0, 4) < year).pop()
  const from = base || daily[0]
  const diff = last.v - from.v
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : ''
  const dcls = diff > 0 ? `${p}-up` : diff < 0 ? `${p}-down` : ''
  // 寫明西元年（「2025 年底」），不寫「去年底」；數字開頭，「較」後面空一格
  const fromName = base ? `${base.label.slice(0, 4)} 年底` : W.first
  const ytd = stat(base ? `${year} 年以來` : `${from.label} 以來`,
    sign + tsFmtNum(Math.abs(diff), isPt ? digits : rangeDigits), isPt ? '百分點' : unit,
    isPt ? '' : `較${base ? ' ' : ''}${fromName} ${chg(last.v, from.v)}`, dcls)
  const baseStat = stat(fromName, ...big(from.v, isPt ? digits : rangeDigits), from.label)
  return head + range + ytd + baseStat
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

// ── 比較圖的選取標籤列（放在圖上方，就是圖例）────────────────────────────
// 每顆標籤＝色線＋名稱＋×；最後一顆虛線框「＋ 新增」，點了從整列左緣往下展開搜尋框＋清單
// （Esc／點外面關閉），已經在比較的排到最後、灰掉。最新值不寫在標籤上，大版看右側清單
// （cfg.compare.side）、小版看 tooltip。樣式在 chart-timeseries.css 的 .ts-cmp-*。
//   const picker = tsComparePicker(el, {
//     noun: '券商',                                     // 搜尋框「搜尋券商名稱或代號」、清單空時「找不到符合的券商」
//     placeholder: '搜尋投信名稱',                      // 可省略：沒有代號可搜時改寫搜尋框提示
//     selected: () => [{ key, name, slot }],            // 目前選的（順序＝標籤順序）
//     options:  () => [{ key, name, code?, hint? }],    // 搜尋清單；code 名稱後小字、hint 右側小字
//     onAdd: key => …, onRemove: key => …,
//   })
//   picker.render()   // 選取或資料變了就呼叫
const _tsEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
function tsComparePicker(el, o) {
  if (!el) return { render() {} }
  const esc = _tsEsc
  el.classList.add('ts-cmp-legend')
  el.innerHTML = `<span class="ts-cmp-chips"></span>
    <div class="ts-cmp-add-wrap">
      <button type="button" class="ts-cmp-add" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>新增
      </button>
      <div class="ts-cmp-pop" hidden>
        <div class="ts-cmp-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input type="text" autocomplete="off" placeholder="${esc(o.placeholder || `搜尋${o.noun}名稱或代號`)}" aria-label="搜尋${esc(o.noun)}">
        </div>
        <div class="ts-cmp-list"></div>
      </div>
    </div>`
  const chips = el.querySelector('.ts-cmp-chips'), btn = el.querySelector('.ts-cmp-add')
  const pop = el.querySelector('.ts-cmp-pop'), input = pop.querySelector('input'), list = pop.querySelector('.ts-cmp-list')
  const renderList = () => {
    const q = input.value.trim().toLowerCase()
    const sel = new Set(o.selected().map(s => String(s.key)))
    const hit = o.options().filter(x => !q || String(x.name).toLowerCase().includes(q) || String(x.code ?? '').toLowerCase().includes(q))
    const rows = [...hit.filter(x => !sel.has(String(x.key))), ...hit.filter(x => sel.has(String(x.key)))].slice(0, 100)
    list.innerHTML = rows.length ? rows.map(x => {
      const on = sel.has(String(x.key))
      return `<button type="button" class="ts-cmp-item${on ? ' added' : ''}" data-key="${esc(x.key)}"${on ? ' aria-disabled="true"' : ''}>
        <span>${esc(x.name)}${x.code ? ` <span class="ts-cmp-sub">${esc(x.code)}</span>` : ''}</span>${x.hint ? `<span class="ts-cmp-sub">${esc(x.hint)}</span>` : ''}</button>`
    }).join('') : `<div class="ts-cmp-none">找不到符合的${esc(o.noun)}</div>`
  }
  const setOpen = open => {
    pop.hidden = !open
    btn.setAttribute('aria-expanded', open)
    input.value = ''
    if (open) { renderList(); input.focus() }
  }
  btn.addEventListener('click', () => setOpen(pop.hidden))
  input.addEventListener('input', renderList)
  list.addEventListener('click', e => {
    const b = e.target.closest('.ts-cmp-item')
    if (!b || b.classList.contains('added')) return
    setOpen(false)
    o.onAdd(b.dataset.key)
  })
  chips.addEventListener('click', e => {
    const b = e.target.closest('.ts-cmp-remove')
    if (b) o.onRemove(b.dataset.key)
  })
  document.addEventListener('click', e => { if (!pop.hidden && e.target.isConnected && !el.contains(e.target)) setOpen(false) })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !pop.hidden) { setOpen(false); btn.focus() } })
  return {
    render() {
      chips.innerHTML = o.selected().map(s =>
        `<span class="ts-cmp-chip" data-key="${esc(s.key)}" style="${tsCompareChipStyle(s.slot)}">${tsCompareSwatch(s.slot)}${esc(s.name)}<button type="button" class="ts-cmp-remove" data-key="${esc(s.key)}" title="移除" aria-label="移除 ${esc(s.name)}">×</button></span>`
      ).join('')
      if (!pop.hidden) renderList()
    },
  }
}

// ── 比較圖的右側清單＋強調單一條線（cfg.compare）─────────────────────────
// 清單：圖上最後一期的數字，由大到小，名稱靠左、數字靠右；那一期沒有值寫「-」、排最後。
// 圖的容器太窄時 CSS 把清單收掉（.ts-cmp-side），數字看 tooltip。
function tsCompareSide(cfg, fmtTip) {
  const { side } = cfg.compare
  if (!side) return
  const n = cfg.labels.length - 1, rows = cfg.series.map(s => ({ ...s, v: s.data[n] ?? null }))
  rows.sort((a, b) => (b.v ?? -Infinity) - (a.v ?? -Infinity) || 0)
  side.innerHTML = `<div class="ts-cmp-side-h">${_tsEsc(cfg.labels[n])} 最新值</div><table>${rows.map(s =>
    `<tr data-key="${_tsEsc(s.key)}"><td><i class="ts-cmp-sw" style="background:${s.color}" aria-hidden="true"></i>${_tsEsc(s.short || s.label)}</td><td>${fmtTip(s.v)}</td></tr>`).join('')}</table>`
}
// 滑過標籤或清單的一列：那條線加粗、其他淡掉；觸控是點一下強調、再點一次恢復
function tsCompareFocus(st, key) {
  if (key === st.key || !st.chart?.canvas) return
  st.key = key
  st.series.forEach((s, i) => {
    const ds = st.chart.data.datasets[i]; if (!ds) return
    const me = String(s.key) === key, c = key == null || me ? s.color : tsAlpha(s.color, .18)
    ds.borderColor = ds.pointBackgroundColor = ds.pointBorderColor = c
    ds.borderWidth = me ? 3 : 2
    ds.order = me ? -1 : 0
  })
  tsRefit(st.chart)
  for (const el of [st.legend, st.side]) el?.querySelectorAll('.ts-cmp-chip,tr[data-key]').forEach(x => x.classList.toggle('dim', key != null && x.dataset.key !== key))
}
function tsCompareLink(chart, cfg) {
  const { legend, side } = cfg.compare
  if (!legend) return
  let st = legend.$tsCmp
  if (!st) {
    st = legend.$tsCmp = {}
    const keyOf = t => t.closest?.('.ts-cmp-chip,tr[data-key]')?.dataset.key ?? null
    for (const el of [legend, side]) {
      if (!el) continue
      el.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') tsCompareFocus(st, keyOf(e.target)) })
      el.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') tsCompareFocus(st, null) })
      el.addEventListener('click', e => {
        if (e.pointerType === 'mouse' || e.target.closest('.ts-cmp-remove')) return
        const k = keyOf(e.target)
        if (k != null) tsCompareFocus(st, k === st.key ? null : k)
      })
    }
  }
  Object.assign(st, { chart, series: cfg.series, legend, side, key: null })
  legend.querySelectorAll('.dim').forEach(x => x.classList.remove('dim'))
}

// 建立後補上 X 軸標籤、軸的標籤密度變了，都要重排一次。進場／切換動畫還在跑時不能用 'none'：'none' 只改當下的值，
// 跑到一半的動畫會把點帶回舊座標，線跟刻度對不上、最後一點超出繪圖區；用一般更新讓動畫改往新座標。
function tsRefit(chart) {
  chart.update(Chart.animator.running(chart) ? undefined : 'none')
}

// ── 月資料 X 軸 ──────────────────────────────────────────────────────────────
// labels 是 'YYYY/MM'。從第一期起算每 step 期標一次（起點一定有標籤）；
// short＝只寫數字不寫「月」。年份標在第一個標籤跟每年第一個有標的月份下面。
// 超過 40 期（投資人結構那種幾年的堆疊圖）改成每年標一次「2024 年」，置中在該年；
// 這時 short＝只寫「2024」，step＝每幾年標一次（手機寬度放不下才會用到）。
// yearGap（tsFitMonthlyAxis 依寬度算）：一個年份字要佔幾個標籤的寬度，第一個標籤的年份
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

// 年資料（labels 是 'YYYY'，例如投資人結構切到「每年」）：每期都標「2024 年」，不畫分隔線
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
  tsRefit(chart)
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
  tsRefit(chart)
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
  tsRefit(chart)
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

const TS_NARROW = window.matchMedia('(max-width:768px)')
function tsLastIndex(data) {
  let j = data.length - 1
  while (j >= 0 && data[j] == null) j--
  return j
}

// ── 外掛：每一期上方的數值（cfg.pointLabels）────────────────────────────────
// 放得下（最寬的標籤＋4px ≤ 一期的寬度）每期都寫；放不下只寫最高跟最新一期，兩個疊到就只留最新。
// cfg.thin：大版放不下時每隔幾期寫一次，從最新一期往回數；最高那期一定寫，旁邊會疊到的讓開。
// 依繪圖區實際寬度當場決定，轉螢幕、收側欄都不用重算。
const TS_PT_FONT = w => `${w} 12px ${TS_FF}`
const TS_PT_SUB_FONT = `400 11px ${TS_FF}`
function tsKeyIndexes(values) {
  const last = tsLastIndex(values)
  let hi = last
  values.forEach((v, i) => { if (v != null && v > values[hi]) hi = i })
  return { hi, last }
}
const tsPointLabelPlugin = {
  id: 'tsPointLabel',
  afterDatasetsDraw(chart) {
    const cfg = chart.$tsPointLabels; if (!cfg) return
    const { ctx, chartArea } = chart
    const bar = chart.config.type === 'bar'
    const metas = chart.data.datasets.map((_, k) => chart.getDatasetMeta(k).data)
    const values = cfg.values || chart.data.datasets[0].data
    const { hi, last } = tsKeyIndexes(values)
    if (last < 0) return
    const sub = cfg.sub && !TS_NARROW.matches ? cfg.sub : null
    const clr = tsThemeColors()
    ctx.save()
    // 寬度在畫之前一次量好：畫的途中 ctx.font 會換成第二行小字，那時才量會太窄、貼邊的數字被切掉
    ctx.font = TS_PT_FONT(700)
    const widths = values.map(v => v == null ? 0 : ctx.measureText(cfg.fmt(v)).width), width = i => widths[i]
    const widest = Math.max(...widths)
    const per = chartArea.width / (bar ? values.length : Math.max(1, values.length - 1))
    const xOf = i => {   // 貼邊的標籤往內收，不超出畫布
      const w = width(i) / 2 + 1
      return Math.min(Math.max(metas[0][i].x, w), chart.width - w)
    }
    let show = values.map((v, i) => i).filter(i => values[i] != null)
    if (per < widest + 4 && cfg.thin && !TS_NARROW.matches) {
      const step = Math.ceil((widest + 4) / per), hit = (a, b) => Math.abs(xOf(a) - xOf(b)) < widest + 4
      show = show.filter(i => (last - i) % step === 0)
      if (!show.includes(hi) && !hit(hi, last)) show = [...show.filter(i => !hit(i, hi)), hi]
    } else if (per < widest + 4) {
      show = hi !== last && Math.abs(xOf(hi) - xOf(last)) < (width(hi) + width(last)) / 2 + 6 ? [last] : [...new Set([hi, last])]
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'
    show.forEach(i => {
      const x = xOf(i)
      let y = Math.min(...metas.map(m => m[i]?.y ?? Infinity)) - (bar ? 7 : 10)
      const s = sub && sub(i)
      if (s) { ctx.font = TS_PT_SUB_FONT; ctx.fillStyle = clr.tickY; ctx.fillText(s, x, y); y -= 14 }
      ctx.font = TS_PT_FONT(i === hi || i === last ? 700 : 600); ctx.fillStyle = clr.tickX
      ctx.fillText(cfg.fmt(values[i]), x, y)
    })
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
  const compare = kind === 'line' ? cfg.compare : null
  const surface = cfg.surface || (document.documentElement.getAttribute('data-theme') === 'dark' ? '#111827' : '#FFFFFF')
  const key = cfg.pointLabels && kind === 'line' ? tsKeyIndexes(cfg.pointLabels.values || series[0].data) : null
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
      // 有數值標籤的圖，最高跟最新一期的點大一點
      // 比較圖小版不畫圓點（5～10 條線疊在一起會黏成粗線）；前後都沒值的單獨一期照畫，不然看不到
      pointRadius: one ? 4 : !monthly || stack ? 0 : key ? s.data.map((_, j) => j === key.hi || j === key.last ? 4 : 3)
        : compare ? c => !TS_NARROW.matches || (s.data[c.dataIndex - 1] == null && s.data[c.dataIndex + 1] == null) ? 3 : 0 : 3,
      pointHoverRadius: stack ? 0 : 5, pointHoverBorderWidth: 2,
      tension: .3, spanGaps: !cfg.gaps,   // cfg.gaps：缺的期別斷開，不連過去（dca_rank 掉出榜外的月份）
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
      // 每期上方有數值時留 24px，第一期的數字才不會壓到刻度
      padding: monthly && kind === 'line' ? (cfg.pointLabels && !TS_NARROW.matches ? 24 : 14) : 3,
    },
    grid: { color: clr.grid }, border: { display: false },
    afterFit: yAxisFlushLeft,  // 最寬的刻度貼齊左緣、跟卡片標題對齊（chart-axis.js）
  }
  if (kind === 'stack' || (kind === 'stackbar' && !cfg.absolute)) { y.min = 0; y.max = 100; y.ticks.stepSize = 20 }
  else {
    y.grace = '8%'
    if (kind === 'bar' || kind === 'stackbar' || cfg.zero) y.beginAtZero = true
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
    // cfg.pointLabels：最高那一期的數字要有地方寫（大版可能有第二行）
    layout: { padding: { top: cfg.pointLabels ? (cfg.pointLabels.sub && !TS_NARROW.matches ? 32 : 20) : 8, right: 8 } },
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

  if (compare) tsCompareSide(cfg, fmtTip)   // 先填清單，圖的寬度才量得準

  const ax = yearly ? buildYearlyAxis(labels, cfg.xSub) : monthly ? buildMonthlyAxis(labels) : buildMonthAxis(labels)
  const type = kind === 'bar' || kind === 'stackbar' ? 'bar' : 'line'
  if (chart && chart.config.type !== type) { chart.destroy(); chart = null }
  if (chart) {
    chart.$tsAxis = ax
    chart.$tsConnect = kind === 'stackbar' && !!cfg.connect
    chart.$tsPointLabels = cfg.pointLabels || null
    chart.$tsMonthly = monthly && !yearly ? { labels, kind } : null
    chart.$tsYearly = yearly ? { labels, sub: cfg.xSub } : null
    chart.$tsDaily = monthly ? null : { labels }
    chart.data.labels = labels
    chart.data.datasets = datasets
    chart.options = opts
    chart.update()
  } else {
    chart = new Chart(canvas, { type, data: { labels, datasets }, options: opts, plugins: [tsCrosshairPlugin, monthAxisYearPlugin, tsStackConnectPlugin, tsPointLabelPlugin] })
    chart.$tsAxis = ax
    chart.$tsConnect = kind === 'stackbar' && !!cfg.connect
    chart.$tsPointLabels = cfg.pointLabels || null
    chart.$tsMonthly = monthly && !yearly ? { labels, kind } : null
    chart.$tsYearly = yearly ? { labels, sub: cfg.xSub } : null
    chart.$tsDaily = monthly ? null : { labels }
    tsRefit(chart)      // new Chart() 已經用沒有月份標籤的版面開始跑進場動畫，要讓動畫改往新座標
    // 在隱藏視圖裡建立時寬度是 0，等顯示出來再量一次
    requestAnimationFrame(() => chart.resize())
  }
  tsFitMonthlyAxis(chart)
  tsFitDailyAxis(chart)
  tsFitYearlyAxis(chart)
  if (cfg.legendEl) tsRenderLegend(cfg.legendEl, kind === 'line' ? 'line' : 'sq', series)
  if (compare) tsCompareLink(chart, cfg)
  return chart
}

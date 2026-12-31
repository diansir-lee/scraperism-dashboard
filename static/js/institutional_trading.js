// ══════════════════════════════════════════════════════════════════════════════
// 法人買賣超金額 (institutional_trading) — 上市＋上櫃三大法人每日買進／賣出。
// /trend 回傳每天每個市場、每一類（外資、投信、自營商、合計）的買進、賣出（元），
// 買賣超、上市＋上櫃合計、每月加總、連續天數都在這裡現算。
// 卡片、買賣超走勢（含區間累計）、逐期資料各有自己的市場篩選，互不影響
// （使用者 2026-12-01 在設計稿確認）。買超紅、賣超綠，顏色讀面板 CSS token。
// ══════════════════════════════════════════════════════════════════════════════

const _IT_WHO = [
  { k: 'foreign', n: '外資' }, { k: 'trust', n: '投信' }, { k: 'dealer', n: '自營商' }, { k: 'total', n: '合計' },
]
const _IT_TREND_ORDER = ['total', 'foreign', 'trust', 'dealer']   // 走勢的法人按鈕、區間累計的順序
const _IT_MARKET_NAME = { all: '合計', twse: '上市', tpex: '上櫃' }
const _IT_N_OPTS = { d: [30, 60, 90], m: [12, 24, 36] }          // 逐期資料筆數：每日／每月
const _IT_YI = 1e8

let _itMK = null            // { all, twse, tpex }：[{ d:'YYYY/MM/DD', v:{ foreign:{b,s,n}, ... } }]
let _itChart = null
let _itMissing = []
let _itFetching = false
let _itInited = false
let _itPreloading = null
const _itSt = { kMarket: 'all', tMarket: 'all', who: 'total', range: '3m', bMarket: 'all', period: 'd', show: 'net', n: 30 }

const _itName = k => _IT_WHO.find(w => w.k === k).n
const _itCss = k => getComputedStyle(document.getElementById('panel-institutional_trading')).getPropertyValue('--it-' + k).trim()
const _itMobile = () => window.matchMedia('(max-width:768px)').matches

// 數字格式：兩位小數＋單位，買超帶「+」；缺值一律「-」
function itFmt(v, sign = true) {
  if (v == null) return '-'
  return (sign && v > 0 ? '+' : '') + (v / _IT_YI).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const itFmt0 = v => v == null ? '-' : Math.round(v / _IT_YI).toLocaleString('zh-TW')   // 手機卡片的買／賣：整數億
const itCls = v => v > 0 ? 'it-up' : v < 0 ? 'it-down' : ''
const itDate = d8 => `${d8.slice(0, 4)}/${d8.slice(4, 6)}/${d8.slice(6)}`

function itShowState(which) {
  const map = { 'it-state-loading': 'flex', 'it-state-error': 'flex', 'it-content': 'block', 'it-state-empty': 'flex' }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── 資料整理 ──────────────────────────────────────────────────────────────────

function itBuild(d) {
  const market = m => d.dates.flatMap((d8, i) => {
    if (d[m].total.buy[i] == null) return []
    const v = {}
    _IT_WHO.forEach(({ k }) => {
      const b = d[m][k].buy[i], s = d[m][k].sell[i]
      v[k] = { b, s, n: b - s }
    })
    return [{ d: itDate(d8), v }]
  })
  const twse = market('twse'), tpex = market('tpex')
  // 合計＝同一天上市、上櫃都有資料才相加（只有一邊的日子不算，不然會把半邊當成全市場）
  const tw = new Map(twse.map(x => [x.d, x]))
  const all = tpex.filter(x => tw.has(x.d)).map(x => {
    const y = tw.get(x.d), v = {}
    _IT_WHO.forEach(({ k }) => {
      const b = x.v[k].b + y.v[k].b, s = x.v[k].s + y.v[k].s
      v[k] = { b, s, n: b - s }
    })
    return { d: x.d, v }
  })
  return { all, twse, tpex }
}

// ── 卡片（只看 kMarket） ──────────────────────────────────────────────────────

// KPI sparkline（手刻 SVG，panel-ui-system：sparkline 不用 Chart.js）：近 20 日買賣超，零軸上紅下綠，
// 顏色跟買賣超走勢的柱子同一組 token、不淡化（使用者 2026-12-01）；滑鼠移上去顯示那天的數字
const _IT_SPARK_N = 20
function itSpark(days, k) {
  const s = days.slice(-_IT_SPARK_N).map(x => x.v[k].n)
  const mx = Math.max(...s.map(Math.abs)) || 1
  const W = 200, H = 34, bw = W / s.length
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="var(--it-grid-major)" stroke-width="1"/>` +
    s.map((v, i) => {
      const h = Math.max(1, Math.abs(v) / mx * (H / 2 - 1))
      return `<rect x="${i * bw + bw * .15}" width="${bw * .7}" y="${v >= 0 ? H / 2 - h : H / 2}" height="${h}" rx="1"
        fill="var(--it-${v >= 0 ? 'up' : 'down'}-bar)"/>`
    }).join('') + '</svg>'
}

// sparkline 的 tooltip：沿用走勢圖的 .ts-tt 樣式（chart-timeseries.css），放在卡片裡
function itBindSparkTips(days) {
  const tail = days.slice(-_IT_SPARK_N)
  document.querySelectorAll('#it-kpis .it-kpi').forEach(card => {
    const k = card.dataset.k
    const svg = card.querySelector('svg')
    if (!svg) return
    const tt = document.createElement('div')
    tt.className = 'ts-tt'
    card.appendChild(tt)
    const rects = svg.querySelectorAll('rect')
    const hide = () => { tt.classList.remove('show'); rects.forEach(r => r.classList.remove('on')) }
    const show = clientX => {
      const box = svg.getBoundingClientRect()
      const i = Math.max(0, Math.min(tail.length - 1, Math.floor((clientX - box.left) / box.width * tail.length)))
      const x = tail[i].v[k]
      rects.forEach((r, j) => r.classList.toggle('on', j === i))
      tt.innerHTML = `<div class="ts-tt-title">${tail[i].d}</div>` +
        `<div class="ts-tt-row"><span>${_itName(k)}買賣超：<span class="ts-tt-val">${itFmt(x.n)} 億</span></span></div>` +
        `<div class="ts-tt-row"><span>買進：<span class="ts-tt-val">${itFmt(x.b, false)} 億</span></span></div>` +
        `<div class="ts-tt-row"><span>賣出：<span class="ts-tt-val">${itFmt(x.s, false)} 億</span></span></div>`
      tt.classList.add('show')
      const cb = card.getBoundingClientRect(), w = tt.offsetWidth, h = tt.offsetHeight
      const cx = box.left - cb.left + (i + .5) / tail.length * box.width
      tt.style.left = Math.max(4, Math.min(cb.width - w - 4, cx - w / 2)) + 'px'
      tt.style.top = (box.top - cb.top - h - 6) + 'px'
    }
    svg.addEventListener('mousemove', e => show(e.clientX))
    svg.addEventListener('mouseleave', hide)
    svg.addEventListener('touchstart', e => show(e.touches[0].clientX), { passive: true })
    svg.addEventListener('touchend', () => setTimeout(hide, 1500))
  })
}

function itRenderKpis() {
  const days = _itMK[_itSt.kMarket]
  const box = document.getElementById('it-kpis')
  if (!days.length) { box.innerHTML = ''; return }
  const mobile = _itMobile()
  // 卡片順序：合計、外資、投信、自營商（使用者 2026-12-01，跟走勢的法人按鈕一致）；
  // 「連 N 日買超」標籤使用者 2026-12-01 拿掉了
  // 卡片標籤右側標資料日（使用者 2026-12-01）：法人資料收盤後才公布、上櫃又比上市晚，
  // 白天看到的常是前一個交易日；合計只算兩市場都有的日子（itBuild），所以上櫃還沒公布時
  // 合計 11/30、上市 12/01，切市場時日期跟著變
  const last = days[days.length - 1]
  const date = `<span class="it-kpi-date" title="資料日 ${last.d}">${last.d}</span>`  // 完整 YYYY/MM/DD（使用者 2026-12-19）
  box.innerHTML = _IT_TREND_ORDER.map(k => ({ k, n: _itName(k) })).map(w => {
    const x = last.v[w.k]
    const sum20 = days.slice(-20).reduce((a, d) => a + d.v[w.k].n, 0)
    const sub = mobile ? `買 ${itFmt0(x.b)} 億 · 賣 ${itFmt0(x.s)} 億` : `買 ${itFmt(x.b, false)} · 賣 ${itFmt(x.s, false)} 億`
    return `<div class="it-card it-kpi" data-k="${w.k}">
      <div class="it-kpi-head"><span class="it-kpi-label">${w.n}</span>${date}</div>
      <div class="it-kpi-val ${itCls(x.n)}">${itFmt(x.n)}<small>億</small></div>
      <div class="it-kpi-sub">${sub}</div>
      ${itSpark(days, w.k)}
      <div class="it-kpi-foot"><span>近 20 日</span><span class="${itCls(sum20)}">${itFmt(sum20)} 億</span></div>
    </div>`
  }).join('')
  itBindSparkTips(days)
}

// ── 走勢＋區間累計（只看 tMarket、who、range） ────────────────────────────────

function itRangeDays() {
  const days = _itMK[_itSt.tMarket]
  const rd = days.slice(dateRangeStart(days.map(x => x.d), _itSt.range))   // 日曆區間，基準是最新一天
  // 開頭的殘月不滿 4 個交易日就不放進來（例如最新 11/30 時近三月從 8/31 起，8 月只有一天）：
  // 月份軸不幫殘月標名稱，第一根柱子會沒有月份、年份也跑到下個月（使用者 2026-12-01 回報）。
  // 區間累計跟走勢用同一段日期
  const firstMonth = rd.length ? rd[0].d.slice(0, 7) : ''
  const head = rd.findIndex(x => x.d.slice(0, 7) !== firstMonth)
  return head > 0 && head < 4 ? rd.slice(head) : rd
}

function itDrawChart() {
  const rd = itRangeDays()
  const canvas = document.getElementById('it-chart')
  if (!rd.length || !canvas) return
  const k = _itSt.who
  const labels = rd.map(x => x.d)
  const legend = document.getElementById('it-legend')
  const fmtTip = v => `${v > 0 ? '+' : ''}${v.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 億`
  document.getElementById('it-chart-title').textContent = `${_itName(k)}每日買賣超`
  document.getElementById('it-chart-range').textContent = `${rd[0].d} – ${rd[rd.length - 1].d}`
  if (k === 'total') {
    // 合計：外資、投信、自營商三類堆疊（使用者 2026-12-01），正值往上、負值往下各自疊；
    // 三類相加等於合計，tooltip 最後一列補上合計
    const cats = ['foreign', 'trust', 'dealer']
    _itChart = tsDrawChart(_itChart, {
      canvas, kind: 'bar', axis: 'day', unit: '億', stacked: true, labels, legendEl: legend,
      series: cats.map(c => ({ label: _itName(c), color: _itCss('cat-' + c), data: rd.map(x => x.v[c].n / _IT_YI) })),
      fmtTip,
      tipExtra: i => [{ label: '合計', text: `${itFmt(rd[i].v.total.n)} 億` }],
    })
  } else {
    const up = _itCss('up-bar'), down = _itCss('down-bar')
    const data = rd.map(x => x.v[k].n / _IT_YI)
    legend.classList.add('ts-legend')
    legend.innerHTML =
      `<span class="ts-lg"><span class="ts-lg-sq" style="background:${up}"></span>買超</span>` +
      `<span class="ts-lg"><span class="ts-lg-sq" style="background:${down}"></span>賣超</span>`
    _itChart = tsDrawChart(_itChart, {
      canvas, kind: 'bar', axis: 'day', unit: '億', labels,
      series: [{ label: `${_itName(k)}買賣超`, color: up, colors: data.map(v => v >= 0 ? up : down), data }],
      fmtTip,
      tipExtra: i => [
        { label: '買進', text: `${itFmt(rd[i].v[k].b, false)} 億` },
        { label: '賣出', text: `${itFmt(rd[i].v[k].s, false)} 億` },
      ],
    })
  }
  requestAnimationFrame(() => _itChart?.resize())   // 在隱藏面板裡建立時寬度是 0
}

// 區間累計：不可點，只跟著走勢的市場與區間
function itRenderSum() {
  const rd = itRangeDays()
  if (!rd.length) return
  document.getElementById('it-sum-range').textContent = `${rd[0].d} – ${rd[rd.length - 1].d} · ${rd.length} 個交易日`
  const rows = _IT_TREND_ORDER.map(k => ({
    k, sum: rd.reduce((a, d) => a + d.v[k].n, 0), up: rd.filter(d => d.v[k].n > 0).length,
    down: rd.filter(d => d.v[k].n < 0).length,
  }))
  const mx = Math.max(...rows.map(r => Math.abs(r.sum))) || 1
  document.getElementById('it-sum').innerHTML = rows.map(r => {
    const pct = Math.abs(r.sum) / mx * 50
    const bar = r.sum >= 0 ? `left:50%;width:${pct}%;background:var(--it-up-bar)`
                           : `left:${50 - pct}%;width:${pct}%;background:var(--it-down-bar)`
    return `<div class="it-sum-row">
      <span class="it-sum-name">${_itName(r.k)}</span>
      <span class="it-sum-track"><span class="it-sum-bar" style="${bar}"></span></span>
      <span class="it-sum-val ${itCls(r.sum)}">${itFmt(r.sum)} 億</span>
      <span class="it-sum-days">買超 <b>${r.up}</b> 天 · 賣超 <b>${r.down}</b> 天</span>
    </div>`
  }).join('')
}

// ── 逐期資料（只看 bMarket、period、show、n） ─────────────────────────────────

function itPeriodRows(period = _itSt.period) {
  const days = _itMK[_itSt.bMarket]
  if (period === 'd') return days.map(x => ({ p: x.d, v: x.v }))
  const m = new Map()
  days.forEach(x => {
    const ym = x.d.slice(0, 7)
    if (!m.has(ym)) m.set(ym, { p: ym, v: Object.fromEntries(_IT_WHO.map(w => [w.k, { b: 0, s: 0, n: 0 }])) })
    const t = m.get(ym).v
    _IT_WHO.forEach(({ k }) => { t[k].b += x.v[k].b; t[k].s += x.v[k].s; t[k].n += x.v[k].n })
  })
  return [...m.values()]
}

// 畫面顯示跟匯出共用同一批列（新到舊）
function itTableRows() {
  const rows = itPeriodRows().reverse()
  return _itSt.n ? rows.slice(0, _itSt.n) : rows
}

function itFillLimit() {
  const opts = _IT_N_OPTS[_itSt.period]
  _itSt.n = opts[0]
  document.getElementById('it-table-limit').innerHTML =
    opts.map(n => `<option value="${n}">近 ${n} 筆</option>`).join('')   // 不給「全部」（使用者定案）
}

// 欄寬固定（table-layout:fixed），切換筆數時不會跳動；表頭不換行
const _IT_COL_DATE = 112, _IT_COL_NET = 140
// 買進／賣出視圖：買進、賣出疊成同一格上下兩行，每類法人兩欄（共 9 欄），電腦版內容區
// （約 1,000px）不用左右捲動就看得完（使用者 2026-12-01）；每月加總的金額最長，欄寬照它量
const _IT_COL_DATE_ALL = 92, _IT_COL_BS = 118, _IT_COL_NET_ALL = 106

function itRenderTable() {
  const rows = itTableRows()
  const first = _itSt.period === 'd' ? '日期' : '月份'
  const tbl = document.getElementById('it-table')
  // 外觀在 static/css/data-table.css：第一欄自動靠左當鍵、「合計」欄（外資＋投信＋自營商）加 .dt-tot 淡底
  const tot = w => w.k === 'total' ? ' dt-tot' : ''
  const totAttr = w => w.k === 'total' ? ' class="dt-tot"' : ''
  let html
  if (_itSt.show === 'net') {
    tbl.style.minWidth = `${_IT_COL_DATE + _IT_COL_NET * 4}px`
    html = `<colgroup><col style="width:${_IT_COL_DATE}px">${_IT_WHO.map(() => `<col style="width:${_IT_COL_NET}px">`).join('')}</colgroup>` +
      `<thead><tr><th>${first}</th>${_IT_WHO.map(w => `<th${totAttr(w)}>${w.n}</th>`).join('')}</tr></thead><tbody>` +
      rows.map(r => `<tr><td class="it-td-date">${r.p}</td>${_IT_WHO.map(w =>
        `<td class="it-net ${itCls(r.v[w.k].n)}${tot(w)}">${itFmt(r.v[w.k].n)} 億</td>`).join('')}</tr>`).join('') + '</tbody>'
  } else {
    tbl.style.minWidth = `${_IT_COL_DATE_ALL + (_IT_COL_BS + _IT_COL_NET_ALL) * 4}px`
    html = `<colgroup><col style="width:${_IT_COL_DATE_ALL}px">${_IT_WHO.map(() =>
        `<col style="width:${_IT_COL_BS}px"><col style="width:${_IT_COL_NET_ALL}px">`).join('')}</colgroup>` +
      `<thead><tr><th rowspan="2">${first}</th>${_IT_WHO.map(w => `<th colspan="2" class="it-grp-sep${tot(w)}">${w.n}</th>`).join('')}</tr>` +
      `<tr>${_IT_WHO.map(w => `<th class="it-grp-sep${tot(w)}">買進／賣出</th><th${totAttr(w)}>買賣超</th>`).join('')}</tr></thead><tbody>` +
      rows.map(r => `<tr><td class="it-td-date">${r.p}</td>${_IT_WHO.map(w => {
        const x = r.v[w.k]
        return `<td class="it-grp-sep it-bs${tot(w)}"><span>${itFmt(x.b, false)} 億</span><span>${itFmt(x.s, false)} 億</span></td>` +
               `<td class="it-net ${itCls(x.n)}${tot(w)}">${itFmt(x.n)} 億</td>`
      }).join('')}</tr>`).join('') + '</tbody>'
  }
  tbl.innerHTML = html
  // 標題旁的區間＋筆數（data-table.js）：rows 是新到舊，轉成舊到新、全部都顯示

  // 手機版（mobile-table.js）：同一批列，一次一個切面 5 欄（日期＋四類法人），「顯示」切買賣超／買進／賣出；
  // 金額整數億，買賣超帶號＋紅綠（顏色跟著捨入後的數字，0 億不上色），買進／賣出不帶號、一般文字色。
  // 日資料 5 欄放不下完整日期：縮成 MM/DD，每個年度開頭插一列「2026 年」（mtYearGroups，使用者 2026-12-19）。
  // 每月（使用者 2026-12-18 決定）：拿掉「合計」欄、維持整數億。合計／上市的每月加總到 10 萬億級
  // （買進 101,295 億、買賣超 -10,756 億），五欄在 390 寬放不下；改用兆會讓買賣超失真（自營商 -61 億 → -0.01 兆）。
  // 合計＝外資＋投信＋自營商，上方「區間累計」卡片也有；每日照舊 5 欄
  const ms = _itMSlice
  const who = _itSt.period === 'm' ? _IT_WHO.filter(w => w.k !== 'total') : _IT_WHO
  const net = v => { const yi = v / _IT_YI; return { v: mtYi(yi, true), cls: itCls(mtYiSign(yi)) } }
  const mrows = rows.map(r => [r.p, ...who.map(w => {
    const x = r.v[w.k]
    return ms === 'net' ? net(x.n) : mtYi(x[ms] / _IT_YI)
  })])
  mtRender('it-mtable', [first, ...who.map(w => w.n)], _itSt.period === 'd' ? mtYearGroups(mrows) : mrows)
}
let _itMSlice = 'net'   // 手機表格「顯示」：net 買賣超／b 買進／s 賣出

// 匯出：完整的元（整數），不換算成億、不捨入
function itExport(i0, i1, period) {
  const rows = itPeriodRows(period).slice(i0, i1 + 1).reverse()
  const first = period === 'd' ? '日期' : '月份'
  const net = _itSt.show === 'net'
  const headers = [first, ..._IT_WHO.flatMap(w => net ? [`${w.n}買賣超 (元)`]
    : [`${w.n}買進 (元)`, `${w.n}賣出 (元)`, `${w.n}買賣超 (元)`])]
  const data = rows.map(r => [r.p, ..._IT_WHO.flatMap(w => {
    const x = r.v[w.k]
    return net ? [x.n] : [x.b, x.s, x.n]
  })])
  exportTableXlsx(xlsxFilename(['法人買賣超金額', _IT_MARKET_NAME[_itSt.bMarket], net ? '買賣超' : '買進賣出',
    period === 'd' ? '每日' : '每月'], rows[rows.length - 1].p, rows[0].p), '逐期資料', headers, data)
}

// ── 控制項 ───────────────────────────────────────────────────────────────────

function itBindScope(id, key, cb) {
  // 手機版換成下拉、並排一行由共用的 initPanelFilters（dropdown-select.js）處理，這裡只管按鈕
  const g = document.getElementById(id)
  if (!g || g.dataset.bound) return
  g.dataset.bound = '1'
  g.querySelectorAll('button[data-v]').forEach(b => b.addEventListener('click', () => {
    g.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b))
    _itSt[key] = b.dataset.v
    if (_itMK) cb()
  }))
}

function itInitControls() {
  itBindScope('it-kmarket', 'kMarket', itRenderKpis)
  itBindScope('it-tmarket', 'tMarket', () => { itDrawChart(); itRenderSum() })
  itBindScope('it-who', 'who', itDrawChart)
  itBindScope('it-range', 'range', () => { itDrawChart(); itRenderSum() })
  itBindScope('it-bmarket', 'bMarket', itRenderTable)
  itBindScope('it-period', 'period', () => { itFillLimit(); itRenderTable() })
  itBindScope('it-show', 'show', itRenderTable)
  mtBindSlice('it-mslice', v => { _itMSlice = v; if (_itMK) itRenderTable() })
  const sel = document.getElementById('it-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    itFillLimit()
    sel.addEventListener('change', e => { _itSt.n = +e.target.value; itRenderTable() })
    downloadMenu('it-export-btn', {
      periods: { d: '每日', m: '每月' }, period: () => _itSt.period,
      labels: q => itPeriodRows(q).map(r => r.p),
      shown: () => { const n = itPeriodRows().length; return [_itSt.n ? Math.max(0, n - _itSt.n) : 0, n - 1] },
      meta: () => `${_IT_MARKET_NAME[_itSt.bMarket]} · ${_itSt.show === 'net' ? '買賣超' : '買進賣出'}`, save: itExport,
    })
  }
}

function itRenderAll() { itRenderKpis(); itDrawChart(); itRenderSum(); itRenderTable() }

// 主題切換：顏色讀 CSS token，要重畫；手機／電腦切換時卡片的買賣金額格式不同
document.addEventListener('themechange', () => { if (_itMK) { itRenderKpis(); itDrawChart(); itRenderSum() } })
window.matchMedia('(max-width:768px)').addEventListener('change', () => { if (_itMK) itRenderKpis() })

// ── 檢查更新／載入／抓取 ──────────────────────────────────────────────────────

async function itCheckUpdate() {
  const d = await checkUpdateStatus('it-update-status', '/api/institutional-trading/check-update', itStartFetch)
  if (!d) return
  _itMissing = d.missing || []
}

async function itLoadTrend() {
  try {
    const d = await fetch('/api/institutional-trading/trend').then(r => r.json())
    if (!d.ok) return false
    _itMK = itBuild(d)
    if (!_itMK.all.length && !_itMK.twse.length && !_itMK.tpex.length) return false
    itShowState('it-content')
    itRenderAll()
    return true
  } catch { return false }
}

async function itStartFetch() {
  if (_itFetching || _itMissing.length === 0) return
  _itFetching = true
  renderStatusBadge('it-update-status', 'fetching', { text: '補抓中，請稍候' })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'institutional_trading' }),
    }).then(r => r.json())
    _itFetching = false
    if (d.ok) {
      // 抓完重新檢查：fetch-batch 來源失敗時照樣回 ok（app-lifecycle「踩過的坑」）
      window.Boot?.fetchTried('it-update-status', d.results)
      await itCheckUpdate()
      const ok = await itLoadTrend()
      if (!ok) itShowState('it-state-empty')
    } else {
      renderStatusBadge('it-update-status', 'error', { onRetry: itStartFetch })
    }
  } catch {
    _itFetching = false
    renderStatusBadge('it-update-status', 'error', { onRetry: itStartFetch })
  }
}

// ── 開場流程（照抄 sfb_margin.js 結尾，見 app-lifecycle） ─────────────────────

function itPreload() {
  itInitControls()
  if (!_itPreloading) {
    _itInited = true
    _itPreloading = (() => {
      itShowState('it-state-loading')
      return fetch('/api/institutional-trading/latest-cached').then(r => r.json()).then(async d => {
        if (!d.ok || !(await itLoadTrend())) itShowState('it-state-empty')
      }).catch(() => itShowState('it-state-empty'))
    })()
  }
  return _itPreloading
}

const _itOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _itOrigSelect(id)
  if (id !== 'institutional_trading') return
  itPreload()
  if (_itChart) requestAnimationFrame(() => _itChart.resize())
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('institutional_trading', itCheckUpdate)
  else itCheckUpdate()
}

window.Boot?.register('institutional_trading', {
  badge: 'it-update-status',
  preload: itPreload,
  check: itCheckUpdate,
  fetch: itStartFetch,
})

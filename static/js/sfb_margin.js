// ══════════════════════════════════════════════════════════════════════════════
// 信用交易統計 (sfb_margin)
//
// 比照 investor_account_openings / securities_deposits /
// sfb_investor_structure / sfb_sbl / investor_agegroup / sbk_dca 的儀表板
// 視覺語言。純儀表板（沒有「管理」
// 分頁），抓資料走右上角狀態標籤。趨勢圖用 Chart.js，KPI 卡 sparkline 是
// 手刻 SVG。原始資料單位是十億元，融資／融券／資券相抵三個 KPI／表格欄位
// 顯示都換算成億元（×10）。
// ══════════════════════════════════════════════════════════════════════════════

const _SFM_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"
const SFM_DO  = 'day_offset_of_margin_purchasing_and_short_selling'   // 資券相抵（當沖）欄位名

function _sfmVar(name) {
  const el = document.getElementById('panel-sfb_margin')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
function sfmThemeColors() {
  return {
    c1: _sfmVar('--sfm-cat-1'), c2: _sfmVar('--sfm-cat-2'), c3: _sfmVar('--sfm-cat-3'),
    grid: _sfmVar('--sfm-grid'), ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    surface: _sfmVar('--sfm-surface'), border: _sfmVar('--sfm-border-hair'),
    txt: _sfmVar('--sfm-text-primary'), txt2: _sfmVar('--sfm-text-secondary'),
  }
}

// KPI 三類——融資／融券沿用這個模組原本就在用的藍／粉紅，資券相抵是
// 第三類，用綠。顯示順序：融資／融券／資券相抵（跟色彩識別
// cls/var 綁在類別本身，不綁順序，所以調換順序不影響配色）。
const SFM_CATS = [
  { key: 'mp', label: '融資買進', cls: 'sfm-kpi-k1', var: '--sfm-cat-1', valField: 'margin_purchasing' },
  { key: 'ss', label: '融券賣出', cls: 'sfm-kpi-k3', var: '--sfm-cat-3', valField: 'short_selling' },
  { key: 'do', label: '資券相抵', cls: 'sfm-kpi-k2', var: '--sfm-cat-2', valField: SFM_DO },
]

let _sfmMissing    = []
let _sfmFetching   = false
let _sfmTrend      = null
let _sfmChart      = null
let _sfmMetric     = 'val'       // 'val' | 'ratio'
let _sfmRange      = 12          // 12 | 24 | 36
let _sfmTableMkt   = 'combined'  // 'combined' | 'twse' | 'tpex'
let _sfmTableLimit = 12
let _sfmInited     = false

// ── Formatters ────────────────────────────────────────────────────────────────

function sfmFmtPeriod(p) { return p.slice(0, 4) + '/' + p.slice(4) }

// 原始值單位十億元，×10 換算成億元
function sfmFmtYi(n) {
  if (n == null) return '-'
  return (n * 10).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function sfmFmtN(n) {
  if (n == null) return '-'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
// 表格儲存格帶單位（`1,234.56 億`、`1,234.56 百萬股`），缺值只顯示 `-`
// 融資餘額的原始值跟交易值一樣是十億元（用 sfmCellYi）；只有融券餘額是百萬股
function sfmCellYi(n) { return n == null ? '-' : sfmFmtYi(n) + ' 億' }
function sfmCellN(n)  { return n == null ? '-' : sfmFmtN(n) + ' 百萬股' }
function sfmFmtPct(r) {
  if (r == null) return '-'
  return (r * 100).toFixed(2) + '%'
}
function sfmDeltaCls(v) { return v == null || v === 0 ? 'nc' : v > 0 ? 'up' : 'dn' }
function sfmDeltaArrow(v) { return v == null || v === 0 ? '–' : v > 0 ? '▲' : '▼' }
function sfmDelta(arr, i) {
  return (i > 0 && arr[i] != null && arr[i - 1] != null) ? arr[i] - arr[i - 1] : null
}

// ── State banners ────────────────────────────────────────────────────────────

function sfmShowState(which) {
  const map = {
    'sfm-state-loading': 'flex', 'sfm-state-empty': 'flex',
    'sfm-state-error': 'flex', 'sfm-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sfmCheckUpdate() {
  const d = await checkUpdateStatus('sfm-update-status', '/api/sfb-margin/check-update', sfmStartFetch)
  if (!d) return
  _sfmMissing = d.missing || []
}

async function sfmStartFetch() {
  if (_sfmFetching || _sfmMissing.length === 0) return
  _sfmFetching = true
  renderStatusBadge('sfm-update-status', 'fetching', { total: _sfmMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sfb_margin' }),
    }).then(r => r.json())
    _sfmFetching = false
    if (d.ok) {
      _sfmTrend = null
      _sfmChart?.destroy(); _sfmChart = null
      await sfmCheckUpdate()
      await sfmLoadTrend()
      sfmShowState('sfm-content')
    } else {
      renderStatusBadge('sfm-update-status', 'error', { onRetry: sfmStartFetch })
    }
  } catch {
    _sfmFetching = false
    renderStatusBadge('sfm-update-status', 'error', { onRetry: sfmStartFetch })
  }
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function sfmLoadTrend() {
  try {
    const d = await fetch('/api/sfb-margin/trend').then(r => r.json())
    if (d.ok) { _sfmTrend = d; sfmRenderAll() }
  } catch {}
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sfmInitToggles() {
  const mt = document.getElementById('sfm-metric-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.sfm-toggle-btn'); if (!b) return
      _sfmMetric = b.dataset.v
      mt.querySelectorAll('.sfm-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sfmDrawChart()
    })
  }
  const rt = document.getElementById('sfm-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.sfm-toggle-btn'); if (!b) return
      _sfmRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.sfm-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sfmDrawChart()
    })
  }
  const mkt = document.getElementById('sfm-table-mkt')
  if (mkt && !mkt.dataset.bound) {
    mkt.dataset.bound = '1'
    mkt.addEventListener('click', e => {
      const b = e.target.closest('.sfm-toggle-btn'); if (!b) return
      _sfmTableMkt = b.dataset.v
      mkt.querySelectorAll('.sfm-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sfmRenderTable()
    })
  }
}

function sfmInitTableControls() {
  mtBindSlice('sfm-mslice', v => { _sfmMSlice = v; sfmRenderTable() })
  const sel = document.getElementById('sfm-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => { _sfmTableLimit = parseInt(e.target.value, 10); sfmRenderTable() })
  }
  const btn = document.getElementById('sfm-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sfmExportTableXlsx)
  }
}

// ── KPI row ──────────────────────────────────────────────────────────────────

function sfmRenderKPI() {
  const d = _sfmTrend; if (!d || !d.labels.length) return
  const n = d.labels.length, i = n - 1
  const el = document.getElementById('sfm-kpi-row')
  el.innerHTML = ''
  SFM_CATS.forEach(cat => {
    const valArr = d.combined[cat.valField] || []
    const v = valArr[i], vDlt = sfmDelta(valArr, i)
    const color = _sfmVar(cat.var)
    const spark = valArr.slice(-24)
    const sparkLabels = d.labels.slice(-24)

    const div = document.createElement('div')
    div.className = `sfm-kpi ${cat.cls}`
    div.innerHTML = `
      <div class="sfm-kpi-label">${cat.label}</div>
      <div class="sfm-kpi-sub">當月成交值</div>
      <div class="sfm-kpi-value-row">
        <span class="sfm-kpi-value">${sfmFmtYi(v)}</span>
        <span class="sfm-kpi-unit">億</span>
        <span class="sfm-kpi-delta ${sfmDeltaCls(vDlt)}">${sfmDeltaArrow(vDlt)} ${vDlt == null ? '-' : (vDlt > 0 ? '+' : '−') + sfmFmtYi(Math.abs(vDlt))}</span>
      </div>
      <div class="sfm-kpi-spark-wrap"></div>
      <div class="sfm-kpi-range"><span>${sparkLabels[0] || ''}</span><span>${sparkLabels[sparkLabels.length - 1] || ''}</span></div>`
    div.querySelector('.sfm-kpi-spark-wrap').append(sfmBuildSpark(spark, sparkLabels, color))
    el.appendChild(div)
  })
}

function sfmBuildSpark(vals, labels, color) {
  const ns = 'http://www.w3.org/2000/svg'
  const wrap = document.createElement('div')
  wrap.style.position = 'relative'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'sfm-kpi-spark')
  svg.setAttribute('viewBox', '0 0 100 30')
  svg.setAttribute('preserveAspectRatio', 'none')

  const clean = vals.map(v => v == null ? 0 : v)
  const mn = Math.min(...clean), mx = Math.max(...clean), span = (mx - mn) || 1
  const pts = clean.map((v, i) => {
    const x = clean.length > 1 ? (i / (clean.length - 1)) * 100 : 50
    const y = 28 - ((v - mn) / span) * 24
    return [x, y]
  })
  const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')
  const fill = line + ' L100,30 L0,30 Z'
  const fillEl = document.createElementNS(ns, 'path')
  fillEl.setAttribute('class', 'sfm-fill'); fillEl.setAttribute('d', fill)
  fillEl.setAttribute('fill', color); fillEl.style.opacity = '.12'
  const lineEl = document.createElementNS(ns, 'path')
  lineEl.setAttribute('class', 'sfm-line'); lineEl.setAttribute('d', line)
  lineEl.setAttribute('stroke', color)
  svg.append(fillEl, lineEl)

  const last = pts[pts.length - 1]
  const endDot = document.createElement('div')
  endDot.className = 'sfm-kpi-dot-el sfm-kpi-dot-end'
  endDot.style.background = color
  endDot.style.left = `${last[0]}%`; endDot.style.top = `${(last[1] / 30) * 100}%`
  const dot = document.createElement('div')
  dot.className = 'sfm-kpi-dot-el'; dot.style.background = color
  const tip = document.createElement('div')
  tip.className = 'sfm-kpi-tooltip'

  svg.addEventListener('pointermove', e => {
    const rect = svg.getBoundingClientRect()
    const frac = rect.width ? (e.clientX - rect.left) / rect.width : 0
    let idx = Math.round(frac * (pts.length - 1))
    idx = Math.max(0, Math.min(pts.length - 1, idx))
    const [px, py] = pts[idx]
    dot.style.left = `${px}%`; dot.style.top = `${(py / 30) * 100}%`; dot.style.opacity = '1'
    tip.innerHTML = `<span class="tt-m">${labels[idx]}</span><span class="tt-v">${sfmFmtYi(vals[idx])} 億</span>`
    tip.style.left = `${(px / 100) * rect.width}px`
    tip.classList.add('show')
  })
  svg.addEventListener('pointerleave', () => { dot.style.opacity = '0'; tip.classList.remove('show') })
  wrap.append(svg, endDot, dot, tip)
  return wrap
}

// ── Trend chart (Chart.js) — 融資買進 vs 融券賣出，合計市場 ───────────────────

function sfmDrawChart() {
  if (!_sfmTrend) return
  const d = _sfmTrend
  const clr = sfmThemeColors()
  const mkt = d.combined
  const isVal = _sfmMetric === 'val'
  // 金額：原始單位十億元，×10 換成億元；比率：×100 換成 %
  const conv = isVal ? (v => v == null ? null : v * 10) : (v => v == null ? null : v * 100)
  const n = _sfmRange > 0 ? _sfmRange : d.labels.length
  const col = key => mkt[key].map(conv).slice(-n)
  _sfmChart = tsDrawChart(_sfmChart, {
    canvas: document.getElementById('sfm-chart'),
    labels: d.labels.slice(-n),
    series: [
      { label: '融資買進', color: clr.c1, data: col(isVal ? 'margin_purchasing' : 'margin_purchasing_ratio') },
      { label: '融券賣出', color: clr.c3, data: col(isVal ? 'short_selling' : 'short_selling_ratio') },
    ],
    unit: isVal ? '億' : '%',
  })
}

document.addEventListener('themechange', () => { if (_sfmTrend) sfmRenderAll() })

// ── Detail table ────────────────────────────────────────────────────────────

function sfmTableStartIdx(n) {
  return _sfmTableLimit > 0 ? Math.max(0, n - _sfmTableLimit) : 0
}

function sfmRenderTable() {
  if (!_sfmTrend) return
  const mkt = _sfmTrend[_sfmTableMkt]
  if (!mkt) return
  const labels = _sfmTrend.labels
  const n = labels.length
  const start = sfmTableStartIdx(n)
  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    rows += `<tr>
      <td class="sfm-td-period">${labels[i]}</td>
      <td>${sfmCellYi(mkt.total_trading_value?.[i])}</td>
      <td class="sfm-grp-sep">${sfmCellYi(mkt.margin_purchasing?.[i])}</td>
      <td class="dt-share">${sfmFmtPct(mkt.margin_purchasing_ratio?.[i])}</td>
      <td>${sfmCellYi(mkt.balance_of_margin_purchasing?.[i])}</td>
      <td class="sfm-grp-sep">${sfmCellYi(mkt.short_selling?.[i])}</td>
      <td class="dt-share">${sfmFmtPct(mkt.short_selling_ratio?.[i])}</td>
      <td>${sfmCellN(mkt.balance_of_short_selling?.[i])}</td>
      <td class="sfm-grp-sep">${sfmCellYi(mkt[SFM_DO]?.[i])}</td>
      <td class="dt-share">${sfmFmtPct(mkt[SFM_DO + '_ratio']?.[i])}</td>
    </tr>`
  }
  const tbody = document.getElementById('sfm-tbody')
  if (tbody) tbody.innerHTML = rows

  // 手機版（mobile-table.js）：融資／融券／資券相抵並排，「顯示」切交易值／佔比／餘額（方案 A）
  const yi = v => mtYi(v == null ? null : v * 10)   // 原始單位十億元 → 整數億
  const cols = {
    val: [['總成交值', '', 'total_trading_value', yi], ['融資', 'sfm-uc1', 'margin_purchasing', yi],
          ['融券', 'sfm-uc3', 'short_selling', yi], ['資券相抵', 'sfm-uc2', SFM_DO, yi]],
    pct: [['融資', 'sfm-uc1', 'margin_purchasing_ratio', sfmFmtPct, 'dt-share'], ['融券', 'sfm-uc3', 'short_selling_ratio', sfmFmtPct, 'dt-share'],
          ['資券相抵', 'sfm-uc2', SFM_DO + '_ratio', sfmFmtPct, 'dt-share']],
    bal: [['融資', 'sfm-uc1', 'balance_of_margin_purchasing', yi], ['融券', 'sfm-uc3', 'balance_of_short_selling', sfmCellN]],
  }[_sfmMSlice]
  const mrows = []
  for (let i = n - 1; i >= start; i--) mrows.push([labels[i], ...cols.map(([, , key, fmt, cls]) => ({ v: fmt(mkt[key]?.[i]), cls }))])
  mtRender('sfm-mtable', ['月份', ...cols.map(([v, cls]) => ({ v, cls }))], mrows)
}
let _sfmMSlice = 'val'   // 手機表格「顯示」：val 交易值／pct 佔比／bal 餘額

function sfmExportTableXlsx() {
  if (!_sfmTrend) return
  const mkt = _sfmTrend[_sfmTableMkt]
  if (!mkt) return
  const labels = _sfmTrend.labels
  const n = labels.length
  const start = sfmTableStartIdx(n)
  const headers = [
    '月份', '總成交值(億)', '融資交易(億)', '融資佔比', '融資餘額(億)',
    '融券交易(億)', '融券佔比', '融券餘額(百萬股)', '資券相抵(億)', '資券相抵佔比',
  ]
  const yi  = v => v != null ? +(v * 10).toFixed(2) : ''
  const pct = v => v != null ? +(v * 100).toFixed(2) : ''
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    dataRows.push([
      labels[i],
      yi(mkt.total_trading_value?.[i]),
      yi(mkt.margin_purchasing?.[i]), pct(mkt.margin_purchasing_ratio?.[i]),
      yi(mkt.balance_of_margin_purchasing?.[i]),
      yi(mkt.short_selling?.[i]), pct(mkt.short_selling_ratio?.[i]),
      mkt.balance_of_short_selling?.[i] ?? '',
      yi(mkt[SFM_DO]?.[i]), pct(mkt[SFM_DO + '_ratio']?.[i]),
    ])
  }
  const mktLabel = { combined: '合計', twse: '上市', tpex: '上櫃' }[_sfmTableMkt]
  exportTableXlsx(xlsxFilename(['信用交易', mktLabel], labels[start], labels[n - 1]), '逐期資料', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function sfmRenderAll() {
  if (!_sfmTrend) return
  sfmRenderKPI()
  sfmDrawChart()
  sfmRenderTable()
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sfmPreloading = null
function sfmPreload() {
  sfmInitToggles()
  sfmInitTableControls()
  if (!_sfmPreloading) {
    _sfmInited = true
    _sfmPreloading = (() => {
      sfmShowState('sfm-state-loading')
      return fetch('/api/sfb-margin/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sfmLoadTrend()
          sfmShowState('sfm-content')
        } else {
          sfmShowState('sfm-state-empty')
        }
      }).catch(() => sfmShowState('sfm-state-empty'))
    })()
  }
  return _sfmPreloading
}

const _sfmOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sfmOrigSelect(id)
  if (id !== 'sfb_margin') return
  sfmPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sfb_margin', sfmCheckUpdate)
  else sfmCheckUpdate()
}

window.Boot?.register('sfb_margin', {
  badge: 'sfm-update-status',
  preload: sfmPreload,
  check: sfmCheckUpdate,
  fetch: sfmStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 複委託定額定股 (sbk_dca)
//
// 路線 B — 比照 investor_account_openings / securities_deposits /
// sfb_investor_structure / sfb_sbl / investor_agegroup 的儀表板視覺語言。
// 純儀表板（沒有「管理」分頁），抓資料走右上角狀態標籤。趨勢圖用 Chart.js，
// KPI 卡 sparkline 是手刻 SVG。
// ══════════════════════════════════════════════════════════════════════════════

const _SDCA_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function _sdcaVar(name) {
  const el = document.getElementById('panel-sbk_dca')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
function sdcaThemeColors() {
  return {
    c1: _sdcaVar('--sdca-cat-1'), c2: _sdcaVar('--sdca-cat-2'), c3: _sdcaVar('--sdca-cat-3'),
    grid: _sdcaVar('--sdca-grid'), ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    surface: _sdcaVar('--sdca-surface'), border: _sdcaVar('--sdca-border-hair'),
    txt: _sdcaVar('--sdca-text-primary'), txt2: _sdcaVar('--sdca-text-secondary'),
  }
}

const SDCA_CATS = [
  { key: 'dcs',  label: '定期定股',     cls: 'sdca-kpi-k1', var: '--sdca-cat-1' },
  { key: 'dca',  label: '定期定額',     cls: 'sdca-kpi-k2', var: '--sdca-cat-2' },
  { key: 'dca3', label: '定期定額（投顧合作）', cls: 'sdca-kpi-k3', var: '--sdca-cat-3' },
]

let _sdcaMissing   = []
let _sdcaFetching  = false
let _sdcaTrend     = null
let _sdcaChart     = null
let _sdcaMetric    = 'amt'   // 'amt' | 'accts'
let _sdcaRange     = 12      // 12 | 24 | 36（月）
let _sdcaTableLimit = 12
let _sdcaInited    = false

// ── Formatters ────────────────────────────────────────────────────────────────

function sdcaFmtAmt(n) {
  if (n == null) return '-'
  const sign = n < 0 ? '−' : ''
  const abs = Math.abs(n)
  if (abs >= 1e8) return sign + (abs / 1e8).toFixed(2) + ' 億'
  if (abs >= 1e4) return sign + (abs / 1e4).toFixed(1) + ' 萬'
  return (n).toLocaleString('zh-TW')
}
function sdcaFmtAccts(n) { return n == null ? '-' : Math.round(n).toLocaleString('zh-TW') }
function sdcaDeltaCls(v) { return v == null || v === 0 ? 'nc' : v > 0 ? 'up' : 'dn' }
function sdcaDeltaArrow(v) { return v == null || v === 0 ? '–' : v > 0 ? '▲' : '▼' }
function sdcaDelta(arr, i) {
  return (i > 0 && arr[i] != null && arr[i - 1] != null) ? arr[i] - arr[i - 1] : null
}

// ── State banners ────────────────────────────────────────────────────────────

function sdcaShowState(which) {
  const map = {
    'sdca-state-loading': 'flex', 'sdca-state-empty': 'flex',
    'sdca-state-error': 'flex', 'sdca-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sdcaCheckUpdate() {
  const d = await checkUpdateStatus('sdca-update-status', '/api/sbk-dca/check-update', sdcaStartFetch)
  if (!d) return
  _sdcaMissing = d.missing || []
}

async function sdcaStartFetch() {
  if (_sdcaFetching || _sdcaMissing.length === 0) return
  _sdcaFetching = true
  renderStatusBadge('sdca-update-status', 'fetching', { total: _sdcaMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sbk_dca' }),
    }).then(r => r.json())
    _sdcaFetching = false
    if (d.ok) {
      _sdcaTrend = null
      _sdcaChart?.destroy(); _sdcaChart = null
      await sdcaCheckUpdate()
      await sdcaLoadTrend()
      sdcaShowState('sdca-content')
    } else {
      renderStatusBadge('sdca-update-status', 'error', { onRetry: sdcaStartFetch })
    }
  } catch {
    _sdcaFetching = false
    renderStatusBadge('sdca-update-status', 'error', { onRetry: sdcaStartFetch })
  }
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function sdcaLoadTrend() {
  try {
    const d = await fetch('/api/sbk-dca/trend').then(r => r.json())
    if (d.ok) { _sdcaTrend = d; sdcaRenderAll() }
  } catch {}
}

// column accessors — trend response uses dcs_/dca_/dca3_ + _accts/_amt
function sdcaCol(key, metric) {
  const k = key === 'dca3' ? 'dca3' : key
  return _sdcaTrend[`${k}_${metric === 'amt' ? 'amt' : 'accts'}`] || []
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sdcaInitToggles() {
  const mt = document.getElementById('sdca-metric-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.sdca-toggle-btn'); if (!b) return
      _sdcaMetric = b.dataset.v
      mt.querySelectorAll('.sdca-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sdcaDrawChart()
    })
  }
  const rt = document.getElementById('sdca-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.sdca-toggle-btn'); if (!b) return
      _sdcaRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.sdca-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sdcaDrawChart()
    })
  }
}

function sdcaInitTableControls() {
  mtBindSlice('sdca-mslice', v => { _sdcaMSlice = v; sdcaRenderTable() })
  const sel = document.getElementById('sdca-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => { _sdcaTableLimit = parseInt(e.target.value, 10); sdcaRenderTable() })
  }
  const btn = document.getElementById('sdca-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sdcaExportTableXlsx)
  }
}

// ── KPI row ──────────────────────────────────────────────────────────────────

function sdcaRenderKPI() {
  const d = _sdcaTrend; if (!d || !d.labels.length) return
  const n = d.labels.length, i = n - 1
  const el = document.getElementById('sdca-kpi-row')
  el.innerHTML = ''
  SDCA_CATS.forEach(cat => {
    const accts = sdcaCol(cat.key, 'accts')
    const amt = sdcaCol(cat.key, 'amt')
    const v = accts[i], dlt = sdcaDelta(accts, i)
    const amtV = amt[i], amtDlt = sdcaDelta(amt, i)
    const color = _sdcaVar(cat.var)
    const spark = accts.slice(-24)
    const sparkLabels = d.labels.slice(-24)

    const div = document.createElement('div')
    div.className = `sdca-kpi ${cat.cls}`
    div.innerHTML = `
      <div class="sdca-kpi-label">${cat.label}</div>
      <div class="sdca-kpi-sub">累計戶數</div>
      <div class="sdca-kpi-value-row">
        <span class="sdca-kpi-value">${sdcaFmtAccts(v)}</span>
        <span class="sdca-kpi-unit">戶</span>
        <span class="sdca-kpi-delta ${sdcaDeltaCls(dlt)}">${sdcaDeltaArrow(dlt)} ${dlt == null ? '-' : (dlt > 0 ? '+' : '−') + Math.abs(dlt).toLocaleString('zh-TW')}</span>
      </div>
      <div class="sdca-kpi-spark-wrap"></div>
      <div class="sdca-kpi-foot">
        <span>當月成交 <span class="fv">${sdcaFmtAmt(amtV)}</span></span>
        <span class="sdca-kpi-delta ${sdcaDeltaCls(amtDlt)}">${sdcaDeltaArrow(amtDlt)} ${amtDlt == null ? '-' : (amtDlt > 0 ? '+' : '−') + sdcaFmtAmt(Math.abs(amtDlt))}</span>
      </div>`
    div.querySelector('.sdca-kpi-spark-wrap').append(sdcaBuildSpark(spark, sparkLabels, color))
    el.appendChild(div)
  })
}

function sdcaBuildSpark(vals, labels, color) {
  const ns = 'http://www.w3.org/2000/svg'
  const wrap = document.createElement('div')
  wrap.style.position = 'relative'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('class', 'sdca-kpi-spark')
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
  fillEl.setAttribute('class', 'sdca-fill'); fillEl.setAttribute('d', fill)
  fillEl.setAttribute('fill', color); fillEl.style.opacity = '.12'
  const lineEl = document.createElementNS(ns, 'path')
  lineEl.setAttribute('class', 'sdca-line'); lineEl.setAttribute('d', line)
  lineEl.setAttribute('stroke', color)
  svg.append(fillEl, lineEl)

  const last = pts[pts.length - 1]
  const endDot = document.createElement('div')
  endDot.className = 'sdca-kpi-dot-el sdca-kpi-dot-end'
  endDot.style.background = color
  endDot.style.left = `${last[0]}%`; endDot.style.top = `${(last[1] / 30) * 100}%`
  const dot = document.createElement('div')
  dot.className = 'sdca-kpi-dot-el'; dot.style.background = color
  const tip = document.createElement('div')
  tip.className = 'sdca-kpi-tooltip'

  svg.addEventListener('pointermove', e => {
    const rect = svg.getBoundingClientRect()
    const frac = rect.width ? (e.clientX - rect.left) / rect.width : 0
    let idx = Math.round(frac * (pts.length - 1))
    idx = Math.max(0, Math.min(pts.length - 1, idx))
    const [px, py] = pts[idx]
    dot.style.left = `${px}%`; dot.style.top = `${(py / 30) * 100}%`; dot.style.opacity = '1'
    tip.innerHTML = `<span class="tt-m">${labels[idx]}</span><span class="tt-v">${sdcaFmtAccts(vals[idx])} 戶</span>`
    tip.style.left = `${(px / 100) * rect.width}px`
    tip.classList.add('show')
  })
  svg.addEventListener('pointerleave', () => { dot.style.opacity = '0'; tip.classList.remove('show') })
  wrap.append(svg, endDot, dot, tip)
  return wrap
}

// ── Trend chart (Chart.js) ───────────────────────────────────────────────────

function sdcaDrawChart() {
  if (!_sdcaTrend) return
  const d = _sdcaTrend
  const clr = sdcaThemeColors()
  const isAmt = _sdcaMetric === 'amt'
  const n = _sdcaRange > 0 ? _sdcaRange : d.labels.length
  // 成交金額原始單位是元，畫圖換成億（刻度「80 億」）；tooltip 換回元交給 sdcaFmtAmt 自己挑億／萬
  const k = isAmt ? 1e-8 : 1
  _sdcaChart = tsDrawChart(_sdcaChart, {
    canvas: document.getElementById('sdca-chart'),
    labels: d.labels.slice(-n),
    series: SDCA_CATS.map((cat, ci) => ({
      label: cat.label,
      color: [clr.c1, clr.c2, clr.c3][ci],
      data: sdcaCol(cat.key, _sdcaMetric).slice(-n).map(v => v == null ? null : v * k),
    })),
    unit: isAmt ? '億' : '戶',
    fmtTip: isAmt ? (v => v == null ? '-' : sdcaFmtAmt(v * 1e8)) : (v => sdcaFmtAccts(v) + ' 戶'),
  })
}

document.addEventListener('themechange', () => { if (_sdcaTrend) sdcaRenderAll() })

// ── Detail table ────────────────────────────────────────────────────────────

function sdcaTableStartIdx(n) {
  return _sdcaTableLimit > 0 ? Math.max(0, n - _sdcaTableLimit) : 0
}

function sdcaRenderTable() {
  if (!_sdcaTrend) return
  const d = _sdcaTrend
  const n = d.labels.length
  const start = sdcaTableStartIdx(n)
  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    rows += `<tr><td class="sdca-td-period">${d.labels[i]}</td>` + SDCA_CATS.map(cat =>
      `<td class="sdca-grp-sep">${sdcaFmtAccts(sdcaCol(cat.key, 'accts')[i])}</td>` +
      `<td>${sdcaFmtAmt(sdcaCol(cat.key, 'amt')[i])}</td>`
    ).join('') + `</tr>`
  }
  const tbody = document.getElementById('sdca-tbody')
  if (tbody) tbody.innerHTML = rows
  dtSetMeta('sdca-tbl-meta', d.labels, start, l => l)  // 標題旁的區間＋筆數（data-table.js）

  // 手機版（mobile-table.js）：7 欄切成兩個切面，「顯示」切累計戶數／成交金額，三類並排。
  // 成交金額沿用 sdcaFmtAmt（自己挑億／萬）：這個模組金額小（7.11 億、533.3 萬），整數億會失真
  const metric = _sdcaMSlice
  const mrows = []
  for (let i = n - 1; i >= start; i--) {
    mrows.push([d.labels[i], ...SDCA_CATS.map(cat => {
      const v = sdcaCol(cat.key, metric)[i]
      return metric === 'amt' ? sdcaFmtAmt(v) : sdcaFmtAccts(v)
    })])
  }
  mtRender('sdca-mtable', ['月份', ...SDCA_CATS.map((cat, ci) =>
    ({ v: cat.key === 'dca3' ? '投顧合作' : cat.label, cls: `sdca-uc${ci + 1}` }))], mrows)
}
let _sdcaMSlice = 'accts'   // 手機表格「顯示」：accts 累計戶數／amt 成交金額

function sdcaExportTableXlsx() {
  if (!_sdcaTrend) return
  const d = _sdcaTrend
  const n = d.labels.length
  const start = sdcaTableStartIdx(n)
  const headers = ['月份']
  SDCA_CATS.forEach(c => { headers.push(`${c.label} 累計戶數`, `${c.label} 成交金額`) })
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    const row = [d.labels[i]]
    SDCA_CATS.forEach(cat => {
      row.push(sdcaCol(cat.key, 'accts')[i] ?? '', sdcaCol(cat.key, 'amt')[i] ?? '')
    })
    dataRows.push(row)
  }
  exportTableXlsx(xlsxFilename(['複委託定額定股'], d.labels[start], d.labels[n - 1]), '明細', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function sdcaRenderAll() {
  if (!_sdcaTrend) return
  sdcaRenderKPI()
  sdcaDrawChart()
  sdcaRenderTable()
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sdcaPreloading = null
function sdcaPreload() {
  sdcaInitToggles()
  sdcaInitTableControls()
  if (!_sdcaPreloading) {
    _sdcaInited = true
    _sdcaPreloading = (() => {
      sdcaShowState('sdca-state-loading')
      return fetch('/api/sbk-dca/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sdcaLoadTrend()
          sdcaShowState('sdca-content')
        } else {
          sdcaShowState('sdca-state-empty')
        }
      }).catch(() => sdcaShowState('sdca-state-empty'))
    })()
  }
  return _sdcaPreloading
}

const _sdcaOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sdcaOrigSelect(id)
  if (id !== 'sbk_dca') return
  sdcaPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sbk_dca', sdcaCheckUpdate)
  else sdcaCheckUpdate()
}

window.Boot?.register('sbk_dca', {
  badge: 'sdca-update-status',
  preload: sdcaPreload,
  check: sdcaCheckUpdate,
  fetch: sdcaStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 投資人類別成交比重 (sfb_investor_structure)
//
// 版面：走勢圖（結構趨勢，百分比堆疊柱）＋摘要卡（標題「摘要」，右邊寫最新一期），下面逐期資料。
// 頁首的「市場｜期間」管整頁：摘要卡、圖、表格永遠是同一個市場、同一種期間。
// 外國自然人只佔 0.0x%，堆疊柱裡細到看不見，圖上不畫、放 tooltip 跟圖表匯出；
// 摘要卡、表格照樣列出（panel-ui-system「小到畫出來永遠貼在底線的類別不畫在圖上」）。
// ══════════════════════════════════════════════════════════════════════════════

const _SIS_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

// 固定分類順序（堆疊由下往上）：自然人在下、法人在上。n＝色號（--sis-cat-n），
// 顏色跟著類別走，換順序不換顏色
const SIS_CATS = [
  { key: 'domestic_individual', label: '本國自然人', n: 3 },
  { key: 'foreign_individual',  label: '外國自然人', n: 4 },
  { key: 'domestic_juridical',  label: '本國法人',   n: 1 },
  { key: 'foreign_juridical',   label: '僑外法人',   n: 2 },
]

function _sisPanelVar(name) {
  const el = document.getElementById('panel-sfb_investor_structure')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
function _sisCatColor(i) { return _sisPanelVar(`--sis-cat-${SIS_CATS[i].n}`) }

function sisThemeColors() {
  return {
    grid:      _sisPanelVar('--sis-grid'),
    ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    surface:   _sisPanelVar('--sis-surface'),
    crosshair: _sisPanelVar('--sis-text-muted'),
  }
}

let _sisMonthData  = null   // /trend
let _sisYearData   = null   // /annual-trend
let _sisChart      = null
let _sisRange      = 12           // 每月區間：12／24／36 期（預設 12M，同年齡分布）
const SIS_YEAR_MAX = 10           // 每年最多顯示最近 10 年，更早的留在逐期資料表
let _sisMarket     = 'combined'   // 'combined' | 'twse' | 'tpex'
let _sisPeriodType = 'month'      // 'month' | 'year'
let _sisTableLimit = 12           // 表格顯示筆數，跟市場／期間篩選是分開的狀態
let _sisMissing    = []
let _sisFetching   = false
let _sisInited     = false

function _sisCur() { return _sisPeriodType === 'month' ? _sisMonthData : _sisYearData }

// ── Formatters ────────────────────────────────────────────────────────────────

function sisFmtYi(n) {
  if (n == null) return '-'
  return (n * 10).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
// 表格儲存格帶單位（`1,234.56 億`），缺值只顯示 `-`
function sisCellYi(n) { return n == null ? '-' : sisFmtYi(n) + ' 億' }
function sisFmtPct(v) {
  if (v == null) return '-'
  return (v * 100).toFixed(2) + '%'
}
// ── State banners ────────────────────────────────────────────────────────────

function sisShowState(which) {
  const map = {
    'sis-state-loading': 'flex', 'sis-state-empty': 'flex',
    'sis-state-error': 'flex', 'sis-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sisCheckUpdate() {
  const d = await checkUpdateStatus('sis-update-status', '/api/sfb-investor-structure/check-update', sisStartFetch)
  if (!d) return
  _sisMissing = d.missing || []
}

async function sisStartFetch() {
  if (_sisFetching || _sisMissing.length === 0) return
  _sisFetching = true
  renderStatusBadge('sis-update-status', 'fetching', { total: _sisMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sfb_investor_structure' }),
    }).then(r => r.json())
    _sisFetching = false
    if (d.ok) {
      sisInvalidate()
      await sisCheckUpdate()
      await sisReload()
      sisShowState('sis-content')
    } else {
      renderStatusBadge('sis-update-status', 'error', { onRetry: sisStartFetch })
    }
  } catch {
    _sisFetching = false
    renderStatusBadge('sis-update-status', 'error', { onRetry: sisStartFetch })
  }
}

function sisInvalidate() {
  _sisMonthData = null; _sisYearData = null
  _sisChart?.destroy(); _sisChart = null
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function sisLoadTrend() {
  try {
    const d = await fetch('/api/sfb-investor-structure/trend').then(r => r.json())
    if (d.ok) {
      _sisMonthData = d
      if (_sisPeriodType === 'month') sisRenderAll()
    }
  } catch {}
}
async function sisLoadAnnualTrend() {
  try {
    const d = await fetch('/api/sfb-investor-structure/annual-trend').then(r => r.json())
    if (d.ok) {
      _sisYearData = d
      if (_sisPeriodType === 'year') sisRenderAll()
    }
  } catch {}
}
async function sisReload() {
  if (_sisPeriodType === 'year') { if (!_sisYearData) await sisLoadAnnualTrend(); else sisRenderAll() }
  else await sisLoadTrend()
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sisInitToggles() {
  const mkt = document.getElementById('sis-market-toggle')
  if (mkt && !mkt.dataset.bound) {
    mkt.dataset.bound = '1'
    mkt.addEventListener('click', e => {
      const b = e.target.closest('.sis-chip'); if (!b) return
      _sisMarket = b.dataset.v
      mkt.querySelectorAll('.sis-chip').forEach(x => x.classList.toggle('active', x === b))
      sisRenderAll()
    })
  }
  const per = document.getElementById('sis-period-toggle')
  if (per && !per.dataset.bound) {
    per.dataset.bound = '1'
    per.addEventListener('click', e => {
      const b = e.target.closest('.sis-chip'); if (!b) return
      _sisPeriodType = b.dataset.v
      per.querySelectorAll('.sis-chip').forEach(x => x.classList.toggle('active', x === b))
      if (_sisPeriodType === 'year' && !_sisYearData) sisLoadAnnualTrend()
      else sisRenderAll()
    })
  }
  const rt = document.getElementById('sis-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.sis-toggle-btn'); if (!b) return
      _sisRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.sis-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sisRenderTrend()
    })
  }
  const ex = document.getElementById('sis-chart-export-btn')
  if (ex && !ex.dataset.bound) {
    ex.dataset.bound = '1'
    ex.addEventListener('click', sisExportChartXlsx)
  }
}

// ── 摘要卡：標題「摘要」＋右邊最新一期，三列（合計成交金額｜本國自然人、僑外法人｜本國法人、外國自然人） ──
// 佔比增減寫「百分點」、金額增減寫變動率 %（panel-ui-system 第 6 節）
function sisChgPt(a, b) {
  if (a == null || b == null) return '-'
  const r = Number(((a - b) * 100).toFixed(2))
  return r === 0 ? '–' : `<span class="${r > 0 ? 'sis-up' : 'sis-down'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r).toFixed(2)} 百分點</span>`
}
function sisChgPct(a, b) {
  if (a == null || !b) return '-'
  const r = Number(((a / b - 1) * 100).toFixed(2))
  return r === 0 ? '–' : `<span class="${r > 0 ? 'sis-up' : 'sis-down'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r).toFixed(2)}%</span>`
}
// 金額（原始單位跟 sisFmtYi 相同，×10＝億）換成兆、兩位小數
function sisFmtZhao(n) {
  if (n == null) return '-'
  return (n / 1000).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
const SIS_SUMMARY_ORDER = ['domestic_individual', 'foreign_juridical', 'domestic_juridical', 'foreign_individual']   // 佔比由大到小

function sisRenderSummary() {
  const d = _sisCur(); if (!d || !d.labels.length) return
  const m = d[_sisMarket], yr = _sisPeriodType === 'year', n = d.labels.length - 1
  const total = i => SIS_CATS.reduce((s, c) => s + (m[`${c.key}_amt`]?.[i] || 0), 0)
  const partial = yr ? sisPartialYearNote(d.labels[n]) : ''
  const prevName = yr ? `較 ${d.labels[n - 1]} 年` : '較上月'
  // 標題右邊「最新一期 2026/11」；每年的最新一年還沒過完時「最新一期 2026（至 11 月）」
  document.getElementById('sis-summary-meta').textContent = tsSummaryMeta(partial ? `${d.labels[n]}（${partial}）` : d.labels[n], 'month')

  // 合計：每月比上月、去年同月；每年比前一年，今年還沒過完時只寫累計到幾月
  let totNote
  if (partial) totNote = `<span>1 – ${partial.match(/\d+/)[0]} 月累計</span>`
  else {
    totNote = `<span>${prevName} ${n >= 1 ? sisChgPct(total(n), total(n - 1)) : '-'}</span>`
    if (!yr) {
      const j = d.labels.indexOf(`${+d.labels[n].slice(0, 4) - 1}${d.labels[n].slice(4)}`)
      totNote += `<span>較去年同月 ${j >= 0 ? sisChgPct(total(n), total(j)) : '-'}</span>`
    }
  }
  const cell = key => {
    const ci = SIS_CATS.findIndex(c => c.key === key), pct = m[`${key}_pct`] || []
    return `<div class="sis-stat">
      <div class="sis-stat-k"><i style="background:${_sisCatColor(ci)}"></i>${SIS_CATS[ci].label}</div>
      <div class="sis-stat-v">${sisFmtPct(pct[n])}</div>
      <div class="sis-stat-n">${prevName} ${n >= 1 ? sisChgPt(pct[n], pct[n - 1]) : '-'}<br>${sisFmtZhao(m[`${key}_amt`]?.[n])} 兆</div>
    </div>`
  }
  document.getElementById('sis-summary').innerHTML = `<div class="sis-stat wide">
      <div class="sis-stat-k">合計成交金額</div>
      <div class="sis-stat-v">${sisFmtZhao(total(n))}<small>兆</small></div>
      <div class="sis-stat-n">${totNote}</div>
    </div>` + SIS_SUMMARY_ORDER.map(cell).join('')
}

// ── Stacked structure trend (Chart.js) ───────────────────────────────────────

// 最新一年還沒過完時（月資料最新一期不是 12 月），每年最後一根標「至 N 月」
function sisPartialYearNote(year) {
  const m = _sisMonthData?.labels?.at(-1)
  if (!m || m.slice(0, 4) !== String(year) || m.slice(5, 7) === '12') return ''
  return `至 ${+m.slice(5, 7)} 月`
}

// 圖上畫的類別（外國自然人太小，放 tooltip）
const SIS_CHART_CATS = SIS_CATS.filter(c => c.key !== 'foreign_individual')
const SIS_FI = SIS_CATS.find(c => c.key === 'foreign_individual')

function sisChartRange() {
  const d = _sisCur(), n = d.labels.length
  return Math.max(0, n - (_sisPeriodType === 'year' ? SIS_YEAR_MAX : _sisRange))
}

function sisRenderTrend() {
  const d = _sisCur(); if (!d) return
  const mkt = d[_sisMarket]
  const yr = _sisPeriodType === 'year'
  const start = sisChartRange()
  const labels = d.labels.slice(start)
  const rt = document.getElementById('sis-range-toggle')
  if (rt) rt.style.display = yr ? 'none' : ''
  const amts = SIS_CHART_CATS.map(cat => (mkt[`${cat.key}_amt`] || []).slice(start))
  const fiPct = (mkt.foreign_individual_pct || []).slice(start), fiAmt = (mkt.foreign_individual_amt || []).slice(start)
  const last = labels.length - 1
  _sisChart = tsDrawChart(_sisChart, {
    canvas: document.getElementById('sis-chart'),
    legendEl: document.getElementById('sis-legend'),
    kind: 'stackbar',
    labels,
    series: SIS_CHART_CATS.map(cat => ({
      label: cat.label, color: _sisCatColor(SIS_CATS.indexOf(cat)),
      data: (mkt[`${cat.key}_pct`] || []).slice(start).map(v => v != null ? v * 100 : null),
    })),
    unit: '%',
    surface: sisThemeColors().surface,
    connect: yr,
    xSub: yr ? (i => i === last ? sisPartialYearNote(labels[i]) : '') : undefined,
    // 比重後面帶成交金額：「本國法人：10.20%（1,234.56 億）」
    fmtTip: (v, dp) => `${v != null ? tsFmtNum(v, 2) : '-'}%（${sisFmtYi(amts[dp.datasetIndex][dp.dataIndex])} 億）`,
    tipExtra: i => [{ label: SIS_FI.label, text: `${sisFmtPct(fiPct[i])}（${sisFmtYi(fiAmt[i])} 億）` }],
  })
}

// ── Detail table ─────────────────────────────────────────────────────────────

// 表格目前顯示的期間索引起點（依 _sisTableLimit），由 sisRenderTable() 跟
// sisExportTableXlsx() 共用，確保「畫面上看到的」跟「匯出的」筆數一致。
function sisTableStartIdx(n) {
  return _sisTableLimit > 0 ? Math.max(0, n - _sisTableLimit) : 0
}

function sisRenderTable() {
  const d = _sisCur(); if (!d) return
  const mkt = d[_sisMarket]
  const n = d.labels.length
  const start = sisTableStartIdx(n)
  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    rows += `<tr><td class="sis-td-period">${d.labels[i]}</td>` + SIS_CATS.map(cat =>
      `<td class="sis-grp-sep">${sisCellYi(mkt[`${cat.key}_amt`]?.[i])}</td>` +
      `<td class="dt-share">${sisFmtPct(mkt[`${cat.key}_pct`]?.[i])}</td>`
    ).join('') + `</tr>`
  }
  const tbody = document.getElementById('sis-table-body')
  if (tbody) tbody.innerHTML = rows
  const thEl = document.getElementById('sis-th-period')
  if (thEl) thEl.textContent = _sisPeriodType === 'month' ? '月份' : '年份'

  // 手機版（mobile-table.js）：四類投資人並排，「顯示」切佔比／金額（使用者 2026-12-18 選方案 A）
  const mrows = []
  for (let i = n - 1; i >= start; i--) {
    mrows.push([d.labels[i], ...SIS_CATS.map(cat => {
      // 金額用兆：整數億在 390 寬還是超出 18px，每年又大 12 倍
      if (_sisMSlice === 'amt') { const a = mkt[`${cat.key}_amt`]?.[i]; return mtZhao(a == null ? null : a * 10) }
      return { v: sisFmtPct(mkt[`${cat.key}_pct`]?.[i]), cls: 'dt-share' }
    })])
  }
  mtRender('sis-mtable', [_sisPeriodType === 'month' ? '月份' : '年份',
    ...SIS_CATS.map(cat => cat.label)], mrows)
}
let _sisMSlice = 'pct'   // 手機表格「顯示」：pct 佔比／amt 金額

// ── Table controls（顯示筆數 + XLSX 匯出）───────────────────────────────────

function sisInitTableControls() {
  mtBindSlice('sis-mslice', v => { _sisMSlice = v; sisRenderTable() })
  const sel = document.getElementById('sis-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => {
      _sisTableLimit = parseInt(e.target.value, 10)
      sisRenderTable()
    })
  }
  const btn = document.getElementById('sis-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sisExportTableXlsx)
  }
}

function sisExportTableXlsx() {
  const d = _sisCur(); if (!d) return
  const mkt = d[_sisMarket]
  const n = d.labels.length
  const start = sisTableStartIdx(n)
  const periodCol = _sisPeriodType === 'month' ? '月份' : '年份'
  const headers = [periodCol]
  SIS_CATS.forEach(c => { headers.push(`${c.label} 金額 (億)`, `${c.label} 佔比 (%)`) })
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    const row = [d.labels[i]]
    SIS_CATS.forEach(cat => {
      const amt = mkt[`${cat.key}_amt`]?.[i]
      const pct = mkt[`${cat.key}_pct`]?.[i]
      row.push(amt != null ? +(amt * 10).toFixed(2) : '', pct != null ? +(pct * 100).toFixed(2) : '')
    })
    dataRows.push(row)
  }
  exportTableXlsx(
    xlsxFilename(['投資人類別成交比重', '逐期資料', sisMarketLabel(), periodCol === '月份' ? '每月' : '每年'], d.labels[start], d.labels[n - 1]),
    '逐期資料', headers, dataRows,
  )
}
function sisMarketLabel() { return { combined: '合計', twse: '上市', tpex: '上櫃' }[_sisMarket] }

// 圖表匯出：跟圖上目前的市場、期間、區間一致；圖上沒畫的外國自然人也一起匯出
function sisExportChartXlsx() {
  const d = _sisCur(); if (!d) return
  const mkt = d[_sisMarket], start = sisChartRange(), n = d.labels.length
  const yr = _sisPeriodType === 'year'
  const headers = [yr ? '年份' : '月份', ...SIS_CATS.map(c => `${c.label} 佔比 (%)`)]
  const rows = []
  for (let i = start; i < n; i++) {
    rows.push([d.labels[i], ...SIS_CATS.map(c => { const v = mkt[`${c.key}_pct`]?.[i]; return v != null ? +(v * 100).toFixed(2) : '' })])
  }
  exportTableXlsx(
    xlsxFilename(['投資人類別成交比重', '結構趨勢', sisMarketLabel(), yr ? '每年' : '每月'], d.labels[start], d.labels[n - 1]),
    '結構趨勢', headers, rows,
  )
}

// ── Render all ───────────────────────────────────────────────────────────────

function sisRenderAll() {
  if (!_sisCur()) return
  sisRenderTrend()
  sisRenderSummary()
  sisRenderTable()
}

document.addEventListener('themechange', () => { if (_sisCur()) sisRenderAll() })

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sisPreloading = null
function sisPreload() {
  sisInitToggles()
  sisInitTableControls()
  if (!_sisPreloading) {
    _sisInited = true
    _sisPreloading = (() => {
      sisShowState('sis-state-loading')
      return fetch('/api/sfb-investor-structure/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sisLoadTrend()
          sisShowState('sis-content')
        } else {
          sisShowState('sis-state-empty')
        }
      }).catch(() => sisShowState('sis-state-empty'))
    })()
  }
  return _sisPreloading
}

const _sisOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sisOrigSelect(id)
  if (id !== 'sfb_investor_structure') return
  sisPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sfb_investor_structure', sisCheckUpdate)
  else sisCheckUpdate()
}

window.Boot?.register('sfb_investor_structure', {
  badge: 'sis-update-status',
  preload: sisPreload,
  check: sisCheckUpdate,
  fetch: sisStartFetch,
})

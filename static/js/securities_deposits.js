// ══════════════════════════════════════════════════════════════════════════════
// 證券劃撥存款 (securities_deposits)
// ══════════════════════════════════════════════════════════════════════════════

const SD_MIN = '202001'

// 走勢圖畫法（線、軸、tooltip、圖例）全部在 static/js/chart-timeseries.js 的 tsDrawChart()

let _sdMaxPeriod = null
let _sdMissing   = []
let _sdFetching  = false
let _sdTrendData = null
let _sdChart     = null
let _sdRange       = 12   // 12 | 24 | 36 — 圖表區間
let _sdTableLimit  = 12   // 表格顯示筆數，跟圖表區間是分開的兩個狀態

// ── Formatters ────────────────────────────────────────────────────────────────

function sdFmtNum(n, digits = 1) {
  if (n == null) return '-'
  return n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

function sdFmtPct(n) {
  if (n == null) return '-'
  return (n * 100).toFixed(2) + '%'
}

// 相鄰兩期相減即可算出，不落地儲存（跟 investor_agegroup 的「期間增減」
// 同一套原則）——讀取當下用陣列現算，不在 raw JSON 裡重複存一份。
function sdDelta(arr, i) {
  if (i === 0 || arr[i] == null || arr[i - 1] == null) return null
  return arr[i] - arr[i - 1]
}

// 表格的金額欄（億）：單位寫進儲存格、表頭不帶單位（全站規範）。兩位小數——
// 央行原表本來就是億元、最多兩位小數，顯示兩位＝原值照登，不另外捨入
// （旬平均餘額原表是整數，顯示成 .00）。
function sdFmtYi(n) {
  if (n == null) return '-'
  return `${sdFmtNum(n, 2)} 億`
}

function sdFmtChg(n) {
  if (n == null) return '-'
  const cls = n > 0 ? 'sd-up' : n < 0 ? 'sd-dn' : 'sd-nc'
  const sign = n > 0 ? '+' : ''
  return `<span class="${cls}">${sign}${sdFmtYi(n)}</span>`
}

// ── State banners ────────────────────────────────────────────────────────────

function sdShowState(which) {
  const map = { 'sd-loading': 'flex', 'sd-error': 'flex', 'sd-content': 'block', 'sd-empty': 'flex' }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ───────────────────────────────────────────────────────

// ── Check update ──────────────────────────────────────────────────────────────

async function sdCheckUpdate() {
  const d = await checkUpdateStatus('sd-update-status', '/api/securities-deposits/check-update', sdStartFetch)
  if (!d) return
  _sdMaxPeriod = d.latest_cached || d.latest_available
  _sdMissing   = d.missing || []
}

// ── Load ──────────────────────────────────────────────────────────────────────

async function sdLoadPeriod(period) {
  sdShowState('sd-loading')
  try {
    const r = await fetch(`/api/securities-deposits/data?period=${period}`)
    const d = await r.json()
    if (!d.ok) {
      document.getElementById('sd-error-text').textContent = d.error || '載入失敗'
      sdShowState('sd-error')
      return
    }
    await sdLoadTrend()
    sdShowState('sd-content')
  } catch (e) {
    document.getElementById('sd-error-text').textContent = String(e)
    sdShowState('sd-error')
  }
}

// ── Chart ─────────────────────────────────────────────────────────────────────

function sdSetRange(range, btn) {
  _sdRange = range
  document.querySelectorAll('#sd-range-toggle .sd-toggle-btn').forEach(b => b.classList.remove('active'))
  btn.classList.add('active')
  sdDrawChart()
}

async function sdLoadTrend() {
  try {
    const r = await fetch('/api/securities-deposits/trend')
    const d = await r.json()
    if (d.ok) { _sdTrendData = d; sdDrawChart(); sdRenderTable() }
  } catch {}
}

function sdDrawChart() {
  if (!_sdTrendData) return
  const d = _sdTrendData
  const n = _sdRange > 0 ? _sdRange : d.labels.length
  // 單一序列、單軸柱狀（跟融資餘額的「餘額趨勢」同樣是柱狀；月資料不加均線）
  _sdChart = tsDrawChart(_sdChart, {
    canvas: document.getElementById('sd-chart'),
    kind: 'bar',
    legendEl: document.getElementById('sd-legend'),
    labels: d.labels.slice(-n),
    series: [{ label: '證券劃撥存款月底餘額', color: tsSeriesColor(), data: d.month_end_balance.slice(-n) }],
    unit: '億',
    fmtTip: v => v == null ? '-' : `${sdFmtNum(v, 1)} 億`,   // 央行原值最多一位小數，跟摘要卡一致
  })
  sdRenderSummary()
}

document.addEventListener('themechange', () => { if (_sdChart) sdDrawChart() })

// ── 摘要卡（走勢圖右邊，比照 margin_balance）─────────────────────────────────
// 內容由共用的 tsLevelSummaryHtml()（chart-timeseries.js，period:'month'）產生：最新一期月底餘額
// （較上月）、跟著走勢圖 12M／24M／36M 的區間條、今年以來增減｜去年底的值。數字跟圖上同一條序列。
function sdRenderSummary() {
  const box = document.getElementById('sd-summary')
  if (!box || !_sdTrendData) return
  const d = _sdTrendData
  const all = d.labels.map((label, i) => ({ label, v: d.month_end_balance[i] })).filter(r => r.v != null)
  const n = _sdRange > 0 ? _sdRange : d.labels.length
  const shown = d.labels.slice(-n).map((label, i) => ({ label, v: d.month_end_balance.slice(-n)[i] })).filter(r => r.v != null)
  // 央行原表的月底餘額最多一位小數，整張摘要卡都用一位＝原值照登
  box.innerHTML = tsLevelSummaryHtml({ p: 'sd', name: '月底餘額', daily: all, shown, unit: '億', digits: 1, rangeDigits: 1, period: 'month' })
  document.getElementById('sd-summary-meta').textContent = tsSummaryMeta(all.at(-1)?.label, 'month')
}

// ── Monthly table ─────────────────────────────────────────────────────────────

// 表格目前顯示的月份索引範圍（依 _sdTableLimit），由 sdRenderTable() 跟
// sdExportTableXlsx() 共用，確保「畫面上看到的」跟「匯出的」筆數一致。
function sdTableStartIdx() {
  if (!_sdTrendData) return 0
  const n = _sdTrendData.labels.length
  return _sdTableLimit > 0 ? Math.max(0, n - _sdTableLimit) : 0
}

function sdRenderTable() {
  if (!_sdTrendData) return
  const d = _sdTrendData
  const n = d.labels.length
  const balance = d.month_end_balance || []
  const startIdx = sdTableStartIdx()
  let rows = ''
  for (let i = n - 1; i >= startIdx; i--) {
    rows += `<tr>
      <td class="sd-td-period">${d.labels[i]}</td>
      <td class="sd-grp-sep">${sdFmtYi(balance[i])}</td>
      <td>${sdFmtChg(sdDelta(balance, i))}</td>
      <td>${sdFmtYi(d.ten_day_avg_balance?.[i])}</td>
      <td>${sdFmtPct(d.m1b_growth_contribution_pct?.[i])}</td>
      <td class="sd-grp-sep">${sdFmtYi(d.margin_balance?.[i])}</td>
      <td>${sdFmtYi(d.trading_value_daily_avg?.[i])}</td>
      <td>${d.stock_price_index_monthly_avg?.[i] == null ? '-' : d.stock_price_index_monthly_avg[i].toFixed(2)}</td>
    </tr>`
  }
  const tbody = document.getElementById('sd-table-body')
  if (tbody) tbody.innerHTML = rows

  // 手機版（mobile-table.js）：8 欄切成兩個切面，「顯示」切劃撥存款／股票市場；金額整數億
  const mrows = []
  for (let i = n - 1; i >= startIdx; i--) {
    if (_sdMSlice === 'dep') {
      const chg = sdDelta(balance, i), r = mtYiSign(chg)   // 顏色跟著捨入後的數字（0 億不上色）
      mrows.push([d.labels[i], mtYi(balance[i]),
        { v: mtYi(chg, true), cls: r == null ? '' : r > 0 ? 'sd-up' : r < 0 ? 'sd-dn' : 'sd-nc' },
        mtYi(d.ten_day_avg_balance?.[i]), sdFmtPct(d.m1b_growth_contribution_pct?.[i])])
    } else {
      const idx = d.stock_price_index_monthly_avg?.[i]
      mrows.push([d.labels[i], mtYi(d.margin_balance?.[i]), mtYi(d.trading_value_daily_avg?.[i]),
        idx == null ? '-' : idx.toFixed(2)])
    }
  }
  mtRender('sd-mtable', _sdMSlice === 'dep'
    // 「對M1B貢獻率」一行放不下（390 寬超出 14px），表頭折成兩行、名稱不縮
    ? ['月份', '月底餘額', '餘額增減', '旬平均餘額', { html: '對M1B<br>貢獻率' }]
    : ['月份', '融資金額', '日均成交值', '日均股價指數'], mrows)
}
let _sdMSlice = 'dep'   // 手機表格「顯示」：dep 劃撥存款／mkt 股票市場

// ── Table controls（顯示筆數 + XLSX 匯出）───────────────────────────────────

function sdInitTableControls(){
  mtBindSlice('sd-mslice', v => { _sdMSlice = v; sdRenderTable() })
  const sel = document.getElementById('sd-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', (e) => {
      _sdTableLimit = parseInt(e.target.value, 10)
      sdRenderTable()
    })
  }
  const btn = document.getElementById('sd-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sdExportTableXlsx)
  }
}

function sdExportTableXlsx(){
  if (!_sdTrendData) return
  const d = _sdTrendData
  const n = d.labels.length
  const startIdx = sdTableStartIdx()
  const balance = d.month_end_balance || []
  const headers = ['月份', '月底餘額(億)', '餘額增減(億)', '旬平均餘額(億)', '對M1B貢獻率(%)', '融資金額(億)', '日均成交值(億)', '日均股價指數']
  const dataRows = []
  for (let i = n - 1; i >= startIdx; i--) {
    dataRows.push([
      d.labels[i], balance[i] ?? '', sdDelta(balance, i) ?? '',
      d.ten_day_avg_balance?.[i] ?? '', d.m1b_growth_contribution_pct?.[i] ?? '',
      d.margin_balance?.[i] ?? '', d.trading_value_daily_avg?.[i] ?? '',
      d.stock_price_index_monthly_avg?.[i] ?? '',
    ])
  }
  exportTableXlsx(xlsxFilename(['證券劃撥存款'], d.labels[startIdx], d.labels[n-1]), '逐期資料', headers, dataRows)
}

// ── Start fetch (status badge entry point) ────────────────────────────────────

async function sdStartFetch() {
  if (_sdFetching || _sdMissing.length === 0) return
  _sdFetching = true
  renderStatusBadge('sd-update-status', 'fetching', { total: _sdMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'securities_deposits' }),
    }).then(r => r.json())
    _sdFetching = false
    if (d.ok) {
      _sdTrendData = null
      _sdChart?.destroy(); _sdChart = null
      await sdCheckUpdate()
      if (_sdMaxPeriod) {
        await sdLoadPeriod(_sdMaxPeriod)
        sdLoadTrend()
      }
    } else {
      renderStatusBadge('sd-update-status', 'error', { onRetry: sdStartFetch })
    }
  } catch {
    _sdFetching = false
    renderStatusBadge('sd-update-status', 'error', { onRetry: sdStartFetch })
  }
}

// ── selectScraper hook ────────────────────────────────────────────────────────

let _sdInited = false
// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sdPreloading = null
function sdPreload() {
  sdInitTableControls()
  if (!_sdPreloading) {
    _sdInited = true
    _sdPreloading = (() => {
      sdShowState('sd-loading')
      return fetch('/api/securities-deposits/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sdLoadTrend()
          sdShowState('sd-content')
        } else {
          sdShowState('sd-empty')
        }
      }).catch(() => sdShowState('sd-empty'))
    })()
  }
  return _sdPreloading
}

const _sdOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sdOrigSelect(id)
  if (id !== 'securities_deposits') return
  sdPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('securities_deposits', sdCheckUpdate)
  else sdCheckUpdate()
}

window.Boot?.register('securities_deposits', {
  badge: 'sd-update-status',
  preload: sdPreload,
  check: sdCheckUpdate,
  fetch: sdStartFetch,
})

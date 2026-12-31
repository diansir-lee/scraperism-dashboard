// ══════════════════════════════════════════════════════════════════════════════
// 投資人開戶異動 (investor_account_openings)
//
// 版面：走勢圖（新開戶與銷戶柱狀）＋摘要卡（最新一期），下面逐期資料（每月／每年）。
// 走勢圖用共用的 tsDrawChart()，版型跟劃撥存款的 .sd-top 相同（panel-ui-system「走勢圖＋摘要卡」）。
// ══════════════════════════════════════════════════════════════════════════════

let _iaoData       = null   // [{ period:'YYYYMM', opened, closed, net, cumulative }]，舊到新
let _iaoRange      = 12     // 走勢圖區間 12 | 24 | 36
let _iaoTableLimit = 12     // 表格筆數，跟走勢圖區間分開
let _iaoPeriod     = 'month' // 表格期間 'month' | 'year'
let _iaoMissing    = []
let _iaoBarChart   = null
let _iaoFetching   = false

function iaoFmt(n){ return n == null ? '-' : Math.round(n).toLocaleString('en-US') }
function iaoPpl(n){ return n == null ? '-' : `${iaoFmt(n)} 人` }
function iaoFmtPeriod(p){ return p.length === 4 ? p : p.slice(0,4) + '/' + p.slice(4) }
// 淨變動：正數帶 +、負數用 −
function iaoSigned(n){ return n == null ? '-' : (n > 0 ? '+' : n < 0 ? '−' : '') + iaoFmt(Math.abs(n)) }
// 人數的增減寫變動率（panel-ui-system 第 6 節）：▲ 11.61%／▼ 43.75%，跌色是藍
function iaoChg(a, b){
  if (a == null || b == null || !b) return '-'
  const d = Number(((a / b - 1) * 100).toFixed(2))
  // 持平寫「–」（跟 ▲▼ 同一組的符號，不是缺值）
  return d === 0 ? '–' : `<span class="${d > 0 ? 'iao-up' : 'iao-down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</span>`
}

// ── 走勢圖：新開戶與銷戶（柱狀，淨變動放 tooltip） ─────────────────────────
function iaoChartRows(){ return _iaoData.slice(-_iaoRange) }

function iaoRenderChart(){
  const rows = iaoChartRows()
  const v = getComputedStyle(document.getElementById('panel-investor_account_openings'))
  _iaoBarChart = tsDrawChart(_iaoBarChart, {
    canvas: document.getElementById('iao-bar-chart'),
    legendEl: document.getElementById('iao-bar-legend'),
    kind: 'bar', labels: rows.map(d => iaoFmtPeriod(d.period)), unit: '人',
    series: [
      { label: '新開戶', color: v.getPropertyValue('--iao-series-open').trim(),  data: rows.map(d => d.opened) },
      { label: '銷戶',   color: v.getPropertyValue('--iao-series-close').trim(), data: rows.map(d => d.closed) },
    ],
    fmtTip: iaoPpl,
    tipExtra: i => [{ label: '淨變動', text: `${iaoSigned(rows[i].net)} 人` }],
  })
}

function iaoExportChartXlsx(i0, i1){
  const rows = _iaoData.slice(i0, i1 + 1)
  exportTableXlsx(
    xlsxFilename(['投資人開戶異動', '新開戶與銷戶'], rows[0].period, rows[rows.length - 1].period),
    '新開戶與銷戶', ['月份', '新開戶人數 (人)', '銷戶人數 (人)', '淨變動人數 (人)'],
    rows.map(d => [iaoFmtPeriod(d.period), d.opened, d.closed, d.net]),
  )
}

// ── 摘要卡：固定看最新一期，三列（新開戶｜銷戶、淨變動｜今年累計、累計開戶） ───
function iaoRenderSummary(){
  const n = _iaoData.length, L = _iaoData[n - 1], P = _iaoData[n - 2]
  const yr = L.period.slice(0, 4), m = +L.period.slice(4), py = String(yr - 1)
  const Y = _iaoData.find(d => d.period === py + L.period.slice(4))
  const ytd  = _iaoData.filter(d => d.period.startsWith(yr)).reduce((s, d) => s + d.opened, 0)
  const pYtd = _iaoData.filter(d => d.period.startsWith(py) && +d.period.slice(4) <= m)
  const pYtdSum = pYtd.length === m ? pYtd.reduce((s, d) => s + d.opened, 0) : null   // 前一年 1～N 月都齊全才比
  const base = _iaoData.filter(d => d.period.startsWith(py)).pop()                   // 前一年最後一期（年底）
  const stat = (k, v, note, wide) => `<div class="iao-stat${wide ? ' wide' : ''}">
    <div class="iao-stat-k">${k}</div>
    <div class="iao-stat-v">${v}<small>人</small></div>
    <div class="iao-stat-n">${note}</div></div>`
  document.getElementById('iao-summary-period').textContent = `最新一期 ${iaoFmtPeriod(L.period)}`
  document.getElementById('iao-summary').innerHTML =
      stat('新開戶人數', iaoFmt(L.opened),
           `<span>較上月 ${iaoChg(L.opened, P?.opened)}</span><span>較去年同月 ${iaoChg(L.opened, Y?.opened)}</span>`, true)
    + stat('銷戶人數', iaoFmt(L.closed), `較上月 ${iaoChg(L.closed, P?.closed)}`)
    + stat('淨變動人數', iaoSigned(L.net), `較上月 ${iaoChg(L.net, P?.net)}`)
    // 寫法同定期定額排行的「YYYY 年累計」：較 YYYY 年同期，下一行標 1 – N 月
    + stat(`${yr} 年累計新開戶`, iaoFmt(ytd), `較 ${py} 年同期 ${iaoChg(ytd, pYtdSum)}<br>${m === 1 ? '1 月' : `1 – ${m} 月`}`)
    + stat('累計開戶人數', iaoFmt(L.cumulative),
           base ? `較 ${py} 年底 ${iaoChg(L.cumulative, base.cumulative)}` : `較上月 ${iaoChg(L.cumulative, P?.cumulative)}`)
}

// ── Status badge ─────────────────────────────────────────────────────────────
// 渲染邏輯共用 static/js/status-badge.js，不再自己維護一份。

async function iaoCheckUpdate() {
  const d = await checkUpdateStatus('iao-update-status', '/api/investor-account-openings/check-update', iaoStartFetch)
  if (!d) return
  _iaoMissing = d.missing || []
}

async function iaoStartFetch() {
  if (_iaoFetching) return
  _iaoFetching = true
  renderStatusBadge('iao-update-status', 'fetching')
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'investor_account_openings' }),
    }).then(r => r.json())
    _iaoFetching = false
    if (d.ok) {
      await iaoLoadTrend()
      await iaoCheckUpdate()
      showToast && showToast(`更新完成，${d.saved} 個月已儲存`)
    } else {
      renderStatusBadge('iao-update-status', 'error', { onRetry: iaoStartFetch })
    }
  } catch {
    _iaoFetching = false
    renderStatusBadge('iao-update-status', 'error', { onRetry: iaoStartFetch })
  }
}

// ── Load trend ────────────────────────────────────────────────────────────────

function iaoShowState(which) {
  const map = { 'iao-state-loading': 'flex', 'iao-state-empty': 'flex', 'iao-state-error': 'flex', 'iao-content': 'block' }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

async function iaoLoadTrend() {
  iaoShowState('iao-state-loading')
  try {
    const r = await fetch('/api/investor-account-openings/trend')
    const d = await r.json()
    if (!d.ok) {
      if (r.status === 404) { iaoShowState('iao-state-empty'); return }
      document.getElementById('iao-error-text').textContent = d.error || '載入失敗'
      iaoShowState('iao-state-error')
      return
    }
    _iaoData = d.labels.map((period, i) => ({
      period,
      opened:     d.accounts_opened[i],
      closed:     d.accounts_closed[i],
      net:        d.net_change[i],
      cumulative: d.cumulative_accounts[i],
    }))
    iaoRenderAll()
    iaoShowState('iao-content')
  } catch (e) {
    document.getElementById('iao-error-text').textContent = String(e)
    iaoShowState('iao-state-error')
  }
}

// ── 逐期資料：期間 每月｜每年 ──────────────────────────────────────────────
// 每年＝當年各月加總，累計取當年最後一期；最新一年沒過完時標「至 N 月」
function iaoPeriodRows(period = _iaoPeriod){
  if (period === 'month') return _iaoData
  const g = {}
  _iaoData.forEach(d => {
    const y = d.period.slice(0, 4)
    const r = g[y] || (g[y] = { period: y, opened: 0, closed: 0, net: 0 })
    r.opened += d.opened; r.closed += d.closed; r.net += d.net
    r.cumulative = d.cumulative; r.last = d.period
  })
  return Object.values(g)
}
function iaoPartialNote(d){ return d.last && !d.last.endsWith('12') ? `至 ${+d.last.slice(4)} 月` : '' }

function iaoCurrentTableRows(){
  const rows = iaoPeriodRows()
  return _iaoTableLimit > 0 ? rows.slice(-_iaoTableLimit) : rows
}

function iaoRenderTable(){
  const rows = iaoCurrentTableRows().slice().reverse()
  const yearly = _iaoPeriod === 'year'
  document.getElementById('iao-th-period').textContent = yearly ? '年份' : '月份'
  const netCls = d => d.net > 0 ? 'iao-up' : d.net < 0 ? 'iao-down' : ''
  document.getElementById('iao-table-body').innerHTML = rows.map(d => {
    const note = iaoPartialNote(d)
    return `<tr><td>${iaoFmtPeriod(d.period)}${note ? `<span class="iao-period-note">（${note}）</span>` : ''}</td>`
      + `<td>${iaoPpl(d.opened)}</td><td>${iaoPpl(d.closed)}</td>`
      + `<td class="${netCls(d)}">${iaoSigned(d.net)} 人</td><td>${iaoPpl(d.cumulative)}</td></tr>`
  }).join('')

  // 手機表格（mobile-table.js）：儲存格帶單位後 390 寬放不下 5 欄，照 references/mobile-tables.md
  // 先拿掉能從其他欄算出來的「淨變動」（＝新開戶－銷戶），單位不拿掉
  mtRender('iao-mtable', [yearly ? '年份' : '月份', '新開戶', '銷戶', '累計開戶'], rows.map(d => {
    const note = iaoPartialNote(d)
    return [note ? { name: iaoFmtPeriod(d.period), sub: note } : iaoFmtPeriod(d.period),
            iaoPpl(d.opened), iaoPpl(d.closed), iaoPpl(d.cumulative)]
  }))
}

function iaoRenderAll(){
  if (!_iaoData) return
  iaoRenderChart()
  iaoRenderSummary()
  iaoRenderTable()
}

// ── 控制項：走勢圖區間、表格期間、筆數、匯出 ─────────────────────────────────

function iaoInitControls(){
  const bind = (id, ev, fn) => {
    const el = document.getElementById(id)
    if (!el || el.dataset.bound) return
    el.dataset.bound = '1'
    el.addEventListener(ev, fn)
  }
  bind('iao-range', 'click', e => {
    const btn = e.target.closest('button[data-range]')
    if (!btn) return
    _iaoRange = parseInt(btn.dataset.range, 10)
    btn.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn))
    if (_iaoData) iaoRenderChart()
  })
  bind('iao-period-toggle', 'click', e => {
    const btn = e.target.closest('.iao-chip')
    if (!btn) return
    _iaoPeriod = btn.dataset.v
    btn.parentElement.querySelectorAll('.iao-chip').forEach(b => b.classList.toggle('active', b === btn))
    if (_iaoData) iaoRenderTable()
  })
  bind('iao-table-limit', 'change', e => {
    _iaoTableLimit = parseInt(e.target.value, 10)
    if (_iaoData) iaoRenderTable()
  })
  const last = n => { const len = (_iaoData || []).length; return [Math.max(0, len - n), len - 1] }
  downloadMenu('iao-export-btn', {
    periods: { month: '每月', year: '每年' }, period: () => _iaoPeriod,
    labels: q => _iaoData && iaoPeriodRows(q).map(d => d.period),
    shown: () => { const n = iaoPeriodRows().length; return [_iaoTableLimit > 0 ? Math.max(0, n - _iaoTableLimit) : 0, n - 1] },
    save: iaoExportTableXlsx,
  })
  downloadMenu('iao-chart-export-btn', { labels: () => _iaoData?.map(d => d.period), shown: () => last(_iaoRange), save: iaoExportChartXlsx })
}

// ── XLSX 匯出（static/js/xlsx-export.js）：跟表格目前顯示的列一致 ─────────────

function iaoExportTableXlsx(i0, i1, period){
  const rows = iaoPeriodRows(period).slice(i0, i1 + 1)
  const yearly = period === 'year'
  const headers = [yearly ? '年份' : '月份', '新開戶人數 (人)', '銷戶人數 (人)', '淨變動人數 (人)', '累計開戶人數 (人)']
  const dataRows = rows.map(d => [iaoFmtPeriod(d.period) + (iaoPartialNote(d) ? `（${iaoPartialNote(d)}）` : ''),
                                  d.opened, d.closed, d.net, d.cumulative])
  exportTableXlsx(
    xlsxFilename(['投資人開戶異動', '逐期資料', yearly ? '每年' : '每月'], rows[0].period, rows[rows.length - 1].period),
    '逐期資料', headers, dataRows,
  )
}

// ── selectScraper hook ────────────────────────────────────────────────────────

let _iaoInited = false
// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _iaoPreloading = null
function iaoPreload() {
  iaoInitControls()
  if (!_iaoPreloading) {
    _iaoInited = true
    _iaoPreloading = iaoLoadTrend()
  }
  return _iaoPreloading
}

const _iaoOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _iaoOrigSelect(id)
  if (id !== 'investor_account_openings') return
  iaoPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('investor_account_openings', iaoCheckUpdate)
  else iaoCheckUpdate()
}

window.Boot?.register('investor_account_openings', {
  badge: 'iao-update-status',
  preload: iaoPreload,
  check: iaoCheckUpdate,
  fetch: iaoStartFetch,
})

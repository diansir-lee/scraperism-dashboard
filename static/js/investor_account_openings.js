// ══════════════════════════════════════════════════════════════════════════════
// 投資人開戶異動 (investor_account_openings)
//
// 視覺／互動邏輯直接移植自使用者確認過的 HTML prototype，只把寫死的靜態
// 陣列換成打真正的後端 API；圖表故意不用 Chart.js（跟其他模組不同），維持
// prototype 手刻 SVG 的原樣——這是使用者明確授權跳過既有慣例的一次性設計。
// ══════════════════════════════════════════════════════════════════════════════

let _iaoData      = null   // trend 資料，欄位轉成物件陣列後存這裡
let _iaoRange     = 12     // 12 | 24 | 36 — 對應區間 chip，跟 HTML 裡預設 active 的那顆一致
let _iaoTableLimit = 12    // 表格顯示筆數，跟上面的區間篩選是分開的兩個狀態
let _iaoMissing   = []
let _iaoBarChart  = null
let _iaoAreaChart = null
let _iaoFetching  = false

function iaoFmt(n){ return n.toLocaleString('zh-TW') }
function iaoFmtPeriod(p){ return p.slice(0,4) + '/' + p.slice(4) }

function iaoCurrentSlice(){
  return _iaoRange > 0 ? _iaoData.slice(-_iaoRange) : _iaoData
}

// 兩張圖一起重畫（區間切換時）。畫法在 static/js/chart-timeseries.js 的 tsDrawChart()：
// 軸、tooltip、圖例跟全站其他時序圖同一套。數字原始單位是「人」，畫圖換成萬，
// tooltip 顯示完整人數。
function iaoRenderCharts(){
  const rows = iaoCurrentSlice()
  const labels = rows.map(d => iaoFmtPeriod(d.period))
  const v = getComputedStyle(document.getElementById('panel-investor_account_openings'))
  const cOpen = v.getPropertyValue('--iao-series-open').trim()
  const cClose = v.getPropertyValue('--iao-series-close').trim()
  const toWan = x => x == null ? null : x / 1e4
  const fmtPeople = w => w == null ? '-' : `${iaoFmt(Math.round(w * 1e4))} 人`
  _iaoBarChart = tsDrawChart(_iaoBarChart, {
    canvas: document.getElementById('iao-bar-chart'),
    legendEl: document.getElementById('iao-bar-legend'),
    kind: 'bar', labels, unit: '萬',
    series: [
      { label: '新開戶', color: cOpen,  data: rows.map(d => toWan(d.opened)) },
      { label: '銷戶',   color: cClose, data: rows.map(d => toWan(d.closed)) },
    ],
    fmtTip: fmtPeople,
    tipExtra: i => [{ label: '淨變動', color: rows[i].net >= 0 ? cOpen : cClose,
                      text: `${rows[i].net >= 0 ? '+' : ''}${iaoFmt(rows[i].net)} 人` }],
  })
  _iaoAreaChart = tsDrawChart(_iaoAreaChart, {
    canvas: document.getElementById('iao-area-chart'),
    legendEl: document.getElementById('iao-area-legend'),
    labels, unit: '萬',
    series: [{ label: '累計開戶人數', color: tsSeriesColor(), data: rows.map(d => toWan(d.cumulative)) }],
    fmtTip: fmtPeople,
  })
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

// ── KPI row — 固定顯示最新一期快照，不受區間篩選影響 ──────────────────────────

function iaoRenderKPI(){
  const el = document.getElementById('iao-kpi-row')
  const n = _iaoData.length
  const latest = _iaoData[n - 1]
  const prev   = n >= 2 ? _iaoData[n - 2] : null
  const spark12 = _iaoData.slice(-12)

  const tiles = [
    { label: '新開戶人數',   value: latest.opened,     prevValue: prev?.opened,     series: spark12.map(d=>({period:d.period, value:d.opened})),     color: 'var(--iao-series-open)' },
    { label: '銷戶人數',     value: latest.closed,     prevValue: prev?.closed,     series: spark12.map(d=>({period:d.period, value:d.closed})),     color: 'var(--iao-series-close)' },
    { label: '淨變動',       value: latest.net,        prevValue: prev?.net,        series: spark12.map(d=>({period:d.period, value:d.net})),        color: null },
    { label: '累計開戶人數', value: latest.cumulative, prevValue: prev?.cumulative, series: spark12.map(d=>({period:d.period, value:d.cumulative})), color: 'var(--iao-series-cum)' },
  ]

  el.innerHTML = ''
  tiles.forEach(t => {
    const div = document.createElement('div')
    div.className = 'iao-kpi iao-fade-in'
    // animation-fill-mode:both 讓動畫結束後的 transform 值持續生效，優先權
    // 蓋過 :hover 規則的 transform；動畫播完就拿掉這個 class，:hover 的
    // 位移效果才不會被卡住。
    div.addEventListener('animationend', () => div.classList.remove('iao-fade-in'), { once: true })

    const labelEl = document.createElement('div')
    labelEl.className = 'iao-kpi-label'
    labelEl.textContent = t.label

    const color = t.color || (t.value >= 0 ? 'var(--iao-series-open)' : 'var(--iao-series-close)')

    const row = document.createElement('div')
    row.className = 'iao-kpi-value-row'
    const valEl = document.createElement('span')
    valEl.className = 'iao-kpi-value'
    valEl.textContent = iaoFmt(t.value)

    let deltaEl = null
    if (t.prevValue != null) {
      const delta = t.value - t.prevValue
      const up = delta >= 0
      deltaEl = document.createElement('span')
      deltaEl.className = 'iao-kpi-delta ' + (up ? 'up' : 'down')
      deltaEl.textContent = (up ? '▲+' : '▼') + iaoFmt(delta)
    }
    row.append(valEl)
    if (deltaEl) row.append(deltaEl)

    const sparkWrap = document.createElement('div')
    sparkWrap.className = 'iao-kpi-spark-wrap'

    const spark = document.createElementNS('http://www.w3.org/2000/svg','svg')
    spark.setAttribute('class','iao-kpi-spark')
    spark.setAttribute('viewBox','0 0 100 28')
    spark.setAttribute('preserveAspectRatio','none')
    const vals = t.series.map(d => d.value)
    const min = Math.min(...vals), max = Math.max(...vals)
    const span = (max - min) || 1
    const pts = vals.map((v,i)=>{
      const x = vals.length > 1 ? (i/(vals.length-1))*100 : 50
      const y = 26 - ((v-min)/span)*24
      return [x,y]
    })
    const linePath = pts.map((p,i)=> (i===0?'M':'L')+p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ')
    const fillPath = linePath + ` L100,28 L0,28 Z`
    const fillEl = document.createElementNS('http://www.w3.org/2000/svg','path')
    fillEl.setAttribute('class','iao-fill'); fillEl.setAttribute('d', fillPath)
    fillEl.setAttribute('fill', color); fillEl.style.opacity = '.12'
    const lineEl = document.createElementNS('http://www.w3.org/2000/svg','path')
    lineEl.setAttribute('class','iao-line'); lineEl.setAttribute('d', linePath)
    lineEl.setAttribute('stroke', color)
    spark.append(fillEl, lineEl)

    // 圓點跟 tooltip 一樣改用一般 HTML 元素、疊在 SVG 上面定位——SVG 用
    // preserveAspectRatio="none" 讓線條非等比拉伸撐滿寬度，直接在 SVG 座標
    // 系裡畫 <circle> 會被同一個非等比縮放拉成橢圓，不是正圓。用百分比定位
    // （x 本來就是 0~100、y 除以 28 換算），不用等 DOM 量測寬高才能下座標。
    const lastPt = pts[pts.length - 1]
    const endDotEl = document.createElement('div')
    endDotEl.className = 'iao-kpi-dot-el iao-kpi-dot-end'
    endDotEl.style.background = color
    endDotEl.style.left = `${lastPt[0]}%`
    endDotEl.style.top = `${(lastPt[1]/28)*100}%`

    const dotEl = document.createElement('div')
    dotEl.className = 'iao-kpi-dot-el'
    dotEl.style.background = color

    const tooltip = document.createElement('div')
    tooltip.className = 'iao-kpi-tooltip'

    spark.addEventListener('pointermove', (e) => {
      const rect = spark.getBoundingClientRect()
      const frac = rect.width ? (e.clientX - rect.left) / rect.width : 0
      let idx = Math.round(frac * (pts.length - 1))
      idx = Math.max(0, Math.min(pts.length - 1, idx))
      const [px, py] = pts[idx]
      const pxPix = (px / 100) * rect.width
      dotEl.style.left = `${px}%`; dotEl.style.top = `${(py/28)*100}%`; dotEl.style.opacity = '1'

      tooltip.innerHTML = ''
      const m = document.createElement('span'); m.className = 'tt-m'; m.textContent = iaoFmtPeriod(t.series[idx].period)
      const v = document.createElement('span'); v.className = 'tt-v'; v.textContent = iaoFmt(t.series[idx].value)
      tooltip.append(m, v)
      tooltip.style.left = `${pxPix}px`
      tooltip.classList.add('show')
    })
    spark.addEventListener('pointerleave', () => {
      dotEl.style.opacity = '0'
      tooltip.classList.remove('show')
    })

    sparkWrap.append(spark, endDotEl, dotEl, tooltip)

    const foot = document.createElement('div')
    foot.className = 'iao-kpi-foot'
    const footStart = document.createElement('span'); footStart.textContent = iaoFmtPeriod(t.series[0].period)
    const footEnd   = document.createElement('span'); footEnd.textContent   = iaoFmtPeriod(t.series[t.series.length-1].period)
    foot.append(footStart, footEnd)

    div.append(labelEl, row, sparkWrap, foot)
    el.appendChild(div)
  })
}

// ── Table ─────────────────────────────────────────────────────────────────────

function iaoCurrentTableRows(){
  return _iaoTableLimit > 0 ? _iaoData.slice(-_iaoTableLimit) : _iaoData
}

function iaoRenderTable(){
  const tbody = document.getElementById('iao-table-body')
  const rows = iaoCurrentTableRows().slice().reverse()
  tbody.innerHTML = ''
  rows.forEach(d => {
    const tr = document.createElement('tr')
    const cells = [
      iaoFmtPeriod(d.period),
      iaoFmt(d.opened),
      iaoFmt(d.closed),
      (d.net>=0?'+':'') + iaoFmt(d.net),
      iaoFmt(d.cumulative),
    ]
    cells.forEach((text, idx) => {
      const td = document.createElement('td')
      td.textContent = text
      if (idx === 3) td.className = d.net >= 0 ? 'iao-delta-up' : 'iao-delta-down'
      tr.appendChild(td)
    })
    tbody.appendChild(tr)
  })
  // 標題旁的區間＋筆數（data-table.js）：_iaoData 舊到新，畫面顯示最後 _iaoTableLimit 筆
  dtSetMeta('iao-tbl-meta', _iaoData, _iaoTableLimit > 0 ? Math.max(0, _iaoData.length - _iaoTableLimit) : 0, d => iaoFmtPeriod(d.period))

  // 手機版（mobile-table.js）：本來就 5 欄，不用切換；數字照電腦版（不帶單位、淨變動帶 +）。
  // 欄寬由數字決定（累計 14,863,566、2021 年的六位數開戶數），表頭不用縮；「全部」時的 4px 由面板 CSS 收窄格距
  mtRender('iao-mtable', ['月份', '新開戶人數', '銷戶人數', '淨變動人數', '累計開戶人數'], rows.map(d => [
    iaoFmtPeriod(d.period), iaoFmt(d.opened), iaoFmt(d.closed),
    { v: (d.net >= 0 ? '+' : '') + iaoFmt(d.net), cls: d.net >= 0 ? 'iao-delta-up' : 'iao-delta-down' },
    iaoFmt(d.cumulative),
  ]))
}

function iaoRenderAll(){
  if (!_iaoData) return
  iaoRenderKPI()
  iaoRenderCharts()
  iaoRenderTable()
}

// ── Range chips ──────────────────────────────────────────────────────────────

function iaoInitRangeChips(){
  const el = document.getElementById('iao-range-chips')
  if (!el || el.dataset.bound) return
  el.dataset.bound = '1'
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('.iao-chip')
    if (!btn) return
    _iaoRange = parseInt(btn.dataset.range, 10)
    el.querySelectorAll('.iao-chip').forEach(c => c.classList.toggle('active', c === btn))
    iaoRenderAll()
  })
}

document.addEventListener('themechange', () => { if (_iaoData) iaoRenderAll() })

// ── Table controls（顯示筆數 + XLSX 匯出）───────────────────────────────────

function iaoInitTableControls(){
  const sel = document.getElementById('iao-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', (e) => {
      _iaoTableLimit = parseInt(e.target.value, 10)
      iaoRenderTable()
    })
  }
  const btn = document.getElementById('iao-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', iaoExportTableXlsx)
  }
}

// ── XLSX 匯出 ──────────────────────────────────────────────────────────────
// 實作邏輯共用 static/js/xlsx-export.js，不再自己維護一份。

function iaoExportTableXlsx(){
  if (!_iaoData) return
  const rows = iaoCurrentTableRows() // 匯出跟表格目前顯示的筆數一致（所見即所得）
  const headers = ['月份', '新開戶人數', '銷戶人數', '淨變動人數', '累計開戶人數']
  const dataRows = rows.map(d => [iaoFmtPeriod(d.period), d.opened, d.closed, d.net, d.cumulative])
  exportTableXlsx(
    xlsxFilename(['投資人開戶異動'], rows[0].period, rows[rows.length-1].period),
    '月度明細', headers, dataRows,
  )
}

// ── selectScraper hook ────────────────────────────────────────────────────────

let _iaoInited = false
// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _iaoPreloading = null
function iaoPreload() {
  iaoInitRangeChips()
  iaoInitTableControls()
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

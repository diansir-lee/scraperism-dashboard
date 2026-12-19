// ══════════════════════════════════════════════════════════════════════════════
// 複委託月成交統計 (sbk_trading)
//
// 路線 B — 兩個視圖（券商排行／類型市佔）用 chip 切換，沒有「管理」分頁，
// 抓資料走右上角狀態標籤。月份用下拉選單挑。類型市佔的折線圖沿用 Chart.js。
// ══════════════════════════════════════════════════════════════════════════════

const _SBK_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function _sbkVar(name) {
  const el = document.getElementById('panel-sbk_trading')
  return getComputedStyle(el).getPropertyValue(name).trim()
}

let _sbkMissing   = []
let _sbkFetching   = false
let _sbkPeriods    = []
let _sbkView       = 'rank'     // 'rank' | 'typeshare'
let _sbkInited     = false
let _sbkTableData  = null   // 目前月份的排行資料，表格重新渲染／匯出都讀這裡，不用重打 API

// typeshare state
let _sbkTypeChart   = null
let _sbkTypeRange   = 12    // 12 | 24 | 36（月）——跟類型篩選是分開的兩個狀態
let _sbkHistoryData = null
let _sbkTypeIdx     = 0
let _sbkSelected    = []
let _sbkSlots       = new Map()   // 券商代碼 → 比較圖色號（chart-timeseries.js），移除別家不會改到
let _sbkPickerOpen  = false


// ── Formatters ────────────────────────────────────────────────────────────────

function sbkFmtPeriod(p) { return p.slice(0, 4) + '/' + p.slice(4) }

function sbkFmtAmt(n) {
  if (n == null) return '-'
  const sign = n < 0 ? '−' : ''
  const abs = Math.abs(n)
  if (abs >= 1e8) return sign + (abs / 1e8).toFixed(1) + ' 億'
  if (abs >= 1e4) return sign + (abs / 1e4).toFixed(1) + ' 萬'
  return (n).toLocaleString('zh-TW')
}
function sbkFmtBil(n) {
  if (n == null) return '-'
  const sign = n < 0 ? '−' : ''
  return sign + (Math.abs(n) / 1e8).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 億'
}
function sbkDltBadge(chg) {
  if (chg == null) return '<span class="dlt-badge nw">NEW</span>'
  if (chg === 0) return '<span class="dlt-badge nc">–</span>'
  const cls = chg > 0 ? 'up' : 'dn'
  const arr = chg > 0 ? '▲' : '▼'
  return `<span class="dlt-badge ${cls}"><span>${arr}</span><span>${Math.abs(chg)}</span></span>`
}
function sbkDisplayName(name) {
  return name.replace(/證券$/, '').replace(/銀行$/, '').replace(/金融$/, '') || name
}

// ── State banners ────────────────────────────────────────────────────────────

function sbkShowState(which) {
  const map = {
    'sbk-state-loading': 'flex', 'sbk-state-empty': 'flex',
    'sbk-state-error': 'flex', 'sbk-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sbkCheckUpdate() {
  const d = await checkUpdateStatus('sbk-update-status', '/api/sbk-trading/check-update', sbkStartFetch)
  if (!d) return
  _sbkMissing = d.missing || []
}

async function sbkStartFetch() {
  if (_sbkFetching || _sbkMissing.length === 0) return
  _sbkFetching = true
  renderStatusBadge('sbk-update-status', 'fetching', { total: _sbkMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sbk_trading' }),
    }).then(r => r.json())
    _sbkFetching = false
    if (d.ok) {
      _sbkHistoryData = null
      _sbkTypeChart?.destroy(); _sbkTypeChart = null
      await sbkCheckUpdate()
      await sbkLoadPeriods()
      if (_sbkView === 'typeshare') sbkLoadTypeHistory()
      sbkShowState('sbk-content')
    } else {
      renderStatusBadge('sbk-update-status', 'error', { onRetry: sbkStartFetch })
    }
  } catch {
    _sbkFetching = false
    renderStatusBadge('sbk-update-status', 'error', { onRetry: sbkStartFetch })
  }
}

// ── Month select ─────────────────────────────────────────────────────────────

async function sbkLoadPeriods() {
  try {
    const list = await fetch('/api/available-data?scraper=sbk_trading').then(r => r.json())
    _sbkPeriods = (list || []).map(it => it.period).filter(Boolean).sort().reverse()
  } catch { _sbkPeriods = [] }
  const sel = document.getElementById('sbk-month-select')
  if (!sel) return
  if (!_sbkPeriods.length) { sbkShowState('sbk-state-empty'); return }
  sel.innerHTML = _sbkPeriods.map(p => `<option value="${p}">${sbkFmtPeriod(p)}</option>`).join('')
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', () => sbkLoad(sel.value))
  }
  enhanceDropdownSelect('sbk-month-select')
  await sbkLoad(_sbkPeriods[0])
}

// ── View toggle ──────────────────────────────────────────────────────────────

function sbkInitViewToggle() {
  const vt = document.getElementById('sbk-view-toggle')
  if (vt && !vt.dataset.bound) {
    vt.dataset.bound = '1'
    vt.addEventListener('click', e => {
      const b = e.target.closest('.view-tab'); if (!b) return
      _sbkView = b.dataset.v
      vt.querySelectorAll('.view-tab').forEach(x => {
        x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b)
      })
      document.getElementById('sbk-view-rank').classList.toggle('active', _sbkView === 'rank')
      document.getElementById('sbk-view-typeshare').classList.toggle('active', _sbkView === 'typeshare')
      // 月份選單只跟券商排行有關——用 display 藏起來，不是 visibility：
      // visibility:hidden 元素還是會佔版面高度／margin，類型市佔視圖切過去
      // 時會在視圖 chip 跟圖表卡片之間留一塊看不見的空白。
      const mg = document.getElementById('sbk-month-group')
      if (mg) mg.style.display = _sbkView === 'rank' ? '' : 'none'
      if (_sbkView === 'typeshare' && !_sbkHistoryData) sbkLoadTypeHistory()
      else if (_sbkView === 'typeshare' && _sbkTypeChart) {
        // 視圖從 display:none 切回來時容器寬度剛變動，等下一幀再量一次
        requestAnimationFrame(() => { _sbkTypeChart && _sbkTypeChart.resize() })
      }
    })
  }
  const tf = document.getElementById('sbk-type-filter')
  if (tf && !tf.dataset.bound) {
    tf.dataset.bound = '1'
    tf.addEventListener('click', e => {
      const b = e.target.closest('.sbk-type-btn'); if (!b) return
      _sbkTypeIdx = parseInt(b.dataset.i, 10)
      tf.querySelectorAll('.sbk-type-btn').forEach(x => x.classList.toggle('active', x === b))
      sbkDrawTypeShareChart()
    })
  }
  const rt = document.getElementById('sbk-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.sbk-toggle-btn'); if (!b) return
      _sbkTypeRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.sbk-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      sbkDrawTypeShareChart()
    })
  }
  const teb = document.getElementById('sbk-typeshare-export-btn')
  if (teb && !teb.dataset.bound) {
    teb.dataset.bound = '1'
    teb.addEventListener('click', sbkExportTypeShareXlsx)
  }
}

// ── 券商排行 ─────────────────────────────────────────────────────────────────

async function sbkLoad(period) {
  if (!period) return
  const sel = document.getElementById('sbk-month-select')
  if (sel && sel.value !== period) sel.value = period
  sbkShowState('sbk-state-loading')
  try {
    const d = await fetch('/api/sbk-trading/data?period=' + period).then(r => r.json())
    if (!d.ok) {
      document.getElementById('sbk-error-text').textContent = d.error || '載入失敗'
      sbkShowState('sbk-state-error')
      return
    }
    sbkRenderSummary(d)
    sbkRenderTypeRow(d)
    _sbkTableData = d
    sbkRenderTable()
    sbkShowState('sbk-content')
  } catch (e) {
    document.getElementById('sbk-error-text').textContent = '載入失敗：' + e.message
    sbkShowState('sbk-state-error')
  }
}

function sbkRenderSummary(d) {
  const row = document.getElementById('sbk-summary')
  if (!row) return
  const stat = (label, chg, pct) => {
    if (chg == null) return ''
    const cls = chg > 0 ? 'sbk-up' : chg < 0 ? 'sbk-dn' : 'sbk-nc'
    const sign = chg > 0 ? '+' : chg < 0 ? '−' : ''
    const pctStr = pct != null ? `（${sign}${Math.abs(pct).toFixed(2)}%）` : ''
    return `<span class="sbk-sum-sep">${label}</span><span class="${cls}">${sign}${sbkFmtBil(Math.abs(chg))}${pctStr}</span>`
  }
  row.innerHTML = `
    <span class="sbk-sum-label">市場單月成交</span>
    <span class="sbk-sum-val">${sbkFmtBil(d.total)}</span>
    ${stat('月增', d.total_chg, d.total_pct_chg)}
    ${stat('年增', d.yoy_chg, d.yoy_pct_chg)}`
}

function sbkRenderTypeRow(d) {
  const row = document.getElementById('sbk-type-row')
  if (!row) return
  const total = d.total || 1
  const yuanta = d.brokers.find(b => b.name.includes('元大'))
  row.innerHTML = (d.by_type || []).map((t, idx) => {
    const pct = total > 0 ? (t.trade_amount / total * 100).toFixed(1) : '0.0'
    const yAmt = yuanta?.by_type?.[idx]?.trade_amount ?? null
    const yPct = (yAmt != null && t.trade_amount > 0) ? (yAmt / t.trade_amount * 100).toFixed(1) : null
    const yRow = (yuanta && yPct != null) ? `
      <div class="sbk-type-yuanta">
        <span class="sbk-type-yuanta-lbl">元大</span>
        <span class="sbk-type-yuanta-pct">${yPct}%</span>
        <span class="sbk-type-yuanta-amt">${sbkFmtAmt(yAmt)}</span>
      </div>` : ''
    return `
      <div class="sbk-type-card">
        <div class="sbk-type-label">${t.label}</div>
        <div class="sbk-type-main">
          <span class="sbk-type-pct">${pct}%</span>
          <span class="sbk-type-amt">${sbkFmtAmt(t.trade_amount)}</span>
        </div>
        ${yRow}
      </div>`
  }).join('')
}

function sbkCurrentTableRows() {
  if (!_sbkTableData) return []
  return _sbkTableData.brokers
}

function sbkRenderTable() {
  const tbody = document.getElementById('sbk-tbody')
  if (!tbody) return
  const rows = sbkCurrentTableRows()
  tbody.innerHTML = rows.map((b, i) => `
    <tr>
      <td class="td-l"><span class="sbk-rank-num">${b.rank}</span></td>
      <td class="td-c">${sbkDltBadge(b.rank_chg)}</td>
      <td class="td-l"><span class="td-code-val">${b.code}</span></td>
      <td class="td-l"><span class="td-name-val" title="${b.name}">${b.name}</span></td>
      <td>${sbkFmtBil(b.trade_amount)}</td>
      <td><span class="td-pct-val">${b.market_share.toFixed(2)}%</span></td>
      <td>${sbkFmtBil(b.ytd_amount)}</td>
      <td><span class="td-pct-val">${b.ytd_share.toFixed(2)}%</span></td>
    </tr>`).join('')

  // 手機版（mobile-table.js）：排名＋名稱＋升降收成兩行名稱欄（代號在第二行），
  // 「顯示」切本月／今年以來：成交（整數億）｜市佔率（使用者 2026-12-18 定案）
  const ytd = _sbkMSlice === 'ytd'
  mtRender('sbk-mtable', ['券商', '成交', '市佔率'], rows.map(b => {
    const chg = b.rank_chg
    const mv = chg == null ? { move: 'NEW', moveCls: 'dlt-badge nw' }
      : chg === 0 ? {} : { move: (chg > 0 ? '▲' : '▼') + Math.abs(chg), moveCls: 'dlt-badge ' + (chg > 0 ? 'up' : 'dn') }
    const amt = ytd ? b.ytd_amount : b.trade_amount
    const share = ytd ? b.ytd_share : b.market_share
    return [
      { rank: b.rank, name: b.name, sub: b.code, ...mv },
      amt == null ? '-' : mtYi(amt / 1e8),
      { v: share == null ? '-' : share.toFixed(2) + '%', cls: 'td-pct-val' },
    ]
  }), { rank: true })
}
let _sbkMSlice = 'month'   // 手機表格「顯示」：month 本月／ytd 今年以來

// ── Table controls（XLSX 匯出）──────────────────────────────────────────────
// 排行表一律顯示全部券商，匯出共用 exportTableXlsx()（static/js/xlsx-export.js）。

function sbkInitTableControls() {
  mtBindSlice('sbk-mslice', v => { _sbkMSlice = v; sbkRenderTable() })
  const btn = document.getElementById('sbk-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sbkExportTableXlsx)
  }
}

function sbkExportTableXlsx() {
  const rows = sbkCurrentTableRows()
  if (!rows.length) return
  const headers = ['排名', '代號', '名稱', '本月成交(億)', '月市佔率(%)', '今年以來成交(億)', '年市佔率(%)']
  const dataRows = rows.map(b => [
    b.rank, b.code, b.name,
    Math.round(b.trade_amount / 1e6) / 100, b.market_share,
    Math.round(b.ytd_amount / 1e6) / 100, b.ytd_share,
  ])
  const period = document.getElementById('sbk-month-select')?.value || ''
  exportTableXlsx(xlsxFilename(['複委託月成交統計', '券商排行'], period), '券商排行', headers, dataRows)
}

// ── 類型市佔 ─────────────────────────────────────────────────────────────────

function sbkBrokerColor(code) {
  return tsCompareColor(_sbkSlots.get(code) ?? 0)
}

async function sbkLoadTypeHistory() {
  const emptyEl = document.getElementById('sbk-ts-empty')
  const contEl = document.getElementById('sbk-ts-content')
  try {
    const d = await fetch('/api/sbk-trading/history').then(r => r.json())
    if (!d.ok) throw new Error(d.error)
    _sbkHistoryData = d
    _sbkSelected = d.brokers.slice(0, 5).map(b => b.code)
    _sbkSlots = new Map(_sbkSelected.map((c, i) => [c, i]))
    if (emptyEl) emptyEl.style.display = 'none'
    if (contEl) contEl.style.display = 'block'
    sbkRenderChips()
    sbkDrawTypeShareChart()
    requestAnimationFrame(() => { _sbkTypeChart && _sbkTypeChart.resize() })
  } catch {
    if (emptyEl) emptyEl.style.display = 'flex'
    if (contEl) contEl.style.display = 'none'
  }
}

function sbkRenderChips() {
  const row = document.getElementById('sbk-broker-chips')
  if (!row || !_sbkHistoryData) return
  row.innerHTML = _sbkSelected.map(code => {
    const b = _sbkHistoryData.brokers.find(x => x.code === code)
    if (!b) return ''
    const slot = _sbkSlots.get(code) ?? 0
    return `<span class="sbk-broker-chip" style="${tsCompareChipStyle(slot)}">
      ${tsCompareSwatch(slot)}${sbkDisplayName(b.name)}
      <button class="sbk-chip-remove" onclick="sbkRemoveBroker('${code}')" title="移除">×</button>
    </span>`
  }).join('') + `<button class="sbk-chip-add" onclick="sbkTogglePicker()">+ 新增券商</button>`
}

function sbkRemoveBroker(code) {
  _sbkSelected = _sbkSelected.filter(c => c !== code)
  _sbkSlots.delete(code)   // 其他家的色號不動
  sbkRenderChips(); sbkRenderPickerItems(); sbkDrawTypeShareChart()
}
function sbkTogglePicker() {
  _sbkPickerOpen = !_sbkPickerOpen
  const el = document.getElementById('sbk-broker-picker')
  if (!el) return
  if (_sbkPickerOpen) { sbkRenderPickerItems(); el.style.display = 'flex' }
  else el.style.display = 'none'
}
function sbkRenderPickerItems() {
  const el = document.getElementById('sbk-broker-picker')
  if (!el || !_sbkHistoryData) return
  const rest = _sbkHistoryData.brokers.filter(b => !_sbkSelected.includes(b.code))
  el.innerHTML = rest.length
    ? rest.map(b => `<button class="sbk-picker-item" onclick="sbkAddBroker('${b.code}')">${sbkDisplayName(b.name)}</button>`).join('')
    : '<span style="font-size:12px;color:var(--sbk-text-muted)">已選擇全部券商</span>'
}
function sbkAddBroker(code) {
  if (_sbkSelected.includes(code)) return
  if (_sbkSelected.length >= TS_COMPARE_MAX) { showToast(`最多同時比較 ${TS_COMPARE_MAX} 家券商`); return }
  _sbkSlots.set(code, tsCompareFreeSlot([..._sbkSlots.values()]))
  _sbkSelected.push(code)
  _sbkPickerOpen = false
  const p = document.getElementById('sbk-broker-picker')
  if (p) p.style.display = 'none'
  sbkRenderChips(); sbkDrawTypeShareChart()
}

// 圖表跟匯出共用同一份「目前實際顯示的資料」——區間（12/24/36M）、類型
// 篩選、已選券商都算進去，避免圖表跟匯出各自重算一次、兩邊漸漸兜不起來。
function sbkCurrentTypeShareData() {
  if (!_sbkHistoryData) return null
  const d = _sbkHistoryData
  const n = _sbkTypeRange > 0 ? Math.min(_sbkTypeRange, d.labels.length) : d.labels.length
  const labels = d.labels.slice(-n)
  const visible = _sbkSelected.map(code => d.brokers.find(b => b.code === code)).filter(Boolean)
  const series = visible.map(b => ({
    code: b.code,
    name: sbkDisplayName(b.name),
    data: (_sbkTypeIdx === 0 ? b.shares_total : b.shares_type[_sbkTypeIdx - 1]).slice(-n),
  }))
  return { labels, series }
}

function sbkDrawTypeShareChart() {
  const cur = sbkCurrentTypeShareData()
  if (!cur) return
  // 上方的券商標籤就是圖例，不另外畫
  _sbkTypeChart = tsDrawChart(_sbkTypeChart, {
    canvas: document.getElementById('sbk-typeshare-canvas'),
    labels: cur.labels,
    series: cur.series.map(s => ({ label: s.name, color: sbkBrokerColor(s.code), data: s.data })),
    unit: '%',
  })
}

document.addEventListener('themechange', () => {
  if (_sbkTypeChart) sbkDrawTypeShareChart()
})

function sbkExportTypeShareXlsx() {
  const cur = sbkCurrentTypeShareData()
  if (!cur || !cur.series.length) return
  const headers = ['月份', ...cur.series.map(s => s.name)]
  const dataRows = cur.labels.map((label, i) => [
    label,
    ...cur.series.map(s => s.data[i] != null ? Number(s.data[i].toFixed(2)) : ''),
  ])
  const typeLabel = ['合計', '非專業投資人', '專業投資人', '高資產客戶', '專業機構投資人'][_sbkTypeIdx]
  exportTableXlsx(xlsxFilename(['複委託月成交統計', '類型市佔', typeLabel], cur.labels[0], cur.labels[cur.labels.length - 1]), '類型市佔', headers, dataRows)
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sbkPreloading = null
function sbkPreload() {
  sbkInitViewToggle()
  sbkInitTableControls()
  if (!_sbkPreloading) {
    _sbkInited = true
    _sbkPreloading = (() => {
      sbkShowState('sbk-state-loading')
      return sbkLoadPeriods().catch(() => sbkShowState('sbk-state-empty'))
    })()
  }
  return _sbkPreloading
}

const _sbkOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sbkOrigSelect(id)
  if (id !== 'sbk_trading') return
  sbkPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sbk_trading', sbkCheckUpdate)
  else sbkCheckUpdate()
}

window.Boot?.register('sbk_trading', {
  badge: 'sbk-update-status',
  preload: sbkPreload,
  check: sbkCheckUpdate,
  fetch: sbkStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 信用交易統計 (sfb_margin)
//
// 篩選列（市場／指標／區間）在卡片外；融資、融券各一張圖（各自的 Y 軸），
// 最新一期數字＋較上月放在圖卡裡；資券相抵金額小，寫成圖下面一行字。
// 市場同時換圖、圖卡數字、資券相抵那一行跟逐期資料。純儀表板，抓資料走右上角
// 狀態標籤。原始資料單位：交易值、融資餘額十億元（×10＝億），融券餘額百萬股，
// 佔比是小數（×100＝%）。
// ══════════════════════════════════════════════════════════════════════════════

const SFM_DO  = 'day_offset_of_margin_purchasing_and_short_selling'   // 資券相抵（當沖）欄位名

function _sfmVar(name) {
  const el = document.getElementById('panel-sfb_margin')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
// 指標 → 兩張圖各自的欄位、單位、換算、畫法（交易值、餘額用柱狀；佔比是比率用折線）
const _x10 = v => v == null ? null : v * 10, _x100 = v => v == null ? null : v * 100, _x1 = v => v
const SFM_VIEWS = {
  val: { kind: 'bar',  mp: ['margin_purchasing', '億', _x10], ss: ['short_selling', '億', _x10] },
  pct: { kind: 'line', mp: ['margin_purchasing_ratio', '%', _x100], ss: ['short_selling_ratio', '%', _x100] },
  bal: { kind: 'bar',  mp: ['balance_of_margin_purchasing', '億', _x10], ss: ['balance_of_short_selling', '百萬股', _x1] },
}
const SFM_SERIES = { mp: { label: '融資', color: '--sfm-cat-1' }, ss: { label: '融券', color: '--sfm-cat-3' } }
const SFM_VIEW_NAME = { val: { mp: '融資買進', ss: '融券賣出' }, pct: { mp: '融資買進佔比', ss: '融券賣出佔比' }, bal: { mp: '融資餘額', ss: '融券餘額' } }

let _sfmMissing    = []
let _sfmFetching   = false
let _sfmTrend      = null
let _sfmCharts     = { mp: null, ss: null }
let _sfmView       = 'val'       // 'val' 交易值 | 'pct' 佔比 | 'bal' 餘額
let _sfmRange      = 12          // 12 | 24 | 36
let _sfmMkt        = 'combined'  // 'combined' | 'twse' | 'tpex'：圖跟表格共用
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
// 較上月：金額、張數寫變動率 %；佔比寫兩期相減的百分點（panel-ui-system「比率的增減」）
function sfmChgHtml(a, b, isPt) {
  if (a == null || b == null || (!isPt && !b)) return '-'
  const d = Number((isPt ? a - b : (a / b - 1) * 100).toFixed(2))
  if (d === 0) return '<span class="sfm-nc">–</span>'   // 持平：不上色
  return `<span class="${d > 0 ? 'sfm-up' : 'sfm-dn'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(2)}${isPt ? ' 百分點' : '%'}</span>`
}
function sfmFmt2(v) {
  return v == null ? '-' : v.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
// 圖卡上的數字：`23,342.90 億`（單位小字）、`4.87%`
function sfmFigNum(v, unit) {
  if (v == null) return '-'
  return unit === '%' ? `${sfmFmt2(v)}%` : `${sfmFmt2(v)} <small>${unit}</small>`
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

// 篩選列三組都是範圍版膠囊（同一列好幾組帶標籤的篩選，panel-ui-system「篩選列」）
function sfmBindScope(id, onPick) {
  const g = document.getElementById(id)
  if (!g || g.dataset.bound) return
  g.dataset.bound = '1'
  g.addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'); if (!b || !g.contains(b)) return
    g.querySelectorAll('button[data-v]').forEach(x => x.classList.toggle('active', x === b))
    onPick(b.dataset.v)
  })
}
function sfmInitToggles() {
  sfmBindScope('sfm-mkt', v => { _sfmMkt = v; sfmDrawCards(); sfmRenderTable() })
  sfmBindScope('sfm-view', v => { _sfmView = v; sfmDrawCards() })
  sfmBindScope('sfm-range', v => { _sfmRange = parseInt(v, 10); sfmDrawCards() })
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

// ── 融資、融券兩張圖＋資券相抵一行 ─────────────────────────────────────────

function sfmDrawCards() {
  if (!_sfmTrend) return
  const d = _sfmTrend, mkt = d[_sfmMkt], view = SFM_VIEWS[_sfmView]
  const n = d.labels.length, last = n - 1, from = Math.max(0, n - _sfmRange)
  const panel = getComputedStyle(document.getElementById('panel-sfb_margin'))
  ;['mp', 'ss'].forEach(k => {
    const [field, unit, conv] = view[k], isPt = unit === '%'
    const all = (mkt[field] || []).map(conv)
    document.getElementById(`sfm-fig-${k}`).innerHTML =
      `<span class="sfm-fig-k">${SFM_VIEW_NAME[_sfmView][k]}</span><strong>${sfmFigNum(all[last], unit)}</strong>` +
      `<span class="sfm-fig-d">較上月 ${sfmChgHtml(all[last], all[last - 1], isPt)}</span>`
    _sfmCharts[k] = tsDrawChart(_sfmCharts[k], {
      canvas: document.getElementById(`sfm-chart-${k}`),
      kind: view.kind,
      labels: d.labels.slice(from),
      series: [{ label: SFM_VIEW_NAME[_sfmView][k], color: panel.getPropertyValue(SFM_SERIES[k].color).trim(), data: all.slice(from) }],
      unit,
      ...(isPt ? { fmtTick: v => `${tsFmtNum(v, Math.max(...all.slice(from).filter(x => x != null)) < 3 ? 2 : 0)}%` } : {}),
    })
  })
  const doV = mkt[SFM_DO] || [], doR = mkt[SFM_DO + '_ratio'] || []
  document.getElementById('sfm-do-note').innerHTML =
    `資券相抵交易值 <b>${sfmCellYi(doV[last])}</b> · 佔比 ${sfmFmtPct(doR[last])} · 較上月 ${sfmChgHtml(doV[last], doV[last - 1], false)}`
}

// ── Detail table ────────────────────────────────────────────────────────────

function sfmTableStartIdx(n) {
  return _sfmTableLimit > 0 ? Math.max(0, n - _sfmTableLimit) : 0
}

function sfmRenderTable() {
  if (!_sfmTrend) return
  const mkt = _sfmTrend[_sfmMkt]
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

  // 小版（mobile-table.js）：融資／融券／資券相抵並排，「顯示」切交易值／佔比／餘額。
  // 交易值不放總成交值：四欄在 360～390px 寬放不下
  const yi = v => mtYi(v == null ? null : v * 10)   // 原始單位十億元 → 整數億
  const cols = {
    val: [['融資', 'sfm-uc1', 'margin_purchasing', yi],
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
  const mkt = _sfmTrend[_sfmMkt]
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
  const mktLabel = { combined: '合計', twse: '上市', tpex: '上櫃' }[_sfmMkt]
  exportTableXlsx(xlsxFilename(['信用交易', mktLabel], labels[start], labels[n - 1]), '逐期資料', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function sfmRenderAll() {
  if (!_sfmTrend) return
  sfmDrawCards()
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

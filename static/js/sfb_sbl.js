// ══════════════════════════════════════════════════════════════════════════════
// 借券交易統計 (sfb_sbl)
//
// 由上而下：借券餘額（堆疊柱：賣出未還＋其他用途）＋摘要卡 → 當月交易（指標切換，
// 借券交易、借券賣出兩張圖並排，區間跟借券餘額連動）→ 逐期資料。純儀表板，抓資料走
// 右上角狀態標籤。原始資料單位：金額十億元（×10＝億）、張數（÷1e4＝萬張）、佔比是
// 小數（×100＝%）。
// ══════════════════════════════════════════════════════════════════════════════

function _sblVar(name) {
  const el = document.getElementById('panel-sfb_sbl')
  return getComputedStyle(el).getPropertyValue(name).trim()
}

let _sblMissing    = []
let _sblFetching   = false
let _sblTrend      = null
let _sblCharts     = { bal: null, trade: null, short: null }
let _sblView       = 'val'   // 當月交易：'val' 成交值 | 'vp' 值佔比 | 'vol' 成交量 | 'qp' 量佔比
let _sblRange      = 12      // 12 | 24 | 36（月）：借券餘額跟當月交易共用
let _sblTableLimit = 12
let _sblInited     = false

// 當月交易的指標 → 兩張圖的欄位、單位、換算、畫法（金額、張數用柱狀；佔比是比率用折線）
const _sblX10 = v => v == null ? null : v * 10, _sblX100 = v => v == null ? null : v * 100, _sblWan = v => v == null ? null : v / 1e4
const SBL_VIEWS = {
  val: { name: '成交值', unit: '億',   conv: _sblX10,  kind: 'bar',  trade: 'sbl_trade_value',        short: 'sbl_short_value' },
  vp:  { name: '值佔比', unit: '%',    conv: _sblX100, kind: 'line', trade: 'sbl_trade_pct',          short: 'sbl_short_pct' },
  vol: { name: '成交量', unit: '萬張', conv: _sblWan,  kind: 'bar',  trade: 'sbl_trading_volume',     short: 'sbl_short_volume' },
  qp:  { name: '量佔比', unit: '%',    conv: _sblX100, kind: 'line', trade: 'sbl_trading_volume_pct', short: 'sbl_short_volume_pct' },
}

// ── Formatters ────────────────────────────────────────────────────────────────

function sblFmtYi(n) {
  if (n == null) return '-'
  return (n * 10).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function sblFmtN(n) {
  if (n == null) return '-'
  return Math.round(n).toLocaleString('zh-TW')
}
// 表格儲存格帶單位（`31,196.50 億`、`15,211,473 張`），缺值只顯示 `-`
function sblCellYi(n) { return n == null ? '-' : sblFmtYi(n) + ' 億' }
function sblCellN(n)  { return n == null ? '-' : sblFmtN(n) + ' 張' }
function sblFmtPct(v) {
  if (v == null) return '-'
  return (v * 100).toFixed(2) + '%'
}
function sblFmt(v, d = 2) {
  return v == null ? '-' : v.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })
}
// 較上月：金額、張數寫變動率 %；佔比寫兩期相減的百分點（panel-ui-system「比率的增減」）
function sblChgHtml(a, b, isPt) {
  if (a == null || b == null || (!isPt && !b)) return '-'
  const d = Number((isPt ? a - b : (a / b - 1) * 100).toFixed(2))
  if (d === 0) return '<span class="sbl-nc">–</span>'   // 持平：不上色
  return `<span class="${d > 0 ? 'sbl-up' : 'sbl-down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(2)}${isPt ? ' 百分點' : '%'}</span>`
}
function sblNum(v, unit, d = 2) {
  if (v == null) return '-'
  return unit === '%' ? `${sblFmt(v, d)}%` : `${sblFmt(v, d)} <small>${unit}</small>`
}

// ── State banners ────────────────────────────────────────────────────────────

function sblShowState(which) {
  const map = {
    'sbl-state-loading': 'flex', 'sbl-state-empty': 'flex',
    'sbl-state-error': 'flex', 'sbl-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function sblCheckUpdate() {
  const d = await checkUpdateStatus('sbl-update-status', '/api/sfb-sbl/check-update', sblStartFetch)
  if (!d) return
  _sblMissing = d.missing || []
}

async function sblStartFetch() {
  if (_sblFetching || _sblMissing.length === 0) return
  _sblFetching = true
  renderStatusBadge('sbl-update-status', 'fetching', { total: _sblMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'sfb_sbl' }),
    }).then(r => r.json())
    _sblFetching = false
    if (d.ok) {
      _sblTrend = null
      await sblCheckUpdate()
      await sblLoadTrend()
      sblShowState('sbl-content')
    } else {
      renderStatusBadge('sbl-update-status', 'error', { onRetry: sblStartFetch })
    }
  } catch {
    _sblFetching = false
    renderStatusBadge('sbl-update-status', 'error', { onRetry: sblStartFetch })
  }
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function sblLoadTrend() {
  try {
    const d = await fetch('/api/sfb-sbl/trend').then(r => r.json())
    if (d.ok) { _sblTrend = d; sblRenderAll() }
  } catch {}
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sblBindGroup(id, onPick) {
  const g = document.getElementById(id)
  if (!g || g.dataset.bound) return
  g.dataset.bound = '1'
  g.addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'); if (!b || !g.contains(b)) return
    g.querySelectorAll('button[data-v]').forEach(x => x.classList.toggle('active', x === b))
    onPick(b.dataset.v)
  })
}
function sblInitToggles() {
  sblBindGroup('sbl-range', v => { _sblRange = parseInt(v, 10); sblDrawBalance(); sblDrawTrade() })
  sblBindGroup('sbl-view', v => { _sblView = v; sblDrawTrade() })
}

function sblInitTableControls() {
  mtBindSlice('sbl-mslice', v => { _sblMSlice = v; sblRenderTable() })
  const sel = document.getElementById('sbl-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => { _sblTableLimit = parseInt(e.target.value, 10); sblRenderTable() })
  }
  const btn = document.getElementById('sbl-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', sblExportTableXlsx)
  }
}

// ── 借券餘額：堆疊柱＋摘要卡 ─────────────────────────────────────────────────

function sblDrawBalance() {
  if (!_sblTrend) return
  const d = _sblTrend, n = d.labels.length, last = n - 1, from = Math.max(0, n - _sblRange)
  const tot = d.sbl_balance_shares.map(_sblWan), sold = d.sbl_short_balance_shares.map(_sblWan)
  const rest = tot.map((v, i) => v == null || sold[i] == null ? null : v - sold[i])
  const ratio = d.sbl_balance_shares.map((v, i) => v && d.sbl_short_balance_shares[i] != null ? d.sbl_short_balance_shares[i] / v * 100 : null)
  const bv = d.sbl_balance_value.map(_sblX10)
  const panel = getComputedStyle(document.getElementById('panel-sfb_sbl'))
  const css = k => panel.getPropertyValue(k).trim()
  const sl = a => a.slice(from)
  _sblCharts.bal = tsDrawChart(_sblCharts.bal, {
    canvas: document.getElementById('sbl-chart-bal'),
    kind: 'stackbar', absolute: true, surface: css('--sbl-surface'),
    labels: sl(d.labels),
    series: [
      { label: '賣出未還', color: css('--sbl-short'), data: sl(sold) },
      { label: '其他用途', color: css('--sbl-other'), data: sl(rest) },
    ],
    unit: '萬張',
    legendEl: document.getElementById('sbl-bal-legend'),
    pointLabels: { values: sl(tot), fmt: v => sblFmt(v, 0) },
    tipExtra: i => [
      { label: '借券餘額', text: `${sblFmt(sl(tot)[i])} 萬張` },
      { label: '賣出佔餘額', text: `${sblFmt(sl(ratio)[i])}%` },
    ],
  })

  // 摘要三列（使用者定案）：借券餘額（最新一期，張數＋市值）／賣出未還｜賣出佔餘額／區間條
  // （圖上區間的最高／最低＋最新一期，沒有平均）。卡片標題右邊寫「最新一期 月份」。
  const shown = sl(tot).map((v, k) => ({ v, label: d.labels[from + k] })).filter(r => r.v != null)
  const hi = shown.reduce((a, r) => r.v > a.v ? r : a, shown[0]), lo = shown.reduce((a, r) => r.v < a.v ? r : a, shown[0])
  const stat = (k, v, note, cls = '', wide = false) =>
    `<div class="sbl-stat${wide ? ' wide' : ''}"><div class="sbl-stat-k">${k}</div><div class="sbl-stat-v ${cls}">${v}</div><div class="sbl-stat-n">${note}</div></div>`
  document.getElementById('sbl-summary-meta').textContent = `最新一期 ${d.labels[last]}`
  document.getElementById('sbl-stats').innerHTML =
    stat('借券餘額', sblNum(tot[last], '萬張'),
      `較上月 ${sblChgHtml(tot[last], tot[last - 1])}<br>市值 ${sblFmt(bv[last])} 億 · 較上月 ${sblChgHtml(bv[last], bv[last - 1])}`, '', true) +
    stat('賣出未還', sblNum(sold[last], '萬張'), `較上月 ${sblChgHtml(sold[last], sold[last - 1])}`) +
    stat('賣出佔餘額', sblNum(ratio[last], '%'), `較上月 ${sblChgHtml(ratio[last], ratio[last - 1], true)}`) +
    (shown.length ? tsRangeStatHtml({ p: 'sbl', lo, hi, latest: tot[last], unit: '萬張', fmt: v => sblFmt(v, 0),
      span: `${shown[0].label} – ${shown[shown.length - 1].label}` }) : '')
}

// ── 當月交易：借券交易、借券賣出兩張圖 ───────────────────────────────────────

function sblDrawTrade() {
  if (!_sblTrend) return
  const d = _sblTrend, view = SBL_VIEWS[_sblView], isPt = view.unit === '%'
  const n = d.labels.length, last = n - 1, from = Math.max(0, n - _sblRange)
  const panel = getComputedStyle(document.getElementById('panel-sfb_sbl'))
  ;[['trade', '借券交易', '--sbl-trade'], ['short', '借券賣出', '--sbl-short']].forEach(([k, name, color]) => {
    const all = (d[view[k]] || []).map(view.conv)
    document.getElementById(`sbl-fig-${k}`).innerHTML =
      `<span class="sbl-fig-k">${view.name}</span><strong>${sblNum(all[last], view.unit)}</strong>` +
      `<span class="sbl-fig-d">較上月 ${sblChgHtml(all[last], all[last - 1], isPt)}</span>`
    const shown = all.slice(from)
    _sblCharts[k] = tsDrawChart(_sblCharts[k], {
      canvas: document.getElementById(`sbl-chart-${k}`),
      kind: view.kind,
      labels: d.labels.slice(from),
      series: [{ label: name + view.name, color: panel.getPropertyValue(color).trim(), data: shown }],
      unit: view.unit,
      ...(isPt ? { fmtTick: v => `${tsFmtNum(v, Math.max(...shown.filter(x => x != null)) < 3 ? 2 : 0)}%` } : {}),
    })
  })
}

// ── Detail table ────────────────────────────────────────────────────────────

function sblTableStartIdx(n) {
  return _sblTableLimit > 0 ? Math.max(0, n - _sblTableLimit) : 0
}

function sblRenderTable() {
  if (!_sblTrend) return
  const d = _sblTrend
  const n = d.labels.length
  const start = sblTableStartIdx(n)
  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    rows += `<tr>
      <td class="sbl-td-period">${d.labels[i]}</td>
      <td class="sbl-grp-sep">${sblCellYi(d.sbl_trade_value?.[i])}</td>
      <td class="dt-share">${sblFmtPct(d.sbl_trade_pct?.[i])}</td>
      <td>${sblCellN(d.sbl_trading_volume?.[i])}</td>
      <td class="dt-share-2">${sblFmtPct(d.sbl_trading_volume_pct?.[i])}</td>
      <td class="sbl-grp-sep">${sblCellYi(d.sbl_short_value?.[i])}</td>
      <td class="dt-share">${sblFmtPct(d.sbl_short_pct?.[i])}</td>
      <td>${sblCellN(d.sbl_short_volume?.[i])}</td>
      <td class="dt-share-2">${sblFmtPct(d.sbl_short_volume_pct?.[i])}</td>
      <td class="sbl-grp-sep">${sblCellYi(d.sbl_balance_value?.[i])}</td>
      <td>${sblCellN(d.sbl_balance_shares?.[i])}</td>
      <td class="sbl-grp-sep">${sblCellN(d.sbl_short_balance_shares?.[i])}</td>
    </tr>`
  }
  const tbody = document.getElementById('sbl-table-body')
  if (tbody) tbody.innerHTML = rows

  // 手機版（mobile-table.js）：借券交易／借券賣出／借券餘額並排，「顯示」切金額／張數／佔比（方案 A）
  const yi = v => mtYi(v == null ? null : v * 10)   // 原始單位十億元 → 整數億
  // 張數用整數萬張（電腦版「16,530,836 張」四欄放不下）。交易量跟餘額拆成兩個切面（使用者 2026-12-18 決定）：
  // 原本一個切面四欄要寫成「1,653萬張」（不留空格）才塞得下
  const wan = v => v == null ? '-' : Math.round(v / 1e4).toLocaleString('en-US') + ' 萬張'
  const T = 'sbl-uc-trade', S = 'sbl-uc-short', B = 'sbl-uc-bal'
  const cols = {
    amt: [['借券交易', T, 'sbl_trade_value', yi], ['借券賣出', S, 'sbl_short_value', yi], ['借券餘額', B, 'sbl_balance_value', yi]],
    vol: [['借券交易', T, 'sbl_trading_volume', wan], ['借券賣出', S, 'sbl_short_volume', wan]],
    bal: [['借券餘額', B, 'sbl_balance_shares', wan], ['賣出餘額', S, 'sbl_short_balance_shares', wan]],
    pct: [['交易值比', T, 'sbl_trade_pct', sblFmtPct, 'dt-share'], ['交易量比', T, 'sbl_trading_volume_pct', sblFmtPct, 'dt-share-2'],
          ['賣出值比', S, 'sbl_short_pct', sblFmtPct, 'dt-share'], ['賣出量比', S, 'sbl_short_volume_pct', sblFmtPct, 'dt-share-2']],
  }[_sblMSlice]
  const mrows = []
  for (let i = n - 1; i >= start; i--) mrows.push([d.labels[i], ...cols.map(([, , key, fmt, cls]) => ({ v: fmt(d[key]?.[i]), cls }))])
  mtRender('sbl-mtable', ['月份', ...cols.map(([v, cls]) => ({ v, cls }))], mrows)
}
let _sblMSlice = 'amt'   // 手機表格「顯示」：amt 金額／vol 張數／bal 餘額（張數）／pct 佔比

function sblExportTableXlsx() {
  if (!_sblTrend) return
  const d = _sblTrend
  const n = d.labels.length
  const start = sblTableStartIdx(n)
  const headers = [
    '月份',
    '借券交易 成交值 (十億元)', '借券交易 值佔比 (%)', '借券交易 成交量 (張)', '借券交易 量佔比 (%)',
    '借券賣出 成交值 (十億元)', '借券賣出 值佔比 (%)', '借券賣出 成交量 (張)', '借券賣出 量佔比 (%)',
    '借券餘額 市值 (十億元)', '借券餘額 張數', '借券賣出餘額 張數',
  ]
  // 匯出照金管會 t14-1 原表的數值與單位，不換算、不捨入（使用者 2026/10 決定）：
  // 金額十億元、佔比 %、張數保留零股小數（借券賣出餘額如 15,802,805.331）。
  // 佔比在 cleaner 存成 ÷100 的小數，×100 還原時用 toPrecision 只去掉浮點雜訊
  const raw = v => v != null ? v : ''
  const pc  = v => v != null ? +(v * 100).toPrecision(12) : ''
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    dataRows.push([
      d.labels[i],
      raw(d.sbl_trade_value?.[i]), pc(d.sbl_trade_pct?.[i]), raw(d.sbl_trading_volume?.[i]), pc(d.sbl_trading_volume_pct?.[i]),
      raw(d.sbl_short_value?.[i]), pc(d.sbl_short_pct?.[i]), raw(d.sbl_short_volume?.[i]), pc(d.sbl_short_volume_pct?.[i]),
      raw(d.sbl_balance_value?.[i]), raw(d.sbl_balance_shares?.[i]), raw(d.sbl_short_balance_shares?.[i]),
    ])
  }
  exportTableXlsx(xlsxFilename(['借券交易'], d.labels[start], d.labels[n - 1]), '逐期資料', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function sblRenderAll() {
  if (!_sblTrend) return
  sblDrawBalance()
  sblDrawTrade()
  sblRenderTable()
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _sblPreloading = null
function sblPreload() {
  sblInitToggles()
  sblInitTableControls()
  if (!_sblPreloading) {
    _sblInited = true
    _sblPreloading = (() => {
      sblShowState('sbl-state-loading')
      return fetch('/api/sfb-sbl/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await sblLoadTrend()
          sblShowState('sbl-content')
        } else {
          sblShowState('sbl-state-empty')
        }
      }).catch(() => sblShowState('sbl-state-empty'))
    })()
  }
  return _sblPreloading
}

const _sblOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _sblOrigSelect(id)
  if (id !== 'sfb_sbl') return
  sblPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('sfb_sbl', sblCheckUpdate)
  else sblCheckUpdate()
}

window.Boot?.register('sfb_sbl', {
  badge: 'sbl-update-status',
  preload: sblPreload,
  check: sblCheckUpdate,
  fetch: sblStartFetch,
})

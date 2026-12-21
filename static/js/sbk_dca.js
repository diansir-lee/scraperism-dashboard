// ══════════════════════════════════════════════════════════════════════════════
// 複委託定額定股 (sbk_dca)
//
// 純儀表板（沒有「管理」分頁），抓資料走右上角狀態標籤。總成交＝定期定額＋定期定股＋投顧合作；
// 投顧合作金額很小（幾百萬），摘要卡只寫一行。走勢圖用 tsDrawChart：成交金額是堆疊柱（柱頂寫合計），
// 累計戶數是折線（同一人可能兩種都辦，戶數不加總）。右邊摘要卡固定看最新一期。
// ══════════════════════════════════════════════════════════════════════════════

function _sdcaVar(name) {
  const el = document.getElementById('panel-sbk_dca')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
// 順序＝表格、圖例、柱子由下往上（最多的放最底）
const SDCA_CATS = [
  { key: 'dca',  label: '定期定額', var: '--sdca-cat-1' },
  { key: 'dcs',  label: '定期定股', var: '--sdca-cat-2' },
  { key: 'dca3', label: '定期定額（投顧合作）', short: '投顧合作', var: '--sdca-cat-3' },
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
  if (abs >= 1e8) return sign + sdcaYi(abs)
  if (abs >= 1e4) return sign + (abs / 1e4).toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' 萬'
  return (n).toLocaleString('zh-TW')
}
function sdcaFmtAccts(n) { return n == null ? '-' : Math.round(n).toLocaleString('zh-TW') }
function sdcaYi(n) { return n == null ? '-' : (n / 1e8).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 億' }
// 增減：正紅負綠，正負號跟顏色照捨入後的數字；缺值 '-'
function sdcaChg(v, unit = '', d = 0) {
  if (v == null || !isFinite(v)) return '<span class="sdca-nc">-</span>'
  const r = Number(v.toFixed(d))
  return `<span class="${r > 0 ? 'sdca-up' : r < 0 ? 'sdca-dn' : 'sdca-nc'}">${r > 0 ? '+' : r < 0 ? '−' : ''}${
    Math.abs(r).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })}${unit}</span>`
}
function sdcaPct(v) { return v == null ? '-' : v.toFixed(2) + '%' }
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

// trend 回傳的欄位是 dcs_／dca_／dca3_ + _accts／_amt
function sdcaCol(key, metric) { return _sdcaTrend[`${key}_${metric}`] || [] }
// 三類成交加總；任何一類缺就不算
function sdcaTotal() {
  const cols = SDCA_CATS.map(c => sdcaCol(c.key, 'amt'))
  return _sdcaTrend.labels.map((_, i) => cols.some(c => c[i] == null) ? null : cols.reduce((s, c) => s + c[i], 0))
}
// 佔同月複委託總成交（sbk_trading 的資料；那個月還沒抓到就是 null）
function sdcaOfMarket(i, total = sdcaTotal()) {
  const m = _sdcaTrend.market_amt?.[i]
  return total[i] == null || !m ? null : total[i] / m * 100
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function sdcaInitToggles() {
  const mt = document.getElementById('sdca-metric-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.sdca-chip'); if (!b) return
      _sdcaMetric = b.dataset.v
      mt.querySelectorAll('.sdca-chip').forEach(x => x.classList.toggle('active', x === b))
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
  const ex = document.getElementById('sdca-chart-export-btn')
  if (ex && !ex.dataset.bound) {
    ex.dataset.bound = '1'
    ex.addEventListener('click', sdcaExportChartXlsx)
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

// ── 摘要卡 ───────────────────────────────────────────────────────────────────
// 固定看最新一期（不跟著「指標」換），三列：總成交金額（較上月、較去年同月、佔複委託總成交）／
// 兩類成交金額／兩類累計戶數；投顧合作金額太小，寫在卡片最下面一行。
// 增減照摘要卡寫法：金額寫變動率 %、戶數寫戶、佔比寫百分點，▲▼、跌用藍（.sdca-sdn）

// 摘要卡的增減：▲／▼＋數字，持平「–」、缺值「-」
function sdcaSumChg(v, unit, d = 2) {
  if (v == null || !isFinite(v)) return '-'
  const r = Number(v.toFixed(d))
  return r === 0 ? '–' : `<span class="${r > 0 ? 'sdca-up' : 'sdca-sdn'}">${r > 0 ? '▲' : '▼'} ${
    Math.abs(r).toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d })}${unit}</span>`
}
function sdcaRate(a, b) { return (a == null || b == null || !b) ? null : (a / b - 1) * 100 }

function sdcaRenderSummary() {
  const d = _sdcaTrend; if (!d || !d.labels.length) return
  const i = d.labels.length - 1, p = i - 1, total = sdcaTotal()
  const ly = d.labels.indexOf(`${+d.labels[i].slice(0, 4) - 1}${d.labels[i].slice(4)}`)
  const share = sdcaOfMarket(i, total), shareP = p < 0 ? null : sdcaOfMarket(p, total)
  const yi = v => v == null ? '-' : sdcaYi(v).replace(/ 億$/, '<small>億</small>')
  const stat = (k, v, lines, wide) => `<div class="sdca-stat${wide ? ' wide' : ''}"><div class="sdca-stat-k">${k}</div>`
    + `<div class="sdca-stat-v">${v}</div>${lines.map(x => `<div class="sdca-stat-n">${x}</div>`).join('')}</div>`
  const sq = c => `<i style="background:var(${c.var})"></i>`
  const amtStat = c => { const a = sdcaCol(c.key, 'amt')
    return stat(sq(c) + c.label, yi(a[i]), [`<span>較上月 ${sdcaSumChg(sdcaRate(a[i], a[p]), '%')}</span>`]) }
  const acctStat = c => { const a = sdcaCol(c.key, 'accts')
    return stat(sq(c) + c.label + '累計戶數', a[i] == null ? '-' : `${sdcaFmtAccts(a[i])}<small>戶</small>`,
      [`<span>較上月 ${sdcaSumChg(sdcaDelta(a, i), ' 戶', 0)}</span>`]) }
  const [dca, dcs, dca3] = SDCA_CATS

  document.getElementById('sdca-summary-meta').textContent = tsSummaryMeta(d.labels[i], 'month')
  document.getElementById('sdca-summary').innerHTML =
    stat('總成交金額', yi(total[i]), [
      `<span>較上月 ${sdcaSumChg(sdcaRate(total[i], total[p]), '%')}</span><span>較去年同月 ${sdcaSumChg(ly < 0 ? null : sdcaRate(total[i], total[ly]), '%')}</span>`,
      `<span>佔複委託總成交 ${sdcaPct(share)}</span><span>較上月 ${sdcaSumChg(share == null || shareP == null ? null : share - shareP, ' 百分點')}</span>`,
    ], true)
    + amtStat(dca) + amtStat(dcs) + acctStat(dca) + acctStat(dcs)
  const a3 = sdcaCol(dca3.key, 'accts'), v3 = sdcaCol(dca3.key, 'amt')
  document.getElementById('sdca-note').innerHTML = `另有${dca3.label}：當月成交 ${sdcaFmtAmt(v3[i])}`
    + `（較上月 ${sdcaSumChg(sdcaRate(v3[i], v3[p]), '%')}），累計 ${sdcaFmtAccts(a3[i])} 戶（較上月 ${sdcaSumChg(sdcaDelta(a3, i), ' 戶', 0)}）`
}

// ── Trend chart (Chart.js) ───────────────────────────────────────────────────

// 畫圖跟匯出共用：目前指標、區間內的數字。圖上只畫定期定額、定期定股（series）；
// 投顧合作（extra）每月只有幾百萬、一千多戶，畫出來永遠貼在底線，只放 tooltip 跟匯出
function sdcaCurrentChartData() {
  if (!_sdcaTrend) return null
  const n = _sdcaRange, cut = a => a.slice(-n)
  const all = SDCA_CATS.map(c => ({ ...c, data: cut(sdcaCol(c.key, _sdcaMetric)) }))
  return {
    labels: cut(_sdcaTrend.labels), total: cut(sdcaTotal()),
    series: all.filter(s => s.key !== 'dca3'), extra: all.find(s => s.key === 'dca3'),
  }
}

function sdcaDrawChart() {
  const cur = sdcaCurrentChartData()
  if (!cur) return
  const isAmt = _sdcaMetric === 'amt'
  // 金額原始單位是元，畫圖換成億（刻度「80 億」）；戶數畫圖換成萬（刻度「80 萬」）。
  // tooltip 跟右側最新值清單換回原單位，跟表格一樣寫到個位（金額交給 sdcaFmtAmt 自己挑億／萬）
  const yi = a => a.map(v => v == null ? null : v / 1e8)
  const wan = a => a.map(v => v == null ? null : v / 1e4)
  const accts = v => v == null ? '-' : sdcaFmtAccts(v) + ' 戶'
  const side = document.getElementById('sdca-side')
  side.style.display = isAmt ? 'none' : ''
  _sdcaChart = tsDrawChart(_sdcaChart, {
    canvas: document.getElementById('sdca-chart'),
    kind: isAmt ? 'stackbar' : 'line', absolute: isAmt, surface: _sdcaVar('--sdca-surface'),
    labels: cur.labels,
    series: cur.series.map(s => ({ key: s.key, label: s.label, color: _sdcaVar(s.var), data: isAmt ? yi(s.data) : wan(s.data) })),
    unit: isAmt ? '億' : '萬',
    fmtTip: isAmt ? (v => v == null ? '-' : sdcaFmtAmt(v * 1e8)) : (v => accts(v == null ? null : v * 1e4)),
    legendEl: document.getElementById('sdca-legend'),
    ...(isAmt ? {
      pointLabels: { values: yi(cur.total), fmt: v => v.toFixed(1) },
      tipExtra: i => [{ label: cur.extra.short, text: sdcaFmtAmt(cur.extra.data[i]) }, { label: '合計', text: sdcaYi(cur.total[i]) }],
    } : {
      compare: { side },
      tipExtra: i => [{ label: cur.extra.short, text: accts(cur.extra.data[i]) }],
    }),
  })
}

function sdcaExportChartXlsx() {
  const cur = sdcaCurrentChartData()
  if (!cur) return
  const isAmt = _sdcaMetric === 'amt', name = isAmt ? '成交金額' : '累計戶數', unit = isAmt ? ' (元)' : ' (戶)'
  // 跟圖＋tooltip 同一份：兩條線、投顧合作，金額再加合計（合計含投顧合作）
  const cols = [...cur.series, cur.extra]
  const headers = ['月份', ...cols.map(s => s.label + unit), ...(isAmt ? ['合計 (元)'] : [])]
  const rows = cur.labels.map((m, i) => [m, ...cols.map(s => s.data[i] ?? ''), ...(isAmt ? [cur.total[i] ?? ''] : [])])
  exportTableXlsx(xlsxFilename(['複委託定額定股', '定額定股走勢', name], cur.labels[0], cur.labels[cur.labels.length - 1]), '定額定股走勢', headers, rows)
}

document.addEventListener('themechange', () => { if (_sdcaTrend) sdcaRenderAll() })

// ── Detail table ────────────────────────────────────────────────────────────

function sdcaTableStartIdx(n) {
  return _sdcaTableLimit > 0 ? Math.max(0, n - _sdcaTableLimit) : 0
}

function sdcaRenderTable() {
  if (!_sdcaTrend) return
  const d = _sdcaTrend, n = d.labels.length, total = sdcaTotal()
  const idx = []
  for (let i = n - 1; i >= sdcaTableStartIdx(n); i--) idx.push(i)
  const col = (key, metric, i) => sdcaCol(key, metric)[i]
  const chg = (key, i) => sdcaChg(sdcaDelta(sdcaCol(key, 'accts'), i))

  const tbody = document.getElementById('sdca-tbody')
  if (tbody) tbody.innerHTML = idx.map(i => `<tr><td>${d.labels[i]}</td>
      <td class="dt-tot sdca-strong">${sdcaYi(total[i])}</td><td class="dt-share">${sdcaPct(sdcaOfMarket(i, total))}</td>`
    + ['dca', 'dcs'].map(k => `<td class="sdca-grp-sep">${sdcaYi(col(k, 'amt', i))}</td><td>${sdcaFmtAccts(col(k, 'accts', i))}</td><td>${chg(k, i)}</td>`).join('')
    + `<td class="sdca-grp-sep">${sdcaFmtAmt(col('dca3', 'amt', i))}</td><td>${sdcaFmtAccts(col('dca3', 'accts', i))}</td></tr>`).join('')

  // 小版（mobile-table.js）：大版 11 欄切成四個切面，「顯示」切換
  const cats = SDCA_CATS.map(c => c.short || c.label)
  const wan = v => v == null ? '-' : Math.round(v / 1e4).toLocaleString('zh-TW') + ' 萬'
  const [head, row] = {
    amt: [['合計', ...cats], i => [{ v: sdcaYi(total[i]), cls: 'sdca-strong' }, sdcaYi(col('dca', 'amt', i)), sdcaYi(col('dcs', 'amt', i)), wan(col('dca3', 'amt', i))]],
    accts: [cats, i => SDCA_CATS.map(c => sdcaFmtAccts(col(c.key, 'accts', i)))],
    chg: [cats, i => SDCA_CATS.map(c => ({ html: chg(c.key, i) }))],
    pct: [['定額定股', '複委託總成交', '佔比'], i => [sdcaYi(total[i]), d.market_amt?.[i] == null ? '-' : mtYi(d.market_amt[i] / 1e8), { v: sdcaPct(sdcaOfMarket(i, total)), cls: 'dt-share' }]],
  }[_sdcaMSlice]
  mtRender('sdca-mtable', ['月份', ...head], idx.map(i => [d.labels[i], ...row(i)]))
}
let _sdcaMSlice = 'amt'   // 小版表格「顯示」：amt 成交金額／accts 累計戶數／chg 戶數增減／pct 佔複委託總成交

function sdcaExportTableXlsx() {
  if (!_sdcaTrend) return
  const d = _sdcaTrend, n = d.labels.length, start = sdcaTableStartIdx(n), total = sdcaTotal()
  const headers = ['月份', '合計 成交金額 (元)', '佔複委託總成交 (%)',
    ...SDCA_CATS.flatMap(c => [`${c.label} 成交金額 (元)`, `${c.label} 累計戶數`, ...(c.key === 'dca3' ? [] : [`${c.label} 戶數增減`])])]
  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    const pct = sdcaOfMarket(i, total)
    dataRows.push([d.labels[i], total[i] ?? '', pct == null ? '' : Number(pct.toFixed(2)), ...SDCA_CATS.flatMap(c => {
      const a = sdcaCol(c.key, 'accts')
      return [sdcaCol(c.key, 'amt')[i] ?? '', a[i] ?? '', ...(c.key === 'dca3' ? [] : [sdcaDelta(a, i) ?? ''])]
    })])
  }
  exportTableXlsx(xlsxFilename(['複委託定額定股', '逐期資料'], d.labels[start], d.labels[n - 1]), '逐期資料', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function sdcaRenderAll() {
  if (!_sdcaTrend) return
  sdcaRenderSummary()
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
  // 複委託總成交是另一個模組抓的，可能比這裡晚到：最新一期還沒有佔比時，切回來再讀一次
  if (_sdcaTrend && _sdcaTrend.market_amt?.at(-1) == null) sdcaLoadTrend()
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

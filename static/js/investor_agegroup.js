// ══════════════════════════════════════════════════════════════════════════════
// 投資人年齡分布 (investor_agegroup)
//
// 比照 investor_account_openings / securities_deposits /
// sfb_investor_structure / sfb_sbl 的儀表板視覺語言。純儀表板（沒有「管理」
// 分頁），抓資料走右上角狀態標籤。沒有 KPI 列。
//
// 2026-12-18 改版（使用者定案，設計稿「年齡分布改版示意（定案）」）：
//   - 結構趨勢：每月、每年都是 100% 堆疊柱（tsDrawChart kind:'stackbar'），柱上不寫比例、hover 看；
//     每月 12M／24M／36M、預設 12M；每年最多最近 10 年，同一年齡層用淡虛線連到下一年
//   - 最新結構：甜甜圈改成橫條＋人數＋增減（每月較上月、每年較前一年底）
//   - 年齡層有順序 → 一個藍色由淺到深（--iag-cat-1..6），法人灰
// ══════════════════════════════════════════════════════════════════════════════

const _IA_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function _iagVar(name) {
  const el = document.getElementById('panel-investor_agegroup')
  return getComputedStyle(el).getPropertyValue(name).trim()
}
function iaCatColor(i) {
  // i: 0..5 = 年齡層, 6 = 法人
  return i < 6 ? _iagVar(`--iag-cat-${i + 1}`) : _iagVar('--iag-cat-corp')
}
function iaThemeColors() {
  return {
    grid: _iagVar('--iag-grid'),
    ...axisTickColors(),  // tickX／tickYear／tickY，見 static/js/chart-axis.js
    surface: _iagVar('--iag-surface'),
    crosshair: _iagVar('--iag-text-muted'),
  }
}

let iaMissingList  = []
let iaFetching     = false
let _iaTrendSeries = null
let _iaYearSeries  = null
let _iaPeriodType  = 'month'   // 'month' | 'year' —— 上方圖表的期間
let _iaTablePeriod = 'month'   // 'month' | 'year' —— 逐期資料表格自己的期間，跟圖表各自獨立
let _iaTableMode   = 'values'  // 'values' | 'chg'
let _iaTableLimit  = 12
let _iaTrendChart  = null
let _iaRange       = 12        // 每月區間：12／24／36 期（使用者 2026-12-18 定預設 12M）
const IA_YEAR_MAX  = 10        // 每年最多顯示最近 10 年，更早的留在逐期資料表
let _iaInited      = false

function _iaSeriesOf(period) { return period === 'month' ? _iaTrendSeries : _iaYearSeries }
function _iaCurData() { return _iaSeriesOf(_iaPeriodType) }
function _iaTableData() { return _iaSeriesOf(_iaTablePeriod) }

// ── Formatters ────────────────────────────────────────────────────────────────

function iaFmtAgeLabel(label) {
  return label.replace('--', '-').replace('以上', '+')
}
function iaFmtN(v) { return v != null ? v.toLocaleString('zh-TW') : '-' }
function iaFmtPct(v) { return v != null ? v.toFixed(2) + '%' : '-' }
function iaFmtChg(v) {
  if (v == null) return '<span class="iag-nc">-</span>'
  const cls = v > 0 ? 'iag-up' : v < 0 ? 'iag-dn' : 'iag-nc'
  return `<span class="${cls}">${v > 0 ? '+' : ''}${v.toLocaleString('zh-TW')}</span>`
}
function iaFmtSharePct(v) {
  if (v == null) return '<span class="iag-nc">-</span>'
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`
}
function iaDelta(arr, i) {
  return (i > 0 && arr[i] != null && arr[i - 1] != null) ? arr[i] - arr[i - 1] : null
}
function iaChgShare(numDelta, denomDelta) {
  if (numDelta == null || denomDelta == null || denomDelta === 0) return null
  return (numDelta / denomDelta) * 100
}

// ── State banners ────────────────────────────────────────────────────────────

function iaShowState(which) {
  const map = {
    'ia-state-loading': 'flex', 'ia-state-empty': 'flex',
    'ia-state-error': 'flex', 'ia-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function iaCheckUpdate() {
  const d = await checkUpdateStatus('ia-update-status', '/api/investor-agegroup/check-update', iaStartFetch)
  if (!d) return
  iaMissingList = d.missing || []
}

async function iaStartFetch() {
  if (iaFetching || iaMissingList.length === 0) return
  iaFetching = true
  renderStatusBadge('ia-update-status', 'fetching', { total: iaMissingList.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'investor_agegroup' }),
    }).then(r => r.json())
    iaFetching = false
    if (d.ok) {
      _iaTrendSeries = null; _iaYearSeries = null
      _iaTrendChart?.destroy(); _iaTrendChart = null
      await iaCheckUpdate()
      await iaReload()
      iaShowState('ia-content')
    } else {
      renderStatusBadge('ia-update-status', 'error', { onRetry: iaStartFetch })
    }
  } catch {
    iaFetching = false
    renderStatusBadge('ia-update-status', 'error', { onRetry: iaStartFetch })
  }
}

// ── Data loading ─────────────────────────────────────────────────────────────

async function iaLoadTrendSeries() {
  try {
    const d = await fetch('/api/investor-agegroup/trend?months=60').then(r => r.json())
    if (d.ok) {
      _iaTrendSeries = d
      if (_iaPeriodType === 'month') iaRenderAll()
      else if (_iaTablePeriod === 'month') iaRenderTable()
    }
  } catch {}
}
async function iaLoadAnnualSeries() {
  try {
    const d = await fetch('/api/investor-agegroup/annual-trend').then(r => r.json())
    if (d.ok) {
      _iaYearSeries = d
      if (_iaPeriodType === 'year') iaRenderAll()
      else if (_iaTablePeriod === 'year') iaRenderTable()
    }
  } catch {}
}
async function iaReload() {
  if (_iaPeriodType === 'year') { if (!_iaYearSeries) await iaLoadAnnualSeries(); else iaRenderAll() }
  else await iaLoadTrendSeries()
  // 表格期間跟圖表不同時，另外補載表格要用的那一份
  if (_iaTablePeriod !== _iaPeriodType && !_iaTableData()) {
    await (_iaTablePeriod === 'year' ? iaLoadAnnualSeries() : iaLoadTrendSeries())
  }
}

// ── Toggles ──────────────────────────────────────────────────────────────────

function iaInitToggles() {
  const pt = document.getElementById('ia-period-toggle')
  if (pt && !pt.dataset.bound) {
    pt.dataset.bound = '1'
    pt.addEventListener('click', e => {
      const b = e.target.closest('.iag-chip'); if (!b) return
      _iaPeriodType = b.dataset.v
      pt.querySelectorAll('.iag-chip').forEach(x => x.classList.toggle('active', x === b))
      const snap = document.getElementById('ia-struct-snapshot-label')
      if (snap) snap.textContent = _iaPeriodType === 'year' ? '（年底值）' : '（月底值）'
      if (_iaPeriodType === 'year' && !_iaYearSeries) iaLoadAnnualSeries()
      else iaRenderAll()
    })
  }
  const rt = document.getElementById('ia-range-toggle')
  if (rt && !rt.dataset.bound) {
    rt.dataset.bound = '1'
    rt.addEventListener('click', e => {
      const b = e.target.closest('.iag-toggle-btn'); if (!b) return
      _iaRange = parseInt(b.dataset.v, 10)
      rt.querySelectorAll('.iag-toggle-btn').forEach(x => x.classList.toggle('active', x === b))
      iaDrawTrendChart()
    })
  }
  const tp = document.getElementById('ia-table-period-toggle')
  if (tp && !tp.dataset.bound) {
    tp.dataset.bound = '1'
    tp.addEventListener('click', e => {
      const b = e.target.closest('.iag-chip'); if (!b) return
      _iaTablePeriod = b.dataset.v
      tp.querySelectorAll('.iag-chip').forEach(x => x.classList.toggle('active', x === b))
      if (_iaTablePeriod === 'year' && !_iaYearSeries) iaLoadAnnualSeries()
      else iaRenderTable()
    })
  }
  const mt = document.getElementById('ia-table-mode-toggle')
  if (mt && !mt.dataset.bound) {
    mt.dataset.bound = '1'
    mt.addEventListener('click', e => {
      const b = e.target.closest('.iag-chip'); if (!b) return
      _iaTableMode = b.dataset.v
      mt.querySelectorAll('.iag-chip').forEach(x => x.classList.toggle('active', x === b))
      iaRenderTable()
    })
  }
}

function iaInitTableControls() {
  mtBindSlice('ia-mslice', v => { _iaMSlice = v; iaRenderTable() })
  const sel = document.getElementById('ia-table-limit')
  if (sel && !sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', e => { _iaTableLimit = parseInt(e.target.value, 10); iaRenderTable() })
  }
  const btn = document.getElementById('ia-export-btn')
  if (btn && !btn.dataset.bound) {
    btn.dataset.bound = '1'
    btn.addEventListener('click', iaExportTableXlsx)
  }
}

// ── Structure trend chart (stacked area) ─────────────────────────────────────

function iaCats(d) {
  // 統一成 7 個「類別」：6 個年齡層 + 法人
  return [
    ...d.age_groups.map((ag, i) => ({ label: iaFmtAgeLabel(ag.label), pct: ag.pct, total: ag.total, ci: i })),
    { label: '法人', pct: d.corporate.pct, total: d.corporate.total, ci: 6 },
  ]
}

// 最新一年還沒過完時（月資料最新一期不是 12 月），每年最後一根標「至 N 月」
function iaPartialYearNote(year) {
  const m = _iaTrendSeries?.labels?.at(-1)
  if (!m || m.slice(0, 4) !== String(year) || m.slice(5, 7) === '12') return ''
  return `至 ${+m.slice(5, 7)} 月`
}

function iaDrawTrendChart() {
  const d = _iaCurData(); if (!d) return
  const yr = _iaPeriodType === 'year'
  const n = d.labels.length
  const start = Math.max(0, n - (yr ? IA_YEAR_MAX : _iaRange))
  const labels = d.labels.slice(start)
  const cats = iaCats(d)
  const rt = document.getElementById('ia-range-toggle')
  if (rt) rt.style.display = yr ? 'none' : ''
  const last = labels.length - 1
  _iaTrendChart = tsDrawChart(_iaTrendChart, {
    canvas: document.getElementById('ia-trend-chart'),
    legendEl: document.getElementById('ia-legend'),
    kind: 'stackbar',
    labels,
    series: cats.map(c => ({ label: c.label, color: iaCatColor(c.ci), data: c.pct.slice(start) })),
    unit: '%',
    surface: iaThemeColors().surface,
    connect: yr,
    xSub: yr ? (i => i === last ? iaPartialYearNote(labels[i]) : '') : undefined,
    tipExtra: i => [{ label: '總人數', text: `${iaFmtN(d.grand_total[start + i])} 人` }],
  })
}

// ── 最新結構：橫條＋人數＋增減 ──────────────────────────────────────────────

const _iaWan = v => (v / 1e4).toFixed(1)
const _iaSign = (v, dp) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(dp)
// 佔比增減（全站比率增減規則：卡片寫 ▲ 0.26 百分點、上漲跌色，持平寫「–」）
const _iaChgPt = v => { const r = Number(v.toFixed(2))
  return r === 0 ? '–' : `<span class="${r > 0 ? 'iag-up' : 'iag-dn'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r).toFixed(2)} 百分點</span>` }

function iaRenderStruct() {
  const d = _iaCurData(), el = document.getElementById('ia-struct')
  if (!d || !el || !d.labels.length) return
  const yr = _iaPeriodType === 'year'
  const cats = iaCats(d)
  const i = d.labels.length - 1, j = i - 1
  const periodEl = document.getElementById('ia-struct-period')
  if (periodEl) periodEl.textContent = d.labels[i]
  // 每月較上月；每年較前一年底（每年最後一根沒過完時是「今年以來」）。用詞跟全站摘要卡一致：
  // 「較上月」「較 YYYY 年底」（寫西元年，不寫「去年底」）
  const word = !yr ? '本月' : iaPartialYearNote(d.labels[i]) ? '今年' : `${d.labels[i]} 年`
  const vs = yr ? (j >= 0 ? `較 ${String(d.labels[j]).slice(0, 4)} 年底` : '較前一年底') : '較上月'
  const rows = cats.map(c => {
    const now = c.total[i], prev = j >= 0 ? c.total[j] : null
    const dN = prev != null && now != null ? now - prev : null
    return { c, now, pct: c.pct[i], dN, grow: dN != null && prev ? dN / prev * 100 : null,
             dP: j >= 0 && c.pct[j] != null && c.pct[i] != null ? c.pct[i] - c.pct[j] : null }
  })
  // 重點句：年齡層裡成長率最高的一群；有年齡層人數變少的一併寫出（法人不算）
  let find = ''
  const ages = rows.filter(r => r.c.ci < 6 && r.grow != null)
  if (ages.length) {
    const best = ages.reduce((a, b) => b.grow > a.grow ? b : a)
    const falls = ages.filter(r => +_iaWan(r.dN) < 0)
    find = (best.dN > 0 ? `<b>${best.c.label} 歲${word}多了 ${_iaWan(best.dN)} 萬人（+${best.grow.toFixed(1)}%）</b>，成長最快` : '')
      + (falls.length ? `${best.dN > 0 ? '；' : ''}${falls.map(r => `${r.c.label} 少了 ${_iaWan(-r.dN)} 萬人`).join('、')}` : '')
  }
  // 每年 1 月證交所依出生年重新歸組，1 月的月增減會被放大
  const jan = !yr && d.labels[i].endsWith('/01')
  const max = Math.max(...rows.map(r => r.pct || 0)) || 1
  el.innerHTML = (find ? `<div class="iag-struct-find">${find}</div>` : '')
    + (jan ? `<div class="iag-struct-note">1 月含年齡重新分組（每年 1 月依出生年重新歸組），增減會比較大</div>` : '')
    + `<div class="iag-struct-cap"><span>人數 · ${vs}</span><span>佔比 · ${vs}</span></div>`
    + `<div class="iag-struct-bars">${rows.map(r => `
      <div class="iag-struct-row">
        <div class="iag-struct-top">
          <span class="iag-struct-nm">${r.c.label}</span>
          <span class="iag-struct-trk"><span style="width:${(r.pct || 0) / max * 100}%;background:${iaCatColor(r.c.ci)}"></span></span>
          <span class="iag-struct-pct">${iaFmtPct(r.pct)}</span>
        </div>
        <div class="iag-struct-dl">
          <span>${r.now != null ? _iaWan(r.now) + ' 萬人' : '-'}${r.dN != null ? ` · ${word} <em>${_iaSign(r.dN / 1e4, 1)} 萬</em>` : ''}</span>
          <span>${r.dP != null ? _iaChgPt(r.dP) : ''}</span>
        </div>
      </div>`).join('')}</div>`
}

document.addEventListener('themechange', () => { if (_iaCurData()) iaRenderAll() })

// ── Detail table ────────────────────────────────────────────────────────────

// 表格期間對應的文字：每月 → 月份／月底值／月增減；每年 → 年份／年底值／年增減（標題固定「逐期資料」）
function iaTableLabels() {
  return _iaTablePeriod === 'month'
    ? { period: '月份', values: '月底值', chg: '月增減' }
    : { period: '年份', values: '年底值', chg: '年增減' }
}

function iaTableStartIdx(n) {
  return _iaTableLimit > 0 ? Math.max(0, n - _iaTableLimit) : 0
}

function iaRenderTable() {
  const d = _iaTableData(); if (!d) return
  const cats = iaCats(d)
  const n = d.labels.length
  const start = iaTableStartIdx(n)
  const chg = _iaTableMode === 'chg'

  const lb = iaTableLabels()
  const thEl = document.getElementById('ia-th-period')
  if (thEl) thEl.textContent = lb.period
  // 經 iaSetChipText 改字：手機上的下拉也跟著變（原本只改按鈕，下拉停在「月底值」）
  ;['values', 'chg'].forEach(v => iaSetChipText('ia-table-mode-toggle', v, lb[v]))
  // 佔比欄的意義：值模式＝佔總計比；增減模式＝佔該期淨變動比（改標成「貢獻」）
  document.querySelectorAll('#panel-investor_agegroup .iag-table thead tr:last-child th').forEach(th => {
    const t = th.textContent
    if (t === '佔比' || t === '貢獻') th.textContent = chg ? '貢獻' : '佔比'
  })

  let rows = ''
  for (let i = n - 1; i >= start; i--) {
    const totalDelta = iaDelta(d.grand_total, i)
    const cells = cats.map(c => {
      if (!chg) {
        return `<td class="iag-grp-sep">${iaFmtN(c.total[i])}</td><td class="dt-share">${iaFmtPct(c.pct[i])}</td>`
      }
      const delta = iaDelta(c.total, i)
      return `<td class="iag-grp-sep">${iaFmtChg(delta)}</td><td class="dt-share">${iaFmtSharePct(iaChgShare(delta, totalDelta))}</td>`
    }).join('')
    const grand = chg
      ? iaFmtChg(totalDelta)
      : iaFmtN(d.grand_total[i])
    rows += `<tr><td class="iag-td-period">${d.labels[i]}</td>${cells}<td class="iag-grp-sep dt-tot">${grand}</td></tr>`
  }
  const tbody = document.getElementById('ia-tbody')
  if (tbody) tbody.innerHTML = rows

  // 手機版（mobile-table.js）：7 類並排，「指標」切人數／佔比（增減模式是貢獻），
  // 放不下 → 名稱欄固定、左右滑（使用者 2026-12-18 決定）。佔比切面不放總計
  iaSetChipText('ia-mslice', 'pct', chg ? '貢獻' : '佔比')
  const isN = _iaMSlice === 'n'
  const mhead = [lb.period, ...cats.map(c => c.label)]
  if (isN) mhead.push('總計')
  const chgCell = v => v == null ? { v: '-', cls: 'iag-nc' }
    : { v: (v > 0 ? '+' : '') + v.toLocaleString('zh-TW'), cls: v > 0 ? 'iag-up' : v < 0 ? 'iag-dn' : 'iag-nc' }
  const mrows = []
  for (let i = n - 1; i >= start; i--) {
    const totalDelta = iaDelta(d.grand_total, i)
    const r = [d.labels[i], ...cats.map(c => {
      if (!chg) return isN ? iaFmtN(c.total[i]) : { v: iaFmtPct(c.pct[i]), cls: 'dt-share' }
      const delta = iaDelta(c.total, i)
      if (isN) return chgCell(delta)
      const s = iaChgShare(delta, totalDelta)
      return s == null ? { v: '-', cls: 'iag-nc' } : { v: (s > 0 ? '+' : '') + s.toFixed(2) + '%', cls: 'dt-share' }
    })]
    if (isN) r.push(chg ? chgCell(totalDelta) : iaFmtN(d.grand_total[i]))
    mrows.push(r)
  }
  mtRender('ia-mtable', mhead, mrows, { scroll: true })
}
let _iaMSlice = 'n'   // 手機表格「指標」：n 人數／pct 佔比（增減模式＝貢獻）

// 按鈕文字隨模式改變時，手機上換成的下拉（mobileChipSelect）也要跟著改字
function iaSetChipText(groupId, v, text) {
  const g = document.getElementById(groupId)
  const btns = g ? [...g.querySelectorAll(':scope > button')] : []
  const i = btns.findIndex(b => b.dataset.v === v)
  if (i < 0 || btns[i].textContent === text) return
  btns[i].textContent = text
  const sel = g.nextElementSibling?.querySelector('select.chip-select')
  if (sel && sel.options[i]) { sel.options[i].textContent = text; sel.value = sel.value }
}

function iaExportTableXlsx() {
  const d = _iaTableData(); if (!d) return
  const cats = iaCats(d)
  const n = d.labels.length
  const start = iaTableStartIdx(n)
  const chg = _iaTableMode === 'chg'
  const pcol = chg ? '貢獻(%)' : '佔比(%)'
  const ncol = chg ? '淨變動' : '人數'
  const lb = iaTableLabels()
  const headers = [lb.period]
  cats.forEach(c => { headers.push(`${c.label} ${ncol}`, `${c.label} ${pcol}`) })
  headers.push(chg ? '總計淨變動' : '總計')

  const dataRows = []
  for (let i = n - 1; i >= start; i--) {
    const totalDelta = iaDelta(d.grand_total, i)
    const row = [d.labels[i]]
    cats.forEach(c => {
      if (!chg) {
        row.push(c.total[i] ?? '', c.pct[i] != null ? +c.pct[i].toFixed(2) : '')
      } else {
        const delta = iaDelta(c.total, i)
        const share = iaChgShare(delta, totalDelta)
        row.push(delta ?? '', share != null ? +share.toFixed(2) : '')
      }
    })
    row.push(chg ? (totalDelta ?? '') : (d.grand_total[i] ?? ''))
    dataRows.push(row)
  }
  const modeTag = chg ? lb.chg : lb.values
  exportTableXlsx(xlsxFilename(['投資人年齡分布', modeTag], d.labels[start], d.labels[n - 1]), '逐期資料', headers, dataRows)
}

// ── Render all ───────────────────────────────────────────────────────────────

function iaRenderAll() {
  if (!_iaCurData()) return
  iaDrawTrendChart()
  iaRenderStruct()
  iaRenderTable()
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _iaPreloading = null
function iaPreload() {
  iaInitToggles()
  iaInitTableControls()
  if (!_iaPreloading) {
    _iaInited = true
    _iaPreloading = (() => {
      iaShowState('ia-state-loading')
      return fetch('/api/investor-agegroup/latest-cached').then(r => r.json()).then(async d => {
        if (d.ok) {
          await iaLoadTrendSeries()
          iaShowState('ia-content')
        } else {
          iaShowState('ia-state-empty')
        }
      }).catch(() => iaShowState('ia-state-empty'))
    })()
  }
  return _iaPreloading
}

const _iaOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _iaOrigSelect(id)
  if (id !== 'investor_agegroup') return
  iaPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('investor_agegroup', iaCheckUpdate)
  else iaCheckUpdate()
}

window.Boot?.register('investor_agegroup', {
  badge: 'ia-update-status',
  preload: iaPreload,
  check: iaCheckUpdate,
  fetch: iaStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 台股定期定額 (dca_rank)
//
// 兩個視圖（使用者在設計稿選定）：
//   排行——集中市場投資金額柱狀圖＋摘要，下面上市｜上櫃兩張排行並排；一次看一種類型
//          （預設 ETF）。小版一次看一張榜，金額只留一行，柱狀圖跟摘要改放走勢。
//   走勢——交易戶數比較圖，最多 10 檔。排行點一列就跳過來，只畫那一檔。
// 全部月份由 /api/dca-rank/history 一次拿齊，換月份、類型、市場都不用再打 API。
// 每張榜顯示來源公布的全部名次（10 或 20 名），不截斷、不加合計。
// ══════════════════════════════════════════════════════════════════════════════

// start、publishDay 跟 scrapers/dca_rank/exporter.py 的 DATA_START／PUBLISH_DAY 一致
const DR_MARKETS = [
  { id: 'twse', name: '上市', src: '證交所',   start: '202010', publishDay: 7 },
  { id: 'tpex', name: '上櫃', src: '櫃買中心', start: '202211', publishDay: 10 },
]
const DR_TYPES = [
  { id: 'etf',   name: 'ETF' },
  { id: 'stock', name: '個股' },
]
const DR_TWSE_TOP20_AT = '202108'   // 證交所 2021/08 起公布前 20 名，之前只有前 10 名
const DR_TREND_DEFAULT = 5          // 走勢預設放最新一期的前幾名

let _drMissing   = []
let _drFetching  = false
let _drStatus    = null    // 最近一次 check-update 的回應（各市場缺哪幾期，給空卡片說明原因）
let _drInited    = false
let _drData      = { twse: {}, tpex: {} }   // 市場 → 月份 → { stock, etf }，每列 [排名, 代號, 名稱, 戶數]
let _drAmount    = {}      // 月份 → 上市投資金額（元）
let _drPeriods   = []      // 可選月份（兩個市場的聯集，新→舊）
let _drPeriod    = ''
let _drView      = 'rank'
let _drType      = 'etf'
let _drMarket    = 'twse'  // 小版的排行、走勢看哪個市場（大版排行兩個市場並排）
let _drAmtRange  = 12
let _drTrendRange = 12
let _drSelected  = []      // 走勢比較中的標的 [{ code, slot }]
let _drAmtChart  = null
let _drTrendChart = null
let _drPicker    = null

function drFmt(p) { return p.slice(0, 4) + '/' + p.slice(4) }
function drInt(n) { return n.toLocaleString('zh-TW') }
function drEsc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) }
function drBack(period, n) {   // 往前 n 個月
  const t = +period.slice(0, 4) * 12 + +period.slice(4) - 1 - n
  return String(Math.floor(t / 12)) + String(t % 12 + 1).padStart(2, '0')
}
function drMonthsTo(last, n, first) {   // 到 last 為止連續 n 個月（舊→新），不早於 first
  return Array.from({ length: n }, (_, i) => drBack(last, n - 1 - i)).filter(p => p >= first)
}
function drLatest(market) { return Object.keys(_drData[market]).sort().pop() || null }

// ── State banners ────────────────────────────────────────────────────────────

function drShowState(which) {   // display 由 CSS 決定（小版走勢的 #dr-content 是 flex）
  for (const id of ['dr-state-loading', 'dr-state-empty', 'dr-state-error', 'dr-content']) {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? '' : 'none'
  }
}

// ── Update status badge ──────────────────────────────────────────────────────

async function drCheckUpdate() {
  const d = await checkUpdateStatus('dr-update-status', '/api/dca-rank/check-update', drStartFetch)
  if (!d) return
  _drMissing = d.missing || []
  _drStatus  = d
  // 空卡片的說明（「已公布，點擊狀態標籤抓取」或「尚未公布」）要看各市場缺哪幾期
  if (_drPeriod) drRenderBoard()
}

async function drStartFetch() {
  if (_drFetching || _drMissing.length === 0) return
  _drFetching = true
  renderStatusBadge('dr-update-status', 'fetching', { total: _drMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'dca_rank' }),
    }).then(r => r.json())
    _drFetching = false
    if (d.ok) {
      await drCheckUpdate()
      await drLoadHistory()
    } else {
      renderStatusBadge('dr-update-status', 'error', { onRetry: drStartFetch })
    }
  } catch {
    _drFetching = false
    renderStatusBadge('dr-update-status', 'error', { onRetry: drStartFetch })
  }
}

// ── Data load ────────────────────────────────────────────────────────────────

async function drLoadHistory() {
  const d = await fetch('/api/dca-rank/history').then(r => r.json())
  if (!d.ok) throw new Error(d.error || '載入失敗')
  _drData = d.markets
  _drAmount = d.amount
  // 月份選單是兩個市場的聯集：上櫃起始月晚兩年、公布日晚 3 個營業日，那些月份照樣列出，
  // 上櫃的卡片說明沒有資料的原因。
  _drPeriods = [...new Set(DR_MARKETS.flatMap(m => Object.keys(_drData[m.id])))].sort().reverse()
  if (!_drPeriods.length) { drShowState('dr-state-empty'); return }
  _drPeriod = _drPeriods[0]
  const sel = document.getElementById('dr-month-select')
  sel.innerHTML = _drPeriods.map(p => `<option value="${p}">${drFmt(p)}</option>`).join('')
  sel.value = _drPeriod
  enhanceDropdownSelect('dr-month-select')
  if (!_drSelected.length) drSelectTop()
  drShowState('dr-content')
  drRenderAmount()
  drRenderBoard()
  if (_drView === 'trend') drRenderTrend()
}

// ── 排行：一張榜的列 ─────────────────────────────────────────────────────────

// chg 名次升降（null＝上月不在榜）、mom／yoy 跟上月／去年同月比的戶數（null＝那個月不在榜，沒有數字可比）。
// compared：上個月有同樣長度的名單可比。來源第一期沒有上月；上市 2021/08 從前 10 名擴成前 20 名，
// 那一期的第 11～20 名不是新進榜——這兩種都不標 NEW、不列進榜／掉出。
function drList(marketId, period) {
  const months = _drData[marketId], cur = months[period]?.[_drType]
  if (!cur || !cur.length) return null
  const at = p => new Map((months[p]?.[_drType] || []).map(r => [r[1], r]))
  const prev = at(drBack(period, 1)), year = at(drBack(period, 12))
  const compared = prev.size > 0 && !(marketId === 'twse' && period === DR_TWSE_TOP20_AT)
  const codes = new Set(cur.map(r => r[1]))
  return {
    compared,
    rows: cur.map(([rank, code, name, count]) => ({
      rank, code, name, count,
      chg: prev.has(code) ? prev.get(code)[0] - rank : null,
      mom: prev.has(code) ? count - prev.get(code)[3] : null,
      yoy: year.has(code) ? count - year.get(code)[3] : null,
    })),
    inn: compared ? cur.filter(r => !prev.has(r[1])).map(r => r[2]) : [],
    out: compared ? [...prev.values()].filter(r => !codes.has(r[1])).map(r => r[2]) : [],
  }
}

function drTypeName() { return DR_TYPES.find(t => t.id === _drType).name }

// 名次不足 20 名時在表尾說明，不補空白列。上市 2021/07 以前只公布前 10 名；
// 上櫃早期個股不滿 20 檔（2022/11 只有 10 檔）。
function drShortNote(market, n) {
  if (n >= 20) return ''
  if (market.id === 'twse' && _drPeriod < DR_TWSE_TOP20_AT) return '證交所 2021/07 以前只公布前 10 名'
  return `${market.src}本月只公布 ${n} 檔${drTypeName()}`
}

// 某個市場沒有這期資料時，卡片說明原因，不留白卡。
function drMissingNote(market, period) {
  if (period < market.start) return `${market.src}的資料自 ${drFmt(market.start)} 起`
  if (_drData[market.id][period]) return `${market.src}本月未公布${drTypeName()}排行`
  const missing = _drStatus?.[market.id]?.missing || []
  if (missing.includes(period)) return `${market.src}已公布 ${drFmt(period)}，點擊右上角狀態標籤抓取`
  const latest = drLatest(market.id)
  if (!latest || period > latest) {
    return `${market.src}尚未公布 ${drFmt(period)}，通常於每月第 ${market.publishDay} 個營業日公布`
  }
  return `尚無 ${drFmt(period)} 的本地資料，點擊右上角狀態標籤抓取`
}

// ── Render：排行卡 ───────────────────────────────────────────────────────────

const _DR_EXPORT_ICON = '<svg viewBox="0 0 16 16" fill="none"><path d="M8 1v9m0 0L5 7m3 3l3-3M2 11v2.5A1.5 1.5 0 0 0 3.5 15h9a1.5 1.5 0 0 0 1.5-1.5V11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'

function drSigned(n) { return n ? (n > 0 ? '+' : '') + drInt(n) : '-' }
function drSignCls(n) { return 'td-chg-val ' + (n > 0 ? 'up' : n < 0 ? 'dn' : 'nc') }
function drMove(r, compared) {   // 沒有升降就不顯示
  if (r.chg == null) return compared ? { text: 'NEW', cls: 'nw' } : null
  return r.chg ? { text: (r.chg > 0 ? '▲' : '▼') + Math.abs(r.chg), cls: r.chg > 0 ? 'up' : 'dn' } : null
}

function drRow(r, compared) {
  const mv = drMove(r, compared)
  return `<tr data-code="${r.code}">
      <td><span class="dr-rk"><span class="dr-rk-n">${r.rank}</span>${mv ? `<span class="dlt-badge ${mv.cls}">${mv.text}</span>` : ''}</span></td>
      <td class="dr-code-cell"><span class="td-code-val">${r.code}</span></td>
      <td><button type="button" class="dr-name" title="${drEsc(r.name)}">${drEsc(r.name)}</button><span class="dr-code-sub">${r.code}</span></td>
      <td class="td-r"><span class="td-cnt-val">${drInt(r.count)}</span></td>
      <td class="td-r"><span class="${drSignCls(r.mom)}">${drSigned(r.mom)}</span></td>
      <td class="td-r"><span class="${drSignCls(r.yoy)}">${drSigned(r.yoy)}</span></td>
    </tr>`
}

// 資料表（static/css/data-table.css）：標題＋匯出放在卡片上方的 .dt-head，卡片裡只放表格
function drCard(market) {
  const list = drList(market.id, _drPeriod)
  const title = `${market.name} ${drTypeName()}`
  const head = `<div class="dt-head">
      <div class="dt-title"><span class="dr-col-title">${title}</span></div>
      ${list ? `<button type="button" class="dr-export-btn" data-market="${market.id}" title="匯出${title}排行為 XLSX">${_DR_EXPORT_ICON}<span>匯出<span class="exp-x"> XLSX</span></span></button>` : ''}
    </div>`
  if (!list) {
    return `<div class="dr-colwrap" data-market="${market.id}">${head}
      <div class="dr-col dt-card"><div class="dr-col-empty">${drMissingNote(market, _drPeriod)}</div></div></div>`
  }
  const names = a => `<b>${a.map(drEsc).join('、') || '-'}</b>`
  const note = drShortNote(market, list.rows.length)
  const foot = (note ? `<span>${note}</span>` : '')
    + (list.compared && (list.inn.length || list.out.length)
      ? `<span>本月進榜${names(list.inn)}</span><span>掉出${names(list.out)}</span>` : '')
  return `<div class="dr-colwrap" data-market="${market.id}">${head}
  <div class="dr-col dt-card">
    <div class="mt-wrap" id="dr-mt-${market.id}"></div>
    <table class="dr-table dt dt-ranked dt-dense mt-hide-mobile">
      <colgroup><col class="c-no"><col class="c-code"><col><col class="c-cnt"><col class="c-chg"><col class="c-chg"></colgroup>
      <thead><tr><th>排名</th><th class="dr-code-cell">代號</th><th>名稱</th><th class="th-r">交易戶數</th><th class="th-r">月增減</th><th class="th-r">年增減</th></tr></thead>
      <tbody>${list.rows.map(r => drRow(r, list.compared)).join('')}</tbody>
    </table>
    ${foot ? `<div class="dr-col-foot">${foot}</div>` : ''}
  </div></div>`
}

function drRenderBoard() {
  document.getElementById('dr-board').innerHTML = DR_MARKETS.map(drCard).join('')
  DR_MARKETS.forEach(drRenderMobile)
}

// 小版（mobile-table.js）：名次／升降｜名稱／代號，剩三欄數字，不用切換
function drRenderMobile(market) {
  const list = drList(market.id, _drPeriod), el = document.getElementById('dr-mt-' + market.id)
  if (!list || !el) return
  mtRender(el, ['名稱', '交易戶數', '月增減', '年增減'], list.rows.map(r => {
    const mv = drMove(r, list.compared)
    return [
      { rank: r.rank, name: r.name, sub: r.code, ...(mv ? { move: mv.text, moveCls: mv.cls === 'nw' ? 'mt-new' : 'td-chg-val ' + mv.cls } : {}) },
      drInt(r.count),
      { v: drSigned(r.mom), cls: drSignCls(r.mom) },
      { v: drSigned(r.yoy), cls: drSignCls(r.yoy) },
    ]
  }), { rank: true })
  el.querySelectorAll('tbody tr').forEach((tr, i) => { tr.dataset.code = list.rows[i].code; tr.tabIndex = 0 })
}

// ── Render：投資金額（上市；櫃買中心沒有公布，寫在「說明」）────────────────────

// 來源金額單位是元，換算成億。一律無條件捨去至小數第二位（使用者要求；先截斷再格式化，
// 不做四捨五入），跟 broker_trading 的 btFmtAmt 同一套規則。摘要的區間統計是掃視用的整數。
function drFmtYi(amount) {
  return (Math.floor(amount / 1e6) / 100).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
function drPct(a, b) {
  if (a == null || !b) return '-'
  const d = Number(((a / b - 1) * 100).toFixed(2))
  return `<span class="dr-pct ${d > 0 ? 'up' : d < 0 ? 'dn' : ''}">${d > 0 ? '▲ ' : d < 0 ? '▼ ' : ''}${Math.abs(d).toFixed(2)}%</span>`
}

// 小版排行最上面的一行：所選月份的金額。金額來自證交所新聞稿，比排行晚 1～2 天公布，會有
// 「排行有、金額還沒有」的時候：寫原因，不拿上個月的數字頂替，免得被讀成本月金額。
function drRenderStrip() {
  const a = _drAmount, p = _drPeriod, v = a[p]
  const cell = (k, val) => `<span><span class="dr-strip-k">${k}</span><b>${val}</b></span>`
  const note = p === drLatest('twse') ? '證交所尚未公布本月金額，通常比排行晚 1～2 天' : '本月新聞稿未取得金額'
  document.getElementById('dr-strip').innerHTML =
    cell(`集中市場金額 ${drFmt(p)}`, v == null ? '-' : drFmtYi(v) + ' 億')
    + (v == null ? `<span class="dr-strip-note">${note}</span>`
      : cell('較上月', drPct(v, a[drBack(p, 1)])) + cell('較去年同月', drPct(v, a[drBack(p, 12)])))
}

function drRenderAmount() {
  drRenderStrip()
  const a = _drAmount, last = Object.keys(a).sort().pop()
  if (!last) { document.getElementById('dr-summary').innerHTML = '<div class="dr-none">尚無投資金額資料</div>'; return }

  const months = drMonthsTo(last, _drAmtRange, DR_MARKETS[0].start)
  _drAmtChart = tsDrawChart(_drAmtChart, {
    canvas: document.getElementById('dr-amt-chart'), kind: 'bar', labels: months.map(drFmt),
    series: [{
      label: '投資金額', data: months.map(m => a[m] == null ? null : a[m] / 1e8),
      color: getComputedStyle(document.getElementById('panel-dca_rank')).getPropertyValue('--dr-primary').trim(),
    }],
    unit: '億', fmtTip: v => drFmtYi(v * 1e8) + ' 億',
  })

  // 摘要三列（使用者定案）：投資金額（最新一期）／區間條（跟著圖的 12M／24M／36M）／今年累計｜去年同期
  const shown = months.filter(m => a[m] != null), v = a[last]
  const hi = shown.reduce((x, y) => a[y] > a[x] ? y : x), lo = shown.reduce((x, y) => a[y] < a[x] ? y : x)
  const avg = shown.reduce((s, m) => s + a[m], 0) / shown.length
  const year = last.slice(0, 4), n = +last.slice(4)
  // 今年累計跟去年同期比：兩邊都要 1～n 月齊全，缺一個月比出來的百分比沒有意義
  const ytd = y => {
    const ms = Array.from({ length: n }, (_, i) => `${y}${String(i + 1).padStart(2, '0')}`)
    return ms.every(m => a[m] != null) ? ms.reduce((s, m) => s + a[m], 0) : null
  }
  const int = x => Math.round(x / 1e8).toLocaleString('zh-TW')
  const stat = (k, val, note, cls = '', wide = '') => `<div class="dr-stat${wide}"><div class="dr-stat-k">${k}</div>
    <div class="dr-stat-v ${cls}">${val}${val === '-' ? '' : '<small>億</small>'}</div>${note ? `<div class="dr-stat-n">${note}</div>` : ''}</div>`
  const y0 = drBack(last, 12), sum = ytd(year), prevSum = ytd(year - 1), latestRank = drLatest('twse')
  const span = n === 1 ? `${year - 1}/01` : `${year - 1}/01 – ${year - 1}/${String(n).padStart(2, '0')}`
  document.getElementById('dr-summary-meta').textContent = `最新一期 ${drFmt(last)}`
  document.getElementById('dr-summary').innerHTML =
    stat('投資金額', drFmtYi(v),
      `<span>較上月 ${drPct(v, a[drBack(last, 1)])}</span><span>較去年同月 ${drPct(v, a[y0])}</span>`
      + (latestRank > last ? `<br>${drFmt(latestRank)} 尚未公布，通常比排行晚 1～2 天` : ''), '', ' wide')
    + tsRangeStatHtml({ p: 'dr', lo: { v: a[lo], label: drFmt(lo) }, hi: { v: a[hi], label: drFmt(hi) }, avg, latest: v,
        unit: '億', fmt: int, span: `${drFmt(shown[0])} – ${drFmt(last)}`, upCls: 'up', dnCls: 'dn',
        color: getComputedStyle(document.getElementById('panel-dca_rank')).getPropertyValue('--dr-primary').trim() })
    + stat(`${year} 年累計`, sum == null ? '-' : int(sum), `較 ${year - 1} 年同期 ${drPct(sum, prevSum)}`)
    + stat(`${year - 1} 年同期`, prevSum == null ? '-' : int(prevSum), span)
}

// ── 走勢：交易戶數比較圖 ─────────────────────────────────────────────────────

// 這個市場＋類型出現過的全部標的：Map(代號 → 最近一次上榜的名稱)
function drUniverse() {
  const m = new Map()
  for (const p of Object.keys(_drData[_drMarket]).sort()) {
    for (const r of _drData[_drMarket][p][_drType]) m.set(r[1], r[2])
  }
  return m
}
function drLatestRows() { const p = drLatest(_drMarket); return p ? _drData[_drMarket][p][_drType] : [] }
function drSelectTop() { _drSelected = drLatestRows().slice(0, DR_TREND_DEFAULT).map((r, i) => ({ code: r[1], slot: i })) }

// 目前區間每檔每月的戶數；那個月不在榜是 null（線斷開，不補 0）
function drTrendMonths(n) { const last = drLatest(_drMarket); return last ? drMonthsTo(last, n, DR_MARKETS.find(m => m.id === _drMarket).start) : [] }
function drTrendData(months = drTrendMonths(_drTrendRange)) {
  const last = drLatest(_drMarket)
  if (!last) return { months: [], series: [] }
  const maps = months.map(p => new Map((_drData[_drMarket][p]?.[_drType] || []).map(r => [r[1], r[3]])))
  const names = drUniverse()
  return { months, series: _drSelected.map(s => ({ ...s, name: names.get(s.code), data: maps.map(m => m.get(s.code) ?? null) })) }
}

function drRenderTrend() {
  const { months, series } = drTrendData()
  const has = series.length > 0
  document.querySelector('#dr-view-trend .ts-cmp-body').style.display = has ? '' : 'none'
  document.getElementById('dr-trend-none').style.display = has ? 'none' : ''
  document.getElementById('dr-trend-export').style.display = has ? '' : 'none'
  drRenderPicker()
  if (!has) return
  _drTrendChart = tsDrawChart(_drTrendChart, {
    canvas: document.getElementById('dr-trend-chart'), labels: months.map(drFmt),
    series: series.map(s => ({ key: s.code, label: s.name, color: tsCompareColor(s.slot), data: s.data })),
    unit: '戶', fmtTip: v => v == null ? '-' : drInt(v) + ' 戶', gaps: true,
    compare: { legend: document.getElementById('dr-trend-legend'), side: document.getElementById('dr-trend-side') },
  })
}

function drRenderPicker() {
  if (!_drPicker) {
    _drPicker = tsComparePicker(document.getElementById('dr-trend-legend'), {
      noun: '標的',
      selected: () => { const n = drUniverse(); return _drSelected.map(s => ({ key: s.code, name: n.get(s.code), slot: s.slot })) },
      options: () => {
        const now = new Map(drLatestRows().map(r => [r[1], r[3]]))
        return [...drUniverse()].sort((a, b) => (now.get(b[0]) || 0) - (now.get(a[0]) || 0))
          .map(([code, name]) => ({ key: code, name, code, hint: now.has(code) ? drInt(now.get(code)) + ' 戶' : '目前不在榜上' }))
      },
      onAdd: code => {
        if (_drSelected.length >= TS_COMPARE_MAX) { showToast(`最多同時比較 ${TS_COMPARE_MAX} 檔`); return }
        _drSelected.push({ code, slot: tsCompareFreeSlot(_drSelected.map(s => s.slot)) })
        drRenderTrend()
      },
      onRemove: code => { _drSelected = _drSelected.filter(s => s.code !== code); drRenderTrend() },   // 其他檔的色號不動
    })
  }
  _drPicker.render()
}

// ── XLSX 匯出——匯出畫面上那份資料，邏輯共用 static/js/xlsx-export.js ─────────

function drDownloadRank(btn) {
  const market = DR_MARKETS.find(m => m.id === btn.dataset.market)
  const periods = Object.keys(_drData[market.id]).filter(p => _drData[market.id][p]?.[_drType]?.length).sort(), at = periods.indexOf(_drPeriod)
  openDownloadMenu(btn, {
    unit: '個月', labels: () => periods, shown: () => at < 0 ? null : [at, at], meta: () => `${market.name} · ${drTypeName()}`,
    save: (i0, i1) => downloadMonths({
      name: ['台股定期定額', '排行', market.name, drTypeName()], sheet: `${market.name}${drTypeName()}排行`,
      headers: ['排名', '代號', '名稱', '交易戶數', '月增減', '年增減'], months: periods.slice(i0, i1 + 1),
      rowsOf: p => drList(market.id, p)?.rows.map(r => [r.rank, r.code, r.name, r.count, r.mom ?? '', r.yoy ?? '']),
    }),
  })
}
function drDownloadTrend(btn) {
  const all = drTrendMonths(600)   // 超過起始月的會被濾掉，等於全部
  openDownloadMenu(btn, {
    labels: () => all, shown: () => [Math.max(0, all.length - _drTrendRange), all.length - 1],
    meta: () => `${DR_MARKETS.find(m => m.id === _drMarket).name} · ${drTypeName()}`, save: (i0, i1) => drExportTrend(all.slice(i0, i1 + 1)),
  })
}
function drExportTrend(range) {
  const { months, series } = drTrendData(range)
  const market = DR_MARKETS.find(m => m.id === _drMarket)
  exportTableXlsx(xlsxFilename(['台股定期定額', '交易戶數走勢', market.name, drTypeName()], months[0], months[months.length - 1]), '交易戶數走勢',
    ['月份', ...series.map(s => s.name)], months.map((p, i) => [drFmt(p), ...series.map(s => s.data[i] ?? '')]))
}

// ── 控制項 ───────────────────────────────────────────────────────────────────

function drSyncControls() {
  const content = document.getElementById('dr-content')
  content.dataset.view = _drView
  content.dataset.market = _drMarket
  content.querySelectorAll('#dr-view-toggle .view-tab').forEach(b => {
    const on = b.dataset.v === _drView
    b.classList.toggle('active', on); b.setAttribute('aria-selected', on)
  })
  // 類型、市場在兩個視圖各有一組按鈕，共用同一個狀態
  content.querySelectorAll('.dr-seg button').forEach(b => {
    b.classList.toggle('active', b.dataset.v === (b.parentElement.dataset.k === 'type' ? _drType : _drMarket))
  })
}
function drSetView(v) {
  _drView = v
  drSyncControls()
  if (v === 'trend') drRenderTrend()
}
// 排行點一列：只畫那一檔，跟前幾名放在一起會被壓在最底下看不出變化
function drOpenTrend(tr) {
  _drMarket = tr.closest('.dr-colwrap').dataset.market
  _drSelected = [{ code: tr.dataset.code, slot: 0 }]
  drSetView('trend')
  document.getElementById('main-area').scrollTop = 0
}

function drInitControls() {
  const content = document.getElementById('dr-content')
  if (!content || content.dataset.bound) return
  content.dataset.bound = '1'
  document.getElementById('dr-month-select').addEventListener('change', e => {
    _drPeriod = e.target.value
    drRenderStrip()
    drRenderBoard()
  })
  const range = (id, set) => document.getElementById(id).addEventListener('click', e => {
    const b = e.target.closest('button')
    if (!b) return
    b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b))
    set(+b.dataset.v)
  })
  range('dr-amt-range', n => { _drAmtRange = n; drRenderAmount() })
  range('dr-trend-range', n => { _drTrendRange = n; drRenderTrend() })
  content.addEventListener('click', e => {
    const tab = e.target.closest('#dr-view-toggle .view-tab')
    if (tab) { drSetView(tab.dataset.v); return }
    const seg = e.target.closest('.dr-seg button')
    if (seg) {
      if (seg.classList.contains('active')) return
      if (seg.parentElement.dataset.k === 'type') _drType = seg.dataset.v
      else _drMarket = seg.dataset.v
      drSyncControls()
      drSelectTop()
      drRenderBoard()
      if (_drView === 'trend') drRenderTrend()
      return
    }
    const exp = e.target.closest('.dr-export-btn')
    if (exp) {
      if (exp.id === 'dr-trend-export') drDownloadTrend(exp)
      else drDownloadRank(exp)
      return
    }
    const tr = e.target.closest('#dr-board tr[data-code]')
    if (tr) drOpenTrend(tr)
  })
  content.addEventListener('keydown', e => {   // 小版整列可以用鍵盤開（大版的名稱本來就是按鈕）
    const tr = e.key === 'Enter' && e.target.closest('.mt-table tr[data-code]')
    if (tr) drOpenTrend(tr)
  })
  document.addEventListener('themechange', () => {
    if (!_drPeriods.length) return
    drRenderAmount()
    if (_drView === 'trend') drRenderTrend()
  })
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _drPreloading = null
function drPreload() {
  drInitControls()
  if (!_drPreloading) {
    _drInited = true
    _drPreloading = (() => {
      drShowState('dr-state-loading')
      return drLoadHistory().catch(e => {
        document.getElementById('dr-error-text').textContent = '載入失敗：' + e.message
        drShowState('dr-state-error')
      })
    })()
  }
  return _drPreloading
}

const _drOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _drOrigSelect(id)
  if (id !== 'dca_rank') return
  drPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('dca_rank', drCheckUpdate)
  else drCheckUpdate()
}

window.Boot?.register('dca_rank', {
  badge: 'dr-update-status',
  preload: drPreload,
  check: drCheckUpdate,
  fetch: drStartFetch,
})

// ══════════════════════════════════════════════════════════════════════════════
// 台股定期定額 (dca_rank)
//
// 排行類面板。純儀表板（沒有「管理」分頁），抓資料走右上角狀態標籤。
// 上市（證交所）跟上櫃（櫃買中心）同一份報表、各自公布，一次顯示四張排行卡：
// 上市／上櫃 × 個股／ETF。「分組」切換類型／市場（預設類型，使用者 2026/10
// 決定），只是重新排列，不重打 API。每張卡顯示來源公布的全部名次
// （10 或 20 名），不截斷、不加合計。
// ══════════════════════════════════════════════════════════════════════════════

// start、publishDay 跟 scrapers/dca_rank/exporter.py 的 DATA_START／PUBLISH_DAY 一致
const DR_MARKETS = [
  { id: 'twse', name: '上市', src: '證交所',   start: '202010', publishDay: 7 },
  { id: 'tpex', name: '上櫃', src: '櫃買中心', start: '202211', publishDay: 10 },
]
const DR_TYPES = [
  { id: 'stock', name: '個股' },
  { id: 'etf',   name: 'ETF' },
]
const DR_TWSE_TOP20_AT = '202108'   // 證交所 2021/08 起公布前 20 名，之前只有前 10 名

let _drMissing   = []
let _drFetching  = false
let _drStatus    = null    // 最近一次 check-update 的回應（各市場缺哪幾期，給空卡片說明原因）
let _drPeriods   = []      // 可選月份（兩個市場的聯集，新→舊）
let _drCached    = { twse: new Set(), tpex: new Set() }
let _drInited    = false
let _drLayout    = 'type'  // 'type'＝依類型分組、'market'＝依市場分組
let _drPeriod    = ''
let _drData      = { twse: null, tpex: null }   // 目前月份的排行回應；該市場沒有這期時是 null

function drFmt(p) { return p.slice(0, 4) + '/' + p.slice(4) }

// ── State banners ────────────────────────────────────────────────────────────

function drShowState(which) {
  const map = {
    'dr-state-loading': 'flex', 'dr-state-empty': 'flex',
    'dr-state-error': 'flex', 'dr-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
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
      await drLoadPeriods()
    } else {
      renderStatusBadge('dr-update-status', 'error', { onRetry: drStartFetch })
    }
  } catch {
    _drFetching = false
    renderStatusBadge('dr-update-status', 'error', { onRetry: drStartFetch })
  }
}

// ── Month select ─────────────────────────────────────────────────────────────

// 月份選單是兩個市場的聯集：上櫃起始月晚兩年、公布日晚 3 個營業日，那些
// 月份照樣列出，上櫃的卡片說明沒有資料的原因。
async function drLoadPeriods() {
  const lists = await Promise.all(DR_MARKETS.map(m =>
    fetch('/api/available-data?scraper=dca_rank&market=' + m.id)
      .then(r => r.json())
      .then(list => (Array.isArray(list) ? list : []).map(it => it.period).filter(Boolean))
      .catch(() => [])))
  DR_MARKETS.forEach((m, i) => { _drCached[m.id] = new Set(lists[i]) })
  _drPeriods = [...new Set(lists.flat())].sort().reverse()

  const sel = document.getElementById('dr-month-select')
  if (!sel) return
  if (!_drPeriods.length) { drShowState('dr-state-empty'); return }
  sel.innerHTML = _drPeriods.map(p => `<option value="${p}">${drFmt(p)}</option>`).join('')
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', () => drLoad(sel.value))
  }
  enhanceDropdownSelect('dr-month-select')
  await drLoad(_drPeriods[0])
}

// ── Data load ────────────────────────────────────────────────────────────────

async function drFetchRanking(market, period) {
  // 本機沒有這期就不打 API（404 會在瀏覽器 console 留紅字）
  if (!_drCached[market].has(period)) return null
  const r = await fetch(`/api/dca-rank/ranking?period=${period}&market=${market}`)
  if (r.status === 404) return null          // 這個市場沒有這期（說明見 drMissingNote）
  const d = await r.json()
  if (!d.ok) throw new Error(d.error || '載入失敗')
  return d
}

async function drLoad(period) {
  if (!period) return
  const sel = document.getElementById('dr-month-select')
  if (sel && sel.value !== period) sel.value = period
  drShowState('dr-state-loading')
  try {
    const [twse, tpex] = await Promise.all(DR_MARKETS.map(m => drFetchRanking(m.id, period)))
    _drPeriod = period
    _drData = { twse, tpex }
    drRenderAmount(twse)
    drRenderBoard()
    drShowState('dr-content')
  } catch (e) {
    document.getElementById('dr-error-text').textContent = '載入失敗：' + e.message
    drShowState('dr-state-error')
  }
}

// ── Render：排行卡 ───────────────────────────────────────────────────────────

// hasPrev＝這個市場有上個月的資料可比。沒有時（上市 2020/10、上櫃 2022/11
// 是來源第一期）升降一律 -，不標 NEW，免得讀成「這個月才進榜」。
function drDltBadge(chg, hasPrev) {
  if (chg == null) return hasPrev ? '<span class="dlt-badge nw">NEW</span>' : '<span class="dlt-badge nc">-</span>'
  if (chg === 0) return '<span class="dlt-badge nc">-</span>'
  const cls = chg > 0 ? 'up' : 'dn'
  const arr = chg > 0 ? '▲' : '▼'
  return `<span class="dlt-badge ${cls}"><span>${arr}</span><span>${Math.abs(chg)}</span></span>`
}

function drChgCell(chg) {
  if (chg == null || chg === 0) return '<span class="td-chg-val nc">-</span>'
  const cls = chg > 0 ? 'up' : 'dn'
  const sign = chg > 0 ? '+' : ''
  return `<span class="td-chg-val ${cls}">${sign}${chg.toLocaleString('zh-TW')}</span>`
}

// 債券 ETF 的代號結尾是 B（00679B、00937B…）。上櫃 ETF 排行大半是債券 ETF，
// 標出來才看得出結構。
function drIsBondEtf(type, code) { return type === 'etf' && /B$/.test(code) }

function drRows(type, rows, hasPrev) {
  return rows.map((r, i) => `
    <tr>
      <td class="td-l"><span class="dr-rank-num">${r.rank}</span></td>
      <td class="td-c">${drDltBadge(r.rank_chg, hasPrev)}</td>
      <td><span class="td-code-val">${r.code}</span></td>
      <td><div class="td-name-wrap"><span class="td-name-val" title="${r.name}">${r.name}</span>${
        drIsBondEtf(type, r.code) ? '<span class="dr-bond" title="債券 ETF">債</span>' : ''}</div></td>
      <td class="td-r"><span class="td-cnt-val">${r.count.toLocaleString('zh-TW')}</span></td>
      <td class="td-r">${drChgCell(r.count_chg)}</td>
    </tr>`).join('')
}

// 名次不足 20 名時在表尾說明，不補空白列。上市 2021/07 以前只公布前 10 名；
// 上櫃早期個股不滿 20 檔（2022/11 只有 10 檔）。
function drShortNote(market, type, period, n) {
  if (n >= 20) return ''
  if (market.id === 'twse' && period < DR_TWSE_TOP20_AT) return '證交所 2021/07 以前只公布前 10 名'
  return `${market.src}本月只公布 ${n} 檔${type.name}`
}

// 某個市場沒有這期資料時，卡片說明原因，不留白卡。
function drMissingNote(market, period) {
  if (period < market.start) return `${market.src}的資料自 ${drFmt(market.start)} 起`
  const missing = _drStatus?.[market.id]?.missing || []
  if (missing.includes(period)) return `${market.src}已公布 ${drFmt(period)}，點擊右上角狀態標籤抓取`
  const latest = [..._drCached[market.id]].sort().pop()
  if (!latest || period > latest) {
    return `${market.src}尚未公布 ${drFmt(period)}，通常於每月第 ${market.publishDay} 個營業日公布`
  }
  return `尚無 ${drFmt(period)} 的本地資料，點擊右上角狀態標籤抓取`
}

const _DR_EXPORT_ICON = '<svg viewBox="0 0 16 16" fill="none"><path d="M8 1v9m0 0L5 7m3 3l3-3M2 11v2.5A1.5 1.5 0 0 0 3.5 15h9a1.5 1.5 0 0 0 1.5-1.5V11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'

// 卡片標題只寫區段標題沒講的那一維：分組＝類型時區段是個股／ETF，卡片寫
// 上市／上櫃；分組＝市場時反過來（使用者 2026/10 要求，兩個標籤並列太囉嗦）。
function drCard(market, type) {
  const d = _drData[market.id]
  const rows = d ? d[type.id] : null
  const title = _drLayout === 'type' ? market.name : type.name
  // 資料表（static/css/data-table.css）：標題＋匯出放在卡片上方的 .dt-head，卡片裡只放表格
  const head = `
    <div class="dt-head">
      <div class="dt-title"><span class="dr-col-title">${title}</span></div>
      ${rows && rows.length ? `<button class="dr-export-btn" data-market="${market.id}" data-type="${type.id}"
        title="匯出${market.name}${type.name}排行為 XLSX">${_DR_EXPORT_ICON}<span>匯出<span class="exp-x"> XLSX</span></span></button>` : ''}
    </div>`
  if (!rows || !rows.length) {
    return `<div class="dr-colwrap">${head}
      <div class="dr-col dt-card" data-market="${market.id}" data-type="${type.id}">
        <div class="dr-col-empty">${d ? `${market.src}本月未公布${type.name}排行` : drMissingNote(market, _drPeriod)}</div>
      </div>
    </div>`
  }
  const note = drShortNote(market, type, _drPeriod, rows.length)
  return `<div class="dr-colwrap">${head}
  <div class="dr-col dt-card" data-market="${market.id}" data-type="${type.id}">
    <div class="mt-wrap" id="dr-mt-${market.id}-${type.id}"></div>
    <table class="dr-table dt dt-ranked dt-dense mt-hide-mobile">
      <colgroup>
        <col class="c-no"><col class="c-dlt"><col class="c-code">
        <col class="c-name"><col class="c-cnt"><col class="c-chg">
      </colgroup>
      <thead>
        <tr>
          <th class="th-l">排名</th>
          <th class="th-c">升降</th>
          <th>代號</th>
          <th>名稱</th>
          <th class="th-r">交易戶數</th>
          <th class="th-r">戶數增減</th>
        </tr>
      </thead>
      <tbody>${drRows(type.id, rows, !!d.prev_period)}</tbody>
    </table>
    ${note ? `<div class="dr-col-foot">${note}</div>` : ''}
  </div>
  </div>`
}

// 分組＝類型：個股區段（上市｜上櫃）、ETF 區段（上市｜上櫃）
// 分組＝市場：上市區段（個股｜ETF）、上櫃區段（個股｜ETF）
function drRenderBoard() {
  const board = document.getElementById('dr-board')
  if (!board) return
  const sections = _drLayout === 'type'
    ? DR_TYPES.map(t => ({ title: t.name, cards: DR_MARKETS.map(m => drCard(m, t)) }))
    : DR_MARKETS.map(m => ({ title: m.name, cards: DR_TYPES.map(t => drCard(m, t)) }))
  board.innerHTML = sections.map(s => `
    <div class="dr-section">
      <div class="dr-sec-title">${s.title}</div>
      <div class="dr-dual">${s.cards.join('')}</div>
    </div>`).join('')
  DR_MARKETS.forEach(m => DR_TYPES.forEach(t => drRenderMobile(m, t)))
}

// 手機版（mobile-table.js）：排名＋名稱＋升降收成兩行名稱欄（代號在第二行），
// 剩交易戶數｜戶數增減兩欄，不用切換（使用者 2026-12-18 定案）
function drMoveMark(chg, hasPrev) {
  if (chg == null) return hasPrev ? { move: 'NEW', moveCls: 'dlt-badge nw' } : {}
  if (chg === 0) return {}
  return { move: (chg > 0 ? '▲' : '▼') + Math.abs(chg), moveCls: 'td-chg-val ' + (chg > 0 ? 'up' : 'dn') }
}
function drRenderMobile(market, type) {
  const d = _drData[market.id]
  const rows = d ? d[type.id] : null
  if (!rows || !rows.length) return
  const hasPrev = !!d.prev_period
  mtRender(`dr-mt-${market.id}-${type.id}`, ['名稱', '交易戶數', '戶數增減'], rows.map(r => {
    const chg = r.count_chg
    return [
      { rank: r.rank, name: r.name, sub: r.code + (drIsBondEtf(type.id, r.code) ? '・債券 ETF' : ''), ...drMoveMark(r.rank_chg, hasPrev) },
      r.count.toLocaleString('zh-TW'),
      chg == null || chg === 0 ? { v: '-', cls: 'td-chg-val nc' }
        : { v: (chg > 0 ? '+' : '') + chg.toLocaleString('zh-TW'), cls: 'td-chg-val ' + (chg > 0 ? 'up' : 'dn') },
    ]
  }), { rank: true })
}

function drInitLayoutSeg() {
  const seg = document.getElementById('dr-layout-seg')
  if (!seg || seg.dataset.bound) return
  seg.dataset.bound = '1'
  seg.addEventListener('click', e => {
    const btn = e.target.closest('button[data-layout]')
    if (!btn || btn.dataset.layout === _drLayout) return
    _drLayout = btn.dataset.layout
    seg.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn))
    drRenderBoard()
  })
}

// ── Render：金額卡 ───────────────────────────────────────────────────────────

// 來源金額單位是元，換算成「億元」比較好讀。一律無條件捨去至小數第二位
// （使用者要求，2026/10；先截斷再格式化，不做四捨五入），跟 broker_trading
// 的 btFmtAmt 同一套規則。增減也是同一支：傳入的是絕對值，往 0 截斷。
function drFmtYi(amount) {
  return (Math.floor(amount / 1e6) / 100).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// 金額來自證交所新聞稿，公布時間比排行晚 1～2 天，所以會有「排行有、金額
// 還沒有」的時候。沒有金額時顯示 - 加原因；不拿上個月的數字頂替，免得被讀
// 成本月金額。status 見 routes/dca_rank.py 的 market_dca_status。上櫃那張
// 卡固定寫在樣板裡（櫃買中心沒有公布金額）。
const _DR_MARKET_PENDING_NOTE = {
  pending: '證交所尚未公布本月數字，通常比排行晚 1～2 天',
  missing: '本月新聞稿未取得金額',
}
function drRenderAmount(twse) {
  const valueEl = document.getElementById('dr-amount-twse-value')
  const chgEl = document.getElementById('dr-amount-twse-chg')
  if (!valueEl || !chgEl) return
  const amount = twse ? twse.market_dca_amount : null
  const prevAmount = twse ? twse.market_dca_amount_prev : null
  if (amount == null) {
    valueEl.textContent = '-'
    const note = twse ? (_DR_MARKET_PENDING_NOTE[twse.market_dca_status] || _DR_MARKET_PENDING_NOTE.missing)
                      : '本月沒有上市排行資料'
    chgEl.innerHTML = `<span class="dr-market-note">${note}</span>`
    return
  }
  valueEl.textContent = drFmtYi(amount) + ' 億元'
  // 沒有上月金額可比（來源第一期 2020/10，或上月新聞稿沒取得金額）：增減顯示 -。
  // 不標 NEW——金額沒有「新進榜」的意思，標了會被讀成這個月才開始有（跟排行的
  // drDltBadge 同一個原則）。
  if (prevAmount == null) {
    chgEl.innerHTML = '<span class="dlt-badge nc">-</span>'
    return
  }
  const chg = amount - prevAmount
  if (chg === 0) { chgEl.innerHTML = '<span class="dlt-badge nc">-</span>'; return }
  const cls = chg > 0 ? 'up' : 'dn'
  const arr = chg > 0 ? '▲' : '▼'
  chgEl.innerHTML = `<span class="dlt-badge ${cls}"><span>${arr}</span><span>${drFmtYi(Math.abs(chg))} 億元</span></span>`
}

// ── XLSX 匯出——四張排行卡各自匯出畫面上那份資料，邏輯共用 static/js/xlsx-export.js ──

function drExportXlsx(marketId, typeId) {
  const market = DR_MARKETS.find(m => m.id === marketId)
  const type = DR_TYPES.find(t => t.id === typeId)
  const rows = _drData[marketId]?.[typeId] || []
  if (!market || !type || !rows.length) return
  const headers = ['排名', '代號', '名稱', '交易戶數', '戶數增減']
  const dataRows = rows.map(r => [r.rank, r.code, r.name, r.count, r.count_chg ?? ''])
  exportTableXlsx(xlsxFilename(['台股定期定額', market.name, type.name], _drPeriod),
                  `${market.name}${type.name}排行`, headers, dataRows)
}

function drInitExportButtons() {
  const board = document.getElementById('dr-board')
  if (!board || board.dataset.bound) return
  board.dataset.bound = '1'
  board.addEventListener('click', e => {
    const btn = e.target.closest('.dr-export-btn')
    if (btn) drExportXlsx(btn.dataset.market, btn.dataset.type)
  })
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _drPreloading = null
function drPreload() {
  drInitExportButtons()
  drInitLayoutSeg()
  if (!_drPreloading) {
    _drInited = true
    _drPreloading = (() => {
      drShowState('dr-state-loading')
      return drLoadPeriods().catch(() => drShowState('dr-state-empty'))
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

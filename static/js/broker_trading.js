// ══════════════════════════════════════════════════════════════════════════════
// 券商成交量 (broker_trading)
//
// 三個視圖（月份排行榜／券商走勢／分點分析）用分頁切換，無管理分頁：
// 排行、可搜尋新增比較券商的走勢圖、分點鑽取。抓資料走右上角狀態標籤，沿用既有的
// check-latest／partial／一鍵補齊邏輯（不是共用的 checkUpdateStatus，
// 因為要分辨上市／上櫃哪邊還沒發布）。代碼表（分點名稱解析用）不再靠
// 管理分頁的手動按鈕，改成後端幾個端點自己偵測過期就背地裡重建
// （見 routes/broker_trading.py 的 _ensure_code_table_fresh）。
// ══════════════════════════════════════════════════════════════════════════════

const _BT_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function _btVar(name) {
  const el = document.getElementById('panel-broker_trading')
  return getComputedStyle(el).getPropertyValue(name).trim()
}

let _btView      = 'ranking'   // 'ranking' | 'trend' | 'branch'
let _btPeriods    = []
let _btInited     = false
let _btFamiliesLoaded = false
let _btRankData   = null   // 匯出用——跟畫面顯示的排行表共用同一份，不用另外打 API
let _btTrendPeriods = []
let _btTrendSeries  = []

// ── Formatters ────────────────────────────────────────────────────────────────

function btFmtPeriod(p) { return p.slice(0, 4) + '/' + p.slice(4) }

function btFmtAmt(v) {
  if (!v) return '-'
  // toFixed() 只管小數位數、不會加千分位逗號，數字大的時候（億以上動輒
  // 五位數字）沒有千分位很難讀，比照 sbkFmtBil 的做法改用 toLocaleString。
  // 億元一律無條件捨去至小數第二位（先截斷再格式化，不做四捨五入）
  if (v >= 1e8) return (Math.floor(v / 1e6) / 100).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 億'
  if (v >= 1e4) return (v / 1e4).toLocaleString('zh-TW', { maximumFractionDigits: 0 }) + ' 萬'
  return v.toLocaleString('zh-TW')
}

// ── State banners ────────────────────────────────────────────────────────────

function btShowState(which) {
  const map = {
    'bt-state-loading': 'flex', 'bt-state-empty': 'flex',
    'bt-state-error': 'flex', 'bt-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── View toggle ──────────────────────────────────────────────────────────────

function btInitViewToggle() {
  const vt = document.getElementById('bt-view-toggle')
  if (vt && !vt.dataset.bound) {
    vt.dataset.bound = '1'
    vt.addEventListener('click', e => {
      const b = e.target.closest('.view-tab'); if (!b) return
      _btView = b.dataset.v
      vt.querySelectorAll('.view-tab').forEach(x => {
        x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b)
      })
      document.querySelectorAll('#panel-broker_trading .bt-view').forEach(el => {
        el.classList.toggle('active', el.id === 'bt-view-' + _btView)
      })
      // 月份選單只跟排行榜／分點分析有關，走勢是全歷史的圖，用不到。
      // 月份自己是獨立一排（跟視圖切換不同列），用 visibility:hidden 只會
      // 讓內容看不見、還是佔著那一排的高度，變成一塊空白——要用 display:none
      // 真的把這排從版面收掉。
      const mg = document.getElementById('bt-month-group')
      if (mg) mg.style.display = _btView === 'trend' ? 'none' : ''
      // 券商選單只在分點分析視圖出現，與月份同一列
      const fg = document.getElementById('bt-family-group')
      if (fg) fg.style.display = _btView === 'branch' ? '' : 'none'

      if (_btView === 'trend') {
        btTrendInit()
      } else if (_btView === 'branch') {
        btBranchInit()
      }
    })
  }
  const tm = document.getElementById('bt-trend-mode')
  if (tm && !tm.dataset.bound) {
    tm.dataset.bound = '1'
    tm.addEventListener('click', e => {
      const b = e.target.closest('.bt-chip'); if (!b) return
      _btTrendMode = b.dataset.v
      tm.querySelectorAll('.bt-chip').forEach(x => x.classList.toggle('active', x === b))
      btTrendLoadChart()
    })
  }
  const tr = document.getElementById('bt-trend-range')
  if (tr && !tr.dataset.bound) {
    tr.dataset.bound = '1'
    tr.addEventListener('click', e => {
      const b = e.target.closest('.bt-chip-sm'); if (!b) return
      _btTrendRange = Number(b.dataset.v)
      tr.querySelectorAll('.bt-chip-sm').forEach(x => x.classList.toggle('active', x === b))
      btTrendApplyRange()
    })
  }
  mtBindSlice('bt-rank-mslice', v => { _btRankMSlice = v; btRenderRankingMobile(_btRankData) })
  mtBindSlice('bt-branch-mslice', v => { _btBranchMSlice = v; if (_btBranchData) btRenderBranch() })
  const rankBtn = document.getElementById('bt-rank-export-btn')
  if (rankBtn && !rankBtn.dataset.bound) {
    rankBtn.dataset.bound = '1'
    rankBtn.addEventListener('click', btExportRankingXlsx)
  }
  const trendBtn = document.getElementById('bt-trend-export-btn')
  if (trendBtn && !trendBtn.dataset.bound) {
    trendBtn.dataset.bound = '1'
    trendBtn.addEventListener('click', btExportTrendXlsx)
  }
  const branchBtn = document.getElementById('bt-branch-export-btn')
  if (branchBtn && !branchBtn.dataset.bound) {
    branchBtn.dataset.bound = '1'
    branchBtn.addEventListener('click', btExportBranchXlsx)
  }
}

// ── Month select（排行榜／分點分析共用） ──────────────────────────────────────

async function btLoadPeriods() {
  try {
    const list = await fetch('/api/available-data?scraper=broker_trading').then(r => r.json())
    _btPeriods = (list || []).map(it => it.period).filter(Boolean).sort().reverse()
  } catch { _btPeriods = [] }
  const sel = document.getElementById('bt-month-select')
  if (!sel) return
  if (!_btPeriods.length) { btShowState('bt-state-empty'); return }
  sel.innerHTML = _btPeriods.map(p => `<option value="${p}">${btFmtPeriod(p)}</option>`).join('')
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', () => btOnMonthChange(sel.value))
  }
  enhanceDropdownSelect('bt-month-select')
  await btLoadRanking(_btPeriods[0])
  btShowState('bt-content')
}

function btOnMonthChange(period) {
  if (_btView === 'branch') btLoadBranch(period)
  else btLoadRanking(period)
}

// ── 更新狀態偵測（沿用既有的 check-latest／partial／一鍵補齊邏輯） ───────────

let _btCheckCache = null
let _btCheckTime  = 0
let _btCheckSeq   = 0

async function btCheckLatest() {
  const now = Date.now()
  if (_btCheckCache && (now - _btCheckTime) < 60 * 1000) {
    btRenderStatus(_btCheckCache); return
  }
  const seq = ++_btCheckSeq
  renderStatusBadge('bt-update-status', 'checking')
  try {
    const d = await fetch('/api/broker-trading/check-latest').then(r => r.json())
    if (seq !== _btCheckSeq) return
    _btCheckCache = d; _btCheckTime = Date.now()
    btRenderStatus(d)
  } catch (e) {
    if (seq === _btCheckSeq) renderStatusBadge('bt-update-status', 'error', { onRetry: btCheckLatest })
  }
}

function btRenderStatus(d) {
  if (!d.ok) { renderStatusBadge('bt-update-status', 'error', { onRetry: btCheckLatest }); return }
  if (d.status === 'no_data') {
    if (d.expected_latest) {
      const label = d.expected_latest.slice(0, 4) + '/' + d.expected_latest.slice(4)
      const from  = d.suggested_from || '202001'
      renderStatusBadge('bt-update-status', 'no-data', {
        text: `初次使用：一鍵補齊至 ${label}`,
        onRetry: () => btDownloadLatest(from, d.expected_latest),
      })
    } else {
      renderStatusBadge('bt-update-status', 'no-data', { onRetry: null })
    }
    return
  }
  if (d.status === 'latest') {
    renderStatusBadge('bt-update-status', 'latest', { period: d.local })
  } else if (d.status === 'available') {
    renderStatusBadge('bt-update-status', 'missing', {
      period: d.latest,
      onRetry: () => btDownloadLatest(d.next, d.latest),
    })
  } else if (d.status === 'partial') {
    const fmtP = p => p.slice(0, 4) + '/' + p.slice(4)
    const tw = d.twse_ok ? '✓' : '待發布'
    const tp = d.tpex_ok ? '✓' : '待發布'
    renderStatusBadge('bt-update-status', 'partial', { text: `${fmtP(d.latest)}　上市 ${tw}　上櫃 ${tp}` })
  }
}

async function btDownloadLatest(from_period, to_period) {
  renderStatusBadge('bt-update-status', 'fetching', { text: '下載中...' })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scraper_id: 'broker_trading',
        from_year: parseInt(from_period.slice(0, 4)), from_month: parseInt(from_period.slice(4)),
        to_year:   parseInt(to_period.slice(0, 4)),   to_month:   parseInt(to_period.slice(4)),
        source: 'both',
      }),
    }).then(r => r.json())
    // fetch-batch 來源失敗時照樣回 ok:true（見 app-lifecycle「踩過的坑」）；
    // 每個月都抓成功才算完成，不然抓失敗也會顯示「已最新」
    const failed = (d.results || []).filter(r => r.status !== 'ok')
    if (d.ok && !failed.length) {
      _btCheckSeq++
      _btCheckCache = { ok: true, status: 'latest', local: to_period }
      _btCheckTime  = Date.now()
      renderStatusBadge('bt-update-status', 'latest', { period: to_period })
      await btLoadPeriods()
      if (_btTrendInited) { _btTrendInited = false; btTrendInit() }
      if (_btFamiliesLoaded) btLoadBranch(document.getElementById('bt-month-select')?.value)
      const label = to_period.slice(0, 4) + '/' + to_period.slice(4)
      showToast(`資料已更新至 ${label}`)
    } else {
      renderStatusBadge('bt-update-status', 'error', {
        text: `下載失敗：${d.error || (failed[0] && `${failed[0].period} ${failed[0].error}`) || ''} · 點擊重試`,
        onRetry: () => btDownloadLatest(from_period, to_period),
      })
    }
  } catch (e) {
    renderStatusBadge('bt-update-status', 'error', { onRetry: () => btDownloadLatest(from_period, to_period) })
  }
}

// ── 月份排行榜 ────────────────────────────────────────────────────────────────

async function btLoadRanking(period) {
  if (!period) return
  const sel = document.getElementById('bt-month-select')
  if (sel && sel.value !== period) sel.value = period
  document.getElementById('bt-rank-empty').style.display = 'none'
  try {
    const d = await fetch('/api/broker-trading/ranking?period=' + period).then(r => r.json())
    if (!d.ok || !d.families || !d.families.length) {
      _btRankData = null
      document.getElementById('bt-rank-empty').style.display = 'flex'
      document.getElementById('bt-rank-tbody').innerHTML = ''
      document.getElementById('bt-rank-mtable').innerHTML = ''
      document.getElementById('bt-rank-summary').innerHTML = ''
      return
    }
    _btRankData = d
    btRenderRankingSummary(d)
    btRenderRankingTable(d)
  } catch (e) {
    document.getElementById('bt-rank-empty').style.display = 'flex'
  }
}

function btRenderRankingSummary(d) {
  const el = document.getElementById('bt-rank-summary')
  if (!el) return
  el.innerHTML =
    `<span class="bt-sum-item">共 <b>${d.families.length}</b> 家券商</span>` +
    `<span class="bt-sum-item">上市合計 <b>${btFmtAmt(d.twse_grand)}</b></span>` +
    `<span class="bt-sum-item">上櫃合計 <b>${btFmtAmt(d.tpex_grand)}</b></span>` +
    `<span class="bt-sum-item">總計 <b>${btFmtAmt(d.grand_total)}</b></span>`
}

function btRenderRankingTable(d) {
  const tbody = document.getElementById('bt-rank-tbody')
  if (!tbody) return
  // 上市小計／上櫃小計／合計金額三欄是同列加總，加 dt-tot（data-table.css 的淡底）
  tbody.innerHTML = d.families.map(f => `<tr>
      <td class="td-l"><span class="bt-rank-num">${f.rank}</span></td>
      <td class="td-l td-code-val" title="${f.twse_total > 0 ? '* = 上市合計代號' : ''}">${f.family_code}${f.twse_total > 0 ? '*' : ''}</td>
      <td class="td-l td-name-val">${f.name}</td>
      <td class="grp-sep">${btFmtAmt(f.twse_broker)}</td>
      <td>${btFmtAmt(f.twse_prop)}</td>
      <td class="td-total-val dt-tot">${btFmtAmt(f.twse_total)}</td>
      <td class="grp-sep">${btFmtAmt(f.tpex_broker)}</td>
      <td>${btFmtAmt(f.tpex_prop)}</td>
      <td class="td-total-val dt-tot">${btFmtAmt(f.tpex_total)}</td>
      <td class="grp-sep td-total-val dt-tot">${btFmtAmt(f.total)}</td>
      <td class="td-pct-val">${(f.market_share * 100).toFixed(2)}%</td>
      <td class="td-pct-val td-share-accent">${(f.broker_share_month * 100).toFixed(2)}%</td>
      <td class="td-pct-val">${(f.broker_share_ytd * 100).toFixed(2)}%</td>
    </tr>`
  ).join('')
  btRenderRankingMobile(d)
}

// ── 手機表格（mobile-table.js，使用者 2026-12-18 定案）────────────────────────
// 排名＋券商＋代號收成兩行名稱欄；金額四捨五入到整數億，百分比兩位小數
function btMYi(v) { return v ? mtYi(v / 1e8) : '-' }
function btMPct(ratio, cls = 'td-pct-val') {
  return { v: ratio == null || !isFinite(ratio) ? '-' : (ratio * 100).toFixed(2) + '%', cls }
}

// 月份排行榜：「顯示」切合計／上市／上櫃。上市、上櫃的市占率＝該市場小計 ÷ 該市場總計
// （ranking API 的 twse_grand／tpex_grand，就是各家小計的合計）
let _btRankMSlice = 'total'
function btRenderRankingMobile(d) {
  if (!d || !d.families) return
  const v = _btRankMSlice
  const name = f => ({ rank: f.rank, name: f.name, sub: f.family_code })
  let head, row
  if (v === 'total') {
    head = ['券商', '金額', '市占率', '經紀市占', '年度經紀']
    row = f => [name(f), { v: btMYi(f.total), cls: 'td-total-val' }, btMPct(f.market_share),
      btMPct(f.broker_share_month, 'td-pct-val td-share-accent'), btMPct(f.broker_share_ytd)]
  } else {
    const grand = v === 'twse' ? d.twse_grand : d.tpex_grand
    // 不放「自營」（＝小計－經紀）：四欄金額讓名稱只剩兩字寬、長名稱折成 4 行（使用者 2026-12-18 決定）；
    // 電腦版、XLSX 仍有自營
    head = ['券商', '經紀', '小計', '市占率']
    row = f => [name(f), btMYi(f[v + '_broker']),
      { v: btMYi(f[v + '_total']), cls: 'td-total-val' }, btMPct(grand ? f[v + '_total'] / grand : null)]
  }
  mtRender('bt-rank-mtable', head, d.families.map(row), { rank: true })
}

// 分點分析：「顯示」切本月／年度：成交金額｜自占率｜市占率
let _btBranchMSlice = 'month'
function btRenderBranchMobile(rows, typeLabel) {
  const ytd = _btBranchMSlice === 'ytd'
  mtRender('bt-branch-mtable', ['分點', '成交金額', '自占率', '市占率'], rows.map((b, i) => [
    { rank: i + 1, name: b.name, sub: `${b.code}・${typeLabel[b.type] || b.type}` },
    { v: btMYi(ytd ? b.ytd : b.total), cls: 'td-total-val' },
    btMPct(ytd ? b.ytd_fam_share : b.month_fam_share),
    btMPct(ytd ? b.ytd_mkt_share : b.month_mkt_share, 'td-share-accent'),
  ]), { rank: true })
}

function btExportRankingXlsx() {
  if (!_btRankData || !_btRankData.families.length) return
  const headers = ['排名', '券商代碼', '券商名稱', '上市經紀 (買賣合計)', '上市自營 (買賣合計)', '上市小計 (買賣合計)', '上櫃經紀 (買賣合計)', '上櫃自營 (買賣合計)', '上櫃小計 (買賣合計)', '金額 (買賣合計)', '當月市占率 (含自營)', '當月經紀市占率 (不含自營)', '年度經紀市占率 (不含自營)']
  const dataRows = _btRankData.families.map(f => [
    f.rank, f.family_code, f.name,
    f.twse_broker, f.twse_prop, f.twse_total,
    f.tpex_broker, f.tpex_prop, f.tpex_total,
    f.total,
    f.market_share,
    f.broker_share_month,
    f.broker_share_ytd,
  ])
  const period = document.getElementById('bt-month-select')?.value || ''
  exportTableXlsx(xlsxFilename(['券商成交量', '券商排行'], period), '券商排行', headers, dataRows)
}

// ── 券商走勢 ──────────────────────────────────────────────────────────────────


let _btTrendChart    = null
let _btTrendSelected = []
let _btTrendFamilies = []
let _btTrendInited   = false
let _btTrendMode     = 'total'   // 'total' | 'broker' | 'ytd_broker'
let _btTrendRange    = 12        // 顯示最近幾個月：12 | 24 | 36
let _btTrendFull     = null      // 後端回傳的完整月份序列（未截取期間）
const BT_TREND_MODE_LABEL = {
  total: '當月市占率 (含自營)',
  broker: '當月經紀市占率 (不含自營)',
  ytd_broker: '年度經紀市占率 (不含自營)',
}

async function btTrendInit() {
  if (_btTrendInited) { btTrendLoadChart(); return }
  _btTrendInited = true
  try {
    _btTrendFamilies = await fetch('/api/broker-trading/families').then(r => r.json())
  } catch (e) { _btTrendFamilies = [] }
  const defaults = ['980', '920', '960', '9A0', '888']
  for (const code of defaults) {
    const f = _btTrendFamilies.find(f => f.code === code)
    if (f) btTrendAddBroker(f.code, f.name, false)
  }
  btTrendLoadChart()
}

// 沒選券商時卡片照樣留著（「新增」在卡片裡），只把圖換成提示
function btTrendShowEmpty(empty) {
  document.querySelector('#bt-view-trend .bt-chart-canvas').style.display = empty ? 'none' : ''
  document.getElementById('bt-trend-empty').style.display = empty ? 'flex' : 'none'
}

async function btTrendLoadChart() {
  if (!_btTrendSelected.length) {
    btTrendShowEmpty(true)
    _btTrendSeries = []
    return
  }
  btTrendShowEmpty(false)
  const codes = _btTrendSelected.map(s => s.code).join(',')
  try {
    const d = await fetch(`/api/broker-trading/trend?families=${codes}&mode=${_btTrendMode}`).then(r => r.json())
    if (d.ok) {
      // 後端回傳小數，圖表與匯出統一用百分比數字
      const series = d.series.map(s => ({ ...s, data: s.data.map(v => v == null ? null : v * 100) }))
      _btTrendFull = { periods: d.periods, series }
      btTrendApplyRange()
    }
  } catch (e) {}
}

// 依目前期間（12M / 24M / 36M）截取完整資料後重繪；不重新請求後端
function btTrendApplyRange() {
  if (!_btTrendFull) return
  const start = Math.max(0, _btTrendFull.periods.length - _btTrendRange)
  _btTrendPeriods = _btTrendFull.periods.slice(start)
  _btTrendSeries = _btTrendFull.series.map(s => ({ ...s, data: s.data.slice(start) }))
  btTrendRenderChart(_btTrendPeriods, _btTrendSeries)
  btTrendRenderChips()
}

function btExportTrendXlsx() {
  if (!_btTrendSeries.length) return
  const headers = ['月份', ...(_btTrendSeries.map(s => s.name))]
  const dataRows = _btTrendPeriods.map((p, i) => [
    btFmtPeriod(p),
    ..._btTrendSeries.map(s => s.data[i] != null ? Number(s.data[i].toFixed(2)) : ''),
  ])
  const modeLabel = BT_TREND_MODE_LABEL[_btTrendMode]
  exportTableXlsx(xlsxFilename(['券商成交量', '市占率走勢', modeLabel], _btTrendPeriods[0], _btTrendPeriods[_btTrendPeriods.length - 1]), '市占率走勢', headers, dataRows)
}

// 電腦版每條線尾端寫「名稱 最新值」；手機太窄，最新值改寫在 chip 上
const _btNarrow = window.matchMedia('(max-width:768px)')
_btNarrow.addEventListener('change', () => { if (_btTrendChart && _btTrendPeriods.length) btTrendRenderChart(_btTrendPeriods, _btTrendSeries) })

function btTrendRenderChart(periods, series) {
  // 圖下方的券商 chip 就是圖例，不另外畫
  _btTrendChart = tsDrawChart(_btTrendChart, {
    canvas: document.getElementById('bt-trend-chart'),
    labels: periods.map(p => btFmtPeriod(p)),
    series: series.map(s => ({
      label: s.name, data: s.data,
      color: tsCompareColor(_btTrendSelected.find(x => x.code === s.family_code)?.slot ?? 0),
    })),
    unit: '%',
    endLabels: !_btNarrow.matches,
  })
}

function btTrendAddBroker(code, name, reload = true) {
  if (_btTrendSelected.find(s => s.code === code)) return
  if (_btTrendSelected.length >= TS_COMPARE_MAX) { showToast(`最多同時比較 ${TS_COMPARE_MAX} 家券商`); return }
  _btTrendSelected.push({ code, name, slot: tsCompareFreeSlot(_btTrendSelected.map(s => s.slot)) })
  btTrendRenderChips()
  if (reload) btTrendLoadChart()
}

function btTrendRemoveBroker(code) {
  _btTrendSelected = _btTrendSelected.filter(s => s.code !== code)   // 其他家的色號不動
  btTrendRenderChips()
  btTrendLoadChart()
}

function btTrendRenderChips() {
  const el = document.getElementById('bt-trend-chips')
  // 最新值＝目前區間最後一個有值的月份（跟電腦版線尾標籤同一個數字）
  const latest = code => {
    const s = _btTrendSeries.find(x => x.family_code === code); if (!s) return '-'
    for (let i = s.data.length - 1; i >= 0; i--) if (s.data[i] != null) return s.data[i].toFixed(2) + '%'
    return '-'
  }
  el.innerHTML = _btTrendSelected.map(s =>
    `<span class="bt-broker-chip" style="${tsCompareChipStyle(s.slot)}">
      ${tsCompareSwatch(s.slot)}${s.name}<span class="bt-chip-val">${latest(s.code)}</span>
      <button class="bt-chip-remove" onclick="btTrendRemoveBroker('${s.code}')" title="移除" aria-label="移除 ${s.name}">×</button>
    </span>`
  ).join('')
}

function btTrendSearchUpdate() {
  const q = document.getElementById('bt-trend-search').value.trim().toLowerCase()
  const added = new Set(_btTrendSelected.map(s => s.code))
  const all = q
    ? _btTrendFamilies.filter(f => f.name.includes(q) || f.code.toLowerCase().includes(q))
    : _btTrendFamilies
  const sorted = [...all.filter(f => !added.has(f.code)), ...all.filter(f => added.has(f.code))]
  btRenderTrendDropdown(sorted)
}

function btRenderTrendDropdown(results) {
  const dd = document.getElementById('bt-trend-dropdown')
  if (!results.length) { dd.innerHTML = '<div class="bt-drop-empty">找不到符合的券商</div>'; return }
  const added = new Set(_btTrendSelected.map(s => s.code))
  dd.innerHTML = results.map(f =>
    `<div class="bt-drop-item${added.has(f.code) ? ' added' : ''}"
          onmousedown="btTrendPickBroker('${f.code}','${f.name.replace(/'/g, "\\'")}')">
      <span>${f.name} <span class="bt-drop-code">${f.code}</span></span>
      <span class="bt-drop-code">${f.share ? (f.share * 100).toFixed(2) + '%' : ''}</span>
    </div>`
  ).join('')
  dd.classList.add('open')
}

function btTrendPickBroker(code, name) {
  if (_btTrendSelected.find(s => s.code === code)) return   // 已經在比較的灰掉、點了不動
  btTrendAddBroker(code, name)
  btTrendToggleAdd(false)
}

// 「新增」：從圖下方整列的左緣往上展開搜尋框＋券商清單
function btTrendToggleAdd(open) {
  const pop = document.getElementById('bt-trend-add-pop')
  const btn = document.getElementById('bt-trend-add-btn')
  if (!pop || !btn) return
  pop.hidden = !open
  btn.setAttribute('aria-expanded', open)
  const search = document.getElementById('bt-trend-search')
  search.value = ''
  if (open) { btTrendSearchUpdate(); search.focus() }
}

document.addEventListener('DOMContentLoaded', () => {
  const search = document.getElementById('bt-trend-search')
  const btn = document.getElementById('bt-trend-add-btn')
  if (!search || !btn) return
  search.addEventListener('input', btTrendSearchUpdate)
  btn.addEventListener('click', () => btTrendToggleAdd(btn.getAttribute('aria-expanded') !== 'true'))
  document.addEventListener('click', e => {
    if (btn.getAttribute('aria-expanded') === 'true' && !e.target.closest('.bt-add-wrap')) btTrendToggleAdd(false)
  })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') { btTrendToggleAdd(false); btn.focus() }
  })
})

document.addEventListener('themechange', () => { if (_btTrendChart) btTrendLoadChart() })

// ── 分點分析 ──────────────────────────────────────────────────────────────────

let _btBranchData = null

async function btBranchInit() {
  if (!_btFamiliesLoaded) {
    _btFamiliesLoaded = true
    try {
      const families = await fetch('/api/broker-trading/families').then(r => r.json())
      const sel = document.getElementById('bt-family-select')
      sel.innerHTML = families.map(f => `<option value="${f.code}">${f.name}</option>`).join('')
      if (!sel.dataset.bound) {
        sel.dataset.bound = '1'
        sel.addEventListener('change', () => btLoadBranch(document.getElementById('bt-month-select').value))
      }
      enhanceDropdownSelect('bt-family-select')
    } catch (e) {}
    await btLoadBranch(document.getElementById('bt-month-select').value)
    return
  }
  if (_btBranchData) btRenderBranch()
}

async function btLoadBranch(period) {
  if (!period) return
  const family = document.getElementById('bt-family-select')?.value || '980'
  document.getElementById('bt-branch-empty').style.display = 'none'
  try {
    const d = await fetch(`/api/broker-trading/branches?period=${period}&family=${family}`).then(r => r.json())
    if (!d.ok) {
      _btBranchData = null
      // 手機版靜態站顯示原因（例如「只提供近 24 個月明細」）；電腦版維持原本的文字
      document.querySelector('#bt-branch-empty span').textContent =
        (window.SCRAPERISM_STATIC === true && d.error) || '尚無分點資料'
      document.getElementById('bt-branch-empty').style.display = 'flex'
      document.getElementById('bt-branch-tbody').innerHTML = ''
      document.getElementById('bt-branch-mtable').innerHTML = ''
      document.getElementById('bt-branch-summary').innerHTML = ''
      return
    }
    _btBranchData = d
    btRenderBranch()
  } catch (e) {}
}

function btRenderBranch() {
  if (!_btBranchData) return
  const rows = _btBranchData.branches

  if (!rows.length) {
    document.querySelector('#bt-branch-empty span').textContent = '尚無分點資料'
    document.getElementById('bt-branch-empty').style.display = 'flex'
    document.getElementById('bt-branch-tbody').innerHTML = ''
    document.getElementById('bt-branch-mtable').innerHTML = ''
    document.getElementById('bt-branch-summary').innerHTML = ''
    return
  }
  document.getElementById('bt-branch-empty').style.display = 'none'

  const TYPE_LABEL = { '自營': '自營', '證券': '經紀', '分公司': '經紀', '票券': '票券' }
  document.getElementById('bt-branch-tbody').innerHTML = rows.map((b, i) => `
    <tr>
      <td class="td-l"><span class="bt-rank-num">${i + 1}</span></td>
      <td class="td-l"><span class="td-code-val">${b.code}</span></td>
      <td class="td-l"><span class="td-name-val">${b.name}</span></td>
      <td class="td-l">${TYPE_LABEL[b.type] || b.type}</td>
      <td class="td-total-val">${btFmtAmt(b.total)}</td>
      <td class="td-pct-val">${(b.month_fam_share * 100).toFixed(2)}%</td>
      <td class="td-share-accent">${(b.month_mkt_share * 100).toFixed(2)}%</td>
      <td class="td-total-val">${btFmtAmt(b.ytd)}</td>
      <td class="td-pct-val">${(b.ytd_fam_share * 100).toFixed(2)}%</td>
      <td class="td-share-accent">${(b.ytd_mkt_share * 100).toFixed(2)}%</td>
    </tr>`
  ).join('')
  btRenderBranchMobile(rows, TYPE_LABEL)

  document.getElementById('bt-branch-summary').innerHTML =
    `<span class="bt-sum-item"><b>${_btBranchData.family_name}</b></span>` +
    `<span class="bt-sum-item">${btFmtPeriod(_btBranchData.period)}</span>` +
    `<span class="bt-sum-item">共 <b>${rows.length}</b> 個分點</span>` +
    `<span class="bt-sum-item">本月成交金額 <b>${btFmtAmt(_btBranchData.family_total)}</b></span>` +
    `<span class="bt-sum-item">年度成交金額 <b>${btFmtAmt(_btBranchData.family_ytd)}</b></span>`
}

function btExportBranchXlsx() {
  if (!_btBranchData) return
  const rows = _btBranchData.branches
  if (!rows.length) return
  const TYPE_LABEL = { '自營': '自營', '證券': '經紀', '分公司': '經紀', '票券': '票券' }
  const headers = ['排名', '代碼', '分點', '類型', '本月成交', '月自占率(%)', '月市占率(%)', '今年以來成交', '年自占率(%)', '年市占率(%)']
  const dataRows = rows.map((b, i) => [
    i + 1, b.code, b.name, TYPE_LABEL[b.type] || b.type,
    b.total, +(b.month_fam_share * 100).toFixed(4), +(b.month_mkt_share * 100).toFixed(4),
    b.ytd, +(b.ytd_fam_share * 100).toFixed(4), +(b.ytd_mkt_share * 100).toFixed(4),
  ])
  exportTableXlsx(xlsxFilename(['券商成交量', '分點明細', _btBranchData.family_name], _btBranchData.period), '分點明細', headers, dataRows)
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _btPreloading = null
function btPreload() {
  btInitViewToggle()
  if (!_btPreloading) {
    _btInited = true
    _btPreloading = (() => {
      btShowState('bt-state-loading')
      return btLoadPeriods().catch(() => btShowState('bt-state-empty'))
    })()
  }
  return _btPreloading
}

const _btOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _btOrigSelect(id)
  if (id !== 'broker_trading') return
  btPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('broker_trading', btCheckLatest)
  else btCheckLatest()
}

window.Boot?.register('broker_trading', {
  badge: 'bt-update-status',
  preload: btPreload,
  check: btCheckLatest,
  fetch: () => (_btCheckCache && _btCheckCache.status === 'available')
    ? btDownloadLatest(_btCheckCache.next, _btCheckCache.latest) : null,
})

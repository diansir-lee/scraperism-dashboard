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
      // 這一排（月份＋券商）只給分點分析：排行榜的月份在券商排行的篩選列，走勢用不到。
      // 用 display:none 收掉整排；visibility:hidden 還是佔著高度，會留一塊空白
      const mg = document.getElementById('bt-month-group')
      if (mg) mg.style.display = _btView === 'branch' ? '' : 'none'

      // 在隱藏視圖裡建立／更新過的圖寬度是 0，切回來時要重新量
      if (_btView === 'ranking' && _btMktChart) requestAnimationFrame(() => _btMktChart.resize())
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
  const mr = document.getElementById('bt-mkt-range')
  if (mr && !mr.dataset.bound) {
    mr.dataset.bound = '1'
    mr.addEventListener('click', e => {
      const b = e.target.closest('.bt-chip-sm'); if (!b) return
      _btMktRange = Number(b.dataset.v)
      mr.querySelectorAll('.bt-chip-sm').forEach(x => x.classList.toggle('active', x === b))
      btRenderMarketChart()
    })
  }
  mtBindSlice('bt-rank-mslice', v => { _btRankMSlice = v; btRenderRankingMobile(_btRankData) })
  mtBindSlice('bt-branch-mslice', v => { _btBranchMSlice = v; if (_btBranchData) btRenderBranch() })
  btDownload('bt-rank-export-btn', 'bt-rank-month-select', { file: btRankFile })
  downloadMenu('bt-trend-export-btn', {
    labels: () => _btTrendSeries.length ? _btTrendFull.periods : [],
    shown: () => { const n = _btTrendFull.periods.length; return [Math.max(0, n - _btTrendRange), n - 1] },
    meta: () => BT_TREND_MODE_LABEL[_btTrendMode], save: btExportTrendXlsx,
  })
  btDownload('bt-branch-export-btn', 'bt-month-select', { file: btBranchFile, meta: () => _btBranchData?.family_name })
}

// ── 月份選單：排行榜（券商排行的篩選列）跟分點分析（視圖分頁下面）各一個 ──────

async function btLoadPeriods() {
  try {
    const list = await fetch('/api/available-data?scraper=broker_trading').then(r => r.json())
    _btPeriods = (list || []).map(it => it.period).filter(Boolean).sort().reverse()
  } catch { _btPeriods = [] }
  const rankSel = document.getElementById('bt-rank-month-select')
  const branchSel = document.getElementById('bt-month-select')
  if (!rankSel || !branchSel) return
  if (!_btPeriods.length) { btShowState('bt-state-empty'); return }
  const opts = _btPeriods.map(p => `<option value="${p}">${btFmtPeriod(p)}</option>`).join('')
  rankSel.innerHTML = opts
  branchSel.innerHTML = opts
  if (!rankSel.dataset.bound) {
    rankSel.dataset.bound = '1'
    rankSel.addEventListener('change', () => btLoadRanking(rankSel.value))
  }
  if (!branchSel.dataset.bound) {
    branchSel.dataset.bound = '1'
    branchSel.addEventListener('change', () => btLoadBranch(branchSel.value))
  }
  enhanceDropdownSelect('bt-rank-month-select')
  enhanceDropdownSelect('bt-month-select')
  await Promise.all([btLoadRanking(_btPeriods[0]), btLoadMarket()])
  btShowState('bt-content')
  if (_btMktChart) requestAnimationFrame(() => _btMktChart.resize())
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
    renderStatusBadge('bt-update-status', 'partial', {
      text: `${fmtP(d.latest)}　上市 ${tw}　上櫃 ${tp}`,
      short: fmtP(d.latest),
      note: `上市${d.twse_ok ? '已公布' : '待發布'}，上櫃${d.tpex_ok ? '已公布' : '待發布'}`,
    })
  }
}

async function btDownloadLatest(from_period, to_period) {
  renderStatusBadge('bt-update-status', 'fetching', { text: '下載中' })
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
  const sel = document.getElementById('bt-rank-month-select')
  if (sel && sel.value !== period) sel.value = period
  document.getElementById('bt-rank-empty').style.display = 'none'
  try {
    const d = await fetch('/api/broker-trading/ranking?period=' + period).then(r => r.json())
    if (!d.ok || !d.families || !d.families.length) {
      _btRankData = null
      document.getElementById('bt-rank-empty').style.display = 'flex'
      document.getElementById('bt-rank-tbody').innerHTML = ''
      document.getElementById('bt-rank-mtable').innerHTML = ''
      return
    }
    _btRankData = d
    btRenderRankingTable(d)
  } catch (e) {
    document.getElementById('bt-rank-empty').style.display = 'flex'
  }
}

// ── 月份排行榜上半部：全市場買賣合計走勢＋最新一期摘要 ───────────────────────
// 固定看最新一期，不跟下面排行表的月份選單走（使用者定案：上半部看最新、下半部查過去）。
// 資料是 /api/broker-trading/market：每個月的上市／上櫃／全部合計＋元大的名次、金額、市佔率；
// 只有一個市場公布的月份（complete=false）不畫、不比較。
let _btMkt      = null   // 只留兩個市場都公布的月份，舊到新
let _btMktFocus = '元大'
let _btMktChart = null
let _btMktRange = 12     // 12 | 24 | 36

// 方向看捨入後的數字，畫面上是 0.00 就寫持平
function btDelta(v, u) {
  if (v == null || !isFinite(v)) return '-'
  const r = +v.toFixed(2)
  return r === 0 ? '–' : `<span class="${r > 0 ? 'bt-bs-up' : 'bt-bs-dn'}">${r > 0 ? '▲' : '▼'} ${Math.abs(r).toFixed(2)}${u}</span>`
}
function btFmtZhao(v) {
  return v == null ? '-' : (v / 1e12).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

async function btLoadMarket() {
  const top = document.getElementById('bt-mkt-top')
  try {
    const d = await fetch('/api/broker-trading/market').then(r => r.json())
    _btMkt = d.ok ? d.periods.filter(p => p.complete && p.total) : []
    _btMktFocus = d.focus_name || '元大'
  } catch { _btMkt = [] }
  if (!top) return
  top.style.display = _btMkt.length ? '' : 'none'
  if (!_btMkt.length) return
  btRenderMarketSummary()
  btRenderMarketChart()
}

function btRenderMarketChart() {
  if (!_btMkt || !_btMkt.length) return
  const rows = _btMkt.slice(-_btMktRange)
  const zhao = v => v / 1e12
  _btMktChart = tsDrawChart(_btMktChart, {
    canvas: document.getElementById('bt-mkt-chart'),
    kind: 'bar',
    labels: rows.map(r => btFmtPeriod(r.period)),
    series: [{ label: '全市場買賣合計', color: tsSeriesColor(), data: rows.map(r => zhao(r.total)) }],
    unit: '兆',
    fmtTip: v => v == null ? '-' : `${btFmtZhao(v * 1e12)} 兆`,
    // 上市、上櫃不分色畫（比例每月都差不多），改在 tooltip 列出
    tipExtra: i => [
      { label: '上市', text: `${btFmtZhao(rows[i].twse)} 兆（${(rows[i].twse / rows[i].total * 100).toFixed(2)}%）` },
      { label: '上櫃', text: `${btFmtZhao(rows[i].tpex)} 兆（${(rows[i].tpex / rows[i].total * 100).toFixed(2)}%）` },
    ],
    pointLabels: { fmt: v => v.toFixed(1), thin: true },
  })
  requestAnimationFrame(() => _btMktChart && _btMktChart.resize())
}

// 元大摘要（使用者在設計稿選定）：三列，以元大為主角——市佔率（含自營）＋名次（整排）／
// 元大買賣合計｜全市場買賣合計／今年市佔率｜近 12 個月最高市佔率。上市、上櫃的金額只留在
// 走勢圖的 tooltip。今年市佔率用來源的年累計（API 的 ytd_share，跟分點分析同一個數）。
function btRenderMarketSummary() {
  const box = document.getElementById('bt-mkt-stats')
  if (!box) return
  const cur = _btMkt[_btMkt.length - 1]
  const byPeriod = Object.fromEntries(_btMkt.map(r => [r.period, r]))
  const prev = byPeriod[_prevPeriod(cur.period)]
  const lastYear = byPeriod[(+cur.period.slice(0, 4) - 1) + cur.period.slice(4)]
  const me = cur.focus, meP = prev?.focus, meY = lastYear?.focus
  const pct = v => v == null ? '-' : (v * 100).toFixed(2) + '%'
  const chg = (a, b) => a != null && b ? (a / b - 1) * 100 : null
  const pt = (a, b) => a != null && b != null ? (a - b) * 100 : null
  const both = (a, b, u) => `<span>較上月 ${btDelta(a, u)}</span><span>較去年同月 ${btDelta(b, u)}</span>`
  const stat = (k, v, u, note, wide) =>
    `<div class="bt-stat${wide ? ' wide' : ''}"><div class="bt-stat-k">${k}</div>` +
    `<div class="bt-stat-v">${v}${u ? `<small>${u}</small>` : ''}</div><div class="bt-stat-n">${note}</div></div>`
  // 近 12 個月（含最新一期，只算兩個市場都公布的月份）市佔率最高的一期
  const recent = _btMkt.slice(-12).filter(r => r.focus)
  const best = recent.reduce((a, r) => !a || r.focus.share > a.focus.share ? r : a, null)
  document.getElementById('bt-mkt-period').textContent = `最新一期 ${btFmtPeriod(cur.period)}`
  box.innerHTML =
    stat('市佔率（含自營）', `${pct(me?.share)}${me ? `<span class="bt-rank-tag">第 ${me.rank} 名</span>` : ''}`, '',
      both(pt(me?.share, meP?.share), pt(me?.share, meY?.share), ' 百分點'), true) +
    stat(`${_btMktFocus}買賣合計`, me ? btFmtZhao(me.total) : '-', me ? '兆' : '',
      both(chg(me?.total, meP?.total), chg(me?.total, meY?.total), '%')) +
    stat('全市場買賣合計', btFmtZhao(cur.total), '兆',
      both(chg(cur.total, prev?.total), chg(cur.total, lastYear?.total), '%')) +
    stat(`${cur.period.slice(0, 4)} 年市佔率`, pct(me?.ytd_share), '',
      `<span>${me?.ytd_rank ? `第 ${me.ytd_rank} 名` : '-'}</span>`) +
    stat(`近 ${recent.length} 個月最高市佔率`, pct(best?.focus.share), '',
      `<span>${best ? `${btFmtPeriod(best.period)} · 第 ${best.focus.rank} 名` : '-'}</span>`)
}

function _prevPeriod(p) {
  const y = +p.slice(0, 4), m = +p.slice(4)
  return m === 1 ? `${y - 1}12` : `${y}${String(m - 1).padStart(2, '0')}`
}

document.addEventListener('themechange', () => { if (_btMktChart) btRenderMarketChart() })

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
      <td class="dt-share">${(f.market_share * 100).toFixed(2)}%</td>
      <td class="dt-share-2">${(f.broker_share_month * 100).toFixed(2)}%</td>
      <td class="dt-share-2">${(f.broker_share_ytd * 100).toFixed(2)}%</td>
    </tr>`
  ).join('')
  btRenderRankingMobile(d)
}

// ── 手機表格（mobile-table.js，使用者 2026-12-18 定案）────────────────────────
// 排名＋券商＋代號收成兩行名稱欄；金額四捨五入到整數億，百分比兩位小數
function btMYi(v) { return v ? mtYi(v / 1e8) : '-' }
function btMPct(ratio, cls = 'dt-share') {
  return { v: ratio == null || !isFinite(ratio) ? '-' : (ratio * 100).toFixed(2) + '%', cls }
}

// 月份排行榜：「顯示」切合計／上市／上櫃。上市、上櫃的市佔率＝該市場小計 ÷ 該市場總計
// （ranking API 的 twse_grand／tpex_grand，就是各家小計的合計）
let _btRankMSlice = 'total'
function btRenderRankingMobile(d) {
  if (!d || !d.families) return
  const v = _btRankMSlice
  const name = f => ({ rank: f.rank, name: f.name, sub: f.family_code })
  let head, row
  if (v === 'total') {
    head = ['券商', '金額', '市佔率', '經紀市佔', '年度經紀']
    row = f => [name(f), { v: btMYi(f.total), cls: 'td-total-val' }, btMPct(f.market_share),
      btMPct(f.broker_share_month, 'dt-share-2'), btMPct(f.broker_share_ytd, 'dt-share-2')]
  } else {
    const grand = v === 'twse' ? d.twse_grand : d.tpex_grand
    // 不放「自營」（＝小計－經紀）：四欄金額讓名稱只剩兩字寬、長名稱折成 4 行（使用者 2026-12-18 決定）；
    // 電腦版、XLSX 仍有自營
    head = ['券商', '經紀', '小計', '市佔率']
    row = f => [name(f), btMYi(f[v + '_broker']),
      { v: btMYi(f[v + '_total']), cls: 'td-total-val' }, btMPct(grand ? f[v + '_total'] / grand : null)]
  }
  mtRender('bt-rank-mtable', head, d.families.map(row), { rank: true })
}

// 分點分析：「顯示」切本月／今年以來：成交金額｜自佔率｜市佔率
let _btBranchMSlice = 'month'
function btRenderBranchMobile(rows, typeLabel) {
  const ytd = _btBranchMSlice === 'ytd'
  mtRender('bt-branch-mtable', ['分點', '成交金額', '自佔率', '市佔率'], rows.map((b, i) => [
    { rank: i + 1, name: b.name, sub: `${b.code}・${typeLabel[b.type] || b.type}` },
    { v: btMYi(ytd ? b.ytd : b.total), cls: 'td-total-val' },
    btMPct(ytd ? b.ytd_fam_share : b.month_fam_share),
    btMPct(ytd ? b.ytd_mkt_share : b.month_mkt_share, 'dt-share-2'),
  ]), { rank: true })
}

// 月份排行、分點明細：一個月一份，選好幾個月時逐月抓（downloadMonths）
function btDownload(btnId, selId, opt) {
  const periods = () => [...document.getElementById(selId).options].map(o => o.value).reverse()
  downloadMenu(btnId, {
    unit: '個月', labels: periods, meta: opt.meta,
    shown: () => { const i = periods().indexOf(document.getElementById(selId).value); return [i, i] },
    save: (i0, i1, _, progress) => downloadMonths({ ...opt.file(), months: periods().slice(i0, i1 + 1), progress }),
  })
}
function btRankFile() {
  return {
    name: ['券商成交量', '券商排行'], sheet: '券商排行',
    headers: ['排名', '券商代碼', '券商名稱', '上市經紀（買賣合計）', '上市自營（買賣合計）', '上市小計（買賣合計）', '上櫃經紀（買賣合計）', '上櫃自營（買賣合計）', '上櫃小計（買賣合計）', '金額（買賣合計）', '當月市佔率（含自營）', '當月經紀市佔率（不含自營）', '年度經紀市佔率（不含自營）'],
    rowsOf: async p => (await downloadFetch('/api/broker-trading/ranking?period=' + p))?.families.map(f => [
      f.rank, f.family_code, f.name,
      f.twse_broker, f.twse_prop, f.twse_total,
      f.tpex_broker, f.tpex_prop, f.tpex_total,
      f.total,
      f.market_share,
      f.broker_share_month,
      f.broker_share_ytd,
    ]),
  }
}

// ── 券商走勢 ──────────────────────────────────────────────────────────────────


let _btTrendChart    = null
let _btTrendSelected = []
let _btTrendFamilies = []
let _btTrendInited   = false
let _btTrendMode     = 'total'   // 'total' | 'broker' | 'ytd_broker'
let _btTrendRange    = 12        // 顯示最近幾個月：12 | 24 | 36
let _btTrendFull     = null      // 後端回傳的完整月份序列（未截取區間）
const BT_TREND_MODE_LABEL = {
  total: '當月市佔率（含自營）',
  broker: '當月經紀市佔率（不含自營）',
  ytd_broker: '年度經紀市佔率（不含自營）',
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
  document.querySelector('#bt-view-trend .ts-cmp-body').style.display = empty ? 'none' : ''
  document.getElementById('bt-trend-empty').style.display = empty ? 'flex' : 'none'
}

let _btTrendReq = 0   // 連按 ×／新增時只採用最後一次請求，晚到的舊回應不可以蓋回去
async function btTrendLoadChart() {
  const req = ++_btTrendReq
  if (!_btTrendSelected.length) {
    btTrendShowEmpty(true)
    _btTrendSeries = []
    return
  }
  btTrendShowEmpty(false)
  const codes = _btTrendSelected.map(s => s.code).join(',')
  try {
    const d = await fetch(`/api/broker-trading/trend?families=${codes}&mode=${_btTrendMode}`).then(r => r.json())
    if (req !== _btTrendReq) return
    if (d.ok) {
      // 後端回傳小數，圖表與匯出統一用百分比數字
      const series = d.series.map(s => ({ ...s, data: s.data.map(v => v == null ? null : v * 100) }))
      _btTrendFull = { periods: d.periods, series }
      btTrendApplyRange()
    }
  } catch (e) {}
}

// 依目前區間（12M / 24M / 36M）截取完整資料後重繪；不重新請求後端
function btTrendApplyRange() {
  if (!_btTrendFull) return
  const start = Math.max(0, _btTrendFull.periods.length - _btTrendRange)
  _btTrendPeriods = _btTrendFull.periods.slice(start)
  _btTrendSeries = _btTrendFull.series.map(s => ({ ...s, data: s.data.slice(start) }))
  btTrendRenderChart(_btTrendPeriods, _btTrendSeries)
  btTrendRenderChips()
}

function btExportTrendXlsx(i0, i1) {
  const { series } = _btTrendFull, periods = _btTrendFull.periods.slice(i0, i1 + 1)
  const headers = ['月份', ...series.map(s => s.name)]
  const dataRows = periods.map((p, k) => [
    btFmtPeriod(p),
    ...series.map(s => s.data[i0 + k] != null ? Number(s.data[i0 + k].toFixed(2)) : ''),
  ])
  const modeLabel = BT_TREND_MODE_LABEL[_btTrendMode]
  exportTableXlsx(xlsxFilename(['券商成交量', '市佔率走勢', modeLabel], periods[0], periods[periods.length - 1]), '市佔率走勢', headers, dataRows)
}

function btTrendRenderChart(periods, series) {
  // 圖上方的券商標籤就是圖例，不另外畫；最新值在圖右側的清單（只有大版）
  _btTrendChart = tsDrawChart(_btTrendChart, {
    canvas: document.getElementById('bt-trend-chart'),
    labels: periods.map(p => btFmtPeriod(p)),
    series: series.map(s => ({
      key: s.family_code, label: s.name, data: s.data,
      color: tsCompareColor(_btTrendSelected.find(x => x.code === s.family_code)?.slot ?? 0),
    })),
    unit: '%',
    compare: { legend: document.getElementById('bt-trend-legend'), side: document.getElementById('bt-trend-side') },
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

// 圖上方的券商標籤＋「新增」（共用的 tsComparePicker）
let _btTrendPicker = null
function btTrendRenderChips() {
  if (!_btTrendPicker) {
    _btTrendPicker = tsComparePicker(document.getElementById('bt-trend-legend'), {
      noun: '券商',
      selected: () => _btTrendSelected.map(s => ({ key: s.code, name: s.name, slot: s.slot })),
      options: () => _btTrendFamilies.map(f => ({
        key: f.code, name: f.name, code: f.code, hint: f.share ? (f.share * 100).toFixed(2) + '%' : '',
      })),
      onAdd: code => { const f = _btTrendFamilies.find(x => x.code === code); if (f) btTrendAddBroker(f.code, f.name) },
      onRemove: code => btTrendRemoveBroker(code),
    })
  }
  _btTrendPicker.render()
}
// 還沒選券商（或清單載入失敗）時「新增」也要在
document.addEventListener('DOMContentLoaded', btTrendRenderChips)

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
      <td class="dt-share">${(b.month_fam_share * 100).toFixed(2)}%</td>
      <td class="dt-share-2">${(b.month_mkt_share * 100).toFixed(2)}%</td>
      <td class="td-total-val">${btFmtAmt(b.ytd)}</td>
      <td class="dt-share">${(b.ytd_fam_share * 100).toFixed(2)}%</td>
      <td class="dt-share-2">${(b.ytd_mkt_share * 100).toFixed(2)}%</td>
    </tr>`
  ).join('')
  btRenderBranchMobile(rows, TYPE_LABEL)

  document.getElementById('bt-branch-summary').innerHTML = btBranchSummaryHtml(_btBranchData)
}

// 摘要卡（使用者在設計稿選定方案 C）：三個指標＋本月成交金額組成＋其他分點前五大
function btBranchSummaryHtml(d) {
  const pct = v => v == null ? '-' : (v * 100).toFixed(2) + '%'
  const unit = s => s.replace(/ ?(億|萬|%)$/, '<span class="bt-bs-u">$&</span>')
  const delta = btDelta
  const dTotal = d.prev_total ? (d.family_total / d.prev_total - 1) * 100 : null
  const dShare = d.prev_market_share == null ? null : (d.market_share - d.prev_market_share) * 100
  const kpi = (label, v, note) => `<div class="bt-bs-kpi"><div class="bt-bs-label">${label}</div><div class="bt-bs-num">${unit(v)}</div><div class="bt-bs-note">${note}</div></div>`
  return `<div class="bt-bs-card"><div class="bt-bs-kpis">` +
    kpi('本月成交金額', btFmtAmt(d.family_total), `較上月 ${delta(dTotal, '%')}`) +
    kpi('當月市佔率（含自營）', pct(d.market_share), `<span>${d.rank ? `第 ${d.rank} 名` : '-'}</span><span>${delta(dShare, ' 百分點')}</span>`) +
    kpi('年度成交金額', btFmtAmt(d.family_ytd), `年度市佔率 ${pct(d.market_share_ytd)}`) +
    `</div>${btBranchCompHtml(d, pct)}</div>`
}

// 組成＝最大分點｜自營｜其他分點，佔比都是佔這家券商的成交金額（跟表格的單月自佔率一樣）。
// 自營也是 branches 的一列，但不是分點，不算進分點數。只有一個據點的券商（外資）沒有組成可看，整段不放
function btBranchCompHtml(d, pct) {
  const sum = a => a.reduce((s, b) => s + b.total, 0)
  const offices = d.branches.filter(b => b.type !== '自營')
  const prop = sum(d.branches.filter(b => b.type === '自營'))
  const [top, ...rest] = offices
  const segs = [
    top && { n: 1, name: top.name, v: top.total },
    prop > 0 && { n: 2, name: '自營', v: prop },
    rest.length > 0 && { n: 3, name: rest.length === 1 ? rest[0].name : `其他 ${rest.length} 個分點`, v: sum(rest) },
  ].filter(Boolean)
  if (segs.length < 2) return ''
  const share = v => pct(v / d.family_total)
  const val = v => `<b>${share(v)}</b><span class="bt-bs-amt">${btFmtAmt(v)}</span>`
  const five = rest.length > 1 ? `<div class="bt-bs-label">${rest.length > 5 ? '其他分點前五大' : '其他分點'}</div>
    <div class="bt-bs-five">${rest.slice(0, 5).map(b => `<div class="bt-bs-item"><span class="bt-bs-name">${b.name}</span><span class="bt-bs-val">${val(b.total)}</span></div>`).join('')}</div>` : ''
  return `<div class="bt-bs-comp"><div class="bt-bs-label">本月成交金額組成</div>
    <div class="bt-bs-bar" role="img" aria-label="${segs.map(s => `${s.name} ${share(s.v)}`).join('、')}">${segs.map(s => `<i class="bt-bs-c${s.n}" style="flex-grow:${s.v / d.family_total}"></i>`).join('')}</div>
    <div class="bt-bs-legend">${segs.map(s => `<div class="bt-bs-item"><span class="bt-bs-name"><i class="bt-bs-dot bt-bs-c${s.n}"></i>${s.name}</span><span class="bt-bs-val">${val(s.v)}</span></div>`).join('')}</div>${five}</div>`
}

function btBranchFile() {
  const TYPE_LABEL = { '自營': '自營', '證券': '經紀', '分公司': '經紀', '票券': '票券' }
  const family = document.getElementById('bt-family-select')?.value || '980'
  return {
    name: ['券商成交量', '分點明細', _btBranchData?.family_name], sheet: '分點明細',
    headers: ['排名', '代碼', '分點', '類型', '本月成交', '月自佔率(%)', '月市佔率(%)', '今年以來成交', '年自佔率(%)', '年市佔率(%)'],
    rowsOf: async p => (await downloadFetch(`/api/broker-trading/branches?period=${p}&family=${family}`))?.branches.map((b, i) => [
      i + 1, b.code, b.name, TYPE_LABEL[b.type] || b.type,
      b.total, +(b.month_fam_share * 100).toFixed(4), +(b.month_mkt_share * 100).toFixed(4),
      b.ytd, +(b.ytd_fam_share * 100).toFixed(4), +(b.ytd_mkt_share * 100).toFixed(4),
    ]),
  }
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

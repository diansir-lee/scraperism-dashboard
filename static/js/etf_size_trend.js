// ══════════════════════════════════════════════════════════════════════════════
// ETF 規模走勢 (etf_size_trend)
//
// 單一視圖，沒有分頁切換。代號／簡稱／規模都是這個模組自己逐月抓的
// SITCA ETF 專區統計表（/api/etf-size-trend/trend），狀態標籤是一般的
// 「逐月有沒有補齊」邏輯，跟其他有歷史資料的模組（如 wmt_onshore_fund_
// detail）同一套，不是只追蹤對照表過期而已。
// ══════════════════════════════════════════════════════════════════════════════

// 圖表字型跟其他模組一致；不指定的話 Chart.js 會用預設的 Helvetica／Arial
const _EST_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

let _estMissing  = []
let _estFetching = false
let _estInited   = false
let _estChart    = null

let _estAll       = []   // [{code, short_name, full_name, latest_size_twd}]，依最新規模排序
let _estSelected  = []   // [{code, label, color}]
let _estRangeM    = 12
let _estMonth     = null // 排行表目前選的月份（'YYYY/MM'，對應 _estTrendCache.labels 裡的值）

// 跟 wmt_onshore_fund_detail／broker_trading 的比較圖同一組色碼，配色
// 是刻意照抄那邊的，不要另外挑一組。

function _estVar(name) {
  const el = document.getElementById('panel-etf_size_trend')
  return getComputedStyle(el).getPropertyValue(name).trim()
}

// ── Formatters ──────────────────────────────────────────────────────────────

// 固定用億為單位、無條件捨去到小數點後兩位（不是四捨五入）——理由跟
// wmt_onshore_fund_detail 的 wofdFmtTWDBillionFloor 一樣：排行表這種
// 大量數字要能一眼比大小，兆/億自動切換反而不好比。這裡不共用那支
// 函式——面板之間刻意不互相依賴彼此的 JS，各自留一份。
function estFmtTWDBillionFloor(v) {
  if (v == null) return '-'
  const yi = Math.floor(v / 1e6) / 100
  return yi.toLocaleString('zh-Hant', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 億'
}
function estDisplayName(e) { return e.short_name || e.full_name }
function estFmtInt(v) { return v == null ? '-' : v.toLocaleString('zh-Hant') }
function estFmtPct(v) {
  if (v == null) return '-'
  return (v * 100).toLocaleString('zh-Hant', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'
}
// SITCA「類型」欄原始值長這樣：「不分級別/分配(半年配)」「不分級別/不分配」
// ——只取使用者在意的配息頻率那段，不整串顯示（級別資訊這裡用不到）。
// 兩個顯示名稱刻意跟原始字眼不一樣：「不分配」念起來像沒分類別，改叫
// 「不配息」比較直覺；「一年兩次配息」跟「半年配」是同一件事（一年配
// 兩次＝每半年配一次），統一顯示成「半年配」，跟其他半年配的 ETF 一致。
const _EST_DIST_ALIAS = { '一年兩次配息': '半年配', '不分配': '不配息' }
function estDistribution(classLabel) {
  if (!classLabel) return '-'
  const m = classLabel.match(/分配\(([^)]+)\)/)
  if (m) return _EST_DIST_ALIAS[m[1]] || m[1]
  if (classLabel.includes('不分配')) return _EST_DIST_ALIAS['不分配']
  return classLabel
}

// ── State banners ────────────────────────────────────────────────────────────

function estShowState(which) {
  const map = {
    'est-state-loading': 'flex', 'est-state-empty': 'flex',
    'est-state-error': 'flex', 'est-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function estCheckUpdate() {
  const d = await checkUpdateStatus('est-update-status', '/api/etf-size-trend/check-update', estStartFetch)
  if (!d) return
  _estMissing = d.missing || []
}

async function estStartFetch() {
  if (_estFetching || _estMissing.length === 0) return
  _estFetching = true
  renderStatusBadge('est-update-status', 'fetching', { total: _estMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'etf_size_trend' }),
    }).then(r => r.json())
    _estFetching = false
    if (d.ok) {
      await estCheckUpdate()
      await estLoadTrend()
    } else {
      renderStatusBadge('est-update-status', 'error', { onRetry: estStartFetch })
    }
  } catch {
    _estFetching = false
    renderStatusBadge('est-update-status', 'error', { onRetry: estStartFetch })
  }
}

// ── 主要資料載入 ──────────────────────────────────────────────────────────────

let _estTrendCache = null

async function estFetchTrend(months) {
  try {
    const d = await fetch('/api/etf-size-trend/trend?months=' + (months ?? 0)).then(r => r.json())
    return d.ok ? d : null
  } catch { return null }
}

async function estLoadTrend() {
  estShowState('est-state-loading')
  const d = await estFetchTrend(0)   // 先拿全部區間算排行表；圖表區間另外抓
  if (!d) {
    document.getElementById('est-error-text').textContent = '載入失敗'
    estShowState('est-state-error')
    return
  }
  _estTrendCache = d
  _estAll = d.etfs.map(e => ({
    code: e.code, short_name: e.short_name, full_name: e.full_name,
    latest_size_twd: e.latest_size_twd,
  }))
  estInitMonthSelect()
  estRenderTable(estBuildRanking(_estMonth))

  if (!_estInited) {
    _estInited = true
    // 預設 Top5——就是規模排行前 5 名，跟表格同一套排序依據，不是另外挑的。
    _estAll.slice(0, 5).forEach(e => estAddEtf(e.code, false))
    estInitRangeControls()
    mtBindSlice('est-mslice', v => { _estMSlice = v; estRenderMobileTable() })
  }
  estLoadChart()
  estShowState('est-content')
}

// ── 排行表月份選單——資料已經在 estFetchTrend(0) 全部拿回來了（見上面），
//    切換月份不用另外打 API，直接用 sizes 陣列裡對應的索引重新排序就好。
function estInitMonthSelect() {
  const sel = document.getElementById('est-month-select')
  if (!sel || !_estTrendCache) return
  const labels = _estTrendCache.labels
  const prev = sel.value
  sel.innerHTML = labels.slice().reverse().map(l => `<option value="${l}">${l}</option>`).join('')
  _estMonth = labels.includes(prev) ? prev : labels[labels.length - 1]
  sel.value = _estMonth
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', () => {
      _estMonth = sel.value
      estRenderTable(estBuildRanking(_estMonth))
    })
  }
  enhanceDropdownSelect('est-month-select')
}

function estBuildRanking(label) {
  if (!_estTrendCache) return []
  const idx = _estTrendCache.labels.indexOf(label)
  if (idx === -1) return []
  return _estTrendCache.etfs
    .map(e => ({
      code: e.code, short_name: e.short_name, full_name: e.full_name,
      size_twd: e.sizes[idx],
      class_label: e.types[idx], currency: e.currencies[idx],
      market_share_pct: e.market_shares[idx],
      beneficiaries_total: e.beneficiaries[idx],
      dca_count: e.dca_counts[idx], dca_households: e.dca_households[idx],
      dca_amount_twd: e.dca_amounts[idx],
    }))
    .filter(e => e.size_twd != null)
    .sort((a, b) => b.size_twd - a.size_twd)
}

// ── 規模走勢圖（多選比較，仿 wmt_onshore_fund_detail 的市佔率走勢）─────────

function estInitRangeControls() {
  const rangeGroup = document.getElementById('est-range')
  if (rangeGroup && !rangeGroup.dataset.bound) {
    rangeGroup.dataset.bound = '1'
    rangeGroup.querySelectorAll('.est-chip-sm').forEach(btn => {
      if (parseInt(btn.dataset.m, 10) === _estRangeM) btn.classList.add('active')
    })
    rangeGroup.addEventListener('click', e => {
      const b = e.target.closest('.est-chip-sm'); if (!b) return
      _estRangeM = parseInt(b.dataset.m, 10)
      rangeGroup.querySelectorAll('.est-chip-sm').forEach(x => x.classList.toggle('active', x === b))
      estLoadChart()
    })
  }
}

// 沒選 ETF 時卡片照樣留著（「新增」在卡片裡），只把圖換成提示
async function estLoadChart() {
  const empty = !_estSelected.length
  document.querySelector('#panel-etf_size_trend .ts-cmp-body').style.display = empty ? 'none' : ''
  document.getElementById('est-chart-empty').style.display = empty ? 'flex' : 'none'
  if (empty) { estRenderChips(); return }
  // 不另外打 API：estLoadTrend 已經拿了全部月份（_estTrendCache），區間只是取最後 N 個月。
  // 跟後端 months=N 的結果一樣（後端也是 labels[-N:]、各檔 sizes 對齊同一組 labels）
  const d = _estTrendCache
  if (!d) return
  const n = _estRangeM
  estRenderChart(d.labels.slice(-n), d.etfs.map(e => ({ code: e.code, sizes: e.sizes.slice(-n) })))
}

function estRenderChart(labels, etfs) {
  // 圖上方的 ETF 標籤就是圖例，不另外畫；最新值在圖右側的清單（只有大版，寫簡稱）。規模原始單位元，換成億
  const byCode = new Map(etfs.map(e => [e.code, e]))
  const sizes = new Map(_estSelected.map(sel => {
    const e = byCode.get(sel.code)
    return [sel.code, e ? e.sizes.map(v => v == null ? null : v / 1e8) : []]
  }))
  _estChart = tsDrawChart(_estChart, {
    canvas: document.getElementById('est-chart'),
    labels,
    series: _estSelected.map(sel => ({
      key: sel.code, label: sel.label, short: sel.name, color: tsCompareColor(sel.slot), data: sizes.get(sel.code),
    })),
    unit: '億', fmtTip: v => estFmtTWDBillionFloor(v == null ? null : Math.round(v * 1e8)),   // 跟排行表同一種捨去
    compare: { legend: document.getElementById('est-legend'), side: document.getElementById('est-side') },
  })
  estRenderChips()
}

function estAddEtf(code, reload = true) {
  if (_estSelected.find(s => s.code === code)) return
  if (_estSelected.length >= TS_COMPARE_MAX) { showToast(`最多同時比較 ${TS_COMPARE_MAX} 檔 ETF`); return }
  const e = _estAll.find(x => x.code === code)
  if (!e) return
  _estSelected.push({ code, name: estDisplayName(e), label: `${code} ${estDisplayName(e)}`, slot: tsCompareFreeSlot(_estSelected.map(s => s.slot)) })
  estRenderChips()
  if (reload) estLoadChart()
}

function estRemoveEtf(code) {
  _estSelected = _estSelected.filter(s => s.code !== code)   // 其他檔的色號不動
  estRenderChips()
  estLoadChart()
}

// 圖上方的 ETF 標籤＋「新增」（共用的 tsComparePicker）
let _estPicker = null
function estRenderChips() {
  if (!_estPicker) {
    _estPicker = tsComparePicker(document.getElementById('est-legend'), {
      noun: ' ETF ',
      selected: () => _estSelected.map(s => ({ key: s.code, name: s.label, slot: s.slot })),
      options: () => _estAll.map(e => ({ key: e.code, name: estDisplayName(e), code: e.code })),
      onAdd: code => estAddEtf(code),
      onRemove: code => estRemoveEtf(code),
    })
  }
  _estPicker.render()
}

// ── 排行表 ────────────────────────────────────────────────────────────────

function estRenderTable(etfs) {
  const tbody = document.getElementById('est-tbody')
  if (tbody) {
    tbody.innerHTML = etfs.map((e, i) => `
      <tr>
        <td class="td-l"><span class="est-rank-num">${i + 1}</span></td>
        <td class="td-l">${e.code}</td>
        <td class="td-l"><span class="td-name-val" title="${e.full_name}">${estDisplayName(e)}</span></td>
        <td class="td-l"><span class="est-dist-val">${estDistribution(e.class_label)}</span></td>
        <td class="td-l"><span class="est-ccy-val">${e.currency || '-'}</span></td>
        <td class="dt-share">${estFmtPct(e.market_share_pct)}</td>
        <td>${estFmtInt(e.beneficiaries_total)}</td>
        <td>${estFmtInt(e.dca_count)}</td>
        <td>${estFmtInt(e.dca_households)}</td>
        <td>${estFmtTWDBillionFloor(e.dca_amount_twd)}</td>
        <td>${estFmtTWDBillionFloor(e.size_twd)}</td>
      </tr>`).join('')
  }
  estRenderMobileTable(etfs)

  downloadMenu('est-export-btn', {
    unit: '個月', labels: () => _estTrendCache?.labels,
    shown: () => { const i = _estTrendCache.labels.indexOf(_estMonth); return [i, i] },
    save: (i0, i1) => downloadMonths({
      name: ['ETF 規模走勢'], sheet: 'ETF規模排行', months: _estTrendCache.labels.slice(i0, i1 + 1),
      headers: ['排名', '代號', '簡稱', '基金全名', '配息頻率', '幣別', '規模占有率(%)', '總受益人數',
       '定期定額扣款筆數', '定期定額扣款戶', '定期定額扣款金額（台幣）', '規模（台幣）'],
      rowsOf: m => estBuildRanking(m).map((e, i) => [
        i + 1, e.code, e.short_name, e.full_name, estDistribution(e.class_label), e.currency,
        e.market_share_pct == null ? null : e.market_share_pct * 100,
        e.beneficiaries_total, e.dca_count, e.dca_households, e.dca_amount_twd, e.size_twd,
      ]),
    }),
  })
}

// 手機版（mobile-table.js）：排名＋名稱＋「代號・配息頻率・幣別」收成兩行名稱欄，
// 「顯示」切規模／受益人／定期定額；金額四捨五入到整數億（使用者 2026-12-18 定案）。
// 300 多列，mtRender 一次組字串，切換時整張重畫就好。
let _estMSlice = 'size'
let _estLastRanking = []
const _EST_M_SLICES = {
  size: { head: ['規模', '占有率'], row: e => [mtYi(e.size_twd == null ? null : e.size_twd / 1e8), { v: estFmtPct(e.market_share_pct), cls: 'dt-share' }] },
  ben:  { head: ['受益人數'], row: e => [estFmtInt(e.beneficiaries_total)] },
  dca:  { head: ['扣款筆數', '扣款戶數', '扣款金額'],
          row: e => [estFmtInt(e.dca_count), estFmtInt(e.dca_households), mtYi(e.dca_amount_twd == null ? null : e.dca_amount_twd / 1e8)] },
}
function estRenderMobileTable(etfs) {
  if (etfs) _estLastRanking = etfs
  const sl = _EST_M_SLICES[_estMSlice] || _EST_M_SLICES.size
  mtRender('est-mtable', ['名稱', ...sl.head], _estLastRanking.map((e, i) => [
    { rank: i + 1, name: estDisplayName(e),
      sub: [e.code, estDistribution(e.class_label), e.currency].filter(x => x && x !== '-').join('・') },
    ...sl.row(e),
  ]), { rank: true })
}

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _estPreloading = null
function estPreload() {
  if (!_estPreloading) {
    _estPreloading = estLoadTrend()
  }
  return _estPreloading
}

const _estOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _estOrigSelect(id)
  if (id !== 'etf_size_trend') return
  estPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('etf_size_trend', estCheckUpdate)
  else estCheckUpdate()
}

window.Boot?.register('etf_size_trend', {
  badge: 'est-update-status',
  preload: estPreload,
  check: estCheckUpdate,
  fetch: estStartFetch,
})

// 切換深淺主題時重畫（顏色、格線都跟主題走）——原本漏了，圖會停在舊主題的顏色
document.addEventListener('themechange', () => { if (_estChart) estLoadChart() })

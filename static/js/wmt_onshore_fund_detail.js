// ══════════════════════════════════════════════════════════════════════════════
// 境內基金資料彙總表－明細（月） (wmt_onshore_fund_detail)
//
// 兩個視圖（投信排行／逐檔明細）用分頁切換，沒有「管理」分頁，
// 抓資料走右上角狀態標籤。投信排行／逐檔明細各自有自己的月份下拉選單。
// ══════════════════════════════════════════════════════════════════════════════

// 圖表字型跟其他模組一致；不指定的話 Chart.js 會用預設的 Helvetica／Arial
const _WOFD_FF = "-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft JhengHei',sans-serif"

function _wofdVar(name) {
  const el = document.getElementById('panel-wmt_onshore_fund_detail')
  return getComputedStyle(el).getPropertyValue(name).trim()
}

let _wofdMissing  = []
let _wofdFetching = false
let _wofdPeriods  = []
let _wofdView     = 'ranking'   // 'ranking' | 'detail'
let _wofdInited   = false

let _wofdShareChart   = null

let _wofdDetailFunds  = []     // 目前選中月份、未篩選的全部逐檔資料
let _wofdDetailShown  = []     // 目前表格實際渲染出來的那批（篩選＋前 N 筆），基金明細卡片從這裡查資料

// 市佔率走勢（左圖）狀態——結構跟 broker_trading 的「券商走勢」一致：選定
// 清單＋顏色、可選投信全清單（依最新一期規模排序，新增下拉選單跟預設
// Top5 都沿用這個順序）、目前的顯示區間（月數，0＝全部）。
let _wofdShareSelected = []    // [{name, color}]
let _wofdShareAll       = []   // [{name}]，依最新一期規模排序
let _wofdShareRangeM    = 12
let _wofdShareInited    = false


// 基金類型代號前兩碼 → 分類名稱（跟 AH／AL 是不是 ETF 的判斷同一套依據）
const _WOFD_CATEGORY_MAP = {
  AA: '股票型', AB: '平衡型', AC: '債券型', AD: '貨幣市場型', AE: '組合型',
  AF: '保本型', AG: '不動產證券化型', AH: 'ETF（指數股票型）', AI: '指數型',
  AJ: '多重資產型', AK: 'ETF 連結基金', AL: '主動式 ETF',
}
function wofdCategoryOf(code) {
  if (!code) return '其他'
  return _WOFD_CATEGORY_MAP[code.slice(0, 2)] || code
}

// ── Formatters ──────────────────────────────────────────────────────────────

function wofdFmtPeriod(p) { return p.slice(0, 4) + '/' + p.slice(4) }

function wofdFmtInt(v) { return (v ?? 0).toLocaleString('zh-Hant') }
function wofdFmtNav(v) { return (v == null || v === 0) ? '-' : v.toFixed(4) }
function wofdFmtPct(v) { return v == null ? '-' : v.toFixed(2) + '%' }

// 全模組金額共用一種格式：固定用億為單位、無條件捨去到小數點後兩位（不是
// 四捨五入），不切換成「兆」——排行表、基金明細的規模／申購／買回／定時定額
// 都用這支，數字才能一眼比大小。
function wofdFmtTWDBillionFloor(v) {
  if (v == null) return '-'
  const yi = Math.floor(v / 1e6) / 100   // 先取到萬分位再除 100，避免浮點誤差
  return yi.toLocaleString('zh-Hant', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 億'
}

// ── State banners ────────────────────────────────────────────────────────────

function wofdShowState(which) {
  const map = {
    'wofd-state-loading': 'flex', 'wofd-state-empty': 'flex',
    'wofd-state-error': 'flex', 'wofd-content': 'block',
  }
  Object.entries(map).forEach(([id, disp]) => {
    const el = document.getElementById(id)
    if (el) el.style.display = id === which ? disp : 'none'
  })
}

// 切換月份重新整理表格時，wofdShowState('wofd-state-loading') 會把
// #wofd-content 收起來（display:none），.main-area 的可捲動高度瞬間
// 坍塌成 0，捲動位置被瀏覽器歸零；內容重新顯示後瀏覽器不會自己還原，
// 使用者只是切個月份卻被彈回最頂端。存好切換前的位置，等內容顯示、
// layout 跑完（下一個 frame）再擺回去。
function wofdSaveScroll() {
  const el = document.querySelector('.main-area')
  return el ? el.scrollTop : 0
}
function wofdRestoreScroll(saved) {
  const el = document.querySelector('.main-area')
  if (el) requestAnimationFrame(() => { el.scrollTop = saved })
}

// ── Update status badge ──────────────────────────────────────────────────────

async function wofdCheckUpdate() {
  const d = await checkUpdateStatus('wofd-update-status', '/api/wmt-onshore-fund-detail/check-update', wofdStartFetch)
  if (!d) return
  _wofdMissing = d.missing || []
}

async function wofdStartFetch() {
  if (_wofdFetching || _wofdMissing.length === 0) return
  _wofdFetching = true
  renderStatusBadge('wofd-update-status', 'fetching', { total: _wofdMissing.length })
  try {
    const d = await fetch('/api/fetch-batch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scraper_id: 'wmt_onshore_fund_detail' }),
    }).then(r => r.json())
    _wofdFetching = false
    if (d.ok) {
      _wofdShareInited = false
      await wofdCheckUpdate()
      await wofdLoadPeriods()
      if (_wofdView === 'ranking') {
        const sel = document.getElementById('wofd-ranking-month-select')
        if (sel && sel.value) wofdLoadRanking(sel.value)
        wofdShareInit()
      } else if (_wofdView === 'detail') {
        const sel = document.getElementById('wofd-detail-month-select')
        if (sel && sel.value) wofdLoadDetail(sel.value)
      }
      wofdShowState('wofd-content')
    } else {
      renderStatusBadge('wofd-update-status', 'error', { onRetry: wofdStartFetch })
    }
  } catch {
    _wofdFetching = false
    renderStatusBadge('wofd-update-status', 'error', { onRetry: wofdStartFetch })
  }
}

// ── Month select（投信排行／逐檔明細各自一份，不共用同一個 <select>，
//    因為兩個視圖現在是各自獨立的月份選擇，不強制綁在一起）───────────────

async function wofdLoadPeriods() {
  try {
    const list = await fetch('/api/available-data?scraper=wmt_onshore_fund_detail').then(r => r.json())
    _wofdPeriods = (list || []).map(it => it.period).filter(Boolean).sort().reverse()
  } catch { _wofdPeriods = [] }
  if (!_wofdPeriods.length) { wofdShowState('wofd-state-empty'); return }

  wofdBindMonthSelect('wofd-ranking-month-select', wofdLoadRanking)
  wofdBindMonthSelect('wofd-detail-month-select', wofdLoadDetail)
}

function wofdBindMonthSelect(id, onChange) {
  const sel = document.getElementById(id)
  if (!sel) return
  const prev = sel.value
  sel.innerHTML = _wofdPeriods.map(p => `<option value="${p}">${wofdFmtPeriod(p)}</option>`).join('')
  if (_wofdPeriods.includes(prev)) sel.value = prev
  if (!sel.dataset.bound) {
    sel.dataset.bound = '1'
    sel.addEventListener('change', () => onChange(sel.value))
  }
  enhanceDropdownSelect(id)
}

// ── View toggle ──────────────────────────────────────────────────────────────

function wofdInitViewToggle() {
  const vt = document.getElementById('wofd-view-toggle')
  if (vt && !vt.dataset.bound) {
    vt.dataset.bound = '1'
    vt.addEventListener('click', e => {
      const b = e.target.closest('.view-tab'); if (!b) return
      _wofdView = b.dataset.v
      vt.querySelectorAll('.view-tab').forEach(x => {
        x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b)
      })
      document.getElementById('wofd-view-ranking').classList.toggle('active', _wofdView === 'ranking')
      document.getElementById('wofd-view-detail').classList.toggle('active', _wofdView === 'detail')

      if (_wofdView === 'ranking') {
        const sel = document.getElementById('wofd-ranking-month-select')
        if (sel && sel.value) wofdLoadRanking(sel.value)
        if (!_wofdShareInited) wofdShareInit()
        else requestAnimationFrame(() => { _wofdShareChart && _wofdShareChart.resize() })
      } else if (_wofdView === 'detail') {
        const sel = document.getElementById('wofd-detail-month-select')
        if (sel && sel.value) wofdLoadDetail(sel.value)
      }
    })
  }
  wofdInitShareControls()
  mtBindSlice('wofd-ranking-mslice', v => { _wofdRankMSlice = v; wofdRenderRankingMobile() })
  mtBindSlice('wofd-detail-mslice', v => { _wofdDetailMSlice = v; wofdRenderDetailMobile() })
}


// ── 投信排行 ─────────────────────────────────────────────────────────────────

async function wofdLoadRanking(period) {
  const sel = document.getElementById('wofd-ranking-month-select')
  if (sel && sel.value !== period) sel.value = period
  const savedScroll = wofdSaveScroll()
  wofdShowState('wofd-state-loading')
  try {
    const d = await fetch('/api/wmt-onshore-fund-detail/company-ranking?period=' + period).then(r => r.json())
    if (!d.ok) {
      document.getElementById('wofd-error-text').textContent = d.error || '載入失敗'
      wofdShowState('wofd-state-error')
      return
    }
    wofdRenderRankingTable(d)
    wofdShowState('wofd-content')
    wofdRestoreScroll(savedScroll)
  } catch (e) {
    document.getElementById('wofd-error-text').textContent = '載入失敗：' + e.message
    wofdShowState('wofd-state-error')
  }
}

function wofdRenderRankingTable(d) {
  const tbody = document.getElementById('wofd-ranking-tbody')
  if (!tbody) return
  tbody.innerHTML = d.companies.map(c => `
    <tr>
      <td class="td-l"><span class="wofd-rank-num">${c.rank}</span></td>
      <td class="td-l td-full"><span class="td-name-val">${c.name}</span></td>
      <td>${wofdFmtTWDBillionFloor(c.size_twd)}</td>
      <td class="dt-share">${wofdFmtPct(c.market_share)}</td>
      <td>${wofdFmtInt(c.fund_count)}</td>
      <td>${wofdFmtInt(c.series_count)}</td>
      <td>${wofdFmtInt(c.beneficiaries_individual)}</td>
      <td>${wofdFmtInt(c.beneficiaries_institutional)}</td>
      <td>${wofdFmtInt(c.beneficiaries_total)}</td>
      <td>${wofdFmtTWDBillionFloor(c.subscription_twd)}</td>
      <td>${wofdFmtTWDBillionFloor(c.redemption_twd)}</td>
      <td>${wofdFmtInt(c.dca_payers)}</td>
      <td>${wofdFmtTWDBillionFloor(c.dca_amount_twd)}</td>
    </tr>`).join('')
  wofdRenderRankingMobile(d.companies)

  wofdDownload('wofd-ranking-export-btn', 'wofd-ranking-month-select', {
    file: () => ({
      name: ['投信基金規模', '投信排行'], sheet: '投信排行',
      headers: ['排名', '投信公司', '投信規模（台幣）', '規模占有率(%)', '基金檔數', '基金級別數', '自然人受益人數', '法人受益人數', '總受益人數', '申購總金額（台幣）', '買回總金額（台幣）', '定時定額扣款人數', '定時定額扣款金額（台幣）'],
      rowsOf: async p => (await downloadFetch('/api/wmt-onshore-fund-detail/company-ranking?period=' + p))?.companies.map(c => [c.rank, c.name, c.size_twd, c.market_share, c.fund_count, c.series_count, c.beneficiaries_individual, c.beneficiaries_institutional, c.beneficiaries_total, c.subscription_twd, c.redemption_twd, c.dca_payers, c.dca_amount_twd]),
    }),
  })
}

// 投信排行、基金明細：一個月一份，選好幾個月時逐月抓（downloadMonths）
function wofdDownload(btnId, selId, { file, meta, max }) {
  downloadMenu(btnId, {
    unit: '個月', labels: () => _wofdPeriods.slice().reverse(), meta, max,
    shown: () => { const i = _wofdPeriods.length - 1 - _wofdPeriods.indexOf(document.getElementById(selId).value); return [i, i] },
    save: (i0, i1, _, progress) => downloadMonths({ ...file(), months: _wofdPeriods.slice().reverse().slice(i0, i1 + 1), progress }),
  })
}

// ── 手機版表格（mobile-table.js）─────────────────────────────────────────────
// 使用者 2026-12-18 定案：排名＋名稱收成兩行名稱欄，指標超過 4 欄才用「顯示」切換；
// 金額四捨五入到整數億（電腦版、匯出 XLSX 照舊是億兩位小數／完整數值）。
const _wofdYi = v => mtYi(v == null ? null : v / 1e8)
let _wofdRankMSlice = 'size'
let _wofdRankMRows = []
const _WOFD_RANK_M = {
  size: { head: ['規模', '占有率', '檔數', '級別數'],
          row: c => [_wofdYi(c.size_twd), { v: wofdFmtPct(c.market_share), cls: 'dt-share' }, wofdFmtInt(c.fund_count), wofdFmtInt(c.series_count)] },
  ben:  { head: ['自然人', '法人', '總計'],
          row: c => [wofdFmtInt(c.beneficiaries_individual), wofdFmtInt(c.beneficiaries_institutional), wofdFmtInt(c.beneficiaries_total)] },
  flow: { head: ['申購', '買回'], row: c => [_wofdYi(c.subscription_twd), _wofdYi(c.redemption_twd)] },
  dca:  { head: ['扣款人數', '扣款金額'], row: c => [wofdFmtInt(c.dca_payers), _wofdYi(c.dca_amount_twd)] },
}
function wofdRenderRankingMobile(companies) {
  if (companies) _wofdRankMRows = companies
  const sl = _WOFD_RANK_M[_wofdRankMSlice] || _WOFD_RANK_M.size
  mtRender('wofd-ranking-mtable', ['投信', ...sl.head],
    _wofdRankMRows.map(c => [{ rank: c.rank, name: c.name }, ...sl.row(c)]), { rank: true })
}

// 基金明細：名稱欄＝基金名稱／投信・類型・幣別；沒有排名。點一列一樣打開基金明細卡片
let _wofdDetailMSlice = 'size'
let _wofdDetailMEmpty = ''   // 手機版靜態站載入失敗時的訊息（電腦版寫在 tbody 裡）
// 淨值破萬的只有極少數，寫滿四位小數會讓整欄多寬一個字、名稱下的小字因此折行，所以小版只寫兩位
const _wofdMNav = v => v >= 10000 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }) : wofdFmtNav(v)
const _WOFD_DETAIL_M = {
  size: { head: ['規模', '淨值', '受益人數'],
          row: f => [_wofdYi(f.fund_size_twd), _wofdMNav(f.nav_twd), wofdFmtInt(f.beneficiaries_total)] },
  flow: { head: ['本月申購', '本月買回'], row: f => [_wofdYi(f.subscription_twd), _wofdYi(f.redemption_twd)] },
  dca:  { head: ['扣款人數', '扣款金額'], row: f => [wofdFmtInt(f.dca_payers), _wofdYi(f.dca_amount_twd)] },
}
// 定寬列：表尾一列看不見、高度 0 的列，放「整個月所有基金」每一欄出現過的數字寬度（數字等寬，
// 把每個數字換成 0 就只剩十幾種）。搜尋、篩選換掉畫面上的列時，欄寬才不會跟著跳
let _wofdMSize = { funds: null, html: {} }
function wofdDetailSizeRow(slice, sl) {
  if (!_wofdDetailFunds.length) return ''
  if (_wofdMSize.funds !== _wofdDetailFunds) _wofdMSize = { funds: _wofdDetailFunds, html: {} }
  if (_wofdMSize.html[slice] == null) {
    const shapes = sl.head.map(() => new Set())
    _wofdDetailFunds.forEach(f => sl.row(f).forEach((v, i) => shapes[i].add(String(v).replace(/\d/g, '0'))))
    _wofdMSize.html[slice] = '<tfoot class="wofd-msize" aria-hidden="true"><tr><td></td>'
      + shapes.map(s => `<td>${[...s].map(v => `<span>${v}</span>`).join('')}</td>`).join('') + '</tr></tfoot>'
  }
  return _wofdMSize.html[slice]
}
function wofdRenderDetailMobile(shown) {
  const rows = shown || _wofdDetailShown
  const sl = _WOFD_DETAIL_M[_wofdDetailMSlice] || _WOFD_DETAIL_M.size
  mtRender('wofd-detail-mtable', ['基金名稱', ...sl.head], rows.map(f => [
    { name: f.fund_name, sub: [f.company_name, wofdCategoryOf(f.fund_type_code), f.currency].filter(Boolean).join('・') },
    ...sl.row(f),
  ]), { empty: _wofdDetailMEmpty || '沒有符合條件的基金' })
  const wrap = document.getElementById('wofd-detail-mtable')
  if (!wrap) return
  wrap.querySelector('.mt-table').insertAdjacentHTML('beforeend', wofdDetailSizeRow(_wofdDetailMSlice, sl))
  wrap.querySelectorAll('tbody tr').forEach((tr, i) => {
    if (!rows[i]) return
    tr.dataset.fid = rows[i].fund_id
    tr.tabIndex = 0
    tr.classList.add('wofd-mrow')
  })
  if (!wrap.dataset.bound) {
    wrap.dataset.bound = '1'
    wrap.addEventListener('click', e => {
      const tr = e.target.closest('tr[data-fid]'); if (tr) wofdOpenFundModal(tr.dataset.fid)
    })
    wrap.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const tr = e.target.closest('tr[data-fid]'); if (!tr) return
      e.preventDefault(); wofdOpenFundModal(tr.dataset.fid)
    })
  }
}

// ── 市佔率走勢（左圖，仿 broker_trading 券商走勢）───────────────────────────

function wofdInitShareControls() {
  const rangeGroup = document.getElementById('wofd-share-range')
  if (rangeGroup && !rangeGroup.dataset.bound) {
    rangeGroup.dataset.bound = '1'
    rangeGroup.querySelectorAll('.wofd-chip-sm').forEach(btn => {
      if (parseInt(btn.dataset.m, 10) === _wofdShareRangeM) btn.classList.add('active')
    })
    rangeGroup.addEventListener('click', e => {
      const b = e.target.closest('.wofd-chip-sm'); if (!b) return
      _wofdShareRangeM = parseInt(b.dataset.m, 10)
      rangeGroup.querySelectorAll('.wofd-chip-sm').forEach(x => x.classList.toggle('active', x === b))
      wofdShareLoadChart()
    })
  }
}

async function wofdShareInit() {
  if (_wofdShareInited) { wofdShareLoadChart(); return }
  _wofdShareInited = true
  const d = await wofdShareFetchTrend()
  _wofdShareAll = d ? d.companies.map(c => ({ name: c.name })) : []
  // 預設 Top5——就是規模排行前 5 名，跟右邊橫條圖同一套排序依據，不是另外挑的。
  _wofdShareAll.slice(0, 5).forEach(c => wofdShareAddCompany(c.name, false))
  if (d) wofdRenderShareChart(d.labels, d.companies)
  else wofdShareLoadChart()   // 載入失敗：卡片留著，顯示提示跟「新增」
}

async function wofdShareFetchTrend() {
  try {
    const d = await fetch('/api/wmt-onshore-fund-detail/company-trend?months=' + _wofdShareRangeM).then(r => r.json())
    return d.ok ? d : null
  } catch { return null }
}

// 沒選投信時卡片照樣留著（「新增」在卡片裡），只把圖換成提示
async function wofdShareLoadChart() {
  const empty = !_wofdShareSelected.length
  document.querySelector('#wofd-view-ranking .ts-cmp-body').style.display = empty ? 'none' : ''
  document.getElementById('wofd-share-empty').style.display = empty ? 'flex' : 'none'
  if (empty) { wofdShareRenderChips(); return }
  const d = await wofdShareFetchTrend()
  if (d) wofdRenderShareChart(d.labels, d.companies)
}

function wofdRenderShareChart(labels, companies) {
  // 圖上方的投信標籤就是圖例，不另外畫；最新值在圖右側的清單（只有大版）
  const byName = new Map(companies.map(c => [c.name, c]))
  _wofdShareChart = tsDrawChart(_wofdShareChart, {
    canvas: document.getElementById('wofd-share-chart'),
    labels,
    series: _wofdShareSelected.map(sel => ({ key: sel.name, label: sel.name, color: tsCompareColor(sel.slot), data: byName.get(sel.name)?.share || [] })),
    unit: '%',
    compare: { legend: document.getElementById('wofd-share-legend'), side: document.getElementById('wofd-share-side') },
  })
  wofdShareRenderChips()
}

function wofdShareAddCompany(name, reload = true) {
  if (_wofdShareSelected.find(s => s.name === name)) return
  if (_wofdShareSelected.length >= TS_COMPARE_MAX) { showToast(`最多同時比較 ${TS_COMPARE_MAX} 家投信`); return }
  _wofdShareSelected.push({ name, slot: tsCompareFreeSlot(_wofdShareSelected.map(s => s.slot)) })
  wofdShareRenderChips()
  if (reload) wofdShareLoadChart()
}

function wofdShareRemoveCompany(name) {
  _wofdShareSelected = _wofdShareSelected.filter(s => s.name !== name)   // 其他家的色號不動
  wofdShareRenderChips()
  wofdShareLoadChart()
}

// 圖上方的投信標籤＋「新增」（共用的 tsComparePicker）
let _wofdSharePicker = null
function wofdShareRenderChips() {
  if (!_wofdSharePicker) {
    _wofdSharePicker = tsComparePicker(document.getElementById('wofd-share-legend'), {
      noun: '投信', placeholder: '搜尋投信名稱',
      selected: () => _wofdShareSelected.map(s => ({ key: s.name, name: s.name, slot: s.slot })),
      options: () => _wofdShareAll.map(c => ({ key: c.name, name: c.name })),
      onAdd: name => wofdShareAddCompany(name),
      onRemove: name => wofdShareRemoveCompany(name),
    })
  }
  _wofdSharePicker.render()
}

// ── 逐檔明細 ─────────────────────────────────────────────────────────────────

const _WOFD_DETAIL_DISPLAY_CAP = 300

async function wofdLoadDetail(period) {
  const sel = document.getElementById('wofd-detail-month-select')
  if (sel && sel.value !== period) sel.value = period
  const savedScroll = wofdSaveScroll()
  wofdShowState('wofd-state-loading')
  try {
    const d = await fetch('/api/wmt-onshore-fund-detail/funds?period=' + period).then(r => r.json())
    if (!d.ok && window.SCRAPERISM_STATIC !== true) {
      document.getElementById('wofd-error-text').textContent = d.error || '載入失敗'
      wofdShowState('wofd-state-error')
      return
    }
    if (!d.ok) {
      // 手機版靜態站：錯誤顯示在表格裡，月份選單留著才能改選別的月份（例如選到 24 個月前）
      _wofdDetailFunds = []
      _wofdDetailShown = []
      wofdShowState('wofd-content')
      const msg = document.createElement('td')
      msg.className = 'wofd-detail-msg'
      msg.colSpan = 20
      msg.textContent = d.error || '載入失敗'
      const tbody = document.getElementById('wofd-detail-tbody')
      tbody.replaceChildren(document.createElement('tr'))
      tbody.firstChild.appendChild(msg)
      _wofdDetailMEmpty = d.error || '載入失敗'
      wofdRenderDetailMobile([])
      document.getElementById('wofd-detail-count-label').textContent = ''
      document.getElementById('wofd-detail-footnote').textContent = ''
      return
    }
    _wofdDetailFunds = d.funds
    wofdPopulateDetailFilters()
    wofdApplyDetailFilters()
    wofdShowState('wofd-content')
    wofdRestoreScroll(savedScroll)
  } catch (e) {
    document.getElementById('wofd-error-text').textContent = '載入失敗：' + e.message
    wofdShowState('wofd-state-error')
  }
}

function wofdPopulateDetailFilters() {
  const companySel = document.getElementById('wofd-detail-company-filter')
  const typeSel = document.getElementById('wofd-detail-type-filter')
  if (!companySel || !typeSel) return

  const companies = [...new Set(_wofdDetailFunds.map(f => f.company_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hant'))
  const prevCompany = companySel.value
  companySel.innerHTML = '<option value="">全部</option>' + companies.map(c => `<option value="${c}">${c}</option>`).join('')
  if (companies.includes(prevCompany)) companySel.value = prevCompany

  const categories = [...new Set(_wofdDetailFunds.map(f => wofdCategoryOf(f.fund_type_code)))].sort()
  const prevType = typeSel.value
  typeSel.innerHTML = '<option value="">全部類型</option>' + categories.map(c => `<option value="${c}">${c}</option>`).join('')
  if (categories.includes(prevType)) typeSel.value = prevType

  if (!companySel.dataset.bound) { companySel.dataset.bound = '1'; companySel.addEventListener('change', wofdApplyDetailFilters) }
  if (!typeSel.dataset.bound) { typeSel.dataset.bound = '1'; typeSel.addEventListener('change', wofdApplyDetailFilters) }

  const kw = document.getElementById('wofd-detail-keyword')
  if (kw && !kw.dataset.bound) { kw.dataset.bound = '1'; kw.addEventListener('input', wofdApplyDetailFilters) }
}

function wofdDetailFilter() {
  return {
    company: document.getElementById('wofd-detail-company-filter')?.value || '',
    category: document.getElementById('wofd-detail-type-filter')?.value || '',
    keyword: (document.getElementById('wofd-detail-keyword')?.value || '').trim().toLowerCase(),
  }
}
function wofdFilterFunds(funds, { company, category, keyword }) {
  let filtered = funds
  if (company) filtered = filtered.filter(f => f.company_name === company)
  if (category) filtered = filtered.filter(f => wofdCategoryOf(f.fund_type_code) === category)
  if (keyword) filtered = filtered.filter(f => f.fund_name.toLowerCase().includes(keyword))

  return filtered.slice().sort((a, b) => b.fund_size_twd - a.fund_size_twd)
}

function wofdApplyDetailFilters() {
  const filtered = wofdFilterFunds(_wofdDetailFunds, wofdDetailFilter())

  const countLabel = document.getElementById('wofd-detail-count-label')
  const footnote = document.getElementById('wofd-detail-footnote')
  const shown = filtered.slice(0, _WOFD_DETAIL_DISPLAY_CAP)
  // 「檔」數的是去掉 fund_id 結尾級別英文字母後的去重母基金數，跟排行
  // 視圖「基金數量」同一套口徑（見 exporter.compute_company_trend）；
  // 「級別」數的才是 filtered 本身的列數（每個級別各一列）。兩個數字
  // 不一樣是預期行為，不是其中一個算錯。
  const baseFundCount = new Set(filtered.map(f => f.fund_id.replace(/[A-Z]+$/, ''))).size
  if (countLabel) countLabel.textContent = `符合條件 ${baseFundCount.toLocaleString('zh-Hant')} 檔（${filtered.length.toLocaleString('zh-Hant')} 個級別數）`
  if (footnote) {
    footnote.textContent = filtered.length > _WOFD_DETAIL_DISPLAY_CAP
      ? `表格僅顯示規模前 ${_WOFD_DETAIL_DISPLAY_CAP} 檔，匯出 XLSX 會包含全部 ${filtered.length.toLocaleString('zh-Hant')} 檔符合條件的資料`
      : ''
  }

  _wofdDetailShown = shown
  const tbody = document.getElementById('wofd-detail-tbody')
  if (tbody) {
    tbody.innerHTML = shown.map(f => `
      <tr data-fid="${f.fund_id}" tabindex="0">
        <td class="td-l"><button class="wofd-fund-name-btn"><span title="${f.fund_name}">${f.fund_name}</span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></button></td>
        <td class="td-l td-full">${f.company_name || '-'}</td>
        <td class="td-l">${wofdCategoryOf(f.fund_type_code)}</td>
        <td>${f.currency}</td>
        <td>${wofdFmtTWDBillionFloor(f.fund_size_twd)}</td>
        <td>${wofdFmtNav(f.nav_twd)}</td>
        <td>${wofdFmtInt(f.beneficiaries_total)}</td>
        <td>${wofdFmtTWDBillionFloor(f.subscription_twd)}</td>
        <td>${wofdFmtTWDBillionFloor(f.redemption_twd)}</td>
        <td>${wofdFmtInt(f.dca_payers)}</td>
        <td>${wofdFmtTWDBillionFloor(f.dca_amount_twd)}</td>
      </tr>`).join('')
    _wofdDetailMEmpty = ''
    wofdRenderDetailMobile(shown)
    if (!tbody.dataset.bound) {
      tbody.dataset.bound = '1'
      tbody.addEventListener('click', e => {
        const tr = e.target.closest('tr[data-fid]'); if (!tr) return
        wofdOpenFundModal(tr.dataset.fid)
      })
      tbody.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        const tr = e.target.closest('tr[data-fid]'); if (!tr) return
        e.preventDefault(); wofdOpenFundModal(tr.dataset.fid)
      })
    }
  }

  wofdDownload('wofd-detail-export-btn', 'wofd-detail-month-select', {
    max: 12,   // 一個月就有四千多列、近 4 MB，再多瀏覽器會卡住
    meta: () => { const f = wofdDetailFilter(); return [f.company, f.category, f.keyword && `「${f.keyword}」`].filter(Boolean).join(' · ') },
    file: () => {
      const f = wofdDetailFilter()
      return {
        name: ['投信基金規模', '基金明細', f.company, f.category], sheet: '逐檔明細',   // 搜尋關鍵字是自由輸入，不放進檔名
        headers: ['基金名稱', '投信公司', '類型', '基金統編', '幣別', '規模（台幣）', '淨值（台幣）', '受益人數', '本月申購（台幣）', '本月買回（台幣）', '定時定額扣款人數', '定時定額扣款金額（台幣）'],
        rowsOf: async p => {
          const d = await downloadFetch('/api/wmt-onshore-fund-detail/funds?period=' + p)
          return d && wofdFilterFunds(d.funds, f).map(x => [x.fund_name, x.company_name || '', wofdCategoryOf(x.fund_type_code), x.fund_id, x.currency, x.fund_size_twd, x.nav_twd, x.beneficiaries_total, x.subscription_twd, x.redemption_twd, x.dca_payers, x.dca_amount_twd])
        },
      }
    },
  })
}

// ── 基金明細卡片（點逐檔明細表的基金名稱彈出）───────────────────────────────

function wofdInitFundModal() {
  const overlay = document.getElementById('wofd-fund-modal-overlay')
  if (!overlay || overlay.dataset.bound) return
  overlay.dataset.bound = '1'
  document.getElementById('wofd-fund-modal-close').addEventListener('click', wofdCloseFundModal)
  overlay.addEventListener('click', e => { if (e.target === overlay) wofdCloseFundModal() })
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && overlay.classList.contains('open')) wofdCloseFundModal()
  })
}

function wofdField(label, value, opts) {
  opts = opts || {}
  const cls = 'wofd-field' + (opts.span2 ? ' span2' : '')
  const valCls = 'val' + (opts.muted ? ' muted' : '')
  return `<div class="${cls}"><div class="lbl">${wofdEsc(label)}</div><div class="${valCls}">${wofdEsc(value)}</div></div>`
}

function wofdEsc(s) {
  const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML
}

// note 欄原始資料是用括號包住的警語（例如「(本基金之配息來源可能為收益平準金)」），
// 卡片裡已經用醒目的警示樣式呈現了，括號是多餘的視覺雜訊，顯示前去掉。
function wofdStripParens(s) {
  if (!s) return s
  const t = s.trim()
  const first = t.charAt(0), last = t.charAt(t.length - 1)
  if ((first === '(' || first === '（') && (last === ')' || last === '）')) return t.slice(1, -1)
  return t
}

// 原始格式是「級別/配息狀態」，配息狀態這段來源網站當期沒填時就是空字串，
// 顯示出來會變成尾巴多一條沒意義的斜線（例如「不分級別/」），這裡只去掉
// 顯示用的斜線，不動 class_label 本身存的原始值。
function wofdFmtClassLabel(s) {
  if (!s) return s
  return s.endsWith('/') ? s.slice(0, -1) : s
}

function wofdOpenFundModal(fundId) {
  const f = _wofdDetailShown.find(x => x.fund_id === fundId)
  if (!f) return

  document.getElementById('wofd-fund-modal-title').textContent = f.fund_name

  let html = ''
  if (f.note) {
    html += `<div class="wofd-modal-warn">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/></svg>
      <span>${wofdEsc(wofdStripParens(f.note))}</span></div>`
  }

  html += `<div class="wofd-section"><div class="wofd-section-title">基本資訊</div><div class="wofd-field-grid">` +
    wofdField('投信公司', f.company_name || '-') +
    wofdField('公司代碼', f.company_code || '-', { muted: !f.company_code }) +
    wofdField('計價幣別', f.currency) +
    wofdField('級別', wofdFmtClassLabel(f.class_label) || '（此期無此欄）', { muted: !f.class_label }) +
    wofdField('分類', wofdCategoryOf(f.fund_type_code)) +
    wofdField('統編', f.fund_id) +
    `</div></div>`

  document.getElementById('wofd-fund-modal-body').innerHTML = html

  const overlay = document.getElementById('wofd-fund-modal-overlay')
  overlay.classList.add('open')
  document.getElementById('wofd-fund-modal-close').focus()
}

function wofdCloseFundModal() {
  document.getElementById('wofd-fund-modal-overlay')?.classList.remove('open')
}

document.addEventListener('themechange', () => {
  if (_wofdView === 'ranking' && _wofdShareChart) wofdShareLoadChart()
})

// ── selectScraper hook ───────────────────────────────────────────────────────

// 第一個畫面：讀本機資料並渲染。開場預載（boot.js）跟第一次切到這個面板共用
// 同一個 Promise，只會跑一次；Promise 在畫面渲染完才 resolve。
let _wofdPreloading = null
function wofdPreload() {
  wofdInitViewToggle()
  wofdInitFundModal()
  if (!_wofdPreloading) {
    _wofdInited = true
    _wofdPreloading = (() => {
      wofdShowState('wofd-state-loading')
      return wofdLoadPeriods()
        .then(() => Promise.all([
          _wofdPeriods.length ? wofdLoadRanking(_wofdPeriods[0]) : null,
          wofdShareInit(),
        ]))
        .catch(() => wofdShowState('wofd-state-empty'))
    })()
  }
  return _wofdPreloading
}

const _wofdOrigSelect = window.selectScraper
window.selectScraper = function (id) {
  _wofdOrigSelect(id)
  if (id !== 'wmt_onshore_fund_detail') return
  wofdPreload()
  // 要不要重新檢查更新由 boot.js 決定（開場剛檢查過就不重查）
  if (window.Boot) Boot.panelShown('wmt_onshore_fund_detail', wofdCheckUpdate)
  else wofdCheckUpdate()
}

window.Boot?.register('wmt_onshore_fund_detail', {
  badge: 'wofd-update-status',
  preload: wofdPreload,
  check: wofdCheckUpdate,
  fetch: wofdStartFetch,
})

// 全站共用的「更新狀態 badge」渲染邏輯，取代原本 9 個模組各自複製一份、逐字元
// 相同的 <prefix>RenderStatus()。樣式定義見 components.css 的 .status-badge 系列。
//
// 每個模組自己的 <prefix>CheckUpdate() 應改成薄封裝：呼叫 checkUpdateStatus()
// 取得 API 回傳資料、更新自己的模組層級變數（maxPeriod/missingList 等），渲染
// 邏輯本身不再各自維護。<prefix>StartFetch() 裡呼叫 renderStatusBadge() 的地方
// 保留在各模組自己的檔案裡（抓取流程本身不同模組不一樣，不适合共用）。

function _statusFmtPeriod(p) {
  if (!p) return ''
  return p.length === 6 ? p.slice(0, 4) + '/' + p.slice(4) : p
}

// 手機版網站（static-mode.js）的文字：沒有伺服器可以抓，缺資料或檢查失敗都由下一次排程
// （每 2 小時）處理。點標籤＝重新整理頁面，拿到排程最近一次發布的資料（頁面開很久沒關時有用）
const STATIC_TEXT = {
  'missing': '來源有新資料，稍後自動更新',
  'no-data': '尚無資料，稍後自動更新',
  'error'  : '暫時無法更新，稍後自動重試',
}

const _STATUS_REFRESH = '<svg class="status-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4M4 13a8.1 8.1 0 0 0 15.5 2M20 19v-4h-4"/></svg>'

function _statusEsc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

// 標籤有兩種寫法，一次都畫出來、用 CSS 切換（components.css「狀態標籤同列」）：
//   .status-full   視窗 ≥600px：整句（「已最新 · 2026/12/18」）
//   .status-short  視窗 <600px：只放日期或一個動作，跟模組名稱同一列
// 短字說不清楚的原因寫在標題下面一行（.status-note，也只在 <600px 出現）。
// 規格見 panel-ui-system「小版的狀態標籤」。
function renderStatusBadge(elId, state, data = {}) {
  const el = document.getElementById(elId)
  if (!el) return
  const period = _statusFmtPeriod(data.period)
  const isStatic = window.SCRAPERISM_STATIC === true && !!STATIC_TEXT[state]
  let cls = '', onclick = null, mark = '<span class="status-dot"></span>', full = '', short = '', note = ''

  if (isStatic) {
    cls = 'clickable'
    onclick = () => location.reload()
    mark = _STATUS_REFRESH
    note = STATIC_TEXT[state]
    full = `${note} · 重新整理`
    short = '重新整理'
  } else switch (state) {
    case 'checking':
      cls = 'muted'
      full = data.text || '檢查中'
      short = '檢查中'
      break
    case 'latest':
      full = data.text || `已最新 · ${period}`
      short = period || data.text || '已最新'
      break
    case 'missing':
      cls = 'clickable'
      onclick = data.onRetry || null
      full = data.text || (data.count > 1
        ? `有新資料（缺 ${data.count} 個月）· 點擊更新`
        : `有新資料（${period}）· 點擊更新`)
      short = '更新'
      break
    case 'no-data':
      cls = 'clickable'
      onclick = data.onRetry || null
      full = data.text || '尚無資料，點擊抓取'
      short = '抓取'
      note = data.text || ''
      break
    case 'fetching':
      mark = '<span class="status-spin"></span>'
      full = data.text || (data.total ? `補抓中 ${data.total} 個月，請稍候` : '抓取中')
      short = '更新中'
      break
    case 'error':
      cls = 'clickable error'
      onclick = data.onRetry || null
      full = data.text || '更新失敗 · 點擊重試'
      short = '重試'
      note = full.replace(/\s*·\s*點擊重試$/, '')
      break
    case 'partial':
      cls = 'partial'
      full = data.text || ''
      short = data.short || full
      note = data.note || ''
      break
  }

  el.className = `status-badge ${cls}`.trim()
  el.onclick = onclick
  if (full) el.setAttribute('aria-label', full)
  else el.removeAttribute('aria-label')
  // .status-drop＝小版放不下時可以省略的部分：完整日期的「2026/」、重新整理的字（留圖示）
  const day = short.match(/^(\d{4}\/)(\d{2}\/\d{2})$/)
  const shortHtml = day ? `<span class="status-drop">${day[1]}</span>${day[2]}`
    : isStatic ? `<span class="status-drop">${short}</span>` : _statusEsc(short)
  el.innerHTML = full
    ? `${mark}<span class="status-full">${_statusEsc(full)}</span><span class="status-short">${shortHtml}</span>` : ''
  _statusNote(el, note, cls)
  _statusWatch(el)
  // 開場畫面／背景更新（boot.js）跟著標籤更新側欄狀態點，見 boot.js 開頭說明
  if (window.Boot) window.Boot.onBadge(elId, state, data)
}

// 標題下面那一行原因：放在頁首（標題＋標籤那一列）裡，是它的最後一個子元素
function _statusNote(el, text, cls) {
  const head = el.parentElement && el.parentElement.parentElement
  if (!head) return
  let n = head.querySelector(':scope > .status-note')
  if (!text) { if (n) n.remove(); return }
  if (!n) { n = document.createElement('p'); head.appendChild(n) }
  n.className = `status-note ${cls.replace('clickable', '').trim()}`.trim()
  n.textContent = text
}

// 標題因為標籤太寬而折行時，省略 .status-drop（加 .status-tight）。面板藏著時量不到寬度，
// 所以用 ResizeObserver：面板顯示、視窗變寬變窄都會重量一次
function _statusFit(el) {
  const head = el.parentElement.parentElement, h1 = head.querySelector('h1')
  el.classList.remove('status-tight')
  if (!h1 || !h1.offsetWidth || !el.querySelector('.status-short .status-drop')) return
  const range = document.createRange()
  range.selectNodeContents(h1)
  const tops = new Set([...range.getClientRects()].map(r => Math.round(r.top)))
  if (tops.size > 1) el.classList.add('status-tight')
}
const _statusRO = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(entries => {
  for (const e of entries) {
    const w = Math.round(e.contentRect.width)
    if (e.target._statusW === w) continue   // 只看寬度：縮短標籤會改變高度，不用再量
    e.target._statusW = w
    const el = e.target.querySelector('.status-badge')
    if (w && el) _statusFit(el)
  }
})
function _statusWatch(el) {
  const head = el.parentElement && el.parentElement.parentElement
  if (!head) return
  _statusFit(el)
  if (!_statusRO) return
  // 面板藏著時量不到：重新登記觀察，顯示時一定會通知一次。只靠寬度變化的話，
  // 「重畫＋切過去」發生在同一格時寬度前後相同，不會通知
  if (!head.offsetWidth) { _statusRO.unobserve(head); head._statusW = null }
  _statusRO.observe(head)
}
// 字型載入前量的寬度不準，載好再量一次
document.fonts?.ready.then(() => document.querySelectorAll('.scraper-panel .status-badge').forEach(el => {
  if (el.offsetWidth) _statusFit(el)
}))

// 模組共用的 check-update 流程：missing_count===0 → latest；
// 完全沒有本地資料（!latest_cached）→ no-data；否則 → missing（帶缺月數）。
// 回傳 API 原始資料給呼叫端自己視需要更新模組層級變數，錯誤時回傳 null。
//
// 來源還沒公布下一期時一樣顯示「已最新 · <本機最後一期>」，不另外提示
// 「尚未公布」（使用者 2026/10 決定）。開場檢查（boot.js）會帶 fresh=1，
// 後端不用探測快取。
async function checkUpdateStatus(elId, apiUrl, onRetry) {
  // 檢查失敗時點標籤＝重新檢查一次（跟點側欄紅點一樣）。不能接 onRetry（<p>StartFetch）：
  // 沒檢查成功就沒有缺漏清單，它會直接結束，點了沒反應。
  const retry = () => { if (!(window.Boot && window.Boot.retryCheck(elId)) && onRetry) onRetry() }
  renderStatusBadge(elId, 'checking')
  let url = apiUrl
  if (window.Boot && window.Boot.consumeFresh(elId)) url += (url.includes('?') ? '&' : '?') + 'fresh=1'
  try {
    const d = await fetch(url).then(r => r.json())
    // d.error：後端問不到來源（core/update_policy.py probe_failed）。不能當成「已最新」
    if (!d.ok || d.error) {
      // error_label：後端說得出原因時直接寫出來（例如「證期局網站沒有回應」）
      renderStatusBadge(elId, 'error', { onRetry: retry, text: d.error_label ? `${d.error_label} · 點擊重試` : undefined })
      return null
    }
    const cadence = d.cadence
    if (d.missing_count === 0) {
      renderStatusBadge(elId, 'latest', { period: d.latest_cached || d.latest_available, cadence })
    } else if (d.pending && d.latest_cached && (window.SCRAPERISM_STATIC === true || window.Boot?.pendingSettled(elId))) {
      // 上市、上櫃只差一邊還沒公布，而且剛抓過、沒出錯：不是失敗，照「來源還沒公布下一期」
      // 的規則顯示已最新（core/update_policy.py waiting_market）
      renderStatusBadge(elId, 'latest', { period: d.latest_cached, cadence, pending: true })
    } else if (!d.latest_cached) {
      renderStatusBadge(elId, 'no-data', { onRetry, cadence })
    } else {
      renderStatusBadge(elId, 'missing', { period: d.latest_available, count: d.missing_count, cached: d.latest_cached, onRetry, cadence })
    }
    return d
  } catch (e) {
    renderStatusBadge(elId, 'error', { onRetry: retry })
    return null
  }
}

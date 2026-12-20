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

const STATIC_TEXT = {
  'missing': '來源有新資料 · 稍後自動更新',
  'no-data': '尚無資料 · 稍後自動更新',
  'error'  : '暫時無法更新 · 稍後自動重試',
}

function renderStatusBadge(elId, state, data = {}) {
  const el = document.getElementById(elId)
  if (!el) return
  el.className = 'status-badge'
  el.onclick = null

  const dot = '<span class="status-dot"></span>'
  // 手機版靜態站（static-mode.js）只供瀏覽：沒有「點擊更新／重試」，缺資料或檢查失敗都由
  // 下一次排程（每 2 小時）自動處理，標籤只說明狀態、不可點
  if (window.SCRAPERISM_STATIC === true && STATIC_TEXT[state]) {
    el.classList.add('muted')
    el.innerHTML = dot + STATIC_TEXT[state]
    if (window.Boot) window.Boot.onBadge(elId, state, data)
    return
  }
  switch (state) {
    case 'checking':
      el.classList.add('muted')
      el.innerHTML = dot + (data.text || '檢查中...')
      break
    case 'latest':
      el.innerHTML = dot + (data.text || `已最新 · ${_statusFmtPeriod(data.period)}`)
      break
    case 'missing':
      el.classList.add('clickable')
      el.onclick = data.onRetry || null
      el.innerHTML = dot + (data.text || (
        data.count > 1
          ? `有新資料（缺 ${data.count} 個月）· 點擊更新`
          : `有新資料（${_statusFmtPeriod(data.period)}）· 點擊更新`
      ))
      break
    case 'no-data':
      el.classList.add('clickable')
      el.onclick = data.onRetry || null
      el.innerHTML = dot + (data.text || '尚無資料，點擊抓取')
      break
    case 'fetching':
      el.innerHTML = '<span class="status-spin"></span>' + (data.text || (
        data.total ? `補抓中 ${data.total} 個月，請稍候…` : '抓取中...'
      ))
      break
    case 'error':
      el.classList.add('clickable', 'error')
      el.onclick = data.onRetry || null
      el.innerHTML = dot + (data.text || '更新失敗 · 點擊重試')
      break
    case 'partial':
      el.classList.add('partial')
      el.innerHTML = dot + (data.text || '')
      break
    case 'blank':
      el.innerHTML = ''
      break
  }
  // 開場畫面／背景更新（boot.js）跟著標籤更新側欄狀態點，見 boot.js 開頭說明
  if (window.Boot) window.Boot.onBadge(elId, state, data)
}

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
    } else if (!d.latest_cached) {
      renderStatusBadge(elId, 'no-data', { onRetry, cadence })
    } else {
      renderStatusBadge(elId, 'missing', { period: d.latest_available, count: d.missing_count, onRetry, cadence })
    }
    return d
  } catch (e) {
    renderStatusBadge(elId, 'error', { onRetry: retry })
    return null
  }
}

// ── Sidebar ───────────────────────────────────────────────────────────────────
async function loadScrapers() {
  try {
    const items = await fetch('/api/scrapers').then(r => r.json())
    const list     = document.getElementById('scraper-list')
    if (!items.length) { list.innerHTML = '<div class="si-empty">尚無模組</div>'; return }
    // 模組清單本來就照 manifest 的 order 排序過，同一組的模組 order 是連續的
    // （見各 scrapers/*/manifest.json 的 "group" 欄位），所以只要偵測
    // group 什麼時候變了就插入一次分類標籤，不用另外排序或分桶。
    let lastGroup = null
    list.innerHTML = items.map(s => {
      const groupHtml = s.group && s.group !== lastGroup
        ? `<div class="si-group-label"${lastGroup !== null ? ' style="margin-top:6px;padding-top:10px;border-top:1px solid var(--line2)"' : ''}>${s.group}</div>`
        : ''
      lastGroup = s.group || lastGroup
      return `${groupHtml}
      <div class="scraper-item" data-id="${s.id}" onclick="selectScraper('${s.id}')">
        <div class="si-name">${s.name}</div>
      </div>`
    }).join('')
    // 同一個分頁內記住停留的模組，重新整理後直接回去；用 sessionStorage
    // 所以每次啟動程式（開新分頁）都從第一個模組開始——
    // 存的 id 若已經不存在（模組被移除）就退回第一個，不能讓畫面空白。
    const saved = sessionStorage.getItem('lastScraper')
    const initialId = items.some(s => s.id === saved) ? saved : items[0].id
    selectScraper(initialId)
    _announceScrapers(items)
  } catch(e) {
    document.getElementById('scraper-list').innerHTML = '<div class="si-empty">載入失敗</div>'
    _announceScrapers(null)
  }
}

// 通知開場畫面（boot.js）模組清單好了。boot.js 比這裡晚載入，清單可能在它
// 掛上監聽之前就回來，所以同時留一份在 window 上讓它直接讀。
function _announceScrapers(items) {
  window.__scraperItems = items
  document.dispatchEvent(new CustomEvent('scrapersloaded', { detail: items }))
}

function selectScraper(id) {
  sessionStorage.setItem('lastScraper', id)
  document.querySelectorAll('.scraper-item').forEach(el => el.classList.toggle('active', el.dataset.id === id))
  document.querySelectorAll('.scraper-panel').forEach(el => { el.style.display = 'none'; el.style.minHeight = '' })
  document.getElementById('empty-state').style.display = 'none'
  const panel = document.getElementById('panel-' + id)
  if (panel) panel.style.display = 'block'
  else document.getElementById('empty-state').style.display = 'flex'
  if (isMobile() && document.documentElement.dataset.drawer === 'open') setDrawer(false)
  resizePanelCharts(id)
}

// ── 切換時畫面不動 ───────────────────────────────────────────────────────────
// 切換期間、筆數、月份後內容常常變短（每日 60 列 → 每月 12 列），或先藏起來顯示載入中。
// 頁面不夠高時瀏覽器會把捲動位置往上推，使用者就被帶離正在看的地方。所以面板裡一有點擊，
// 就先把面板撐到「至少到目前畫面底部」的高度（min-height），內容怎麼變位置都不動；
// 往上捲時跟著收回，底部多出來的空白不會留著。切換模組時由 selectScraper 清掉。
// 面板不用寫任何程式。驗收：tests/e2e_scroll.py
;(() => {
  const main = document.getElementById('main-area')
  if (!main) return
  let held = null   // 目前撐著的面板
  // 面板要多高，才剛好到目前畫面底部。從面板實際的上緣量：有的面板上緣是負邊界，用 padding
  // 推算會少幾 px，收回時就變成「縮一點→捲動→再縮一點」一路滑上去
  const heightToBottom = panel => Math.ceil(main.getBoundingClientRect().top + main.clientHeight
    - parseFloat(getComputedStyle(main).paddingBottom) - panel.getBoundingClientRect().top)
  main.addEventListener('click', e => {   // capture：要比面板自己的點擊處理早
    const panel = e.target.closest('.scraper-panel')
    if (!panel || main.scrollTop <= 0) return
    held = panel
    panel.style.minHeight = heightToBottom(panel) + 'px'
  }, true)
  const release = () => {   // 只縮不長
    if (!held) return
    if (held.style.display === 'none') { held = null; return }
    const cur = parseFloat(held.style.minHeight)
    if (!cur || main.scrollTop <= 0) { held.style.minHeight = ''; held = null; return }
    const need = heightToBottom(held)
    if (need < cur) held.style.minHeight = need + 'px'
  }
  main.addEventListener('scroll', release, { passive: true })
  window.addEventListener('resize', release)
})()

// 面板從隱藏變成顯示時，讓裡面的 Chart.js 圖表重新量一次寬度。圖表如果是在
// 面板隱藏時建立的（寬度 0），不重量會一直擠在左邊。開場預載會先把所有面板
// 排進版面再畫（boot.css 的 boot-preloading），這裡是第二道保險。
function resizePanelCharts(id) {
  const panel = document.getElementById('panel-' + id)
  if (!panel || !window.Chart) return
  requestAnimationFrame(() => panel.querySelectorAll('canvas').forEach(c => {
    const ch = Chart.getChart(c)
    if (ch && c.offsetParent !== null) ch.resize()
  }))
}

// ── Toast ─────────────────────────────────────────────────────────────────────
function showToast(msg, type = 'success') {
  const t    = document.getElementById('toast')
  const icon = document.getElementById('toast-icon')
  document.getElementById('toast-msg').textContent = msg
  icon.className = type === 'error' ? 'ti ti-circle-x' : 'ti ti-circle-check'
  t.className = 'toast ' + type
  void t.offsetHeight
  t.classList.add('show')
  clearTimeout(window._toastTimer)
  window._toastTimer = setTimeout(() => t.classList.remove('show'), 2800)
}

// ── Theme toggle ──────────────────────────────────────────────────────────────
// 預設暗色；使用者切換過就照 localStorage。<head> 裡有一段同樣邏輯的 inline
// script 先設好 data-theme，避免 main.js（在 body 最後）載入前先閃一下亮色。
function initTheme() {
  // storage 被擋（隱私模式、封鎖 cookie）時退回預設，不能讓後面的初始化跟著中斷
  let saved = 'dark'
  try { saved = localStorage.getItem('theme') || 'dark' } catch (e) { /* 用預設 */ }
  document.documentElement.setAttribute('data-theme', saved)
  updateToggleIcon(saved)
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark'
  const next    = current === 'dark' ? 'light' : 'dark'
  document.documentElement.setAttribute('data-theme', next)
  try { localStorage.setItem('theme', next) } catch (e) { /* 只是不記住 */ }
  updateToggleIcon(next)
  document.dispatchEvent(new CustomEvent('themechange', { detail: { theme: next } }))
}


function updateToggleIcon(theme) {
  const icon = document.getElementById('theme-icon')
  if (!icon) return
  icon.className = theme === 'dark' ? 'ti ti-moon' : 'ti ti-sun'
}

// ── Sidebar collapse / drawer ─────────────────────────────────────────────────
// header 的 ☰（#sidebar-toggle-btn）：電腦寬度收合／展開側欄（狀態記在
// localStorage，<head> 的 inline script 先套用避免閃動）；≤768px 時側欄是抽屜，
// ☰ 開關它。樣式在 components.css 檔尾「側欄收合／手機抽屜」。
const _mobileMQ = matchMedia('(max-width:768px)')
const isMobile = () => _mobileMQ.matches

function _sbStore(v) {
  try { localStorage.setItem('sidebarCollapsed', v ? '1' : '0') } catch (e) { /* storage 被擋：只是不記住 */ }
}

function _syncToggleBtn() {
  const btn = document.getElementById('sidebar-toggle-btn')
  if (!btn) return
  const html = document.documentElement
  const open = isMobile() ? html.dataset.drawer === 'open' : html.dataset.sidebar !== 'collapsed'
  btn.setAttribute('aria-expanded', String(open))
  const label = isMobile() ? (open ? '關閉模組選單' : '開啟模組選單')
                           : (open ? '收合側欄（Ctrl + B）' : '展開側欄（Ctrl + B）')
  btn.setAttribute('aria-label', label.replace(/（.*）/, ''))
  btn.title = label
}

// 側欄的動畫（電腦版推門、手機抽屜滑動）只在使用者開關時掛上（components.css 的 .sidebar.sb-anim），跑完拿掉
let _sbAnimTimer = 0
let _sbMainAnim = null
function _sbAnimate() {
  const sb = document.getElementById('sidebar')
  sb.classList.add('sb-anim')
  clearTimeout(_sbAnimTimer)
  _sbAnimTimer = setTimeout(() => sb.classList.remove('sb-anim'), 600)   // 保險：減少動態時不會有 transitionend
}

function setDrawer(open) {
  const html = document.documentElement
  if (isMobile() && open !== (html.dataset.drawer === 'open')) _sbAnimate()
  if (open) html.dataset.drawer = 'open'
  else delete html.dataset.drawer
  _syncToggleBtn()
  if (open) (document.querySelector('.scraper-item.active') || document.querySelector('.scraper-item'))?.focus?.()
}

function toggleSidebar() {
  const html = document.documentElement
  if (isMobile()) { setDrawer(html.dataset.drawer !== 'open'); return }
  const collapse = html.dataset.sidebar !== 'collapsed'
  const main = document.getElementById('main-area')
  const sb = document.getElementById('sidebar')
  const from = main.getBoundingClientRect().left
  _sbAnimate()
  // 時間讀側欄的 transition：系統設定減少動態時是 0，就直接切換
  const ms = parseFloat(getComputedStyle(sb).transitionDuration) * 1000
  _sbMainAnim?.cancel()
  _sbMainAnim = null
  // 內容區的寬度只變一次（只重排一次），移動用平移，跟推門同步。變寬要在移動前、縮窄要在移動後：
  // 展開時先縮窄的話，右邊會突然空出一條，看起來閃一下。所以展開是維持原寬推出去（.sb-push），推完才縮窄
  sb.classList.toggle('sb-push', !collapse && ms > 0)
  if (collapse) html.dataset.sidebar = 'collapsed'
  else delete html.dataset.sidebar
  syncChartWidths()
  const left = main.getBoundingClientRect().left
  const to = collapse ? 0 : sb.offsetWidth
  if (ms && from !== left + to) {
    const anim = _sbMainAnim = main.animate([{ transform: `translateX(${from - left}px)` }, { transform: `translateX(${to}px)` }],
      { duration: ms, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' })
    anim.onfinish = () => {   // 停在終點等到這裡，縮窄、拿掉平移、圖表重畫都在同一格完成
      sb.classList.remove('sb-push')
      anim.cancel()
      if (_sbMainAnim === anim) _sbMainAnim = null
      syncChartWidths()
    }
  } else sb.classList.remove('sb-push')
  _sbAnimate()   // 重排久的面板從這裡重新計時，動畫才不會被提早切掉
  _sbStore(collapse)
  _syncToggleBtn()
}

// 收合時看不到各模組的狀態點，☰ 上補一顆彙總的：有失敗→紅，否則有新資料→綠
function updateMenuDot() {
  const dot = document.querySelector('#sidebar-toggle-btn .menu-dot')
  if (!dot) return
  const states = [...document.querySelectorAll('.scraper-item .boot-dot[data-state]')].map(d => d.dataset.state)
  const s = states.includes('error') ? 'error' : states.includes('unread') ? 'unread' : ''
  if (s) dot.dataset.state = s
  else delete dot.dataset.state
}

function initSidebar() {
  // 動畫一結束就拿掉，不然接著縮過 768px 時側欄又會閃出來
  const sb = document.getElementById('sidebar')
  sb?.addEventListener('transitionend', e => { if (e.target === sb && e.propertyName === 'transform') sb.classList.remove('sb-anim') })
  document.getElementById('sidebar-scrim')?.addEventListener('click', () => setDrawer(false))
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.documentElement.dataset.drawer === 'open') { setDrawer(false); document.getElementById('sidebar-toggle-btn')?.focus(); return }
    if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'b') {
      const t = e.target
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
      e.preventDefault()
      toggleSidebar()
    }
  })
  // 寬度跨過 768（拉寬視窗、旋轉平板）時不留下開著的抽屜
  _mobileMQ.addEventListener('change', () => setDrawer(false))
  const list = document.getElementById('scraper-list')
  if (list) new MutationObserver(updateMenuDot).observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state'] })
  _syncToggleBtn()
}

// ── Init ──────────────────────────────────────────────────────────────────────
function init() {
  initSidebar()
  initTheme()
  loadScrapers()
}
init()

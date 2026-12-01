// 把選項會隨時間一直增加的月份 <select>（例如歷史月份選單，動輒 70+ 個
// 選項）包成「按鈕＋浮動清單」，視覺上跟原本的 select 一模一樣，但清單
// 本身可以用 CSS 封頂高度＋捲動——原生 select 展開的清單高度由瀏覽器／
// 作業系統決定，沒有標準 CSS 能夠限制，選項一多就會整個攤開甚至超出畫面。
//
// 設計成完全不用碰面板既有的邏輯：呼叫端照舊 sel.innerHTML = ...、
// sel.value = x、sel.addEventListener('change', fn)，這支只是在旁邊多蓋
// 一層 UI；選到東西時把值寫回真正的（隱藏）<select> 並補發一個原生
// 'change' 事件，外部直接寫 sel.value 也會被攔截同步按鈕文字。
//
// 面板自己只要在 #panel-<id> 底下補 .dropdown-select-popup／
// .dropdown-select-item 的顏色（結構已經在 components.css 定義好），
// 見 panel-ui-system.md 的下拉選單規範。

function enhanceDropdownSelect(selectOrId) {
  const sel = typeof selectOrId === 'string' ? document.getElementById(selectOrId) : selectOrId
  if (!sel || sel.dataset.ddEnhanced) return
  sel.dataset.ddEnhanced = '1'

  const wrap = document.createElement('div')
  wrap.className = 'dropdown-select-wrap'
  sel.parentNode.insertBefore(wrap, sel)
  wrap.appendChild(sel)
  sel.style.display = 'none'

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = sel.className

  const popup = document.createElement('div')
  popup.className = 'dropdown-select-popup'

  wrap.appendChild(trigger)
  wrap.appendChild(popup)

  function currentLabel() {
    const opt = sel.options[sel.selectedIndex]
    return opt ? opt.textContent : ''
  }

  function syncTrigger() {
    trigger.textContent = currentLabel()
  }

  function renderPopup() {
    popup.innerHTML = Array.from(sel.options).map(o =>
      `<div class="dropdown-select-item${o.value === sel.value ? ' sel' : ''}" data-v="${o.value}">${o.textContent}</div>`
    ).join('')
    popup.querySelectorAll('.dropdown-select-item').forEach(el => {
      el.addEventListener('click', () => {
        sel.value = el.dataset.v
        sel.dispatchEvent(new Event('change', { bubbles: true }))
        popup.classList.remove('open')
      })
    })
  }

  trigger.addEventListener('click', (e) => {
    e.stopPropagation()
    document.querySelectorAll('.dropdown-select-popup.open').forEach(p => { if (p !== popup) p.classList.remove('open') })
    const opening = !popup.classList.contains('open')
    if (opening) renderPopup()
    popup.classList.toggle('open', opening)
  })
  popup.addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => popup.classList.remove('open'))

  // sel.value = x 這種外部直接賦值不會觸發任何 DOM 事件，攔截 value 的
  // setter 讓按鈕文字自動同步，面板自己的程式碼不用另外呼叫同步函式。
  const nativeDesc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')
  Object.defineProperty(sel, 'value', {
    get() { return nativeDesc.get.call(sel) },
    set(v) { nativeDesc.set.call(sel, v); syncTrigger() },
    configurable: true,
  })

  // 面板整批換選項（sel.innerHTML = ...，例如切換每日／每月時換筆數選項）也要同步按鈕文字
  new MutationObserver(syncTrigger).observe(sel, { childList: true })

  syncTrigger()
  return wrap
}

// ══════════════════════════════════════════════════════════════════════════════
// 全站篩選列（使用者 2026-12-01 定案，規則見 panel-ui-system「篩選列」）：
//   1. 面板裡所有 <select> 一律包成上面的按鈕＋浮動清單——原生 select 展開的清單
//      寬度、字型、底色由作業系統決定，跟上方的選單對不齊、深色主題也不跟
//      （使用者 2026-12-01 看到「近 30 筆」展開比按鈕窄）。
//   2. 「文字標籤＋一組按鈕」的篩選群組（市場、期間、顯示…），手機版（≤768px）換成
//      同步的下拉選單，幾組並排在同一行、放不下才換行；電腦版照舊是按鈕。按鈕列在
//      手機上一組要佔一整行。按鈕跟下拉共用面板原本的狀態：選下拉＝點對應的按鈕，
//      按鈕的 active 變了（不管誰改的）下拉跟著變。
//   3. 表格的「筆數選單＋匯出」放在右側（跟標題或篩選同一行）時照舊；視窗窄到放不下、
//      換到下一行自成一列時，靠左排、選單前面補「筆數」標籤（樣式同面板的 <p>-flabel）、
//      匯出按鈕只留圖示（使用者 2026-12-01：判斷條件是「有沒有換行」，不是螢幕寬度）。
//      見 tableControlsLayout()。
// 面板不用寫任何程式：initPanelFilters() 在頁面載入後自動處理全部面板。
// ══════════════════════════════════════════════════════════════════════════════

function mobileChipSelect(group) {
  if (!group || group.dataset.chipSelect) return
  const buttons = [...group.querySelectorAll(':scope > button')]
  if (buttons.length < 2) return
  group.dataset.chipSelect = '1'
  group.classList.add('has-chip-select')
  const isActive = b => b.classList.contains('active') || b.getAttribute('aria-pressed') === 'true'
  const sel = document.createElement('select')
  sel.className = 'chip-select'
  sel.setAttribute('aria-label', group.getAttribute('aria-label') || '')
  sel.innerHTML = buttons.map((b, i) => `<option value="${i}">${b.textContent.trim()}</option>`).join('')
  const sync = () => {
    const i = buttons.findIndex(isActive)
    if (i >= 0 && sel.value !== String(i)) sel.value = String(i)
  }
  sync()
  group.after(sel)
  sel.addEventListener('change', () => buttons[+sel.value]?.click())
  new MutationObserver(sync).observe(group, { subtree: true, attributes: true, attributeFilter: ['class', 'aria-pressed'] })
  const wrap = enhanceDropdownSelect(sel)
  if (wrap) wrap.classList.add('chip-select-wrap')
}

function initPanelFilters(root = document) {
  // 2. 有文字標籤的按鈕群組（標籤 class 一律 <p>-flabel，見 panel-ui-system）
  root.querySelectorAll('.scraper-panel [class$="-flabel"]').forEach(label => {
    const group = label.nextElementSibling
    if (group && group.tagName !== 'SELECT' && group.querySelector(':scope > button')) mobileChipSelect(group)
  })
  // 1、3. 其餘的原生 select
  root.querySelectorAll('.scraper-panel select').forEach(sel => {
    if (sel.dataset.ddEnhanced) return
    const limit = /limit/.test(sel.id)
    if (limit && !sel.previousElementSibling?.classList.contains('tbl-limit-label')) {
      const lb = document.createElement('span')
      // 跟面板上方的篩選標籤同樣式（使用者 2026-12-01）：沿用面板自己的 <p>-flabel class
      const flabel = sel.closest('.scraper-panel')?.querySelector('[class$="-flabel"]')
      const cls = flabel && [...flabel.classList].find(c => c.endsWith('-flabel'))
      lb.className = 'tbl-limit-label' + (cls ? ' ' + cls : '')
      lb.textContent = '筆數'
      sel.before(lb)
    }
    enhanceDropdownSelect(sel)
    if (limit) tableControlsLayout(sel)
  })
}

// 筆數選單＋匯出有沒有被擠到下一行。兩種排法：
//   - 包在自己的一列（class 含 controls-row）：整列跟前一個兄弟比，換行了就給整列
//     .tbl-ctrl-wrapped（佔滿一行、靠左、顯示「筆數」、匯出只留圖示）。
//   - 跟其他控制項同一層（sfb_margin）：在前面插一個換行點 .tbl-break，換行了就給那一列
//     .tbl-ctrl-wrapped-inline，換行點撐滿一行，筆數以後的元件排到下一行靠左。
// 判斷一律先拿掉 class、用「放在右側」的完整樣子量——不然縮成圖示後變窄，又會擠回上一行
// 來回跳。
function tableControlsLayout(sel) {
  const wrap = sel.closest('.dropdown-select-wrap')
  if (!wrap || wrap.dataset.ctrlLayout) return
  wrap.dataset.ctrlLayout = '1'
  const label = wrap.previousElementSibling?.classList.contains('tbl-limit-label') ? wrap.previousElementSibling : null
  const row = wrap.parentElement
  const ownRow = /controls-row/.test(row.className)
  let brk = null
  if (!ownRow) {
    brk = document.createElement('span')
    brk.className = 'tbl-break'
    ;(label || wrap).before(brk)
  }
  const host = ownRow ? row : row          // 要加 class 的那一列
  const cls = ownRow ? 'tbl-ctrl-wrapped' : 'tbl-ctrl-wrapped-inline'
  const visiblePrev = el => {
    let p = el.previousElementSibling
    while (p && !(p.offsetWidth || p.offsetHeight)) p = p.previousElementSibling
    return p
  }
  let busy = false
  const update = () => {
    if (busy) return
    busy = true
    host.classList.remove(cls)
    // 同一層的寫法要看選單跟後面的匯出鈕：只有匯出鈕被擠下去也算換行
    const mine = ownRow ? [row] : [wrap, ...[...row.children].slice([...row.children].indexOf(wrap) + 1)]
    const prev = visiblePrev(ownRow ? row : brk)
    const bottom = prev ? prev.getBoundingClientRect().bottom - 1 : Infinity
    const wrapped = !!prev && mine.some(el => el.offsetWidth > 0 && el.getBoundingClientRect().top >= bottom)
    host.classList.toggle(cls, wrapped)
    busy = false
  }
  new ResizeObserver(update).observe(ownRow ? row.parentElement : row)
  update()
}

document.addEventListener('DOMContentLoaded', () => initPanelFilters())

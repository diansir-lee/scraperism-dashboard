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

function enhanceDropdownSelect(selectId) {
  const sel = document.getElementById(selectId)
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

  syncTrigger()
}

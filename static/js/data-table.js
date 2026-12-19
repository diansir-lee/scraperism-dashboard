// ══════════════════════════════════════════════════════════════════════════════
// 資料表（全站共用，搭配 static/css/data-table.css；規則見 panel-ui-system 第 3 節）
//
// 1. dtSetMeta(el, rows, startIdx, label)：標題旁寫目前顯示的區間跟筆數
//    「2026/12/03 – 2026/12/18 · 12 筆」。rows 是舊到新的陣列，畫面顯示 rows[startIdx..]，
//    label(row) 取出期別文字（預設 row.label）。
// 2. 單位淡色：table.dt 的儲存格寫成「5,512.20 億」就好，這裡自動把單位包成 .dt-u
//    （模組不用改格式函式）；「- 億」這種缺值帶單位的順便改成「-」（第 6 節：缺值只顯示 -）。
// ══════════════════════════════════════════════════════════════════════════════

function dtSetMeta(el, rows, startIdx = 0, label = r => r.label) {
  if (typeof el === 'string') el = document.getElementById(el)
  if (!el) return
  const shown = (rows || []).slice(startIdx)
  if (!shown.length) { el.textContent = ''; return }
  const a = label(shown[0]), b = label(shown[shown.length - 1])
  el.textContent = `${a === b ? a : `${a} – ${b}`} · ${shown.length.toLocaleString('en-US')} 筆`
}

// 數字（可帶正負號、千分位、小數）＋空格＋1～3 個中文字的單位
const _DT_UNIT_RE = /^([+\-−]?[\d,]+(?:\.\d+)?)\s+([一-鿿]{1,3})$/
const _DT_NA_RE = /^[-–—]\s+[一-鿿]{1,3}$/

function dtWrapUnits(root) {
  root.querySelectorAll('tbody td:not(:first-child)').forEach(td => {
    const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT)
    const nodes = []
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n)
    nodes.forEach(n => {
      if (n.parentElement.classList.contains('dt-u')) return
      const t = n.nodeValue.trim()
      if (_DT_NA_RE.test(t)) { n.nodeValue = '-'; return }
      const m = t.match(_DT_UNIT_RE)
      if (!m) return
      const u = document.createElement('span')
      u.className = 'dt-u'
      u.textContent = m[2]
      n.nodeValue = m[1] + ' '
      n.after(u)
    })
  })
}

// 各模組重畫 tbody 時自動處理（innerHTML 整批換、逐列 append 都會觸發）
;(() => {
  const pending = new Set()
  let queued = false
  const flush = () => { queued = false; pending.forEach(t => t.isConnected && dtWrapUnits(t)); pending.clear() }
  const obs = new MutationObserver(muts => {
    muts.forEach(m => {
      const t = m.target.nodeType === 1 ? m.target.closest('table.dt') : null
      if (t) pending.add(t)
      m.addedNodes.forEach(n => {
        if (n.nodeType !== 1) return
        if (n.matches('table.dt')) pending.add(n)
        n.querySelectorAll?.('table.dt').forEach(x => pending.add(x))
      })
    })
    if (pending.size && !queued) { queued = true; queueMicrotask(flush) }
  })
  const start = () => {
    document.querySelectorAll('table.dt').forEach(dtWrapUnits)
    obs.observe(document.body, { childList: true, subtree: true })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start)
  else start()
})()

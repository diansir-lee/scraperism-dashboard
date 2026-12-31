// 模組說明：標題旁「說明」按鈕 → 右側抽屜（關於這份資料／注意事項／重要欄位定義）。
// 內容來自 scrapers/<id>/notes.json，由 routes/ui.py 渲染進 #module-notes-data；
// 標題區的 HTML 在 templates/partials/module_title.html，樣式在 components.css
// 的 .mn-* 系列。新模組要接只需要寫 notes.json、樣板標題改 include 那個
// partial，這支不用動。表格本身不放 ⓘ（使用者要求，2026/10），欄位定義只在抽屜裡，而且只列重要欄位。

let _mnData = {}
let _mnCur = null        // 抽屜目前顯示哪個模組
let _mnReturnFocus = null

function _mnEsc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function _mnBuildDom() {
  document.body.insertAdjacentHTML('beforeend', `
    <div class="mn-overlay" id="mn-overlay"></div>
    <aside class="mn-drawer" id="mn-drawer" role="dialog" aria-modal="true" aria-labelledby="mn-dr-title" aria-hidden="true">
      <div class="mn-dr-head">
        <h2 id="mn-dr-title"></h2>
        <button type="button" class="mn-dr-close" id="mn-dr-close" aria-label="關閉說明"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
      <div class="mn-dr-body" id="mn-dr-body"></div>
    </aside>`)
  document.getElementById('mn-dr-close').addEventListener('click', mnCloseDrawer)
  document.getElementById('mn-overlay').addEventListener('click', mnCloseDrawer)
  addEventListener('keydown', e => { if (e.key === 'Escape') mnCloseDrawer() })
  // 手機上說明是底部面板：標題列往下拉超過 60px 就關閉（電腦版的右側抽屜不會收到觸控拖曳）
  const head = document.querySelector('#mn-drawer .mn-dr-head')
  let y0 = null
  head.addEventListener('touchstart', e => { y0 = e.touches[0].clientY }, { passive: true })
  head.addEventListener('touchend', e => {
    if (y0 !== null && e.changedTouches[0].clientY - y0 > 60) mnCloseDrawer()
    y0 = null
  })
}

function _mnRenderDrawer(id) {
  const n = _mnData[id], a = n.about || {}
  const title = document.querySelector(`[data-mn-open="${id}"]`)?.parentElement.querySelector('h1')?.textContent || ''
  document.getElementById('mn-dr-title').textContent = title
  const about = [
    // noreferrer：央行網站會擋 Referer 是 127.0.0.1 的連線（顯示「Warning / This page can't be
    // reached」），不帶來源資訊就正常；其他來源網站兩種都沒差，所以一律不送
    ['資料來源', (n.sources || []).map(s => `<a href="${_mnEsc(s.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${_mnEsc(s.label)} ↗</a>`).join('<br>')],
    ['更新頻率', _mnEsc(a.cadence)],
    ['資料起始', _mnEsc(a.since)],
    ['收錄範圍', _mnEsc(a.scope)],
  ].filter(([, v]) => v)
  // field_groups 列了、fields 裡卻沒有定義的 key 直接略過——notes.json 是人工編輯的，
  // 刪定義忘了一起刪清單時，不能讓整個抽屜因為讀不到 term 而打不開
  const groups = (n.field_groups || []).map(g => ({ ...g, fields: (g.fields || []).filter(k => n.fields?.[k]) }))
    .filter(g => g.fields.length).map(g => `
    <div class="mn-fgroup">
      <div class="mn-grp"><span class="mn-grp-name">${_mnEsc(g.name)}</span></div>
      <dl>${g.fields.map(k => {
        const d = n.fields[k]
        return `<div class="mn-def"><dt>${_mnEsc(d.term)}</dt><dd>${_mnEsc(d.def)}${d.calc ? `<div class="mn-calc">${_mnEsc(d.calc)}</div>` : ''}</dd></div>`
      }).join('')}</dl>
    </div>`).join('')
  document.getElementById('mn-dr-body').innerHTML = `
    <section><h3>關於這份資料</h3>
      ${a.summary ? `<p class="mn-summary">${_mnEsc(a.summary)}</p>` : ''}
      <dl class="mn-about">${about.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </section>
    ${(n.notes || []).length ? `<section><h3>注意事項</h3>
      <ul>${n.notes.map(x => `<li><b>${_mnEsc(x.title)}</b>：${_mnEsc(x.text)}</li>`).join('')}</ul>
    </section>` : ''}
    ${groups ? `<section><h3>重要欄位定義</h3>${groups}</section>` : ''}`
}

function mnOpenDrawer(id, from) {
  if (!_mnData[id]) return
  if (_mnCur !== id) { _mnRenderDrawer(id); _mnCur = id }
  _mnReturnFocus = from || document.activeElement
  const drawer = document.getElementById('mn-drawer')
  drawer.classList.add('show'); drawer.setAttribute('aria-hidden', 'false')
  document.getElementById('mn-overlay').classList.add('show')
  document.getElementById('mn-dr-body').scrollTop = 0
  document.getElementById('mn-dr-close').focus()
}

function mnCloseDrawer() {
  const drawer = document.getElementById('mn-drawer')
  if (!drawer.classList.contains('show')) return
  drawer.classList.remove('show'); drawer.setAttribute('aria-hidden', 'true')
  document.getElementById('mn-overlay').classList.remove('show')
  if (_mnReturnFocus) _mnReturnFocus.focus()
}

document.addEventListener('DOMContentLoaded', () => {
  try { _mnData = JSON.parse(document.getElementById('module-notes-data')?.textContent || '{}') }
  catch (e) { _mnData = {} }
  if (!Object.keys(_mnData).length) return
  _mnBuildDom()
  document.querySelectorAll('[data-mn-open]').forEach(btn =>
    btn.addEventListener('click', () => mnOpenDrawer(btn.dataset.mnOpen, btn)))
})

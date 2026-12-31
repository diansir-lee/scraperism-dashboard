// 重點更新公告：新模組、大改動上線後，每台裝置第一次進來跳一次；側欄的新模組亮光圈＋NEW，
// 點進去才消失。內容在 scrapers/whats_new.json（routes/ui.py 渲染進 #whats-new-data），
// 規則見 panel-ui-system 的 references/whats-new.md。看過沒有記在這台裝置的 localStorage。
;(() => {
  const SEEN = 'scraperism.whatsNewSeen', VISITED = 'scraperism.whatsNewVisited'
  const FRESH_DAYS = 60   // 超過就不再跳、不再標 NEW（之後才來的裝置不用看舊聞），「更新內容」還是列著
  let cfg
  try { cfg = JSON.parse(document.getElementById('whats-new-data').textContent) } catch { return }
  const ITEMS = cfg.items || []
  const link = document.getElementById('wn-link')
  if (!ITEMS.length || !link) return
  link.hidden = false

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const mem = {}   // 瀏覽器停用儲存時，至少這次開啟期間記得
  const load = k => { try { return JSON.parse(localStorage.getItem(k)) || mem[k] || [] } catch { return mem[k] || [] } }
  const add = (k, ids) => {
    mem[k] = [...new Set([...load(k), ...ids])]
    try { localStorage.setItem(k, JSON.stringify(mem[k])) } catch {}
  }
  const fresh = i => Date.now() - new Date(i.date + 'T00:00:00') < FRESH_DAYS * 864e5
  const pending = () => ITEMS.filter(i => fresh(i) && !load(SEEN).includes(i.id))
  const unvisited = () => ITEMS.filter(i => i.module && fresh(i) && !load(VISITED).includes(i.module))

  // ── 新模組的小圖：各模組回傳 SVG 內容（viewBox 0 0 440 100），資料用模組自己的 API ──────
  // 新模組上線時在 PICS 加一項；沒有那一項就不放圖
  const UP = '#e34948', DOWN = '#1f9d55'
  function candles(rows) {   // rows：[開, 高, 低, 收]
    const hi = Math.max(...rows.map(r => r[1])), lo = Math.min(...rows.map(r => r[2])), w = 440 / rows.length
    const y = v => +(4 + (hi - v) / (hi - lo || 1) * 92).toFixed(1)
    return rows.map(([o, h, l, c], i) => {
      const x = (i + .5) * w, top = y(Math.max(o, c)), bot = y(Math.min(o, c)), col = c >= o ? UP : DOWN
      return `<path d="M${x.toFixed(1)} ${y(h)}V${y(l)}" stroke="${col}" stroke-width="1.2"/><rect x="${(x - w * .3).toFixed(1)}" y="${top}" width="${(w * .6).toFixed(1)}" height="${Math.max(1.5, bot - top).toFixed(1)}" fill="${col}"/>`
    }).join('')
  }
  const PICS = {
    taiex: async () => candles((await fetch('/api/taiex/trend').then(r => r.json())).days.slice(-44).map(d => d.slice(1, 5))),
  }
  async function drawPic(svg, id) {
    try { svg.innerHTML = await PICS[id]() } catch { svg.remove() }   // 讀不到資料就不放圖，公告照樣看得到
  }

  // ── 視窗 ────────────────────────────────────────────────────────────────────
  const overlay = document.createElement('div'), box = document.createElement('div')
  overlay.className = 'wn-overlay'
  box.className = 'wn-box'
  box.id = 'wn-box'
  box.tabIndex = -1   // 打開時焦點放在視窗本身，不放在 ✕ 上（會多一圈很搶眼的藍框）
  for (const [k, v] of Object.entries({ role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wn-title', 'aria-hidden': 'true' })) box.setAttribute(k, v)
  document.body.append(overlay, box)
  const X = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  let shown = [], back = null

  function html(items) {
    const mods = items.filter(i => i.module), rest = items.filter(i => !i.module), [main, ...more] = mods
    const go = (i, text) => `<button type="button" class="wn-btn wn-go" data-go="${esc(i.module)}" aria-label="前往${esc(i.title)}">${text}</button>`
    const body = main
      ? `<div class="wn-hero wn-glow"><div class="wn-kind">新模組</div><h3>${esc(main.title)}</h3>${PICS[main.module] ? '<svg class="wn-pic" viewBox="0 0 440 100" preserveAspectRatio="none" aria-hidden="true"></svg>' : ''}<p>${esc(main.text)}</p>${go(main, '前往' + esc(main.title))}</div>`
        + more.map(i => `<div class="wn-sub wn-glow"><div><div class="wn-kind">新模組</div><h3>${esc(i.title)}</h3><p>${esc(i.short || i.text)}</p></div>${go(i, '前往')}</div>`).join('')
        + (rest.length ? `<div class="wn-more"><h4>其他更新</h4>${rest.map(i => `<div><b>${esc(i.title)}</b><p>${esc(i.text)}</p></div>`).join('')}</div>` : '')
      : rest.map(i => `<div class="wn-row"><i class="ti ti-${esc(i.icon)}" aria-hidden="true"></i><div><b>${esc(i.title)}</b><p>${esc(i.text)}</p></div></div>`).join('')
    box.classList.toggle('plain', !main)
    return `<div class="wn-head"><h2 id="wn-title">最近更新</h2><button type="button" class="wn-x" aria-label="關閉">${X}</button></div><div class="wn-body">${body}</div><div class="wn-foot"><button type="button" class="wn-btn wn-ok">知道了</button></div>`
  }

  const behind = () => document.querySelectorAll('header.header, .app-layout')
  function open(items) {
    shown = items
    back = document.activeElement
    box.innerHTML = html(items)
    const pic = box.querySelector('.wn-pic')
    if (pic) drawPic(pic, items.find(i => i.module).module)
    overlay.classList.add('show'); box.classList.add('show')
    box.setAttribute('aria-hidden', 'false')
    behind().forEach(e => { e.inert = true })   // Tab 不會跑到後面的畫面
    box.focus({ preventScroll: true })
  }
  function close() {
    if (!box.classList.contains('show')) return
    overlay.classList.remove('show'); box.classList.remove('show')
    box.setAttribute('aria-hidden', 'true')
    behind().forEach(e => { e.inert = false })
    add(SEEN, shown.map(i => i.id))
    markCurrent()
    if (back && back !== document.body) back.focus({ preventScroll: true })
  }
  overlay.addEventListener('click', close)
  addEventListener('keydown', e => { if (e.key === 'Escape') close() })
  box.addEventListener('click', e => {
    const go = e.target.closest('[data-go]')
    if (go) { close(); selectScraper(go.dataset.go) } else if (e.target.closest('.wn-x, .wn-ok')) close()
  })
  // 小版從底部滑上來：標題列往下拉超過 60px 關閉（跟說明抽屜一樣）
  let y0 = null
  box.addEventListener('touchstart', e => { y0 = e.target.closest('.wn-head') ? e.touches[0].clientY : null }, { passive: true })
  box.addEventListener('touchend', e => { if (y0 !== null && innerWidth <= 768 && e.changedTouches[0].clientY - y0 > 60) close(); y0 = null })
  link.addEventListener('click', () => {
    if (document.documentElement.dataset.drawer === 'open') setDrawer(false)
    open(ITEMS)
  })

  // ── 側欄標示 ────────────────────────────────────────────────────────────────
  let ready = false   // 開場結束前的 selectScraper 是程式自己選的，不算看過
  function decorate() {
    if (!cfg.auto) return
    const ids = new Set(unvisited().map(i => i.module))
    document.querySelectorAll('#scraper-list .scraper-item').forEach(el => {
      const on = ids.has(el.dataset.id), tag = el.querySelector('.wn-new')
      el.classList.toggle('wn-glow', on)
      if (on && !tag) el.querySelector('.si-name').insertAdjacentHTML('afterend', '<span class="wn-new">NEW</span>')
      if (!on && tag) tag.remove()
    })
  }
  function visit(id) {
    if (!unvisited().some(i => i.module === id)) return
    add(VISITED, [id])
    decorate()
  }
  const markCurrent = () => { const el = document.querySelector('.scraper-item.active'); if (ready && el) visit(el.dataset.id) }
  const select = window.selectScraper
  window.selectScraper = id => { select(id); if (ready) visit(id) }
  document.addEventListener('scrapersloaded', decorate)
  decorate()

  // 開場畫面收起後（boot.js 發 bootdone；手機版網站是登入之後）才跳
  document.addEventListener('bootdone', () => {
    ready = true
    const items = cfg.auto ? pending() : []
    if (items.length) open(items)
    else markCurrent()
  }, { once: true })
})()

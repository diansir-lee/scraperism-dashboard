// ── 開場畫面＋背景更新 ────────────────────────────────────────────────────────
//
// 開啟平台時：
//   ① 啟動中            等模組清單；第一次安裝時等種子資料複製完（/api/boot-status）
//   ② 載入來源資料       每個模組的第一個畫面先畫好，之後點進去不用再等
//   ③ 檢查來源更新       每個模組問一次有沒有新資料（後端多數會走 core/update_policy.py
//                        的捷徑，瞬間完成）；單一模組超過 CHECK_TIMEOUT 先放行，背景繼續
//   ④ 檢查完成           開場畫面淡出
// 之後在背景：有新資料的模組自動抓取（最多同時 FETCH_CONC 個），右下角工作卡＋
// header 下緣進度線；抓到新資料的模組在側欄亮綠點（未讀），點進去看過就消失。
//
// 跟各模組的接點只有兩個，這支檔案不知道任何模組的細節：
//   1. 模組在自己的 JS 結尾登記：
//        Boot.register('<id>', { badge: '<p>-update-status',
//                                preload: <p>Preload, check: <p>CheckUpdate, fetch: <p>StartFetch })
//      preload／check／fetch 都回傳 Promise；fetch 沒有新資料可抓時直接 return 即可。
//   2. 狀態標籤：status-badge.js 的 renderStatusBadge() 每次渲染都會通知
//      Boot.onBadge()——狀態標籤本來就是「這個模組現在怎樣」的唯一來源（不管是
//      開場檢查、使用者點標籤補抓、還是切面板重新檢查），這裡跟著它更新側欄
//      狀態點跟工作卡，不另外維護一份會跟標籤不同步的狀態。
// 模組的 selectScraper hook 呼叫 Boot.panelShown(id, check)，由這裡決定要不要
// 重新檢查（開場剛查過就不重查）。新模組的寫法見 scaffold.md。
// ──────────────────────────────────────────────────────────────────────────────

;(function () {
  'use strict'

  const PRELOAD_CONC    = 4
  const PRELOAD_TIMEOUT = 20000
  const CHECK_TIMEOUT   = 15000
  const FETCH_CONC      = 2
  const RECHECK_AFTER   = 10 * 60 * 1000   // 切面板時，距上次檢查超過這麼久才重查
  const SEED_POLL_MS    = 400
  const READY_HOLD_MS   = 900              // 停在「檢查來源更新 · n / n」多久再淡出
  const CHECK_SLOW_MS   = 1500             // 檢查階段某個來源超過這麼久沒回應，才顯示它的名稱
  const LS_UNREAD = 'scraperism.unread'
  const LS_AUTO   = 'scraperism.autoFetch'

  const store = {
    get(k, dflt) { try { const v = localStorage.getItem(k); return v == null ? dflt : JSON.parse(v) } catch { return dflt } },
    set(k, v)    { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} },
  }

  const mods = {}          // id → { id, name, badge, preload, check, fetch, state, info, period, ... }
  const byBadge = {}       // 狀態標籤元素 id → 模組 id
  const freshNext = new Set()
  let order = []           // 側欄順序（只含有登記的模組）
  let phase = 'init'       // init → seed → preload → check → done
  let current = null       // 目前顯示中的模組
  let unread = store.get(LS_UNREAD, {})
  let autoFetch = store.get(LS_AUTO, true) !== false
  let preDone = 0, checkDone = 0
  const preloaded = new Set()   // 預載完成的模組 id
  let checkStartedAt = 0
  let lastStep = '', lastStepAt = 0                  // 最近完成的模組名稱、完成時間（開場畫面下方那行）
  const checked = new Set()                          // 已經完成（讀完本機資料＋問完來源）的模組
  let seedInfo = { mode: null, done: 0, total: 0 }   // /api/boot-status 的複製進度
  const SEED_WEIGHT = 30                              // 複製來源資料佔進度條的百分比
  const queue = []
  const PENDING_RETRY_MS = 30 * 60 * 1000   // 等另一個市場公布時，隔多久才再自動抓一次
  let running = 0
  let batch = null         // 進行中的一批抓取 { ids:Set, done:Set, failed:Set }
  let lastBatch = null     // 剛結束的一批（工作卡顯示「更新完成」2.5 秒）
  let chipHideTimer = null

  const $ = id => document.getElementById(id)
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  const withTimeout = (p, ms) => Promise.race([Promise.resolve(p).then(() => 'ok', () => 'error'), sleep(ms).then(() => 'timeout')])
  const fmtP = p => !p ? '' : (/^\d{6}$/.test(p) ? p.slice(0, 4) + '/' + p.slice(4) : (/^\d{8}$/.test(p) ? `${p.slice(0, 4)}/${p.slice(4, 6)}/${p.slice(6)}` : p))
  const unitOf = m => (m.info && m.info.cadence === 'daily') ? '天' : '個月'

  // ── 模組登記與狀態 ──────────────────────────────────────────────────────────

  function register(id, spec) {
    mods[id] = Object.assign({ id, name: id, state: null, info: null, lastCheck: 0, autoTried: false,
                               fetching: false, errorFrom: null }, spec)
    if (spec.badge) byBadge[spec.badge] = id
  }

  // status-badge.js 每次渲染標籤時呼叫
  function onBadge(elId, state, data) {
    const id = byBadge[elId]
    const m = id && mods[id]
    if (!m) return
    data = data || {}
    const wasFetching = m.fetching
    switch (state) {
      case 'checking':
        m.state = 'checking'
        break
      case 'fetching':
        m.state = 'fetching'; m.fetching = true; m.errorFrom = null
        break
      case 'missing': {
        const before = m.info && m.info.count
        m.state = 'missing'; m.lastCheck = Date.now(); m.fetching = false
        m.info = { count: data.count, period: data.period, cadence: data.cadence, cached: data.cached }
        if (wasFetching) {
          // 抓完還有缺，但缺漏比抓之前少＝有補到、只是一次補不完（例如一次最多補 60 個交易日，
          // 法人買賣超金額缺好幾年）：藍點「補資料中」，不是紅點失敗（使用者 2026-12-01）。
          // 缺漏完全沒減少才算失敗。
          // 沒進展的以前停在橘點「有新資料」，完成提示卻寫「點側欄紅點重試」，對不起來——改成紅點
          // 「抓取失敗」，點一下重抓（使用者看到的提示跟側欄一致）
          const progressed = before != null && data.count != null && data.count < before
          if (progressed) m.state = 'progress'
          else { m.state = 'error'; m.errorFrom = 'fetch' }
          finishFetch(m, progressed, data, progressed)
        }
        maybeEnqueue(m)
        break
      }
      case 'latest':
        m.lastCheck = Date.now(); m.fetching = false; m.period = data.period
        m.state = 'latest'
        // 另一個市場還沒公布、這次什麼都沒補到：不亮綠點、不算進「已更新 N 個」
        if (wasFetching && data.pending && m.info && m.info.cached === data.period) batch?.ids.delete(m.id)
        else if (wasFetching) finishFetch(m, true, data)
        else refreshUnread(m.id, data.period)
        break
      case 'no-data':
        m.state = 'no-data'; m.lastCheck = Date.now(); m.fetching = false
        if (wasFetching) finishFetch(m, false)
        break
      case 'partial':
        m.state = 'partial'; m.lastCheck = Date.now(); m.fetching = false
        if (wasFetching) finishFetch(m, false)
        break
      case 'error':
        m.errorFrom = wasFetching ? 'fetch' : 'check'
        m.state = 'error'; m.lastCheck = Date.now(); m.fetching = false
        if (wasFetching) finishFetch(m, false)
        break
    }
    render()
  }

  // checkUpdateStatus() 問：這次檢查要不要跳過後端的探測快取（開場檢查要）
  function consumeFresh(elId) {
    const id = byBadge[elId]
    if (!id || !freshNext.has(id)) return false
    freshNext.delete(id)
    return true
  }

  // ── 未讀（綠點） ────────────────────────────────────────────────────────────

  function markUnread(m, data) {
    if (m.id === current && phase === 'done' && document.visibilityState === 'visible') return  // 正在看
    const info = m.info || {}
    const text = info.cadence === 'daily' || !info.count
      ? `更新至 ${fmtP(data.period)}`
      : `新增 ${info.count} 個月 · 更新至 ${fmtP(data.period)}`
    unread[m.id] = { text, at: Date.now() }
    store.set(LS_UNREAD, unread)
  }

  // 綠點的提示是抓到新資料當下記的；之後資料又被補到更新（例如背景補洞、seed 複製進來，
  // 沒經過這個分頁），檢查回「已最新」時把提示裡的日期改成目前最新一期——不然會一直顯示
  // 「更新至 11/26」，實際已經到 11/30（使用者 2026-12-01）
  function refreshUnread(id, period) {
    const u = unread[id]
    if (!u || !period) return
    const text = u.text.replace(/更新至 .+$/, `更新至 ${fmtP(period)}`)
    if (text === u.text) return
    u.text = text
    store.set(LS_UNREAD, unread)
  }

  function clearUnread(id) {
    if (!unread[id]) return
    delete unread[id]
    store.set(LS_UNREAD, unread)
  }

  // ── 背景抓取佇列 ────────────────────────────────────────────────────────────

  function maybeEnqueue(m) {
    if (window.SCRAPERISM_STATIC === true) return   // 手機版靜態站只供瀏覽，不抓（static-mode.js）
    if (phase !== 'done' || !autoFetch || m.autoTried || m.state !== 'missing' || typeof m.fetch !== 'function') return
    enqueue(m)
  }

  function enqueue(m) {
    if (window.SCRAPERISM_STATIC === true) return   // 手機版靜態站只供瀏覽（含「全部更新」與紅點重試）
    if (queue.includes(m) || m.fetching) return
    m.autoTried = true
    if (!batch) batch = { ids: new Set(), done: new Set(), failed: new Set(), partial: new Set() }
    batch.ids.add(m.id)
    queue.push(m)
    // 延到下一輪事件迴圈再開始：觸發這裡的是 checkUpdateStatus() 渲染標籤的
    // 當下，模組自己的 <p>CheckUpdate() 還沒把缺漏清單存起來（那行在 await
    // 之後），馬上呼叫 <p>StartFetch() 會因為「沒有缺漏」直接 return。
    setTimeout(pump, 0)
  }

  function pump() {
    while (running < FETCH_CONC && queue.length) {
      const m = queue.shift()
      running++
      Promise.resolve()
        .then(() => m.fetch())
        .catch(() => {})
        .then(() => {
          running--
          // fetch 沒有觸發任何標籤變化（例如模組判斷沒東西可抓直接 return）
          if (batch && batch.ids.has(m.id) && !batch.done.has(m.id) && !batch.failed.has(m.id) && !m.fetching) {
            batch.failed.add(m.id)
          }
          pump(); render(); maybeFinishBatch()
        })
    }
    render()
  }

  function finishFetch(m, ok, data, partial = false) {
    if (ok) markUnread(m, data || {})
    if (batch && batch.ids.has(m.id)) {
      (ok ? batch.done : batch.failed).add(m.id)
      if (partial) batch.partial.add(m.id)
    }
  }

  function maybeFinishBatch() {
    if (!batch || running || queue.length) return
    if (batch.done.size + batch.failed.size < batch.ids.size) return
    if (!batch.ids.size) { batch = null; render(); return }   // 全都只是在等來源公布：不跳提示
    const ok = batch.done.size, bad = batch.failed.size, part = batch.partial.size
    if (typeof showToast === 'function') {
      showToast(batchSummary(ok, bad) + (part ? `（${part} 個還在補資料）` : '') + (bad ? '，點側欄紅點重試' : ''), bad ? 'error' : 'success')
    }
    const finished = batch
    batch = null
    lastBatch = finished
    clearTimeout(chipHideTimer)
    chipHideTimer = setTimeout(() => { lastBatch = null; render() }, 2500)
    render()
  }

  function batchSummary(ok, bad) {
    // 工作卡、提示跟開場畫面一樣說「資料來源」（使用者 2026/10）
    if (!bad) return `已更新 ${ok} 個資料來源`
    if (!ok) return `${bad} 個資料來源更新失敗`
    return `已更新 ${ok} 個資料來源，${bad} 個失敗`
  }

  // ── 檢查 ────────────────────────────────────────────────────────────────────

  async function runCheck(m, fresh, timeout) {
    if (typeof m.check !== 'function') return 'skip'
    if (fresh) freshNext.add(m.id)
    const r = await withTimeout(m.check(), timeout || 60000)
    freshNext.delete(m.id)
    return r
  }

  // 狀態標籤「檢查失敗 · 點擊重試」：重新檢查這個模組。沒登記的標籤回傳 false
  function retryCheck(elId) {
    const m = mods[byBadge[elId]]
    if (!m || typeof m.check !== 'function') return false
    runCheck(m, true)
    return true
  }

  // 上市／上櫃分開公布的模組抓完時呼叫（在重新檢查之前）：記下這次有沒有抓取錯誤
  function fetchTried(elId, results) {
    const m = mods[byBadge[elId]]
    if (m) m.triedAt = (results || []).some(r => r.error) ? 0 : Date.now()
  }

  // 後端說只是在等另一個市場公布時，要不要當成已最新：剛抓過、沒有錯誤才算。
  // 隔 PENDING_RETRY_MS 以後再檢查就放行自動抓取，重試一次
  function pendingSettled(elId) {
    const m = mods[byBadge[elId]]
    if (!m || !m.triedAt) return false
    if (Date.now() - m.triedAt < PENDING_RETRY_MS) return true
    m.triedAt = 0; m.autoTried = false
    return false
  }

  // ── 模組的 selectScraper hook 呼叫 ─────────────────────────────────────────

  function panelShown(id, check) {
    current = id
    clearUnread(id)
    const m = mods[id]
    if (!m) { if (typeof check === 'function') check(); return }
    if (phase === 'done' && !m.fetching && m.state !== 'checking' &&
        (!m.lastCheck || Date.now() - m.lastCheck > RECHECK_AFTER)) {
      runCheck(m, false)
    }
    render()
  }

  // ── 畫面 ────────────────────────────────────────────────────────────────────

  function dotState(m) {
    if (['checking', 'fetching', 'error', 'missing', 'progress'].includes(m.state)) return m.state
    return unread[m.id] ? 'unread' : ''
  }

  function tipHtml(m) {
    const u = unread[m.id]
    switch (dotState(m)) {
      case 'checking': return '<b>檢查中</b>'
      case 'fetching': return '<b>抓取中</b>'
      case 'missing':  return `<b>有新資料${m.info && m.info.cadence !== 'daily' && m.info.count ? `（缺 ${m.info.count} 個月）` : ''}</b>` +
                              `<small>${autoFetch ? '等待抓取' : '點右上角狀態標籤抓取'}</small>`
      case 'error':    return `<b>${m.errorFrom === 'fetch' ? '抓取失敗' : '無法檢查更新'}</b><small>點擊重試</small>`
      case 'progress': return `<b>補資料中${m.info && m.info.count ? ` · 還有 ${m.info.count} ${m.info.cadence === 'daily' ? '個月要核對' : '個月'}` : ''}</b>` +
                              `<small>下次開啟會接著補，也可以點一下繼續</small>`
      case 'unread':   return `<b>新資料 · ${u.text}</b>`
    }
    return ''
  }

  function render() {
    renderSidebar()
    if (phase !== 'done') renderSplash()
    renderChip()
  }

  function renderSidebar() {
    for (const id of order) {
      const dot = document.querySelector(`.scraper-item[data-id="${id}"] .boot-dot`)
      if (dot) dot.dataset.state = dotState(mods[id])
    }
  }

  function decorateSidebar() {
    document.querySelectorAll('.scraper-item[data-id]').forEach(el => {
      if (!mods[el.dataset.id] || el.querySelector('.boot-dot')) return
      const dot = document.createElement('span')
      dot.className = 'boot-dot'
      dot.setAttribute('aria-hidden', 'true')
      el.appendChild(dot)
    })
    renderSidebar()
  }

  function renderSplash() {
    const n = order.length || 1
    const total = 1 + 2 * n
    const doneUnits = (phase === 'init' || phase === 'seed' ? 0 : 1) + preDone + checkDone
    // 有複製來源資料時，複製佔進度條前 30%，後面載入、檢查佔 70%——不然複製
    // 那段一直停在 0%，看起來像當掉（2026/10 使用者在網路位置安裝時遇到）
    const seedW = seedInfo.total ? SEED_WEIGHT : 0
    const seedPct = seedInfo.total ? seedInfo.done / seedInfo.total : 0
    const pct = phase === 'ready' ? 100
      : phase === 'seed' ? Math.round(seedPct * seedW)
      : Math.min(99, Math.round(seedW + doneUnits / total * (100 - seedW)))
    let ph = '啟動中', step = ''
    if (phase === 'seed') {
      // 文字由使用者 2026/10 定案；下方說明一律不顯示
      if (seedInfo.mode) {
        ph = seedInfo.mode === 'update' ? '正在新增來源資料' : '初次啟動，正在準備來源資料'
        if (seedInfo.total) ph += ` · ${seedInfo.done.toLocaleString()} / ${seedInfo.total.toLocaleString()}`
      }
    }
    else if (phase === 'check' || phase === 'ready') {
      // 下方只顯示側欄的模組名稱（使用者 2026-12-01 定案）：每完成一個就換成那個模組；
      // CHECK_SLOW_MS 都沒有新完成的，換成側欄順序第一個還沒完成的。不寫「等待回應」
      // 這類說明——卡住的進入平台後在背景繼續。最後停在「n / n」跟最後一個名稱直接進入
      // 平台，不顯示「檢查完成」或摘要
      ph = `檢查來源更新 · ${phase === 'ready' ? order.length : checkDone} / ${order.length}`
      const waiting = order.find(id => !checked.has(id))
      const stalled = Date.now() - (lastStepAt || checkStartedAt) >= CHECK_SLOW_MS
      if (phase === 'check' && waiting && (!lastStep || stalled)) step = mods[waiting].name
      else step = lastStep
    }
    $('boot-fill').style.width = pct + '%'
    $('boot-pct').textContent = pct + '%'
    $('boot-track').setAttribute('aria-valuenow', pct)
    $('boot-phase').textContent = ph
    $('boot-step').textContent = step
    $('boot-splash').classList.toggle('ready', phase === 'ready')
  }

  function chipRows(list) {
    const label = m => {
      if (m.state === 'fetching') return ['抓取中', '']
      if (batch && batch.done.has(m.id) || lastBatch && lastBatch.done.has(m.id)) return ['已更新' + (m.period ? ' · ' + fmtP(m.period) : ''), 'done']
      if (m.state === 'error') return [m.errorFrom === 'fetch' ? '抓取失敗' : '無法檢查', 'error']
      if (m.state === 'missing') return [queue.includes(m) ? '等待抓取' : '有新資料', '']
      if (m.state === 'checking') return ['檢查中', '']
      return ['', '']
    }
    return list.map(m => {
      const [t, cls] = label(m)
      return `<div class="boot-row"><span class="nm">${m.name}</span><span class="st ${cls}">${t}</span></div>`
    }).join('')
  }

  function renderChip() {
    const chip = $('boot-chip')
    if (!chip) return
    const list = order.map(id => mods[id])
    const checking = phase === 'done' ? list.filter(m => m.state === 'checking') : []
    const missingIdle = list.filter(m => m.state === 'missing' && !queue.includes(m) && !m.fetching)
    const show = phase === 'done' && (!!batch || !!lastBatch || checking.length > 0 || (!autoFetch && missingIdle.length > 0))
    chip.hidden = !show
    $('boot-line').hidden = !(phase === 'done' && batch)
    if (!show) return

    const icon = $('boot-chip-icon')
    let title, sub, rows
    if (batch) {
      const fin = batch.done.size + batch.failed.size
      const cur = list.find(m => m.fetching)
      icon.className = 'boot-chip-icon spin'
      title = `抓取新資料 ${fin} / ${batch.ids.size}`
      sub = cur ? cur.name : '準備中'
      rows = list.filter(m => batch.ids.has(m.id))
      const w = Math.round(fin / batch.ids.size * 100) + '%'
      $('boot-chip-fill').style.width = w
      $('boot-line-fill').style.width = w
    } else if (lastBatch) {
      const bad = lastBatch.failed.size
      icon.className = 'boot-chip-icon ' + (bad ? 'err' : 'ok')
      title = bad && !lastBatch.done.size ? '更新失敗' : '更新完成'
      sub = batchSummary(lastBatch.done.size, bad)
      rows = list.filter(m => lastBatch.ids.has(m.id))
      $('boot-chip-fill').style.width = '100%'
    } else if (checking.length) {
      icon.className = 'boot-chip-icon spin'
      title = '檢查更新中'
      sub = `${checking.length} 個資料來源`
      rows = checking
      $('boot-chip-fill').style.width = '0'
    } else {
      icon.className = 'boot-chip-icon warn'
      title = `${missingIdle.length} 個資料來源有新資料`
      sub = '自動抓取已關閉'
      rows = missingIdle
      $('boot-chip-fill').style.width = '0'
    }
    $('boot-chip-title').textContent = title
    $('boot-chip-sub').textContent = sub
    $('boot-chip-rows').innerHTML = chipRows(rows)
    $('boot-auto-fetch').checked = autoFetch
    $('boot-fetch-all').hidden = !(missingIdle.length && !batch)
  }

  function hideSplash() {
    const s = $('boot-splash')
    if (s) s.classList.add('done')
    document.body.classList.remove('boot-preloading')
  }

  // ── 互動 ────────────────────────────────────────────────────────────────────

  function bindUi() {
    $('boot-chip-h')?.addEventListener('click', () => {
      const body = $('boot-chip-list'), btn = $('boot-chip-h')
      body.hidden = !body.hidden
      btn.setAttribute('aria-expanded', String(!body.hidden))
    })
    $('boot-auto-fetch')?.addEventListener('change', e => {
      autoFetch = e.target.checked
      store.set(LS_AUTO, autoFetch)
      if (autoFetch) order.forEach(id => maybeEnqueue(mods[id]))
      render()
    })
    $('boot-fetch-all')?.addEventListener('click', () => {
      order.map(id => mods[id]).filter(m => m.state === 'missing').forEach(enqueue)
    })

    const list = $('scraper-list'), tip = $('boot-tip')
    if (!list || !tip) return
    // 側欄重繪（loadScrapers）後補上狀態點
    new MutationObserver(decorateSidebar).observe(list, { childList: true })
    list.addEventListener('mouseover', e => {
      const item = e.target.closest('.scraper-item')
      const m = item && mods[item.dataset.id]
      const html = m ? tipHtml(m) : ''
      if (!html) { tip.hidden = true; return }
      const r = item.getBoundingClientRect()
      tip.innerHTML = html
      tip.style.left = (r.right + 10) + 'px'
      tip.style.top = (r.top + r.height / 2) + 'px'
      tip.hidden = false
    })
    list.addEventListener('mouseleave', () => { tip.hidden = true })
    // 紅點：點一下重試（模組本身的狀態標籤也可以點，兩邊走同一個函式）
    list.addEventListener('click', e => {
      const item = e.target.closest('.scraper-item')
      const m = item && mods[item.dataset.id]
      tip.hidden = true
      if (!m || !['error', 'progress'].includes(m.state) || phase !== 'done') return
      // 藍點（補資料中）：點一下繼續補
      if ((m.state === 'progress' || m.errorFrom === 'fetch') && typeof m.fetch === 'function') { m.autoTried = false; m.state = 'missing'; enqueue(m) }
      else runCheck(m, true)
    })
  }

  // ── 開場流程 ────────────────────────────────────────────────────────────────

  function scraperItems() {
    if (window.__scraperItems !== undefined) return Promise.resolve(window.__scraperItems)
    return new Promise(res => document.addEventListener('scrapersloaded', e => res(e.detail), { once: true }))
  }

  async function seedReady() {
    try {
      const d = await fetch('/api/boot-status').then(r => r.json())
      seedInfo = { mode: d.mode || null, done: d.done || 0, total: d.total || 0 }
      return !!d.seed_ready
    } catch { return true }   // 舊版後端沒有這支：當作已就緒，交給資料 API 自己等
  }

  async function pool(items, n, fn) {
    const q = items.slice()
    await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => {
      while (q.length) await fn(q.shift())
    }))
  }

  async function start() {
    bindUi()
    const items = await scraperItems()
    if (!items || !items.length) { hideSplash(); return }   // 伺服器沒回應：交給斷線橫幅
    for (const it of items) if (mods[it.id]) mods[it.id].name = it.name
    order = items.map(it => it.id).filter(id => mods[id])
    current = current || (document.querySelector('.scraper-item.active') || {}).dataset?.id || null
    decorateSidebar()

    phase = 'seed'
    while (!(await seedReady())) { render(); await sleep(SEED_POLL_MS) }

    // 「載入」跟「檢查」合成一段「檢查來源更新」（使用者 2026-12-01，電腦版、手機版網站共用）：
    // 每個模組讀完本機資料就立刻問來源，兩件都做完才算完成一個。以前先全部載入、再全部
    // 檢查，名稱會照側欄跑兩輪
    phase = 'check'; checkStartedAt = Date.now(); render()
    // 一段時間沒有模組完成時（沒有事件觸發重繪），下方要換成還在等的那個模組，定時重繪
    const ticker = setInterval(() => { if (phase === 'check') render() }, 500)
    const checks = []
    await pool(order, PRELOAD_CONC, async id => {
      const m = mods[id]
      if (typeof m.preload === 'function') await withTimeout(m.preload(), PRELOAD_TIMEOUT)
      preloaded.add(id); preDone++; render()
      checks.push(runCheck(m, true, CHECK_TIMEOUT).then(() => {
        checked.add(id); checkDone++; lastStep = m.name; lastStepAt = Date.now(); render()
      }))
    })
    document.body.classList.remove('boot-preloading')
    const main = $('main-area')
    if (main) main.scrollTop = 0
    if (current && typeof resizePanelCharts === 'function') resizePanelCharts(current)
    await Promise.all(checks)
    clearInterval(ticker)

    phase = 'ready'; render()
    await sleep(READY_HOLD_MS)
    phase = 'done'
    hideSplash()
    document.dispatchEvent(new Event('bootdone'))   // 重點更新公告（whats-new.js）等這個才跳
    order.forEach(id => maybeEnqueue(mods[id]))
    render()
  }

  window.Boot = { register, onBadge, consumeFresh, retryCheck, panelShown, fetchTried, pendingSettled }

  // 伺服器斷線（connection.js）：立刻收起開場畫面，讓斷線橫幅露出來；
  // 伺服器回來時 connection.js 會整頁重新載入，開場流程重跑一次
  document.addEventListener('connectionlost', () => { if (phase !== 'done') { phase = 'done'; hideSplash(); render() } })

  const go = () => start().catch(err => { console.warn('[boot]', err); phase = 'done'; hideSplash(); render() })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go)
  else go()
})()

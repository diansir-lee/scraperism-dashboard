// ── 手機版靜態站（GitHub Pages）：把 fetch('/api/…') 改讀匯出的 JSON 檔 ──────────
// 只在 scripts/export_static.py 產生的 index.html 裡生效：它在 <head> 最前面設
// window.SCRAPERISM_STATIC = true 與 SCRAPERISM_BUILD（建置時間，當快取參數）。
// 電腦版（python main.py／安裝檔）沒有這個旗標，這支除了定義路徑函式以外什麼都不做，
// window.fetch 維持原生。
//
// 路徑規則跟 scripts/static_paths.py 一模一樣（tests/test_static_site.py 會比對）：
//   /api/<rest>?<query> → api/<rest>[__k-v__k-v].json，query 依 key 排序。
// 用相對路徑讀檔，網站放在子路徑（diansir-lee.github.io/scraperism-dashboard/）也能用。
(function () {
  const SAFE = /^[A-Za-z0-9_.]+$/
  const IGNORED = new Set(['fresh'])   // 叫伺服器不要用探測快取，對靜態檔沒有意義

  function scraperismStaticPath(url) {
    const u = new URL(url, 'http://x')
    if (!u.pathname.startsWith('/api/')) throw new Error('不是 /api/ 網址：' + url)
    const rest = u.pathname.slice(5).replace(/^\/+|\/+$/g, '')
    const pairs = [...u.searchParams.entries()].filter(([k]) => !IGNORED.has(k))
    for (const [k, v] of pairs) {
      if (!SAFE.test(k) || !SAFE.test(v)) throw new Error(`參數不能用在檔名：${k}=${v}`)
    }
    pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    return 'api/' + rest + pairs.map(([k, v]) => `__${k}-${v}`).join('') + '.json'
  }
  window.scraperismStaticPath = scraperismStaticPath

  if (window.SCRAPERISM_STATIC !== true) return

  const BUILD = encodeURIComponent(window.SCRAPERISM_BUILD || '')
  const MSG_READONLY = '手機版只供瀏覽，資料每 2 小時自動更新'
  const MSG_MISSING = '手機版沒有這份資料，請用電腦版查看'
  const nativeFetch = window.fetch.bind(window)

  const json = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } })

  // ── 帳號密碼登入（docs/superpowers/specs/2026-12-18-site-account-login-design.md）──
  // api/ 底下每個檔都是 scripts/encrypt_site.py 加密過的密文。_auth.json 的 slots 是「每個帳號
  // 用自己的登入金鑰鎖住的資料金鑰」：帳號＋密碼導出登入金鑰 → 逐格試開 → 拿到資料金鑰解檔案。
  // 密碼規則只在私人 repo 的 encrypt_site.py，這裡不知道也不檢查。
  // 關閉登入（variable SITE_LOGIN=off）時 _auth.json 是 {"v":2,"open":true}、資料檔是明文：
  // 不顯示登入畫面、不解密，也不清掉記住的登入金鑰（開回登入後不用重新登入）。
  // 常數必須跟 encrypt_site.py 一致（tests/test_static_site.py 會比對）。
  const SALT = 'scraperism-dashboard/v1'
  const CHECK_PATH = 'api/_auth'
  const CHECK_TEXT = 'scraperism-ok'
  const SLOT_PATH = 'api/_auth/slot'
  // 存的是登入金鑰（base64），不是密碼。存登入金鑰而不是資料金鑰：名單有人被移除、資料金鑰換新時，
  // 還在名單裡的人用同一把登入金鑰打得開新的那一格，不用重新登入
  const KEY_STORE = 'scraperismSiteLogin'
  const OLD_STORES = ['scraperismSiteKey']   // 第一版（共用密碼）存的資料金鑰，已經沒用
  const RETRY_STORE = 'scraperismSiteRetry'
  const te = new TextEncoder()
  const b64 = { enc: u8 => btoa(String.fromCharCode(...u8)), dec: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)) }
  const store = {   // 瀏覽器停用儲存（無痕、封鎖網站資料）時一律當作沒有
    get(kind) { try { return window[kind].getItem(KEY_STORE) } catch { return null } },
    set(kind, v) { try { window[kind].setItem(KEY_STORE, v) } catch {} },
    clear() {
      for (const k of ['localStorage', 'sessionStorage'])
        for (const name of [KEY_STORE, ...OLD_STORES]) try { window[k].removeItem(name) } catch {}
    },
  }
  for (const k of ['localStorage', 'sessionStorage'])
    for (const name of OLD_STORES) try { window[k].removeItem(name) } catch {}

  let keyResolve
  const keyReady = new Promise(r => { keyResolve = r })
  let auth = null   // api/_auth.json：{ v, iter, slots, check }，關閉登入時 { v, open:true }
  let openSite = false

  // 帳號前後空白去掉、英文一律大寫（encrypt_site.normalize_account 同一條規則）
  const normAccount = s => s.trim().toUpperCase()

  async function deriveRaw(account, password, iter) {
    const secret = te.encode(normAccount(account) + '\n' + password)
    const base = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits'])
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: te.encode(SALT), iterations: iter, hash: 'SHA-256' }, base, 256)
    return new Uint8Array(bits)
  }
  const aesKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
  const decryptBuf = (key, buf, path) => crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: te.encode(path) }, key, buf.slice(12))

  // 登入金鑰逐格試開 slots，打得開且解得開檢查字串＝帳號密碼正確；回傳資料金鑰（CryptoKey）或 null
  async function verify(raw) {
    let login
    try { login = await aesKey(raw) } catch { return null }
    for (const slot of auth.slots || []) {
      try {
        const dataKey = await aesKey(new Uint8Array(await decryptBuf(login, b64.dec(slot).buffer, SLOT_PATH)))
        const out = await decryptBuf(dataKey, b64.dec(auth.check).buffer, CHECK_PATH)
        if (new TextDecoder().decode(out) === CHECK_TEXT) return dataKey
      } catch {}
    }
    return null
  }

  function unlock(key) {
    document.documentElement.classList.remove('site-locked')
    const gate = document.getElementById('site-gate')
    if (gate) { gate.classList.add('done'); setTimeout(() => gate.remove(), 400) }
    keyResolve(key)
  }

  // 登出／帳號被移除：清掉記住的登入金鑰，重新載入回到登入畫面
  function lockAgain() { store.clear(); location.reload() }
  window.scraperismLogout = lockAgain

  // 讀到解不開的檔＝排程剛換了資料金鑰（這個分頁還拿著舊的）：重新載入，用記住的登入金鑰開新的
  // _auth.json。一分鐘內又解不開才當作真的進不去，清掉回登入畫面（避免一直重新整理）
  function reloadOrLock() {
    if (!reloadOnce()) lockAgain()
  }
  // 一分鐘內只自動重新載入一次；這次沒重新載入就回傳 false
  function reloadOnce() {
    let last = 0
    try { last = Number(sessionStorage.getItem(RETRY_STORE)) || 0 } catch {}
    if (Date.now() - last < 60000) return false
    try { sessionStorage.setItem(RETRY_STORE, String(Date.now())) } catch {}
    location.reload()
    return true
  }

  // 第一次繪製前就決定要不要蓋住：沒有記住的金鑰 → 整頁先隱藏，等登入畫面出現
  // （登入畫面在 DOMContentLoaded 才建立，這一行讓開場畫面不會先閃出來）
  const lockStyle = document.createElement('style')
  lockStyle.textContent = 'html.site-locked body{visibility:hidden}html.site-locked .site-gate{visibility:visible}'
  document.head.appendChild(lockStyle)
  const gateCss = document.createElement('link')
  gateCss.rel = 'stylesheet'
  gateCss.href = 'static/css/site-gate.css?v=' + BUILD
  document.head.appendChild(gateCss)
  const savedKey = store.get('localStorage') || store.get('sessionStorage')
  if (!savedKey) document.documentElement.classList.add('site-locked')

  const domReady = new Promise(r => {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', r, { once: true })
    else r()
  })

  function showGate(message) {
    document.documentElement.classList.add('site-locked')
    if (document.getElementById('site-gate')) return
    const el = document.createElement('div')
    el.className = 'site-gate'
    el.id = 'site-gate'
    el.innerHTML = `
      <form class="site-gate-card" id="site-gate-form" novalidate>
        <div class="site-gate-mark" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
        <h1 class="site-gate-brand" id="site-gate-title">Scraperism</h1>
        <p class="site-gate-sub">請輸入帳號與密碼</p>
        <div class="site-gate-fields">
          <input class="site-gate-input" id="site-gate-id" type="text" name="username" autocomplete="username"
                 autocapitalize="characters" autocorrect="off" spellcheck="false"
                 placeholder="帳號（員工編號）" aria-label="帳號（員工編號）" aria-describedby="site-gate-err">
          <input class="site-gate-input" id="site-gate-pw" type="password" name="password" autocomplete="current-password"
                 placeholder="密碼" aria-label="密碼" aria-describedby="site-gate-err">
        </div>
        <p class="site-gate-err" id="site-gate-err" role="alert"></p>
        <button class="site-gate-btn" id="site-gate-btn" type="submit"><span class="site-gate-spin" aria-hidden="true"></span><span>登入</span></button>
        <label class="site-gate-remember"><input type="checkbox" id="site-gate-remember" checked>在這台裝置記住登入</label>
      </form>`
    el.setAttribute('role', 'dialog')
    el.setAttribute('aria-modal', 'true')
    el.setAttribute('aria-labelledby', 'site-gate-title')
    document.body.appendChild(el)
    const form = el.querySelector('form'), acct = el.querySelector('#site-gate-id'),
          pw = el.querySelector('#site-gate-pw'),
          btn = el.querySelector('#site-gate-btn'), err = el.querySelector('#site-gate-err')
    if (message) err.textContent = message
    acct.focus()
    for (const f of [acct, pw]) f.addEventListener('input', () => { if (!btn.disabled) err.textContent = '' })
    form.addEventListener('submit', async e => {
      e.preventDefault()
      if (!auth) return
      if (!normAccount(acct.value)) { err.textContent = '請輸入帳號'; acct.focus(); return }
      if (!pw.value.trim()) { err.textContent = '請輸入密碼'; pw.focus(); return }
      btn.disabled = true; btn.classList.add('busy'); err.textContent = ''
      const raw = await deriveRaw(acct.value, pw.value.trim(), auth.iter)
      const key = await verify(raw)
      btn.disabled = false; btn.classList.remove('busy')
      // 帳號不在名單、密碼打錯都是同一句：外人分不出哪些員編在名單裡
      if (!key) { err.textContent = '帳號或密碼錯誤'; pw.select(); return }
      const kind = el.querySelector('#site-gate-remember').checked ? 'localStorage' : 'sessionStorage'
      store.clear()
      store.set(kind, b64.enc(raw))
      unlock(key)
    })
  }

  // 側欄最下面加「登出」（只有手機版網站、而且有登入時才有）
  Promise.all([keyReady, domReady]).then(() => {
    if (openSite) return
    const ver = document.querySelector('.sb-version')
    if (!ver || document.getElementById('sb-logout')) return
    const b = document.createElement('button')
    b.type = 'button'; b.id = 'sb-logout'; b.className = 'sb-logout'; b.textContent = '登出'
    b.addEventListener('click', lockAgain)
    ver.appendChild(b)
  })

  ;(async () => {
    try {
      const r = await nativeFetch('api/_auth.json?v=' + BUILD)
      if (!r.ok) throw new Error('HTTP ' + r.status)
      auth = await r.json()
    } catch (e) {
      await domReady
      showGate('網站資料讀取失敗，請稍後重新整理')
      return
    }
    if (auth.open === true) { openSite = true; unlock(null); return }
    if (savedKey) {
      const key = await verify(b64.dec(savedKey))
      if (key) { unlock(key); return }
      store.clear()   // 這個帳號已經不在名單裡：記住的登入金鑰失效
    }
    await domReady
    showGate()
  })()

  // 讀檔一律先等登入：開場畫面、預載都自然排在解鎖之後（boot.js 不用改）
  async function readFile(url) {
    const key = await keyReady
    const path = scraperismStaticPath(url)
    const res = await nativeFetch(path + '?v=' + BUILD)
    if (!res.ok) return res
    if (openSite) {
      const text = await res.text()
      // 讀到不是 JSON＝排程剛把登入開回來、資料變成密文：重新載入，回到登入（或用記住的金鑰直接進）
      try { JSON.parse(text) } catch { reloadOnce(); throw new Error('資料已更新，重新載入中') }
      return new Response(text, { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    let plain
    try {
      plain = await decryptBuf(key, await res.arrayBuffer(), path)
    } catch (e) {
      reloadOrLock()
      throw new Error('資料已更新，重新載入中')
    }
    return new Response(plain, { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  // 券商走勢：前端一次要好幾家（families=980,920,…），匯出時是一家一檔，這裡合併
  async function brokerTrend(u) {
    const mode = u.searchParams.get('mode') || 'total'
    const fams = (u.searchParams.get('families') || '980').split(',').map(s => s.trim()).filter(Boolean)
    const parts = await Promise.all(fams.map(f =>
      readFile(`/api/broker-trading/trend?families=${f}&mode=${mode}`).then(r => (r.ok ? r.json() : null))))
    const ok = parts.filter(Boolean)
    if (!ok.length) return json({ ok: false, error: '讀不到券商走勢資料' })
    return json({ ok: true, periods: ok[0].periods, series: ok.flatMap(p => p.series || []) })
  }

  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : input && input.url
    if (typeof url !== 'string' || !url.startsWith('/api/')) return nativeFetch(input, init)
    const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase()
    if (method !== 'GET') return json({ ok: false, error: MSG_READONLY })
    const u = new URL(url, 'http://x')
    if (u.pathname === '/api/boot-status') return json({ seed_ready: true })
    if (u.pathname === '/api/broker-trading/trend') return brokerTrend(u)
    let res
    try { res = await readFile(url) } catch (e) { return json({ ok: false, error: '讀取失敗：' + e.message }, 503) }
    if (res.ok) return res
    // 讀不到的檔一律回 JSON（保留原本的 HTTP 狀態，例如 dca_rank 靠 404 判斷該市場沒有這期），
    // 不然面板會把 Pages 的 404 網頁當 JSON 解析，顯示「Unexpected token '<'」
    return json({ ok: false, error: MSG_MISSING }, res.status)
  }
})()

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

  const readFile = url => nativeFetch(scraperismStaticPath(url) + '?v=' + BUILD)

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
    try { res = await readFile(url) } catch (e) { return json({ ok: false, error: '讀取失敗：' + e.message }) }
    if (res.ok) return res
    // 讀不到的檔一律回 JSON（保留原本的 HTTP 狀態，例如 dca_rank 靠 404 判斷該市場沒有這期），
    // 不然面板會把 Pages 的 404 網頁當 JSON 解析，顯示「Unexpected token '<'」
    return json({ ok: false, error: MSG_MISSING }, res.status)
  }
})()

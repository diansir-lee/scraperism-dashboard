// ── 伺服器連線：分頁存活偵測、斷線橫幅、重新啟動 ───────────────────────────
// 橫幅外框：templates/partials/conn_banner.html；樣式：components.css 的 .conn-banner
// 後端：routes/heartbeat.py（最後一個分頁斷線 20 秒後結束程式）
// 斷線時發出 document 事件 'connectionlost'（boot.js 用來收起開場畫面）。

// 開一條 SSE 長連線，斷線本身（分頁真的關掉／瀏覽器被砍掉／當機）就是
// 後端判斷「該關程式了」的訊號，不用另外處理 pagehide／pageshow——瀏覽器
// 分頁卸載時本來就會自動斷掉它開的連線，作業系統回收行程時也一樣。
// 純閒置（分頁還開著、只是被凍結）不影響這條連線，server 不會被誤殺。
// 詳見 routes/heartbeat.py 開頭說明。
//
// 同一條連線也拿來偵測「伺服器停了」：斷線就顯示 #conn-banner、每
// _PRESENCE_RETRY_MS 重試一次；伺服器回來（使用者重新執行 main.py）後整頁
// 重新載入——重啟後的伺服器可能帶著新版樣板，局部重整會新舊混用（真的
// 出過舊樣板配新 CSS 跑版）。目前模組記在 sessionStorage，重新載入會回到
// 原本的模組。不自己管重試的話，EventSource 遇到某些錯誤會直接放棄
// （readyState=CLOSED），所以斷線一律 close() 後自己排下一次。
// 橫幅延遲 _PRESENCE_BANNER_DELAY_MS 才出現，F5 或網路抖一下不會閃。
const _PRESENCE_RETRY_MS = 1000   // 要比 main.py 開新分頁前的等待時間（2 秒）短，見 main.py
const _PRESENCE_BANNER_DELAY_MS = 1500
let _presenceLost = false
let _presenceBannerTimer = null

function connectPresence() {
  const es = new EventSource('/api/presence')
  es.onopen = () => {
    clearTimeout(_presenceBannerTimer)
    if (_presenceLost) location.reload()
  }
  es.onerror = () => {
    es.close()
    if (!_presenceLost) {
      _presenceLost = true
      _presenceBannerTimer = setTimeout(() => {
        document.getElementById('conn-banner').hidden = false
        document.body.classList.add('conn-lost')  // 空狀態文字改成連線中斷說明，見 components.css
        // 開場畫面（boot.js）收到這個事件會立刻收起，不然它會蓋住這條橫幅
        document.dispatchEvent(new CustomEvent('connectionlost'))
      }, _PRESENCE_BANNER_DELAY_MS)
    }
    setTimeout(connectPresence, _PRESENCE_RETRY_MS)
  }
}
// 手機版靜態站（static-mode.js）沒有伺服器，不連 presence、不會出現斷線橫幅
if (window.SCRAPERISM_STATIC !== true) connectPresence()

// 「重新啟動」按鈕連到 scraperism://start（main.py 啟動時註冊的網址協定），
// 瀏覽器會先問要不要開啟，Windows 再依登錄檔啟動程式；連線回來後
// connectPresence 會整頁重新載入。協定還沒註冊過（這版 main.py 從沒執行
// 過）或使用者在瀏覽器詢問時按取消，點了不會有任何反應，所以等一段時間
// 還沒連回來就提示其他開啟方式。
const _RESTART_HINT_MS = 15000
document.getElementById('conn-banner-restart')?.addEventListener('click', () => {
  const status = document.getElementById('conn-banner-retry')
  status.textContent = '正在啟動，啟動後會自動重新連線…'
  clearTimeout(window._restartHintTimer)
  window._restartHintTimer = setTimeout(() => {
    status.textContent = '沒有反應的話，請從桌面或開始選單開啟 Scraperism'
  }, _RESTART_HINT_MS)
})

// ── 下載選單（全站每顆匯出按鈕共用；規格見 panel-ui-system「下載選單」）──────────
// 按匯出 → 在按鈕下方（小版從底部滑上來）選範圍：目前顯示／全部／自訂起訖。
// 模組只回答「有哪些期別、畫面現在顯示哪一段、怎麼把某一段存成檔」：
//
//   downloadMenu('mb-export-btn', {
//     periods: { daily: '每日', monthly: '每月' },   // 只有一種期間就不寫，不會有「期間」那一列
//     period : () => _mbDetailScope,                 // 畫面目前的期間
//     labels : q => mbRowsOf(q).map(r => r.label),   // 該期間全部期別，由舊到新
//     shown  : () => [起, 訖],                       // 畫面目前顯示的索引（含頭尾）
//     meta   : () => '合計',                         // 右上角：會影響內容的條件（市場、指標）
//     save   : (i0, i1, q, progress) => …,           // 存檔；要另外抓資料就回傳 Promise
//     prepare: async q => {},                        // 選填：該期間的資料還沒載入時先抓
//     unit   : '個月',                               // 選填：數量的單位，預設「筆」；一個月有很多列的排行用「個月」
//     max    : 12,                                   // 選填：一次最多幾期（資料太大的明細）
//   })
//
// 期別字串 '20261230'／'2026/12/30'／'202612'／'2026/12'／'2026' 都可以。
// 在選單裡換期間只影響這次下載，不動後面的畫面。
// 匯出內容一律是大版的完整欄位，不跟小版的「顯示」切換走。

const _xm = { box: null, scrim: null, btn: null, opt: null, p: null, mode: 'shown', a: '', b: '', L: [], busy: false }
const _XM_DEFAULT = { 10: 30, 7: 12, 4: 0 }   // 換到別的期間時的預設筆數（日／月／年，0＝全部）
const _xmNorm = l => { const d = String(l).replace(/\D/g, ''); return [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)].filter(Boolean).join('/') }
const _xmUnit = () => _xm.opt.unit || '筆'

function downloadMenu(btnId, opt) {
  const btn = document.getElementById(btnId)
  if (!btn || btn.dataset.xmBound) return
  btn.dataset.xmBound = '1'
  btn.addEventListener('click', () => openDownloadMenu(btn, opt))
}

async function openDownloadMenu(btn, opt) {
  if (!_xm.box) _xmBuild()
  if (!_xm.box.hidden) { const same = _xm.btn === btn; _xmClose(); if (same) return }
  Object.assign(_xm, { btn, opt, mode: 'shown' })
  if (!await _xmLoad(opt.period?.())) return
  _xmRender()
  _xm.box.hidden = false
  _xm.scrim.classList.add('show')
  btn.setAttribute('aria-expanded', 'true')
  _xmPlace()
  _xm.box.querySelector('input').focus({ preventScroll: true })
}

async function _xmLoad(p) {
  const { opt } = _xm
  if (opt.prepare) await opt.prepare(p)
  if (_xm.opt !== opt) return false
  const L = (opt.labels(p) || []).map(_xmNorm)
  if (!L.length) return false
  _xm.p = p; _xm.L = L
  return true
}

// 畫面目前顯示的一段；換成別的期間時是那個期間的預設筆數
function _xmShown() {
  const { opt, p, L } = _xm, n = L.length
  const r = p === opt.period?.() ? opt.shown() : null
  if (r) return [Math.max(0, r[0]), Math.min(n - 1, r[1])]
  const k = _XM_DEFAULT[L[0].length]
  return [k ? Math.max(0, n - k) : 0, n - 1]
}

function _xmRange() {
  const { mode, opt, L, a, b } = _xm
  if (mode === 'shown') return _xmShown()
  if (mode === 'all') return [opt.max ? Math.max(0, L.length - opt.max) : 0, L.length - 1]
  if (!a || !b || a > b) return null
  const i0 = L.findIndex(l => l >= a)
  let i1 = L.length - 1
  while (i1 >= 0 && L[i1] > b) i1--
  return i0 >= 0 && i1 >= i0 ? [i0, i1] : null
}

function _xmSync() {
  const { box, mode, a, b, opt, busy } = _xm, r = _xmRange(), n = r ? r[1] - r[0] + 1 : 0
  const over = opt.max && n > opt.max
  box.querySelectorAll('[name=xm-range]').forEach(x => { x.checked = x.value === mode })
  box.querySelector('[data-n=custom]').textContent = mode === 'custom' && n ? _xmCount(n) : ''
  box.querySelector('.xm-err').textContent = mode !== 'custom' ? '' : over ? `一次最多下載 ${opt.max} ${_xmUnit()}`
    : n ? '' : !a || !b ? '請選擇起訖' : a > b ? '起始不能晚於結束' : '這段期間沒有資料'
  const go = box.querySelector('.xm-go')
  go.disabled = !n || !!over || busy
}
const _xmCount = n => `${n.toLocaleString()} ${_xmUnit()}`

function _xmRender() {
  const { box, opt, L, p } = _xm, S = _xmShown(), n = S[1] - S[0] + 1, last = L.length - 1
  if (_xm.mode !== 'custom') { _xm.a = L[S[0]]; _xm.b = L[S[1]] }
  const all0 = opt.max ? Math.max(0, L.length - opt.max) : 0
  const row = (v, name, r) => `<label class="xm-opt${r ? '' : ' solo'}"><input type="radio" name="xm-range" value="${v}"><b>${name}</b>`
    + (r ? `<span>${r[0] === r[1] ? L[r[0]] : `${L[r[0]]} – ${L[r[1]]}`}</span><em data-n="${v}">${_xmCount(r[1] - r[0] + 1)}</em>` : `<span></span><em data-n="${v}"></em>`) + '</label>'
  const day = L[0].length === 10, iso = s => s.replaceAll('/', '-')
  const field = (k, v, t) => day
    ? `<input type="date" data-k="${k}" aria-label="${t}" min="${iso(L[0])}" max="${iso(L[last])}" value="${iso(v)}">`
    : `<select class="chip-select" data-k="${k}" aria-label="${t}">${L.slice().reverse().map(l => `<option value="${l}"${l === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`
  const P = Object.entries(opt.periods || {}), now = p === opt.period?.()
  box.innerHTML = `<div class="xm-head"><b>下載範圍</b><span>${xlsxEscapeXml(opt.meta?.() || '')}</span><button type="button" class="xm-x" aria-label="關閉">✕</button></div>`
    + (P.length > 1 ? `<div class="xm-period"><span>期間</span><div class="xm-seg" role="group" aria-label="下載的期間">${P.map(([v, t]) => `<button type="button" data-p="${v}" aria-pressed="${v === p}">${t}</button>`).join('')}</div></div>` : '')
    + (now || n < L.length ? row('shown', now ? '目前顯示' : `近 ${n} ${_xmUnit()}`, S) : '')
    + row('all', opt.max ? `近 ${last - all0 + 1} ${_xmUnit()}` : '全部', [all0, last]) + row('custom', '自訂')
    + `<div class="xm-custom">${field('a', _xm.a, '起始')}<i>–</i>${field('b', _xm.b, '結束')}</div>`
    + '<div class="xm-err" role="status"></div><div class="xm-foot"><button type="button" class="xm-go">下載</button></div>'
  if (_xm.mode === 'shown' && !box.querySelector('[value=shown]')) _xm.mode = 'all'
  box.querySelectorAll('select').forEach(enhanceDropdownSelect)
  mobileChipSelect(box.querySelector('.xm-seg'))   // 小版換成下拉，跟面板的篩選列同一套
  _xmSync()
}

async function _xmSetPeriod(v) {
  const { opt } = _xm
  if (!await _xmLoad(v)) { if (_xm.opt === opt) showToast('這個期間還沒有資料', 'error'); return }
  const L = _xm.L, n = L[0].length
  if (_xm.mode === 'custom') {   // 沿用自訂的起訖，換成對應的日、月或年
    const fit = (s, tail) => (s + tail.slice(s.length)).slice(0, n)
    const clamp = s => s < L[0] ? L[0] : s > L[L.length - 1] ? L[L.length - 1] : s
    _xm.a = clamp(fit(_xm.a, '0000/01/01')); _xm.b = clamp(fit(_xm.b, '0000/12/31'))
  } else _xm.mode = 'shown'
  _xmRender()
  _xmPlace()
  ;[..._xm.box.querySelectorAll('.xm-period button')].find(b => b.offsetParent && (b.dataset.p ?? v) === v)?.focus({ preventScroll: true })
}

async function _xmSave() {
  const r = _xmRange(), { opt, p, btn } = _xm
  if (!r || _xm.busy) return
  const go = _xm.box.querySelector('.xm-go')
  _xm.busy = true
  try {
    const job = opt.save(r[0], r[1], p, (done, total) => { if (total > 1) go.textContent = `下載中 ${done}/${total}` })
    if (job?.then) { go.disabled = true; go.textContent = '下載中…'; await job }
    if (_xm.btn === btn) _xmClose(true)
  } catch (e) {
    showToast('下載失敗：' + e.message, 'error')
  } finally {
    _xm.busy = false
    if (go.isConnected && !_xm.box.hidden) { go.textContent = '下載'; _xmSync() }
  }
}

function _xmClose(refocus) {
  _xm.box.hidden = true
  _xm.scrim.classList.remove('show')
  _xm.btn?.setAttribute('aria-expanded', 'false')
  if (refocus) _xm.btn?.focus({ preventScroll: true })
}

// 大版：對齊按鈕右緣、放在按鈕下方；下面放不下就放到上方。小版位置由 CSS 決定
function _xmPlace() {
  const { box, btn } = _xm
  if (box.hidden) return
  box.style.left = box.style.top = ''
  if (matchMedia('(min-width:769px)').matches) {
    const r = btn.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, gap = 8
    if (!r.width || r.bottom < 0 || r.top > innerHeight) return _xmClose()
    const below = r.bottom + 6
    box.style.left = Math.max(gap, Math.min(r.right - w, innerWidth - w - gap)) + 'px'
    box.style.top = Math.max(gap, below + h <= innerHeight - gap ? below : r.top - 6 - h >= gap ? r.top - 6 - h : innerHeight - h - gap) + 'px'
  }
  box.classList.toggle('up', innerHeight - box.querySelector('.xm-custom').getBoundingClientRect().bottom < 290)   // 月份清單下面放不下就往上展開
}

function _xmBuild() {
  const box = _xm.box = document.createElement('div'), scrim = _xm.scrim = document.createElement('div')
  box.className = 'xm'; box.hidden = true
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '選擇下載範圍')
  scrim.className = 'xm-scrim'
  document.body.append(scrim, box)
  box.addEventListener('change', e => {
    const k = e.target.dataset.k
    if (e.target.name === 'xm-range') _xm.mode = e.target.value
    else if (k) { _xm.mode = 'custom'; _xm[k] = e.target.value.replaceAll('-', '/') }
    else return
    _xmSync()
  })
  box.addEventListener('click', e => {
    const t = e.target, seg = t.closest('[data-p]')
    if (seg) { if (seg.dataset.p !== _xm.p) _xmSetPeriod(seg.dataset.p) }
    else if (t.closest('.xm-x')) _xmClose(true)
    else if (t.closest('.xm-go')) _xmSave()
    else if (t.closest('.xm-custom') && _xm.mode !== 'custom') { _xm.mode = 'custom'; _xmSync() }   // 點起訖欄位等於選了自訂
  })
  document.addEventListener('pointerdown', e => {
    if (!box.hidden && !e.composedPath().includes(box) && !_xm.btn.contains(e.target)) _xmClose()
  })
  document.addEventListener('keydown', e => {
    if (box.hidden) return
    if (e.key === 'Escape') { e.stopPropagation(); _xmClose(true) }
    if (e.key === 'Tab') {   // Tab 留在選單裡
      const F = [...box.querySelectorAll('button,input,[tabindex]')].filter(x => x.offsetParent && !x.disabled), i = F.indexOf(document.activeElement)
      if (e.shiftKey ? i <= 0 : i === F.length - 1) { e.preventDefault(); F[e.shiftKey ? F.length - 1 : 0].focus() }
    }
  }, true)
  addEventListener('resize', _xmPlace)
  document.addEventListener('scroll', e => { if (!box.contains(e.target)) _xmPlace() }, true)
}

// 排行、明細（一個月一份）下載好幾個月時共用：依月份抓資料、由新到舊接成一張表，
// 最前面多一欄「月份」。只下載一個月時跟原本的檔案一樣，沒有那一欄。
// rowsOf(月份) 回傳列陣列（可以是 Promise）；該月沒有資料回傳 null，會略過並提示。
async function downloadMonths({ name, sheet, headers, months, rowsOf, progress }) {
  const out = new Array(months.length)
  let next = 0, done = 0
  const worker = async () => {
    while (next < months.length) {
      const i = next++
      out[i] = await rowsOf(months[i])
      progress?.(++done, months.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, months.length) }, worker))
  const have = months.map((m, i) => [_xmNorm(m), out[i]]).filter(([, r]) => r?.length)
  if (!have.length) throw new Error('這段期間沒有資料')
  const many = months.length > 1
  exportTableXlsx(xlsxFilename(name, have[0][0], have[have.length - 1][0]), sheet, many ? ['月份', ...headers] : headers,
    have.reverse().flatMap(([m, rows]) => many ? rows.map(r => [m, ...r]) : rows))
  if (have.length < months.length) showToast(`有 ${months.length - have.length} 個月沒有資料，已略過`)
}

// 抓一個月的資料；伺服器說沒有這個月回傳 null，連不上或伺服器出錯就丟出去（不能當成沒資料）
async function downloadFetch(url) {
  const r = await fetch(url)
  if (r.status >= 500) throw new Error(`伺服器錯誤（${r.status}）`)
  const d = await r.json()
  return d.ok ? d : null
}

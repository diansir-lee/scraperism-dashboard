// ══════════════════════════════════════════════════════════════════════════════
// 手機版（≤768px）表格：一次看一個切面、最多 5 欄（含名稱／期間欄），不用左右滑。
// 使用者 2026-12-18 定案（panel-ui-system「手機表格」）：
//   - 時間序列：類別並排、「顯示」切換指標（方案 A）
//   - 排行榜：排名＋名稱＋代號收成兩行名稱欄，剩下的指標超過 4 欄才切換
//   - 金額四捨五入到整數億（不到 10 億留兩位小數）；百分比、人數不變；匯出 XLSX 一律是電腦版完整數值
//   - 例外：真的切不完的表（年齡分布 9 欄）用 scroll:true，名稱欄固定、左右滑
// 電腦版表格不動：面板把原本的捲動容器加上 mt-hide-mobile，旁邊放一個 .mt-wrap 容器，
// 每次畫表時順便呼叫 mtRender() 畫手機版；兩者用 CSS 切換顯示，不用監聽寬度變化。
// 「顯示」切換是一般的按鈕群組（<p>-fgroup＋<p>-flabel＋data-v 按鈕，外層加 mt-slice），
// 手機上會被 initPanelFilters() 換成下拉，電腦版藏起來。
// ══════════════════════════════════════════════════════════════════════════════

// 億：10 億以上四捨五入到整數；不到 10 億保留兩位小數（不然小券商、小基金一律變成「0 億」）
// -0 顯示 0；sign=true 時正數帶 +（買賣超、增減）
function mtYiRound(n) {
  if (n == null || n === '' || isNaN(n)) return null
  const d = Math.abs(+n) < 10 ? 2 : 0
  return (Math.round(+n * 10 ** d) / 10 ** d) || 0
}
function mtYi(n, sign) {
  const r = mtYiRound(n)
  if (r == null) return '-'
  const d = +n !== 0 && Math.abs(+n) < 10 ? 2 : 0   // 剛好是 0 就寫「0 億」，不寫 0.00
  return (sign && r > 0 ? '+' : '') + r.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) + ' 億'
}
// 顏色跟著畫面上的數字走：捨入成 0 的不上色。回傳 1／-1／0（缺值 null）
function mtYiSign(n) { const r = mtYiRound(n); return r == null ? null : Math.sign(r) }

// 兆（兩位小數）：整數億也放不下的大金額（投資人類別成交比重的金額、年度合計），輸入單位是億
function mtZhao(yi) {
  if (yi == null || yi === '' || isNaN(yi)) return '-'
  return (+yi / 10000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' 兆'
}

function _mtEsc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}

// 一格：字串，或 {v, cls}；排行榜的名稱格用 {rank, name, sub, move, moveCls}：
// 名次靠左，升降（▲1／▼1／NEW）放在名次底下，上下兩行（使用者定案）
function _mtCell(c, tag, first) {
  if (c == null) c = '-'
  if (typeof c !== 'object') c = { v: c }
  const cls = [first ? 'mt-first' : '', c.cls || ''].filter(Boolean).join(' ')
  const attr = cls ? ` class="${cls}"` : ''
  if (c.name != null) {
    const move = c.move ? `<span class="mt-move ${c.moveCls || ''}">${_mtEsc(c.move)}</span>` : ''
    const rank = c.rank != null ? `<span class="mt-rank"><span>${_mtEsc(c.rank)}</span>${move}</span>` : ''
    const sub = c.sub ? `<span class="mt-sub">${_mtEsc(c.sub)}</span>` : ''
    return `<${tag}${attr}><div class="mt-name">${rank}<span class="mt-name-txt"><span class="mt-name-main">${_mtEsc(c.name)}</span>${sub}</span></div></${tag}>`
  }
  return `<${tag}${attr}>${c.html != null ? c.html : (tag === 'td' ? _mtUnit(c.v) : _mtEsc(c.v))}</${tag}>`
}

// 單位只調淡色（跟電腦版 data-table.js 同一條規則，使用者 2026-12-19）：「5,512 億」→ 5,512 <span class="mt-u">億</span>
function _mtUnit(v) {
  const t = String(v ?? '')
  const m = t.match(/^([+\-−]?[\d,]+(?:\.\d+)?)\s+([\u4e00-\u9fff]{1,3})$/)
  return m ? `${_mtEsc(m[1])} <span class="mt-u">${_mtEsc(m[2])}</span>` : _mtEsc(t)
}

// 逐日資料的日期（使用者 2026-12-19）：放得下就寫完整 YYYY/MM/DD；欄位太多放不下的表
// 才縮成 MM/DD，並用 mtYearGroups() 在每個年度開頭插一列「2026 年」，跨年也看得出是哪一年。
// rows 的第一格是完整日期 'YYYY/MM/DD'，回傳插好年度列、日期縮成 MM/DD 的新 rows。
function mtYearGroups(rows) {
  const out = []
  let yr = null
  rows.forEach(r => {
    const d = String(r[0]), y = d.slice(0, 4)
    if (y !== yr) { out.push({ group: `${y} 年` }); yr = y }
    out.push([d.slice(5), ...r.slice(1)])
  })
  return out
}

// el：容器或 id；head：表頭陣列（字串或 {v, cls}）；rows：每列一個陣列（第一格是期間／名稱），
// 或 {group:'2026 年'}＝整列的分組標題（mtYearGroups 產生）
// opts.scroll：放不下時左右滑（名稱欄固定）；opts.empty：沒有資料時的文字
function mtRender(el, head, rows, opts = {}) {
  if (typeof el === 'string') el = document.getElementById(el)
  if (!el) return
  const cls = 'mt-table' + (opts.scroll ? ' mt-scroll' : '') + (opts.rank ? ' mt-rank-table' : '')
  // 排行表的第一欄是「名次＋名稱」兩段：名次上方留空、不寫「排名」（使用者定案），欄名對齊名稱
  if (opts.rank && typeof head[0] !== 'object') {
    head = [{ html: `<div class="mt-name"><span class="mt-rank"></span><span class="mt-name-txt">${_mtEsc(head[0])}</span></div>` }, ...head.slice(1)]
  }
  const thead = '<thead><tr>' + head.map((h, i) => _mtCell(h, 'th', i === 0).replace('<th', '<th scope="col"')).join('') + '</tr></thead>'
  const body = rows.length
    ? rows.map(r => !Array.isArray(r) && r.group != null
        ? `<tr class="mt-group"><th scope="rowgroup" colspan="${head.length}">${_mtEsc(r.group)}</th></tr>`
        : '<tr>' + r.map((c, i) => _mtCell(c, i === 0 ? 'th' : 'td', i === 0).replace(/^<th(?!\s+scope)/, '<th scope="row"')).join('') + '</tr>').join('')
    : `<tr><td class="mt-empty" colspan="${head.length}">${_mtEsc(opts.empty || '沒有資料')}</td></tr>`
  el.innerHTML = `<div class="mt-box"><table class="${cls}">${thead}<tbody>${body}</tbody></table></div>`
}

// 「顯示」切換：群組裡的 [data-v] 按鈕；回傳目前的值。按下時更新 .active 並呼叫 onChange(v)
function mtBindSlice(groupId, onChange) {
  const g = document.getElementById(groupId)
  if (!g || g.dataset.mtBound) return
  g.dataset.mtBound = '1'
  g.addEventListener('click', e => {
    const b = e.target.closest('[data-v]')
    if (!b || !g.contains(b)) return
    g.querySelectorAll('[data-v]').forEach(x => x.classList.toggle('active', x === b))
    onChange(b.dataset.v)
  })
}

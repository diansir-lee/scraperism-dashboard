// 全站共用的純前端 XLSX 匯出（不依賴任何外部套件）。
// .xlsx 本質是一個 ZIP，裡面裝幾份固定格式的 XML；ZIP 用「STORED」（不壓縮）
// 省掉手刻 DEFLATE 演算法的麻煩。原本只有 investor_account_openings 有這份
// 邏輯，其他模組要用同樣的匯出功能時複製一份沒有意義——抽成這支共用檔案，
// 之後任何模組要加「匯出 XLSX」都呼叫 exportTableXlsx()，不用重刻。

const _xlsxCrc32Table = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    t[n] = c >>> 0
  }
  return t
})()
function xlsxCrc32(bytes){
  let crc = 0xFFFFFFFF
  for (let i = 0; i < bytes.length; i++) crc = _xlsxCrc32Table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8)
  return (crc ^ 0xFFFFFFFF) >>> 0
}
function xlsxStrToBytes(str){ return new TextEncoder().encode(str) }

function xlsxBuildZipStored(files){
  // files: [{ name: string, data: Uint8Array }]
  const now = new Date()
  const dosTime = ((now.getHours() & 0x1F) << 11) | ((now.getMinutes() & 0x3F) << 5) | ((now.getSeconds() >> 1) & 0x1F)
  const dosDate = (((now.getFullYear() - 1980) & 0x7F) << 9) | (((now.getMonth() + 1) & 0xF) << 5) | (now.getDate() & 0x1F)

  const parts = []
  const centralParts = []
  let offset = 0

  files.forEach(f => {
    const nameBytes = xlsxStrToBytes(f.name)
    const data = f.data
    const crc = xlsxCrc32(data)

    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0, true)
    lv.setUint16(8, 0, true) // method 0 = stored
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true)
    local.set(nameBytes, 30)
    parts.push(local, data)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(32, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centralParts.push(central)

    offset += local.length + data.length
  })

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0)
  const centralOffset = offset

  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, centralOffset, true)

  return new Blob([...parts, ...centralParts, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

function xlsxColName(idx){ // 0-based -> A, B, C ... AA ...
  let s = '', n = idx + 1
  while (n > 0) { const rem = (n - 1) % 26; s = String.fromCharCode(65 + rem) + s; n = Math.floor((n - 1) / 26) }
  return s
}
function xlsxEscapeXml(s){
  return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
}

// 中日韓字元在 Excel 欄寬中約佔兩個半形字元寬
function xlsxDisplayWidth(s){
  return Array.from(String(s)).reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 2 : 1), 0)
}

// 依標題與資料內容長度設定欄寬，讓標題能在單列內完整顯示、不被截斷或折行
function xlsxColsXml(headers, rows){
  const widths = headers.map(h => xlsxDisplayWidth(h))
  rows.forEach(row => row.forEach((v, ci) => {
    const n = typeof v === 'number' ? String(v).length : xlsxDisplayWidth(v)
    widths[ci] = Math.max(widths[ci] || 0, n)
  }))
  return '<cols>' + widths.map((n, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${Math.min(60, Math.max(8, n + 2))}" customWidth="1"/>`).join('') + '</cols>'
}

function xlsxBuildSheetXml(headers, rows){
  let body = '<row r="1">' + headers.map((h,ci) =>
    `<c r="${xlsxColName(ci)}1" t="inlineStr"><is><t>${xlsxEscapeXml(h)}</t></is></c>`).join('') + '</row>'
  rows.forEach((row, ri) => {
    const r = ri + 2
    body += `<row r="${r}">` + row.map((val, ci) => {
      const ref = `${xlsxColName(ci)}${r}`
      return typeof val === 'number'
        ? `<c r="${ref}"><v>${val}</v></c>`
        : `<c r="${ref}" t="inlineStr"><is><t>${xlsxEscapeXml(val)}</t></is></c>`
    }).join('') + '</row>'
  })
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${xlsxColsXml(headers, rows)}<sheetData>${body}</sheetData></worksheet>`
}

// 全站匯出檔名的唯一組法（命名規則見 .claude/skills/panel-ui-system/SKILL.md
// 「XLSX 匯出檔名」）：<模組名稱>_<表格名稱>_<條件…>_<期間>。
// parts 依序放模組名稱、表格名稱、條件，空值自動略過；start／end 傳原始
// 期間字串（'2026/09'、'202609'、'2026/08/03'、'2025' 都可以），只留數字，
// end 跟 start 相同或省略時視為單一期間。不要在各模組自己組檔名——之前
// 各寫各的，斜線被瀏覽器換成底線（2026_09）、英文代號、少了期間都出過。
function xlsxPeriodTag(p){ return String(p ?? '').replace(/\D/g, '') }
function xlsxFilename(parts, start, end){
  const clean = s => String(s ?? '').replace(/[\s()（）\/\\:*?"<>|]/g, '')
  const s = xlsxPeriodTag(start), e = xlsxPeriodTag(end)
  const period = e && e !== s ? `${s}-${e}` : s
  return [...parts.map(clean), period].filter(Boolean).join('_')
}

// 高階入口——組完整的 .xlsx（Content_Types／rels／workbook／單一工作表）並
// 觸發瀏覽器下載。headers 是欄位名稱陣列，dataRows 是二維陣列（每列對應一筆
// 資料），filename 不用加副檔名（會自動補 .xlsx）。
function exportTableXlsx(filename, sheetName, headers, dataRows){
  const sheetXml = xlsxBuildSheetXml(headers, dataRows)

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xlsxEscapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`

  const files = [
    { name: '[Content_Types].xml', data: xlsxStrToBytes(contentTypes) },
    { name: '_rels/.rels', data: xlsxStrToBytes(rootRels) },
    { name: 'xl/workbook.xml', data: xlsxStrToBytes(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: xlsxStrToBytes(workbookRels) },
    { name: 'xl/worksheets/sheet1.xml', data: xlsxStrToBytes(sheetXml) },
  ]

  const blob = xlsxBuildZipStored(files)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.xlsx') ? filename : filename + '.xlsx'
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

// Pure-DOM GFM Markdown fallback renderer for iCode panels.
// Strictly uses createElement/textContent/append (never innerHTML) and
// enforces explicit recursion depth bounds against pathological input.
(() => {
  const MAX_INLINE_DEPTH = 16
  const MAX_BLOCK_DEPTH = 16

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag)
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue
        if (k === 'class') node.className = String(v)
        else node.setAttribute(k, String(v))
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child != null && child !== false) node.append(child)
    }
    return node
  }

  function isSafeMarkdownUrl(raw) {
    const s = String(raw || '').trim()
    if (!s || /[\u0000-\u001f\u007f]/.test(s)) return false
    try {
      const parsed = new URL(s)
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:'
    } catch {
      return false
    }
  }

  function appendInlineMarkdown(parent, raw, inLink = false, depth = 0) {
    const text = String(raw ?? '')
    if (!text) return
    if (depth >= MAX_INLINE_DEPTH) {
      parent.append(text)
      return
    }
    let i = 0
    let buf = ''
    const flush = () => {
      if (buf) {
        parent.append(buf)
        buf = ''
      }
    }
    while (i < text.length) {
      const ch = text[i]
      if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|]/.test(text[i + 1])) {
        buf += text[i + 1]
        i += 2
        continue
      }
      if (ch === '`') {
        let ticks = 1
        while (text[i + ticks] === '`') ticks++
        const fence = '`'.repeat(ticks)
        const end = text.indexOf(fence, i + ticks)
        if (end > i + ticks) {
          flush()
          let inner = text.slice(i + ticks, end)
          if (ticks > 1 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) {
            inner = inner.slice(1, -1)
          }
          const codeNode = el('code')
          codeNode.textContent = inner
          parent.append(codeNode)
          i = end + ticks
          continue
        }
      }
      if (ch === '[' && !inLink) {
        let bracketDepth = 1
        let j = i + 1
        while (j < text.length && bracketDepth > 0) {
          if (text[j] === '\\' && j + 1 < text.length) { j += 2; continue }
          if (text[j] === '[') bracketDepth++
          else if (text[j] === ']') bracketDepth--
          j++
        }
        if (bracketDepth === 0 && text[j] === '(') {
          let parenDepth = 1
          let k = j + 1
          while (k < text.length && parenDepth > 0) {
            if (text[k] === '\\' && k + 1 < text.length) { k += 2; continue }
            if (text[k] === '(') parenDepth++
            else if (text[k] === ')') parenDepth--
            k++
          }
          if (parenDepth === 0) {
            const label = text.slice(i + 1, j - 1)
            const url = text.slice(j + 1, k - 1).trim()
            flush()
            if (isSafeMarkdownUrl(url)) {
              const link = el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' })
              appendInlineMarkdown(link, label, true, depth + 1)
              parent.append(link)
            } else {
              appendInlineMarkdown(parent, label, true, depth + 1)
            }
            i = k
            continue
          }
        }
      }
      if (ch === '*' && text[i + 1] === '*') {
        const end = text.indexOf('**', i + 2)
        if (end > i + 2) {
          flush()
          const strong = el('strong')
          appendInlineMarkdown(strong, text.slice(i + 2, end), inLink, depth + 1)
          parent.append(strong)
          i = end + 2
          continue
        }
      }
      if (ch === '~' && text[i + 1] === '~') {
        const end = text.indexOf('~~', i + 2)
        if (end > i + 2) {
          flush()
          const del = el('del')
          appendInlineMarkdown(del, text.slice(i + 2, end), inLink, depth + 1)
          parent.append(del)
          i = end + 2
          continue
        }
      }
      if (ch === '*' && text[i + 1] !== '*' && text[i + 1] && !/\s/.test(text[i + 1])) {
        let end = i + 1
        while (end < text.length) {
          end = text.indexOf('*', end)
          if (end < 0) break
          if (text[end + 1] === '*') { end += 2; continue }
          if (end > i + 1 && !/\s/.test(text[end - 1])) break
          end++
        }
        if (end > i + 1) {
          flush()
          const em = el('em')
          appendInlineMarkdown(em, text.slice(i + 1, end), inLink, depth + 1)
          parent.append(em)
          i = end + 1
          continue
        }
      }
      if (ch === '_' && text[i + 1] !== '_' && text[i + 1] && !/\s/.test(text[i + 1]) && (i === 0 || !/[\w]/.test(text[i - 1]))) {
        let end = i + 1
        while (end < text.length) {
          end = text.indexOf('_', end)
          if (end < 0) break
          if (end > i + 1 && !/\s/.test(text[end - 1]) && (end + 1 >= text.length || !/[\w]/.test(text[end + 1]))) break
          end++
        }
        if (end > i + 1) {
          flush()
          const em = el('em')
          appendInlineMarkdown(em, text.slice(i + 1, end), inLink, depth + 1)
          parent.append(em)
          i = end + 1
          continue
        }
      }
      buf += ch
      i++
    }
    flush()
  }

  function splitMarkdownTableRow(line) {
    let s = String(line || '').trim()
    if (s.startsWith('|')) s = s.slice(1)
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
    const cells = []
    let cur = ''
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') {
        cur += '|'
        i++
        continue
      }
      if (s[i] === '|') {
        cells.push(cur.trim())
        cur = ''
        continue
      }
      cur += s[i]
    }
    cells.push(cur.trim())
    return cells
  }

  function isMarkdownTableSeparator(headerLine, sepLine) {
    if (!headerLine || !sepLine || !headerLine.includes('|') || !sepLine.includes('|')) return false
    const sepCells = splitMarkdownTableRow(sepLine)
    if (!sepCells.length) return false
    if (!sepCells.every(c => /^:?-{1,}:?$/.test(c))) return false
    const headerCells = splitMarkdownTableRow(headerLine)
    return headerCells.length >= 2 || headerLine.trim().startsWith('|')
  }

  function renderFallbackMarkdown(container, rawText, blockDepth = 0) {
    if (!container) return
    const normalized = String(rawText ?? '').replace(/\r\n?/g, '\n')
    if (blockDepth >= MAX_BLOCK_DEPTH) {
      if (normalized.trim()) {
        const pNode = el('p', { class: 'di-md-p' })
        pNode.textContent = normalized
        container.append(pNode)
      }
      return
    }
    const lines = normalized.split('\n')
    const isFence = line => /^\s*(```|~~~)\s*([a-zA-Z0-9_+-]*)\s*$/.exec(line)
    const isHeading = line => /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    const isHr = line => /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)
    const isQuote = line => /^\s*>\s?(.*)$/.exec(line)
    const isUl = line => /^\s*[-*+]\s+(.*)$/.exec(line)
    const isOl = line => /^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      if (/^\s*$/.test(line)) { i++; continue }
      const fenceMatch = isFence(line)
      if (fenceMatch) {
        const marker = fenceMatch[1]
        const lang = fenceMatch[2]
        const body = []
        i++
        while (i < lines.length) {
          const trimmed = lines[i].trim()
          if (trimmed.startsWith(marker) && trimmed.split(marker[0]).join('') === '') break
          body.push(lines[i++])
        }
        if (i < lines.length) i++
        const codeNode = el('code', lang ? { 'data-lang': lang } : null)
        codeNode.textContent = body.join('\n')
        container.append(el('pre', { class: 'di-md-pre' }, codeNode))
        continue
      }
      const headingMatch = isHeading(line)
      if (headingMatch) {
        const hNode = el('h' + headingMatch[1].length, { class: 'di-md-h' })
        appendInlineMarkdown(hNode, headingMatch[2], false, 0)
        container.append(hNode)
        i++
        continue
      }
      if (isHr(line)) {
        container.append(el('hr', { class: 'di-md-hr' }))
        i++
        continue
      }
      if (isQuote(line)) {
        const qLines = []
        while (i < lines.length) {
          const qm = isQuote(lines[i])
          if (!qm) break
          qLines.push(qm[1])
          i++
        }
        const bq = el('blockquote', { class: 'di-md-quote' })
        renderFallbackMarkdown(bq, qLines.join('\n'), blockDepth + 1)
        container.append(bq)
        continue
      }
      if (i + 1 < lines.length && isMarkdownTableSeparator(line, lines[i + 1])) {
        const headers = splitMarkdownTableRow(line)
        const aligns = splitMarkdownTableRow(lines[i + 1]).map(c =>
          c.startsWith(':') && c.endsWith(':') ? 'center'
            : c.endsWith(':') ? 'right'
              : c.startsWith(':') ? 'left' : '')
        i += 2
        const theadRow = el('tr', null, headers.map((cell, idx) => {
          const th = el('th', aligns[idx] ? { 'data-align': aligns[idx] } : null)
          appendInlineMarkdown(th, cell, false, 0)
          return th
        }))
        const tbody = el('tbody')
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')
          && !isFence(lines[i]) && !isHeading(lines[i]) && !isHr(lines[i])) {
          const cols = splitMarkdownTableRow(lines[i])
          const count = Math.max(headers.length, cols.length)
          const trEl = el('tr', null, Array.from({ length: count }, (_, idx) => {
            const td = el('td', aligns[idx] ? { 'data-align': aligns[idx] } : null)
            appendInlineMarkdown(td, cols[idx] ?? '', false, 0)
            return td
          }))
          tbody.append(trEl)
          i++
        }
        container.append(el('div', { class: 'di-md-table-wrap' },
          el('table', { class: 'di-md-table' }, el('thead', null, theadRow), tbody)))
        continue
      }
      if (isUl(line)) {
        const ul = el('ul', { class: 'di-md-list' })
        while (i < lines.length) {
          const um = isUl(lines[i])
          if (!um) break
          const li = el('li')
          appendInlineMarkdown(li, um[1], false, 0)
          ul.append(li)
          i++
        }
        container.append(ul)
        continue
      }
      const olFirst = isOl(line)
      if (olFirst) {
        const startNum = Number(olFirst[1])
        const ol = el('ol', startNum > 1 ? { class: 'di-md-list', start: startNum } : { class: 'di-md-list' })
        while (i < lines.length) {
          const om = isOl(lines[i])
          if (!om) break
          const li = el('li')
          appendInlineMarkdown(li, om[2], false, 0)
          ol.append(li)
          i++
        }
        container.append(ol)
        continue
      }
      const paraLines = []
      while (i < lines.length && !/^\s*$/.test(lines[i])) {
        if (paraLines.length && (isFence(lines[i]) || isHeading(lines[i]) || isHr(lines[i])
          || isQuote(lines[i]) || isUl(lines[i]) || isOl(lines[i])
          || (i + 1 < lines.length && isMarkdownTableSeparator(lines[i], lines[i + 1])))) {
          break
        }
        paraLines.push(lines[i++])
      }
      const pNode = el('p', { class: 'di-md-p' })
      paraLines.forEach((pl, idx) => {
        if (idx > 0) pNode.append(el('br'))
        appendInlineMarkdown(pNode, pl, false, 0)
      })
      container.append(pNode)
    }
  }

  const root = typeof window !== 'undefined' ? window : globalThis
  root.dshIcodeMarkdown = { renderFallbackMarkdown }
})()

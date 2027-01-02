// Reusable Visual Aesthetics & UX Hygiene Auditor for Playwright pages.
// Checks concrete, objective human-facing UI invariants across viewports & themes:
//   - Zero broken template strings ([object HTMLElement], [object Object], NaN, raw i18n keys)
//   - Zero leaked context-handoff XML (<dsh_context_handoff> / </dsh_context_handoff>)
//   - Zero frozen English panel headers when UI locale is zh-CN (e.g. "Module logs")
//   - Zero horizontal page overflow
//   - Zero overlapping or viewport-clipped controls in header / switcher / modals
//   - Buddy (.di-pet) must NOT obstruct composer input OR interactive buttons (e.g. GenUI close ×)
//   - Reasonable text-vs-background visibility (not invisible same-color text) in Light & Dark themes
//   - Electron Desktop `-webkit-app-region: no-drag` on all interactive plugin controls

/**
 * Inspect visible text on the page for rendering defects, leaked handoff XML,
 * raw i18n keys, or frozen wrong-locale titles.
 */
export async function auditVisibleText(rootLocator, {locale = 'zh', label = 'page'} = {}) {
  return await rootLocator.evaluate((root, opts) => {
    const out = []
    const text = (root.innerText || '').trim()
    const badLiterals = [
      '[object HTMLElement]',
      '[object Object]',
      '[object Promise]',
      'gateway/internal',
      '<dsh_context_handoff>',
      '</dsh_context_handoff>',
      'dsh_context_handoff',
    ]
    for (const token of badLiterals) {
      if (text.includes(token)) out.push(`${opts.label}: visible text contains broken/leaked token "${token}"`)
    }
    const rawKeyMatch = text.match(/\b[kt]\d{4}\b/)
    if (rawKeyMatch) out.push(`${opts.label}: possible untranslated i18n key "${rawKeyMatch[0]}"`)
    if (/\bNaN\b/.test(text)) out.push(`${opts.label}: visible text contains "NaN"`)

    if (opts.locale === 'zh') {
      // Detect eagerly-frozen English panel headings & Settings tabs (captured before bindOfficial)
      const frozenEnglishHeadings = new Set([
        'Module logs', 'File diff', 'Diagnostics', 'Settings', 'iCode Settings', 'Usage',
        'Sandbox', 'Workflows', 'Side questions', 'Rollback', 'Trajectory', 'Tasks',
      ])
      for (const h2 of root.querySelectorAll('.di-panel > header h2, .di-panel header h2')) {
        const style = getComputedStyle(h2)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        const heading = (h2.innerText || '').trim()
        if (frozenEnglishHeadings.has(heading)) {
          out.push(`${opts.label}: panel heading frozen in English under zh locale: "${heading}"`)
        }
      }
      const frozenTabs = new Set(['General', 'Models & Agents', 'Safety', 'Sessions', 'Tools', 'Notifications', 'Notification preferences', 'Approval'])
      for (const el of root.querySelectorAll('.di-setting-tabs button, .di-pref-group h4, .di-panel button')) {
        const style = getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        const labelText = (el.innerText || '').trim()
        if (frozenTabs.has(labelText)) {
          out.push(`${opts.label}: UI label frozen in English under zh locale: "${labelText}"`)
          break
        }
      }
    }

    if (opts.locale === 'en') {
      const pluginNodes = root.querySelectorAll('[class*="di-"], [data-icode-view], [data-icode-panel], [data-icode-header], [data-engine-switch]')
      for (const node of pluginNodes) {
        const style = getComputedStyle(node)
        if (style.display === 'none' || style.visibility === 'hidden') continue
        const t = (node.innerText || '').trim()
        if (/[\u4e00-\u9fff]{2,}/.test(t)) {
          out.push(`${opts.label}: CJK leaked in English plugin UI: "${t.slice(0, 80)}"`)
          break
        }
      }
    }
    return out
  }, {locale, label})
}

/**
 * Audit visual layout geometry across viewports & themes:
 *   1. Horizontal document overflow
 *   2. Visible modals / panels / menus clipped outside viewport
 *   3. Buddy (.di-pet) obstructing composer OR any other visible interactive button/tab
 *   4. Header bar (.di-header-bar) controls overflowing, clipping, or overlapping siblings
 *   5. Engine switcher / header pill minimum hit target & viewport containment
 *   6. Electron `-webkit-app-region: no-drag` on interactive plugin containers
 *   7. Basic visible contrast sanity (fg !== bg on visible plugin buttons/selects)
 */
export async function auditLayoutGeometry(page, {label = 'viewport', checkContrast = false} = {}) {
  return await page.evaluate(({label, checkContrast}) => {
    const issues = []
    const warnings = []
    const vw = window.innerWidth
    const vh = window.innerHeight

    const docOverflow = document.documentElement.scrollWidth - vw
    if (docOverflow > 4) {
      issues.push(`${label}: horizontal page overflow (${docOverflow}px; scrollWidth=${document.documentElement.scrollWidth}, vw=${vw})`)
    }

    const isVisibleRect = el => {
      if (!el) return null
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null
      const r = el.getBoundingClientRect()
      if (r.width < 2 || r.height < 2) return null
      return r
    }

    const overlapArea = (a, b) => {
      const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))
      const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
      return x * y
    }

    // 1. Visible modals / drawers / menus stay inside viewport bounds
    for (const modal of document.querySelectorAll('[role="dialog"], [role="menu"], .di-modal, .di-panel')) {
      const r = isVisibleRect(modal)
      if (!r) continue
      if (r.right > vw + 6 || r.left < -6 || r.bottom > vh + 6 || r.top < -6) {
        issues.push(`${label}: overlay/panel clipped outside viewport (${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)} vs ${vw}x${vh})`)
      }
    }

    // 2. Buddy (.di-pet) must NOT overlap composer input or any visible clickable button/control
    const pet = document.querySelector('.di-pet')
    const petRect = isVisibleRect(pet)
    if (petRect) {
      if (petRect.right > vw + 2 || petRect.left < -2 || petRect.bottom > vh + 2 || petRect.top < -2) {
        issues.push(`${label}: Buddy (.di-pet) clipped outside viewport`)
      }
      const composer = document.querySelector('[data-composer-input]')
      const compRect = isVisibleRect(composer)
      if (compRect && overlapArea(petRect, compRect) > 60) {
        issues.push(`${label}: Buddy (.di-pet) overlaps composer input by ${Math.round(overlapArea(petRect, compRect))}px²`)
      }
      // Also check buttons/close icons/tabs outside .di-pet (catches Buddy covering GenUI × button!)
      for (const btn of document.querySelectorAll('button, [role="button"], [role="tab"], select')) {
        if (btn === pet || pet.contains(btn) || btn.contains(pet)) continue
        const br = isVisibleRect(btn)
        if (!br) continue
        // Ignore huge wrapper containers; target real interactive controls
        if (br.width > 360 || br.height > 120) continue
        const area = overlapArea(petRect, br)
        if (area > 40) {
          const desc = (btn.getAttribute('aria-label') || btn.getAttribute('title') || btn.innerText || btn.className || 'button').trim().slice(0, 40)
          issues.push(`${label}: Buddy (.di-pet) overlaps interactive control "${desc}" by ${Math.round(area)}px²`)
          break
        }
      }
    }

    // 3. Header bar (.di-header-bar) sibling overlap, viewport overflow, or squashed/clipped controls
    const headerBar = document.querySelector('.di-header-bar')
    const hbRect = isVisibleRect(headerBar)
    if (headerBar && hbRect) {
      if (hbRect.right > vw + 3 || hbRect.left < -3) {
        issues.push(`${label}: .di-header-bar extends outside viewport (left=${Math.round(hbRect.left)}, right=${Math.round(hbRect.right)}, vw=${vw})`)
      }
      // Check if header container itself clips .di-header-bar or siblings horizontally
      const headerRow = headerBar.closest('header') || headerBar.parentElement
      if (headerRow) {
        const rowRect = headerRow.getBoundingClientRect()
        if (hbRect.right > rowRect.right + 4) {
          issues.push(`${label}: .di-header-bar overflows parent container right edge by ${Math.round(hbRect.right - rowRect.right)}px`)
        }
        const rowOverflow = headerRow.scrollWidth - headerRow.clientWidth
        if (rowOverflow > 12 && getComputedStyle(headerRow).overflowX !== 'visible') {
          issues.push(`${label}: session header row clips horizontally by ${rowOverflow}px (scrollWidth=${headerRow.scrollWidth}, clientWidth=${headerRow.clientWidth})`)
        }
      }
      const controls = [...headerBar.querySelectorAll('button, select, [role="button"]')]
        .map(el => ({el, r: isVisibleRect(el)}))
        .filter(item => item.r)
      for (let i = 0; i < controls.length; i++) {
        const a = controls[i]
        const name = (a.el.innerText || a.el.getAttribute('aria-label') || a.el.getAttribute('title') || '').trim().slice(0, 30)
        if (a.r.right > vw + 2 || a.r.left < -2) {
          issues.push(`${label}: header control "${name}" clipped outside viewport`)
        }
        // Detect sibling collision with right-hand DSH shell buttons outside .di-header-bar (e.g. "15 个原生工具" clipped into sidebar icons)
        if (headerRow) {
          for (const sib of headerRow.querySelectorAll('button, [role="button"]')) {
            if (headerBar.contains(sib)) continue
            const sr = isVisibleRect(sib)
            if (!sr) continue
            const area = overlapArea(a.r, sr)
            if (area > 12) {
              issues.push(`${label}: header control "${name}" overlaps sibling DSH header button (${Math.round(area)}px²)`)
              break
            }
          }
        }
        // Check if text inside a visible header button/pill is truncated/clipped severely
        if (a.el.tagName === 'BUTTON' && a.el.scrollWidth - a.el.clientWidth > 12) {
          issues.push(`${label}: header button "${name}" text severely truncated by ${a.el.scrollWidth - a.el.clientWidth}px`)
        }
        for (let j = i + 1; j < controls.length; j++) {
          const b = controls[j]
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue
          const area = overlapArea(a.r, b.r)
          if (area > 16) {
            issues.push(`${label}: overlapping header controls (${Math.round(area)}px²)`)
          }
        }
      }
    }

    // 4. Switcher / header engine pill usability & containment
    const switcherSelectors = [
      '[data-engine-switch]', '[data-icode-switch]', '[data-backend]',
      '.di-switch', '.di-engine-switch', '.di-engine-pill', '.di-header-pill',
    ].join(', ')
    for (const sw of document.querySelectorAll(switcherSelectors)) {
      const r = isVisibleRect(sw)
      if (!r) continue
      if (r.width < 22 || r.height < 18) {
        issues.push(`${label}: switcher element too small (${Math.round(r.width)}x${Math.round(r.height)})`)
      }
      if (r.right > vw + 2 || r.left < -2 || r.top < -2 || r.bottom > vh + 2) {
        issues.push(`${label}: switcher element clipped outside viewport`)
      }
    }

    // 5. Electron Desktop no-drag protection on plugin interactive containers
    const noDragTargets = [
      '.di-header-bar', '.di-footer-menu', '.di-pet', '.di-panel', '.di-notice',
      '.di-switch', '.di-engine-switch', '.di-engine-pill', '.di-header-pill', '[data-engine-switch]',
    ]
    for (const sel of noDragTargets) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisibleRect(el)) continue
        const style = getComputedStyle(el)
        const region = style.webkitAppRegion || style.getPropertyValue('-webkit-app-region')
        if (region === 'drag') {
          issues.push(`${label}: interactive element ${sel} has -webkit-app-region: drag (breaks Desktop clicks)`)
        }
      }
    }

    // 6. Optional contrast / invisible-text sanity check on plugin controls
    if (checkContrast) {
      const parseRgb = str => {
        const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(str || '')
        return m ? {r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4]} : null
      }
      const lum = c => {
        const ch = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4) }
        return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b)
      }
      const effectiveBg = el => {
        let cur = el
        while (cur && cur.nodeType === 1) {
          const c = parseRgb(getComputedStyle(cur).backgroundColor)
          if (c && c.a > 0.6) return c
          cur = cur.parentElement
        }
        return parseRgb(getComputedStyle(document.body).backgroundColor) || {r: 255, g: 255, b: 255, a: 1}
      }
      for (const el of document.querySelectorAll('.di-header-select, .di-header-action, .di-footer-trigger, .di-engine-switch button, .di-engine-pill, .di-panel header h2')) {
        if (!isVisibleRect(el)) continue
        const fg = parseRgb(getComputedStyle(el).color)
        const bg = effectiveBg(el)
        if (!fg || !bg) continue
        const l1 = Math.max(lum(fg), lum(bg))
        const l2 = Math.min(lum(fg), lum(bg))
        const ratio = (l1 + 0.05) / (l2 + 0.05)
        if (ratio < 2.2) {
          const desc = (el.innerText || el.className || el.tagName).trim().slice(0, 30)
          issues.push(`${label}: low contrast (${ratio.toFixed(2)}:1) on "${desc}"`)
        }
      }
    }

    return {vw, vh, docOverflow, issues, warnings}
  }, {label, checkContrast})
}

/**
 * Static CSS design-system & skin-compatibility audit on plugin stylesheets.
 * Checks whether plugin CSS follows DSH's official `--dsw-*` token contract
 * (see @linxin666/dsh-client-ui-skin-center contracts/official-tokens-v1.json
 * and primary-action-tokens-v1.md) rather than hardcoding Canvas/CanvasText,
 * raw hex accents, or un-skinned native OS controls.
 */
export function auditCssSkinHygiene(cssFiles) {
  const issues = []
  const warnings = []
  const summary = {
    filesChecked: 0,
    bareCanvasCount: 0,
    hardcodedAccentCount: 0,
    hardcodedFontCount: 0,
    nativeSelectAutoCount: 0,
    dswTokenRefs: 0,
  }

  for (const {name, content} of cssFiles) {
    summary.filesChecked++
    // Strip block comments before scanning
    const clean = content.replace(/\/\*[\s\S]*?\*\//g, '')
    summary.dswTokenRefs += (clean.match(/--dsw-[a-z0-9-]+/gi) || []).length

    const lines = content.split(/\r?\n/)
    lines.forEach((rawLine, idx) => {
      const lineNo = idx + 1
      const line = rawLine.replace(/\/\*[\s\S]*?\*\//g, '').trim()
      if (!line) return

      // 1. Bare Canvas / CanvasText / GrayText used as primary property value (not inside var(--dsw-..., Canvas))
      const withoutVar = line.replace(/var\([^)]*\)/g, 'VAR')
      if (/:\s*[^;]*\b(Canvas|CanvasText|GrayText)\b/.test(withoutVar)) {
        summary.bareCanvasCount++
        issues.push(`${name}:${lineNo}: uses bare system color (${withoutVar.match(/\b(Canvas|CanvasText|GrayText)\b/)[1]}) instead of DSH --dsw-alias-* token — breaks skin plugins`)
      }

      // 2. Hardcoded hex colors (excluding tiny shadow alphas like #0002/#0003) outside var(--dsw-...) fallbacks
      if (/(?:background|background-color|color|border-color|border|outline|fill|stroke)\s*:/.test(withoutVar)) {
        const hexes = [...withoutVar.matchAll(/#([0-9a-f]{3,8})\b/gi)]
          .map(m => m[0])
          .filter(h => !/^#000[0-4]?$/i.test(h))
        if (hexes.length > 0 && !/var\(--dsw-/.test(line)) {
          summary.hardcodedAccentCount++
          if (summary.hardcodedAccentCount <= 12) {
            issues.push(`${name}:${lineNo}: hardcoded color ${hexes.join(', ')} without --dsw-* token (${line.slice(0, 90)})`)
          }
        }
      }

      // 3. Hardcoded font-family (e.g. "Microsoft YaHei" / system-ui) without var(--dsw-font-family, ...)
      if (/font(?:-family)?\s*:[^;]*(?:Microsoft YaHei|system-ui)/i.test(withoutVar) && !line.includes('--dsw-font-family')) {
        summary.hardcodedFontCount++
        warnings.push(`${name}:${lineNo}: hardcoded font stack without var(--dsw-font-family, ...)`)
      }

      // 4. Native browser <select> with `appearance: auto` looks inconsistent with DSH popovers/skins
      if (/appearance\s*:\s*auto\b/i.test(line)) {
        summary.nativeSelectAutoCount++
        issues.push(`${name}:${lineNo}: uses native OS "appearance: auto" select chrome instead of DSH Menu/Button or token-styled trigger`)
      }
    })
  }

  return {summary, issues, warnings}
}

/**
 * Runtime DSH Skin & Theme Unity Audit.
 * Compares live computed colors/fonts of visible dsh-icode surfaces against
 * DSH's active `--dsw-*` tokens on :root / body under Light, Dark, and real
 * third-party Skin Center skins (e.g. blue-fantasy or a warm-amber QA skin).
 */
export async function auditSkinUnity(page, {label = 'skin', expectNonBlueAccent = false, expectTintedSurface = false} = {}) {
  return await page.evaluate(({label, expectNonBlueAccent, expectTintedSurface}) => {
    const issues = []
    const warnings = []

    const parseRgb = str => {
      const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(str || '')
      return m ? {r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4]} : null
    }
    const dist = (a, b) => Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)
    const isVisible = el => {
      if (!el) return false
      const st = getComputedStyle(el)
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false
      const r = el.getBoundingClientRect()
      return r.width >= 4 && r.height >= 4
    }

    // Resolve an arbitrary CSS color value via a temporary probe node in body
    const probeColor = expr => {
      const d = document.createElement('div')
      d.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;color:${expr}`
      document.body.appendChild(d)
      const rgb = parseRgb(getComputedStyle(d).color)
      d.remove()
      return rgb
    }

    const activeSkin = document.documentElement.getAttribute('data-dsh-skin') || 'official-default'
    const isDark = document.body.hasAttribute('data-ds-dark-theme')
    const dshSurface2 = probeColor('var(--dsw-alias-bg-layer-2)')
    const dshSurface1 = probeColor('var(--dsw-alias-bg-layer-1)')
    const dshPrimaryFill = probeColor('var(--dsw-alias-button-primary-fill)')
    const dshLabelPrimary = probeColor('var(--dsw-alias-label-primary)')

    // 1. Check visible .di-panel surfaces follow DSH skin surface instead of stark Canvas (#fff / #000)
    for (const panel of document.querySelectorAll('.di-panel, .di-quick, .di-notice')) {
      if (!isVisible(panel)) continue
      if (panel.classList.contains('di-conversation')) continue // intentionally transparent
      const bg = parseRgb(getComputedStyle(panel).backgroundColor)
      if (!bg) continue
      const isStarkWhite = bg.r >= 253 && bg.g >= 253 && bg.b >= 253 && bg.a > 0.95
      const isStarkBlack = bg.r <= 5 && bg.g <= 5 && bg.b <= 5 && bg.a > 0.95
      const tag = panel.getAttribute('data-icode-view') || panel.className.split(' ')[0]
      if (expectTintedSurface && dshSurface2) {
        const dshIsStarkWhite = dshSurface2.r >= 252 && dshSurface2.g >= 252 && dshSurface2.b >= 252
        const dshIsStarkBlack = dshSurface2.r <= 10 && dshSurface2.g <= 10 && dshSurface2.b <= 10
        if ((isStarkWhite && !dshIsStarkWhite) || (isStarkBlack && !dshIsStarkBlack)) {
          issues.push(`${label}: ${tag} stays stark Canvas rgb(${bg.r},${bg.g},${bg.b}) while active skin "${activeSkin}" --dsw-alias-bg-layer-2 is rgb(${dshSurface2.r},${dshSurface2.g},${dshSurface2.b})`)
        } else if (dist(bg, dshSurface2) > 48 && (!dshSurface1 || dist(bg, dshSurface1) > 48)) {
          warnings.push(`${label}: ${tag} bg rgb(${bg.r},${bg.g},${bg.b}) diverges from skin surface rgb(${dshSurface2.r},${dshSurface2.g},${dshSurface2.b})`)
        }
      }
      // Check dark mode mismatch: bright white panel on dark theme!
      if (isDark && bg.r > 200 && bg.g > 200 && bg.b > 200 && bg.a > 0.7) {
        issues.push(`${label}: ${tag} renders light background rgb(${bg.r},${bg.g},${bg.b}) in DARK theme!`)
      }
    }

    // 2. Under a non-blue custom skin (e.g. warm-amber), check plugin primary buttons & active states don't hardcode blue!
    if (expectNonBlueAccent && dshPrimaryFill) {
      const checkSelectors = [
        '.di-panel button.di-primary',
        '.di-side-button[aria-current="page"]',
        '.di-footer-badge',
        '.di-tabs button[aria-pressed="true"]',
        '[data-icode-switcher] button[aria-pressed="true"]',
        '.di-engine-switch [aria-pressed="true"]',
        '.di-engine-pill',
        '.di-panel button.di-active',
        '.di-panel code',
        '.di-pref-list input[type="checkbox"]:checked',
      ]
      for (const sel of checkSelectors) {
        for (const el of document.querySelectorAll(sel)) {
          if (!isVisible(el)) continue
          const st = getComputedStyle(el)
          const bg = parseRgb(st.backgroundColor)
          const fg = parseRgb(st.color)
          const isBlue = c => c && c.a > 0.15 && (c.b - c.r > 45) && (c.b > 130)
          if (isBlue(bg) || isBlue(fg)) {
            issues.push(`${label}: ${sel} renders hardcoded blue (fg=${st.color}, bg=${st.backgroundColor}) under non-blue skin "${activeSkin}" (expected accent near rgb(${dshPrimaryFill.r},${dshPrimaryFill.g},${dshPrimaryFill.b}))`)
            break
          }
        }
      }
    }

    // 3. Check native OS <select> elements inside .di-header-bar
    for (const sel of document.querySelectorAll('.di-header-bar select')) {
      if (!isVisible(sel)) continue
      const st = getComputedStyle(sel)
      const bg = parseRgb(st.backgroundColor)
      if (isDark && bg && bg.r > 200 && bg.g > 200 && bg.b > 200) {
        issues.push(`${label}: header <select> renders white background in DARK theme`)
      }
      if (st.appearance === 'auto' || st.webkitAppearance === 'menulist') {
        warnings.push(`${label}: header <select> uses native OS chrome (appearance: ${st.appearance})`)
      }
    }

    // 4. Check L2 semantic attributes presence for Skin Center compatibility
    const hasL2PluginAttr = document.querySelector('[data-dsh-plugin="dsh-icode"], [data-dsh-plugin="icode"]') !== null
    if (!hasL2PluginAttr) {
      warnings.push(`${label}: plugin containers do not declare data-dsh-plugin="dsh-icode" (limits Skin Center L2 skinning)`)
    }

    return {
      activeSkin,
      isDark,
      tokens: {
        bgLayer1: dshSurface1,
        bgLayer2: dshSurface2,
        primaryFill: dshPrimaryFill,
        labelPrimary: dshLabelPrimary,
      },
      hasL2PluginAttr,
      issues,
      warnings,
    }
  }, {label, expectNonBlueAccent, expectTintedSurface})
}
